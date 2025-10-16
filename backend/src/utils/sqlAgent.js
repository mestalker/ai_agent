const { ChatOpenAI } = require('@langchain/openai');

class APIError extends Error {
  constructor(message, code = 'API_ERROR') {
    super(message);
    this.name = 'APIError';
    this.code = code;
  }
}

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

class JobSeekerAgent {
  constructor(modelName = process.env.OPENAI_CHAT_MODEL || 'gpt-4-turbo') {
    this.sessionId = null;
    this.validateEnvironment();
    this.initializeLLM(modelName);
    this.resetState();
    this.loadCategories().catch(error => {
      console.warn('Initial category load failed:', error.message);
    });
  }

  setSessionId(sessionId) {
    this.sessionId = sessionId;
  }

  validateEnvironment() {
    this.API_TOKEN = process.env.KOZI_API_TOKEN;
    this.JOB_CATEGORIES_API = process.env.JOB_CATEGORIES_API;
    this.JOB_SEEKERS_BY_CATEGORY_API = process.env.JOB_SEEKERS_BY_CATEGORY_API;
    this.JOBS_API_URL = process.env.JOBS_API_URL;

    const requiredVars = {
      'KOZI_API_TOKEN': this.API_TOKEN,
      'JOB_CATEGORIES_API': this.JOB_CATEGORIES_API,
      'JOB_SEEKERS_BY_CATEGORY_API': this.JOB_SEEKERS_BY_CATEGORY_API,
      'JOBS_API_URL': this.JOBS_API_URL
    };

    const missingVars = Object.entries(requiredVars)
      .filter(([_, value]) => !value)
      .map(([key]) => key);

    if (missingVars.length > 0) {
      throw new ValidationError(`Missing required environment variables: ${missingVars.join(', ')}`);
    }
  }

  initializeLLM(modelName) {
    try {
      this.llm = new ChatOpenAI({
        model: modelName,
        temperature: 0.7,
        maxTokens: 1000,
      });
    } catch (error) {
      throw new ValidationError(`Failed to initialize language model: ${error.message}`);
    }
  }

  resetState() {
    this.filters = {};
    this.categories = [];
    this.categoriesLoaded = false;
    this.lastSearchResults = [];
    this.currentOffset = 0;
    this.hasActiveSearch = false;
    this.searchMode = 'jobs';
    this.conversationContext = {
      lastQuery: null,
      showedSummary: false,
      askedForDetails: false,
      listedCategories: false,
      selectedJobIndex: null,
      lastJobTitles: []
    };
  }

  resetSearchState() {
    this.lastSearchResults = [];
    this.currentOffset = 0;
    this.hasActiveSearch = false;
    this.conversationContext = {
      lastQuery: null,
      showedSummary: false,
      askedForDetails: false,
      listedCategories: false,
      selectedJobIndex: null,
      lastJobTitles: []
    };
  }

  async fetchWithToken(url, options = {}) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.API_TOKEN.trim()}`,
          'Content-Type': 'application/json',
          ...options.headers,
        },
        ...options,
      });

      if (response.status === 401) {
        throw new APIError('Authentication failed: Invalid or expired token', 'AUTH_ERROR');
      }

      if (!response.ok) {
        throw new APIError(`Request failed with status ${response.status}`, 'REQUEST_FAILED');
      }

      const data = await response.json();
      return Array.isArray(data) ? data : [];

    } catch (error) {
      if (error instanceof APIError) throw error;
      throw new APIError(`Network error: ${error.message}`, 'NETWORK_ERROR');
    }
  }

  async getJobCategories() {
    try {
      const categories = await this.fetchWithToken(this.JOB_CATEGORIES_API);
      return Array.isArray(categories) ? categories : [];
    } catch (error) {
      console.error('Failed to fetch job categories:', error.message);
      throw new APIError(`Unable to retrieve job categories: ${error.message}`);
    }
  }

  async getJobSeekersByCategory(categoryId) {
    try {
      if (!categoryId) {
        throw new ValidationError('Category ID is required');
      }

      const url = `${this.JOB_SEEKERS_BY_CATEGORY_API.replace(/\/+$/, '')}/${categoryId}`;
      return await this.fetchWithToken(url);
    } catch (error) {
      console.error(`Failed to fetch job seekers for category ${categoryId}:`, error.message);
      throw new APIError(`Unable to retrieve job seekers: ${error.message}`);
    }
  }

  async getAvailableJobs(filters = {}) {
    try {
      const params = new URLSearchParams();
      
      if (filters.categoryId) params.append('category_id', filters.categoryId);
      if (filters.employmentType && filters.employmentType !== 'any') {
        params.append('employment_type', filters.employmentType);
      }
      if (filters.location) params.append('location', filters.location);
      
      const url = params.toString() ? `${this.JOBS_API_URL}?${params.toString()}` : this.JOBS_API_URL;
      return await this.fetchWithToken(url);
    } catch (error) {
      console.error('Failed to fetch available jobs:', error.message);
      throw new APIError(`Unable to retrieve job listings: ${error.message}`);
    }
  }

  async loadCategories() {
    if (this.categoriesLoaded) return;

    try {
      this.categories = await this.getJobCategories();
      this.categoriesLoaded = true;
    } catch (error) {
      console.error('Error loading categories:', error.message);
      this.categories = [];
      this.categoriesLoaded = false;
      throw error;
    }
  }

  async extractFiltersFromQuery(userQuery) {
    try {
      if (!this.categoriesLoaded) {
        await this.loadCategories();
      }

      const categoryList = this.categories.map(c => `${c.name} (ID: ${c.id})`).join(', ');
      
      const prompt = `You are an intelligent job search assistant. Analyze the user's query and extract job search parameters.

User Query: "${userQuery}"

Available Job Categories: ${categoryList}

Your task:
1. Identify if the user is looking for JOBS or JOB SEEKERS (candidates to hire)
2. Match the query to the most appropriate category from the list above using semantic understanding
3. Extract employment type (full-time, part-time, contract) if mentioned
4. Extract location if mentioned
5. Determine if user wants: summary, details, or listing all jobs
6. Identify if user is asking about multiple categories or a general "what jobs are available"
7. Detect if user is asking for "other jobs" or "jobs apart from" specific ones

Return ONLY a JSON object with this structure:
{
  "matchedCategory": "exact category name from list or null",
  "categoryId": "category ID number or null",
  "employmentType": "full-time|part-time|contract|any|null",
  "location": "location name or null",
  "searchType": "jobs|job_seekers|unknown",
  "intentType": "general_availability|specific_category|details_request|list_all|other_jobs",
  "isMultiCategory": true/false,
  "confidence": "high|medium|low",
  "excludeCategories": ["category names to exclude"]
}

Examples:
- "are there any jobs available?" → intentType: "general_availability", matchedCategory: null
- "show me accounting jobs" → intentType: "specific_category", matchedCategory: "Accountant", searchType: "jobs"
- "I need more details about job 1" → intentType: "details_request"
- "full-time driver in Kigali" → matchedCategory: "Driver", employmentType: "full-time", location: "Kigali"
- "I want to hire a cook" → searchType: "job_seekers", matchedCategory: "Cook"
- "which other job is available apart from accountant" → intentType: "other_jobs", excludeCategories: ["Accountant"]
- "what are the job titles" → intentType: "list_all"

Think semantically - match variations like:
- "accounting" → "Accountant"
- "cooking" → "Cook"
- "cleaning" → "Cleaner"
- "housekeeping" → "Housekeeper"
- "project manager" → "Project Manager"

Return ONLY valid JSON, no other text.`;

      const response = await this.llm.invoke(prompt);
      const content = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
      
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { searchType: 'unknown', intentType: 'unknown' };

      const parsed = JSON.parse(jsonMatch[0]);
      
      return {
        category: parsed.categoryId || null,
        categoryName: parsed.matchedCategory || null,
        employmentType: parsed.employmentType || null,
        location: parsed.location || null,
        searchType: parsed.searchType || 'jobs',
        intentType: parsed.intentType || 'unknown',
        isMultiCategory: parsed.isMultiCategory || false,
        confidence: parsed.confidence || 'medium',
        excludeCategories: parsed.excludeCategories || []
      };

    } catch (error) {
      console.error('AI filter extraction error:', error.message);
      return { searchType: 'unknown', intentType: 'unknown' };
    }
  }

  shouldHandleQuery(userMessage) {
    const lowerMsg = userMessage.toLowerCase().trim();
    
    // Don't handle pure greetings
    const greetings = ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'good evening'];
    if (greetings.some(greet => lowerMsg === greet || lowerMsg === greet + '!')) {
      return false;
    }

    // Handle job-related queries
    const jobKeywords = [
      'job', 'work', 'employment', 'vacancy', 'position', 'hire', 'recruit',
      'apply', 'opportunity', 'looking for', 'want to hire', 'candidate',
      'worker', 'employee', 'staff', 'career', 'available', 'openings',
      'details', 'more', 'tell me about', 'information', 'other', 'apart from',
      'titles', 'categories', 'types', 'list'
    ];

    // Also check if user is following up on previous search
    if (this.hasActiveSearch) {
      const followUpKeywords = ['more', 'details', 'yes', 'show', 'tell', 'which', 'what', 'number', 'other'];
      if (followUpKeywords.some(kw => lowerMsg.includes(kw))) {
        return true;
      }
    }

    return jobKeywords.some(keyword => lowerMsg.includes(keyword));
  }

  sanitizeField(text) {
    if (!text) return '';
    return text.replace(/<br\s*\/?>/gi, '\n').replace(/&nbsp;/g, ' ').trim();
  }

  async generateAIResponse(userQuery, searchResults, searchMode, filters, context = {}) {
    try {
      const resultCount = searchResults.length;
      const { intentType, showedSummary, askedForDetails } = context;

      let prompt = '';

      // No results found
      if (resultCount === 0) {
        prompt = `User asked: "${userQuery}"

No ${searchMode === 'jobs' ? 'jobs' : 'candidates'} found${filters.categoryName ? ` in the ${filters.categoryName} category` : ''}.

Generate a friendly, concise response (max 2 sentences) that:
1. Confirms what we searched for
2. Suggests checking other categories or trying again later

Be encouraging and helpful.`;
      }
      // Handle "other jobs" request - exclude specific categories
      else if (intentType === 'other_jobs' && filters.excludeCategories && filters.excludeCategories.length > 0) {
        const excludedStr = filters.excludeCategories.join(', ');
        const availableJobs = searchResults.filter(job => {
          const jobCategory = job.category_name || job.job_title || 'Other';
          return !filters.excludeCategories.some(excluded => 
            jobCategory.toLowerCase().includes(excluded.toLowerCase())
          );
        });

        if (availableJobs.length === 0) {
          prompt = `User asked for jobs apart from: ${excludedStr}

No other jobs found besides the excluded categories.

Generate a helpful response that:
1. Acknowledges they want jobs other than ${excludedStr}
2. States no other jobs are currently available
3. Suggests checking back later or broadening search`;
        } else {
          const jobTitles = [...new Set(availableJobs.map(job => job.job_title || 'Not specified'))];
          prompt = `User asked for jobs apart from: ${excludedStr}

Found ${availableJobs.length} other jobs available:
${jobTitles.map(title => `- ${title}`).join('\n')}

Generate a response that:
1. Lists the available job titles clearly
2. Asks which one they'd like to explore
3. Keep it friendly and helpful

Example: "Besides ${excludedStr}, there are ${availableJobs.length} other jobs available: ${jobTitles.join(', ')}. Which one would you like to know more about?"`;
        }
      }
      // Handle job titles listing request
      else if (intentType === 'list_all' || userQuery.toLowerCase().includes('job titles') || userQuery.toLowerCase().includes('what jobs')) {
        const jobTitles = [...new Set(searchResults.map(job => job.job_title || 'Not specified'))];
        const titleList = jobTitles.map(title => `- ${title}`).join('\n');
        
        prompt = `User asked for job titles or to list all available jobs.

Available job titles (${jobTitles.length} total):
${titleList}

Generate a clear, friendly response that:
1. Lists all the job titles in a readable format
2. Shows the count of available jobs
3. Asks which specific job they're interested in

Do NOT group by categories, show actual job titles.`;
      }
      // Single job - show summary or details based on intent
      else if (resultCount === 1) {
        const job = searchResults[0];
        const jobData = {
          title: job.job_title || 'Not specified',
          company: job.company || 'Not specified',
          employmentType: job.employment_type || job.location || 'Not specified',
          salaryMin: job.salary_min,
          salaryMax: job.salary_max,
          description: this.sanitizeField(job.job_description),
          requirements: this.sanitizeField(job.requirements),
          responsibilities: this.sanitizeField(job.responsability),
          additionalInfo: this.sanitizeField(job.conclusion),
          postedDate: job.published_date,
          deadline: job.deadline_date
        };

        if (intentType === 'details_request' || askedForDetails) {
          // Show complete details
          prompt = `User requested details about a job.

Job Information:
- Title: ${jobData.title}
- Company: ${jobData.company}
- Employment Type: ${jobData.employmentType}
${jobData.salaryMin && jobData.salaryMax && jobData.salaryMin !== 1 && jobData.salaryMax !== 1 ? `- Salary: ${jobData.salaryMin} - ${jobData.salaryMax}` : ''}
${jobData.description ? `- Description: ${jobData.description}` : ''}
${jobData.requirements ? `- Requirements: ${jobData.requirements}` : ''}
${jobData.responsibilities ? `- Responsibilities: ${jobData.responsibilities}` : ''}
${jobData.additionalInfo ? `- Additional Info: ${jobData.additionalInfo}` : ''}
${jobData.postedDate ? `- Posted: ${this.formatDate(jobData.postedDate)}` : ''}
${jobData.deadline ? `- Deadline: ${this.formatDate(jobData.deadline)}` : ''}

Format the complete job details in clean markdown:

**Job Title:** [Title]  
**Company:** [Company]  
**Employment Type:** [Type]  

**Description:**  
[Description text]

**Requirements:**  
[Requirements - format as bullet points if multiple items]

**Responsibilities:**  
[Responsibilities - format as bullet points if multiple items]

[Include other sections as available]

**Posted:** [Date]  
**Deadline:** [Date]

End with: "Let me know if you need help with applying!"

IMPORTANT: 
- Use proper markdown spacing (two spaces at line end OR blank line between sections)
- Format lists as proper bullet points with "- " prefix
- Keep formatting clean and readable
- Do NOT include any introductory paragraph before the details`;

        } else {
          // Show brief summary
          prompt = `User asked: "${userQuery}"

Found 1 job:
- Title: ${jobData.title}
- Company: ${jobData.company}
- Type: ${jobData.employmentType}

Generate a response (2-3 sentences) that:
1. States there's 1 position available with company name
2. Mentions one key detail (employment type or standout feature)
3. Asks if they want more details

Use "Yes" only if user asked an affirmative question like "is there", otherwise just state the information directly.

Example for "is there": "Yes, there is 1 ${filters.categoryName || 'position'} available at ${jobData.company}..."
Example for "tell me about": "There is 1 ${filters.categoryName || 'position'} available at ${jobData.company}..."

Be conversational and friendly.`;
        }
      }
      // Multiple jobs
      else {
        const jobsList = searchResults.slice(0, 10).map((job, idx) => ({
          number: idx + 1,
          title: job.job_title || 'Not specified',
          company: job.company || 'Not specified',
          employmentType: job.employment_type || job.location || 'Not specified'
        }));

        if (intentType === 'general_availability') {
          // User asked "are there any jobs?" - show job titles, not categories
          const jobTitles = [...new Set(searchResults.map(job => job.job_title || 'Not specified'))];
          const titleList = jobTitles.map(title => `- ${title}`).join('\n');
          
          prompt = `User asked if there are any jobs available or what jobs are available.

We found ${resultCount} jobs total with these titles:
${titleList}

Generate a friendly response that:
1. ${userQuery.toLowerCase().includes('are there') ? 'Confirms there are jobs (use "Yes" only if user asked "are there" or similar affirmative question)' : 'Lists the available jobs'}
2. Shows the actual job titles, not categories
3. Asks which specific job they'd like to explore

Example for "are there any jobs": "Yes, there are ${resultCount} jobs available! Here are the positions: ${jobTitles.join(', ')}. Which one would you like to explore?"
Example for "what jobs are available": "There are ${resultCount} jobs available: ${jobTitles.join(', ')}. Which position interests you?"

Keep it conversational and show actual job titles, not categories.`;

        } else {
          // Show specific category jobs
          prompt = `User asked: "${userQuery}"

Found ${resultCount} ${filters.categoryName || ''} jobs. Showing first ${jobsList.length}:

${jobsList.map(j => `${j.number}. ${j.title} at ${j.company} (${j.employmentType})`).join('\n')}

Generate a response that:
1. States the number found ("There are ${resultCount} ${filters.categoryName || ''} jobs available:")
2. Lists jobs with their actual titles
3. Ends with: "Which job would you like to know more about?"

IMPORTANT:
- Use proper markdown with double spaces at line ends OR blank lines between jobs
- Keep each job entry clean and consistent
- Be conversational in tone
- Show actual job titles, not just categories`;
        }
      }

      const response = await this.llm.invoke(prompt);
      const content = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
      
      return content.trim();

    } catch (error) {
      console.error('Error generating AI response:', error);
      return this.getFallbackResponse(searchResults, searchMode, filters);
    }
  }

  getFallbackResponse(searchResults, searchMode, filters) {
    if (searchResults.length === 0) {
      return `I couldn't find any ${filters.categoryName || ''} ${searchMode === 'jobs' ? 'jobs' : 'candidates'} matching your criteria. Try adjusting your filters or check back later!`;
    }

    if (searchResults.length === 1) {
      const job = searchResults[0];
      return `**${job.job_title || 'Position'}** at ${job.company || 'Company'} (${job.employment_type || 'Type not specified'})\n\nWould you like more details?`;
    }

    // Show actual job titles in fallback
    const jobTitles = [...new Set(searchResults.map(job => job.job_title || 'Not specified'))];
    return `I found ${searchResults.length} positions: ${jobTitles.join(', ')}. Which one would you like to know more about?`;
  }

  async performSearch(categoryId = null, excludeCategories = []) {
    let results = [];
    
    if (this.searchMode === 'jobs') {
      if (categoryId) {
        // Search specific category
        results = await this.getAvailableJobs({
          categoryId: categoryId,
          employmentType: this.filters.employmentType,
          location: this.filters.location
        });
        results = this.filterJobs(results, categoryId);
      } else {
        // Search all jobs
        results = await this.getAvailableJobs({
          employmentType: this.filters.employmentType,
          location: this.filters.location
        });
        results = this.filterJobs(results, null);
      }

      // Filter out excluded categories if specified
      if (excludeCategories.length > 0) {
        results = results.filter(job => {
          const jobCategory = job.category_name || job.job_title || 'Other';
          return !excludeCategories.some(excluded => 
            jobCategory.toLowerCase().includes(excluded.toLowerCase())
          );
        });
      }
    } else {
      results = await this.getJobSeekersByCategory(categoryId);
      results = this.filterJobSeekers(results);
    }

    return results;
  }

  filterJobs(jobs, categoryId = null) {
    const currentDate = new Date();
    
    return jobs.filter(job => {
      // Filter by category if specified
      if (categoryId && job.category_id !== categoryId) return false;

      // Filter by deadline
      if (job.deadline_date) {
        try {
          const deadline = new Date(job.deadline_date);
          if (deadline < currentDate) return false;
        } catch (error) {
          console.warn('Invalid deadline date:', job.deadline_date);
        }
      }

      // Filter by employment type
      if (this.filters.employmentType && this.filters.employmentType !== 'any') {
        if (job.employment_type && !job.employment_type.toLowerCase().includes(this.filters.employmentType.toLowerCase())) {
          return false;
        }
      }

      // Filter by location
      if (this.filters.location && job.location) {
        if (!job.location.toLowerCase().includes(this.filters.location.toLowerCase())) {
          return false;
        }
      }

      return true;
    });
  }

  filterJobSeekers(seekers) {
    return seekers.filter(seeker => {
      let matches = true;
      
      if (this.filters.employmentType && this.filters.employmentType !== 'any') {
        matches = matches && seeker.employment_type && 
          seeker.employment_type.toLowerCase().includes(this.filters.employmentType.toLowerCase());
      }
      
      if (this.filters.location) {
        matches = matches && (seeker.province || seeker.district) &&
          (seeker.province?.toLowerCase().includes(this.filters.location.toLowerCase()) ||
           seeker.district?.toLowerCase().includes(this.filters.location.toLowerCase()));
      }
      
      return matches;
    });
  }

  formatDate(dateString) {
    if (!dateString) return 'Not specified';
    try {
      return new Date(dateString).toLocaleDateString('en-US', { 
        year: 'numeric', 
        month: 'long', 
        day: 'numeric' 
      });
    } catch {
      return dateString;
    }
  }

  async processMessage(userMessage) {
    try {
      const lowerMsg = userMessage.toLowerCase().trim();

      if (!this.shouldHandleQuery(userMessage)) {
        return null;
      }

      // Handle details request for active search
      if (this.hasActiveSearch && this.lastSearchResults.length > 0) {
        const detailsMatch = lowerMsg.match(/(?:more\s+)?details?\s*(?:about|on|for|of)?\s*(?:job\s*)?(\d+)?/i);
        const moreMatch = lowerMsg.match(/(?:yes|sure|okay|ok|show|tell|give)\s*(?:me)?(?:\s+more)?(?:\s+details)?(?:\s+about)?(?:\s+it)?/i);
        const otherMatch = lowerMsg.match(/(?:other|another|different)\s+(?:job|position)/i);
        
        if (detailsMatch || moreMatch) {
          let jobIndex = 0;
          
          if (detailsMatch && detailsMatch[1]) {
            jobIndex = parseInt(detailsMatch[1]) - 1;
          } else if (this.lastSearchResults.length === 1) {
            jobIndex = 0;
          }
          
          if (jobIndex >= 0 && jobIndex < this.lastSearchResults.length) {
            const job = this.lastSearchResults[jobIndex];
            this.conversationContext.askedForDetails = true;
            this.conversationContext.selectedJobIndex = jobIndex;
            
            const aiResponse = await this.generateAIResponse(
              userMessage,
              [job],
              this.searchMode,
              this.filters,
              { intentType: 'details_request', askedForDetails: true }
            );

            return {
              type: 'results',
              data: [job],
              message: aiResponse,
              searchMode: this.searchMode
            };
          }
        }
        
        // Handle "other jobs" request in conversation flow
        if (otherMatch) {
          const currentJobTitles = this.lastSearchResults.map(job => job.job_title || '');
          const allJobs = await this.performSearch(null);
          const otherJobs = allJobs.filter(job => 
            !currentJobTitles.includes(job.job_title || '')
          );
          
          if (otherJobs.length > 0) {
            const aiResponse = await this.generateAIResponse(
              userMessage,
              otherJobs,
              this.searchMode,
              { ...this.filters, excludeCategories: currentJobTitles },
              { intentType: 'other_jobs' }
            );

            this.lastSearchResults = otherJobs;
            
            return {
              type: 'results',
              data: otherJobs,
              message: aiResponse,
              searchMode: this.searchMode
            };
          }
        }
      }

      // Extract filters and intent from query
      if (!this.categoriesLoaded) {
        await this.loadCategories();
      }

      if (this.categories.length === 0) {
        return null;
      }

      const extractedFilters = await this.extractFiltersFromQuery(userMessage);
      this.searchMode = extractedFilters.searchType === 'job_seekers' ? 'job_seekers' : 'jobs';

      // Handle general availability question
      if (extractedFilters.intentType === 'general_availability' || extractedFilters.intentType === 'list_all') {
        this.resetSearchState();
        
        // Get all jobs
        const results = await this.performSearch(null);
        this.lastSearchResults = results;
        this.hasActiveSearch = true;
        this.conversationContext.showedSummary = true;
        this.conversationContext.lastQuery = userMessage;

        const aiResponse = await this.generateAIResponse(
          userMessage,
          results,
          this.searchMode,
          {},
          { intentType: extractedFilters.intentType }
        );

        return {
          type: 'results',
          data: results,
          message: aiResponse,
          searchMode: this.searchMode
        };
      }

      // Handle "other jobs" request
      if (extractedFilters.intentType === 'other_jobs') {
        this.resetSearchState();
        
        const results = await this.performSearch(null, extractedFilters.excludeCategories);
        this.lastSearchResults = results;
        this.hasActiveSearch = true;
        this.conversationContext.lastQuery = userMessage;

        const aiResponse = await this.generateAIResponse(
          userMessage,
          results,
          this.searchMode,
          extractedFilters,
          { intentType: 'other_jobs' }
        );

        return {
          type: 'results',
          data: results,
          message: aiResponse,
          searchMode: this.searchMode
        };
      }

      // Handle specific category search
      if (!extractedFilters.category && extractedFilters.intentType !== 'other_jobs') {
        return null;
      }

      // Reset if different category
      if (this.filters.category !== extractedFilters.category) {
        this.resetSearchState();
      }

      this.filters = extractedFilters;

      // Perform search
      const results = await this.performSearch(extractedFilters.category, extractedFilters.excludeCategories);
      this.lastSearchResults = results;
      this.currentOffset = Math.min(10, results.length);
      this.hasActiveSearch = true;
      this.conversationContext.lastQuery = userMessage;

      // Generate AI response
      const aiResponse = await this.generateAIResponse(
        userMessage,
        results,
        this.searchMode,
        this.filters,
        { intentType: extractedFilters.intentType }
      );

      return {
      type: 'results',
      data: results.slice(0, 10).map(job => this.formatJobForCard(job)),
      message: aiResponse,
      searchMode: this.searchMode,
      hasMoreResults: results.length > 10
    };

  } catch (error) {
    console.error('Error processing message:', error);
    return null;
  }
}

// Add this method to format job data for cards
formatJobForCard(job) {
  return {
    id: job.id || job.job_id || Math.random().toString(36).substr(2, 9),
    title: job.job_title || 'Not specified',
    company: job.company || 'Not specified',
    employmentType: job.employment_type || 'Full-time',
    positions: job.positions || job.available_positions || 1,
    location: job.location || 'Not specified',
    salaryMin: job.salary_min,
    salaryMax: job.salary_max,
    category: job.category_name || job.job_category || 'General',
    description: this.sanitizeField(job.job_description)?.substring(0, 150) + '...',
    postedDate: job.published_date,
    deadline: job.deadline_date
  };
  }
}

module.exports = { JobSeekerAgent, APIError, ValidationError };