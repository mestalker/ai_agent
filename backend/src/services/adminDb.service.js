const { DataSource } = require('typeorm');
const { SqlDatabase } = require('langchain/sql_db');
const { ChatOpenAI } = require('@langchain/openai');
const { createSqlQueryChain } = require('langchain/chains/sql_db');

let ds = null;
let sqlDb = null;

// ---------- CONNECTIONS ----------
async function getDs() {
  if (ds) return ds;
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  ds = new DataSource({
    type: 'mysql',
    url: databaseUrl,
    synchronize: false,
    logging: false,
  });
  await ds.initialize();
  return ds;
}

async function getSqlDb() {
  if (sqlDb) return sqlDb;
  const conn = await getDs();
  sqlDb = await SqlDatabase.fromDataSourceParams({
    appDataSource: conn,
  });
  return sqlDb;
}

// ---------- CLEAN SQL EXTRACTOR ----------
function extractSqlFromText(text) {
  if (!text) return null;
  const codeBlock = text.match(/```sql([\s\S]*?)```/i);
  if (codeBlock) return codeBlock[1].trim();
  const selectMatch = text.match(/(SELECT[\s\S]*?;?)/i);
  if (selectMatch) return selectMatch[1].trim();
  return text.trim().toUpperCase().startsWith('SELECT') ? text.trim() : null;
}

// ---------- VALIDATE SQL QUERY ----------
function validateSqlQuery(sqlQuery) {
  if (!sqlQuery) {
    throw new Error('Empty SQL query');
  }

  const trimmed = sqlQuery.trim();
  const upperQuery = trimmed.toUpperCase();

  // Must start with SELECT
  if (!upperQuery.startsWith('SELECT')) {
    throw new Error('Only SELECT queries are allowed');
  }

  // Check for dangerous keywords (but be careful with word boundaries)
  const dangerousPatterns = [
    /\bDROP\s+/i,
    /\bDELETE\s+/i,
    /\bUPDATE\s+/i,
    /\bINSERT\s+/i,
    /\bALTER\s+/i,
    /\bCREATE\s+/i,
    /\bTRUNCATE\s+/i,
    /\bREPLACE\s+/i,
    /\bEXEC\s+/i,
    /\bEXECUTE\s+/i,
  ];

  for (const pattern of dangerousPatterns) {
    if (pattern.test(trimmed)) {
      throw new Error('Only SELECT queries are allowed - no data modification');
    }
  }

  return true;
}

// ---------- LLM-BASED RESPONSE FORMATTER ----------
async function formatDatabaseResponse(userQuestion, queryResult, queryType, additionalContext = {}) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0.7,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 800,
    });

    let dataPreview = '';
    if (queryResult.data && Array.isArray(queryResult.data)) {
      if (queryResult.data.length === 0) {
        dataPreview = 'No records found.';
      } else if (queryResult.data.length === 1 && Object.keys(queryResult.data[0]).length === 1) {
        // Single value (like COUNT)
        const key = Object.keys(queryResult.data[0])[0];
        dataPreview = `Result: ${queryResult.data[0][key]}`;
      } else if (queryResult.data.length <= 20) {
        // For aggregate/breakdown queries, show all results
        dataPreview = `Found ${queryResult.data.length} result groups:\n${JSON.stringify(queryResult.data, null, 2)}`;
      } else {
        // Multiple records - show first 5 as preview
        const preview = queryResult.data.slice(0, 5).map(row => {
          const entries = Object.entries(row);
          return entries.map(([k, v]) => `${k}: ${v}`).join(', ');
        }).join('\n');
        dataPreview = `Found ${queryResult.data.length} records. Preview:\n${preview}`;
        if (queryResult.data.length > 5) {
          dataPreview += `\n... and ${queryResult.data.length - 5} more`;
        }
      }
    }

    const prompt = `You are a friendly, professional admin assistant analyzing database query results.

User Question: "${userQuestion}"
Query Type: ${queryType}
Query Results: ${dataPreview}
${additionalContext.entity ? `Entity: ${additionalContext.entity}` : ''}
${additionalContext.location ? `Location Filter: ${additionalContext.location}` : ''}
${additionalContext.timeframe ? `Timeframe: ${additionalContext.timeframe}` : ''}
${queryResult.query ? `SQL Query Used: ${queryResult.query}` : ''}

Task: Create a natural, conversational response that:
1. Directly answers the user's question with specific numbers and insights
2. For AGGREGATE/BREAKDOWN queries: Present data in a clear structure (use markdown tables if helpful)
3. For COUNT queries: State the number with context
4. For FILTER queries: Summarize key findings
5. If there are groupings (e.g., by category, location, employment type), show the breakdown clearly
6. For salary ranges: Show min-max ranges if present
7. End with a helpful, action-oriented suggestion (NOT "Next Steps:")
8. Use phrases like "Would you like me to...", "I can also...", "Want to see..."
9. Keep it concise but informative (3-6 sentences)
10. Use a friendly, professional tone
11. Include relevant emojis (📊 📈 👥 💼 🎯 💰 📍)

For BREAKDOWN/AGGREGATE queries specifically:
- Create a markdown table if there are multiple groups
- Show counts or totals for each group
- Highlight key patterns or insights
- Example: "Here's the breakdown by category and employment type..."

Important: 
- DO NOT include "Next Steps:" as a header
- DO NOT say "database overview" or generic summaries
- Be SPECIFIC to what the user asked
- If count is 0, suggest related queries they might want to try

Examples:

For aggregate query:
"📊 Here's your job breakdown analysis:

| Category | Employment Type | Count | Avg Salary |
|----------|----------------|-------|------------|
| IT | FULL_TIME | 45 | $65K |
| IT | PART_TIME | 12 | $35K |
| Healthcare | FULL_TIME | 38 | $58K |

Most opportunities are in IT with full-time positions. Want me to show details for a specific category or filter by salary range?"

For count query:
"👥 I found 126 jobseekers registered this month: 78 in Kigali, 30 in Huye, and 18 in Musanze. Would you like to see their skills breakdown or filter by specific categories?"

For filter with salary:
"💼 Found 23 full-time remote positions with salaries ranging from $40K-$85K. Top categories: IT (12), Marketing (6), Finance (5). Want to see detailed listings or filter by specific salary range?"

Now create your response:`;

    const response = await llm.invoke(prompt);
    return (response.content || response.text || '').trim();
  } catch (err) {
    console.error('[DB-FORMAT] Response formatting failed:', err);
    // Fallback formatting
    if (queryResult.data && queryResult.data.length > 0) {
      const count = queryResult.data.length;
      return `✅ Found ${count} record${count !== 1 ? 's' : ''} matching your query. Would you like to see more details or refine the search?`;
    }
    return '📭 No records found. Try adjusting your search criteria or let me know what else you need!';
  }
}

// ---------- ENHANCED NATURAL QUERY ----------
async function queryWithNaturalLanguage(question, skipFormatting = false) {
  try {
    const db = await getSqlDb();
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 500,
    });

    const schemaContext = `
You are a MySQL query generator. Generate ONLY valid MySQL SELECT queries.

DATABASE SCHEMA:

**employer** table:
- id (INT PRIMARY KEY)
- userId (INT, links to user.id)
- companyName (VARCHAR)
- telephone (VARCHAR)
- country, province, district, sector, cell, village (VARCHAR)
- category (VARCHAR) - business category
- gender (VARCHAR)
- createdAt (DATETIME)

**jobseeker** table:
- id (INT PRIMARY KEY)
- userId (INT, links to user.id)
- gender (VARCHAR)
- telephone (VARCHAR)
- province, district, sector, cell, village (VARCHAR)
- category (VARCHAR) - job category preference
- skills (TEXT) - comma-separated skills
- dateOfBirth (DATE)
- expectedSalary (VARCHAR)
- createdAt (DATETIME)

**job** table:
- id (INT PRIMARY KEY)
- title (VARCHAR)
- companyName (VARCHAR)
- workingMode (ENUM: 'REMOTE', 'ONSITE', 'HYBRID')
- employmentType (ENUM: 'FULL_TIME', 'PART_TIME')
- deadline (DATETIME)
- description, requirements, responsibility (TEXT)
- salaryMin, salaryMax (FLOAT)
- categoryId (INT, links to jobcategory.id)
- createdAt (DATETIME)

**jobcategory** table:
- id (INT PRIMARY KEY)
- name (VARCHAR)
- createdAt (DATETIME)

**payment** table:
- id (INT PRIMARY KEY)
- employerId (INT, links to employer.id)
- jobSeekerId (INT, links to jobseeker.id)
- amount (DECIMAL)
- dueDate (DATE)
- status (ENUM: 'pending', 'paid', 'due', 'overdue')
- createdAt (DATETIME)

**user** table:
- id (INT PRIMARY KEY)
- firstName, lastName (VARCHAR)
- phone, email (VARCHAR, unique)
- roleId (INT)
- createdAt (DATETIME)

QUERY RULES:
1. Use ONLY tables and columns listed above
2. For JOINs: job.categoryId → jobcategory.id, employer.userId → user.id, jobseeker.userId → user.id
3. For date filters: use DATE() function for date-only comparisons
4. For this month: WHERE MONTH(createdAt) = MONTH(CURRENT_DATE()) AND YEAR(createdAt) = YEAR(CURRENT_DATE())
5. For last N days: WHERE createdAt >= DATE_SUB(CURRENT_DATE(), INTERVAL N DAY)
6. For grouping/breakdown: use GROUP BY with COUNT(*) or appropriate aggregate
7. For salary range: use salaryMin and salaryMax columns from job table
8. Synonyms: worker/workers = jobseeker, company = employer, position = job
9. Return ONLY the SQL query, no markdown, no explanation
10. NEVER use DELETE, UPDATE, INSERT, DROP, ALTER, CREATE, TRUNCATE

User Question: "${question}"

Generate the MySQL SELECT query:`;

    const chain = await createSqlQueryChain({
      llm,
      db,
      dialect: 'mysql',
    });

    const rawOutput = await chain.invoke({ question: schemaContext });
    let sqlQuery = extractSqlFromText(rawOutput);

    // If extraction failed, try direct LLM query
    if (!sqlQuery || !sqlQuery.trim().toUpperCase().startsWith('SELECT')) {
      console.log('[DB-NL] Chain failed, trying direct LLM');
      const directResponse = await llm.invoke(schemaContext);
      const directContent = directResponse.content || directResponse.text || '';
      sqlQuery = extractSqlFromText(directContent);
      
      if (!sqlQuery || !sqlQuery.trim().toUpperCase().startsWith('SELECT')) {
        // Last resort: try to extract any SELECT statement
        const selectMatch = directContent.match(/SELECT[\s\S]*?(?:;|$)/i);
        if (selectMatch) {
          sqlQuery = selectMatch[0].replace(/;$/, '').trim();
        } else {
          throw new Error('Could not generate valid SQL query from: ' + directContent.substring(0, 200));
        }
      }
    }

    // Remove trailing semicolon if present
    sqlQuery = sqlQuery.replace(/;$/, '').trim();

    console.log('[DB-NL] Generated SQL:', sqlQuery);

    // Validate query
    validateSqlQuery(sqlQuery);

    const result = await db.appDataSource.query(sqlQuery);

    if (skipFormatting) {
      return { success: true, data: result, query: sqlQuery, count: result.length };
    }

    // Format response with LLM
    const formattedResponse = await formatDatabaseResponse(question, { data: result, query: sqlQuery }, 'natural_query');

    return { 
      success: true, 
      data: result, 
      query: sqlQuery, 
      count: result.length,
      formattedResponse 
    };
  } catch (err) {
    console.error('[DB-NL] Query failed:', err);
    return {
      success: false,
      error: err.message,
      friendlyMessage: await getFriendlyErrorMessage('query', err.message, question),
    };
  }
}

// ---------- LLM-BASED ERROR MESSAGES ----------
async function getFriendlyErrorMessage(context, error, userQuestion) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0.7,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 200,
    });

    const prompt = `Create a friendly, helpful error message for this database issue:

User asked: "${userQuestion}"
Error: ${error}
Context: ${context}

Requirements:
1. Be empathetic and professional
2. Suggest what might have gone wrong
3. Offer 2-3 specific alternative actions
4. Use conversational tone with emoji
5. Keep it under 3 sentences

Example: "🤔 I couldn't find any records matching that criteria. This might be because the location name is spelled differently or the records don't exist yet. Try searching by province (like 'Kigali' or 'Huye') or let me show you all available records?"`;

    const response = await llm.invoke(prompt);
    return (response.content || response.text || '').trim();
  } catch (err) {
    console.error('[DB-ERROR] Error message generation failed:', err);
    return `⚠️ I encountered an issue processing your request. Could you try rephrasing your question or let me know what specific information you need?`;
  }
}

// ---------- INSIGHTS (ONLY WHEN REQUESTED) ----------
async function getInsights() {
  try {
    const conn = await getDs();
    const tables = ['employer', 'jobseeker', 'job'];

    const results = await Promise.allSettled(
      tables.map(async (table) => {
        const [row] = await conn.query(`SELECT COUNT(*) AS count FROM ${table}`);
        return { label: table, count: Number(row?.count || 0) };
      })
    );

    const available = results
      .filter((r) => r.status === 'fulfilled')
      .map((r) => r.value);

    return {
      success: true,
      available,
      showByDefault: false,
    };
  } catch (err) {
    console.error('[DB] getInsights error:', err);
    return {
      success: false,
      available: [],
      error: err.message,
    };
  }
}

// ---------- ENHANCED FILTER ENTITIES ----------
async function filterEntities({ entity, query, location, category, skill, timeframe, limit = 50 }) {
  try {
    const conn = await getDs();
    let table;

    // Handle typos and synonyms
    const normalizedEntity = (entity || '').toLowerCase()
      .replace(/workerz?|jobseekerz?/i, 'jobseeker')
      .replace(/emploers?|companies/i, 'employer')
      .replace(/jobz?|positions?/i, 'job');

    switch (normalizedEntity) {
      case 'employer':
      case 'company':
      case 'companies':
        table = 'employer';
        break;
      case 'jobseeker':
      case 'worker':
      case 'workers':
        table = 'jobseeker';
        break;
      case 'job':
      case 'position':
      case 'positions':
        table = 'job';
        break;
      default:
        throw new Error(`I'm not sure what "${entity}" refers to. Try "jobseekers", "employers", or "jobs".`);
    }

    const whereClauses = [];
    const params = [];

    if (query) {
      if (table === 'employer') {
        whereClauses.push('(companyName LIKE ? OR telephone LIKE ? OR category LIKE ?)');
      } else if (table === 'jobseeker') {
        whereClauses.push('(telephone LIKE ? OR category LIKE ? OR skills LIKE ?)');
      } else {
        whereClauses.push('(title LIKE ? OR description LIKE ? OR requirements LIKE ?)');
      }
      const p = `%${query}%`;
      params.push(p, p, p);
    }

    if (location) {
      whereClauses.push('(province LIKE ? OR district LIKE ? OR sector LIKE ?)');
      const p = `%${location}%`;
      params.push(p, p, p);
    }

    if (category || skill) {
      const search = `%${category || skill}%`;
      whereClauses.push('(category LIKE ? OR skills LIKE ?)');
      params.push(search, search);
    }

    if (timeframe) {
      const days =
        /today/i.test(timeframe) ? 1 :
        /week|7\s*days?/i.test(timeframe) ? 7 :
        /month|30\s*days?/i.test(timeframe) ? 30 :
        /year|365\s*days?/i.test(timeframe) ? 365 : 30;
      
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      whereClauses.push('createdAt >= ?');
      params.push(cutoff.toISOString().slice(0, 19).replace('T', ' '));
    }

    const whereClause = whereClauses.length ? whereClauses.join(' AND ') : '1=1';
    const sql = `SELECT * FROM ${table} WHERE ${whereClause} ORDER BY createdAt DESC LIMIT ${limit}`;
    
    console.log('[DB-FILTER] Executing:', sql, params);
    const rows = await conn.query(sql, params);

    // Get location breakdown if applicable
    let locationBreakdown = null;
    if (rows.length > 0 && (rows[0].province || rows[0].district)) {
      const provinceGroups = {};
      rows.forEach(row => {
        const prov = row.province || 'Unknown';
        provinceGroups[prov] = (provinceGroups[prov] || 0) + 1;
      });
      locationBreakdown = provinceGroups;
    }

    return { 
      success: true, 
      data: rows, 
      count: rows.length, 
      table,
      locationBreakdown,
      skipOverview: true
    };
  } catch (err) {
    console.error('[DB] filterEntities error:', err);
    return {
      success: false,
      data: [],
      count: 0,
      error: err.message,
      friendlyMessage: await getFriendlyErrorMessage('filter', err.message, 
        `filter ${entity} with ${JSON.stringify({ query, location, category, skill, timeframe })}`),
    };
  }
}

// ---------- ENHANCED INTELLIGENT QUERY ----------
async function intelligentQuery(userQuestion) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 400,
    });

    const analysisPrompt = `Analyze this database query and extract precise parameters.

User Question: "${userQuestion}"

Database Schema:
- employer: companyName, category (business type), province, district, createdAt
- jobseeker: category (job preference), skills, province, district, expectedSalary, createdAt
- job: title, workingMode (REMOTE/ONSITE/HYBRID), employmentType (FULL_TIME/PART_TIME), salaryMin, salaryMax, categoryId, createdAt
- jobcategory: name (category name)
- payment: amount, status (pending/paid/due/overdue), dueDate, createdAt

Query Types:
- count: "how many", "total number"
- filter: "show", "list", "get", "find"
- aggregate: "breakdown", "group by", "distribution", "analyze"
- search: specific criteria search

Handle typos and synonyms:
- worker/workers/jobseeker → jobseeker table
- company/employer → employer table  
- job/position → job table
- Kigaly→Kigali, Huje→Huye, Muzanse→Musanze

Return JSON:
{
  "queryType": "count" | "filter" | "aggregate" | "list" | "search",
  "entity": "employer" | "jobseeker" | "job" | "jobcategory" | "payment" | null,
  "timeframe": "exact timeframe phrase or null",
  "location": "location name or null",
  "skill": "skill name or null",
  "category": "category name or null",
  "searchQuery": "specific search term or null",
  "needsLocationBreakdown": boolean,
  "needsCategoryBreakdown": boolean,
  "needsEmploymentTypeBreakdown": boolean,
  "needsSalaryRangeBreakdown": boolean,
  "specificCount": boolean,
  "aggregateFields": ["field1", "field2"] or null
}

Examples:
- "breakdown jobs by category and employment type" → 
  {"queryType": "aggregate", "entity": "job", "needsCategoryBreakdown": true, "needsEmploymentTypeBreakdown": true, "aggregateFields": ["categoryId", "employmentType"]}

- "show me jobs with salary range" → 
  {"queryType": "filter", "entity": "job", "needsSalaryRangeBreakdown": true}

- "how many workers registered this month" → 
  {"queryType": "count", "entity": "jobseeker", "timeframe": "this month", "specificCount": true}

- "jobseekers by location and skills" →
  {"queryType": "aggregate", "entity": "jobseeker", "needsLocationBreakdown": true, "aggregateFields": ["province", "skills"]}

Return ONLY the JSON object:`;

    const response = await llm.invoke(analysisPrompt);
    const jsonMatch = (response.content || '').match(/\{[\s\S]*\}/);
    
    if (!jsonMatch) {
      console.log('[DB-INTELLIGENT] No JSON found, using natural language');
      return await queryWithNaturalLanguage(userQuestion);
    }

    const params = JSON.parse(jsonMatch[0]);
    console.log('[DB-INTELLIGENT] Extracted params:', params);

    // Route to appropriate handler
    if (params.queryType === 'filter' || params.queryType === 'list' || params.queryType === 'search') {
      if (params.entity) {
        const result = await filterEntities({
          entity: params.entity,
          query: params.searchQuery,
          location: params.location,
          category: params.category,
          skill: params.skill,
          timeframe: params.timeframe,
        });

        if (!result.success) {
          return result;
        }

        // Format response with LLM
        const formattedResponse = await formatDatabaseResponse(
          userQuestion, 
          result, 
          params.queryType,
          {
            entity: params.entity,
            location: params.location,
            timeframe: params.timeframe,
            locationBreakdown: result.locationBreakdown
          }
        );

        return {
          ...result,
          formattedResponse,
          skipOverview: true
        };
      }
    }

    // For count/aggregate queries - always use natural language
    if (params.queryType === 'count' || params.queryType === 'aggregate' || params.specificCount) {
      const result = await queryWithNaturalLanguage(userQuestion, true);
      
      if (!result.success) {
        return result;
      }

      // Format with location breakdown if available
      const formattedResponse = await formatDatabaseResponse(
        userQuestion,
        result,
        params.queryType,
        {
          entity: params.entity,
          timeframe: params.timeframe,
          needsBreakdown: params.needsLocationBreakdown
        }
      );

      return {
        ...result,
        formattedResponse,
        skipOverview: true
      };
    }

    // Fallback to natural language
    return await queryWithNaturalLanguage(userQuestion);
    
  } catch (err) {
    console.error('[DB-INTELLIGENT] Query failed:', err);
    return {
      success: false,
      error: err.message,
      friendlyMessage: await getFriendlyErrorMessage('intelligent_query', err.message, userQuestion),
    };
  }
}

module.exports = {
  getInsights,
  filterEntities,
  getDs,
  getSqlDb,
  queryWithNaturalLanguage,
  intelligentQuery,
};