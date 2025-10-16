const dotenv = require("dotenv");
dotenv.config();

const util = require("util");
const { google } = require("googleapis");
const { OAuth2Client } = require("google-auth-library");
const { initializeAgentExecutorWithOptions } = require("langchain/agents");
const { ChatOpenAI } = require("@langchain/openai");
const {
  GmailCreateDraft,
  GmailGetMessage,
  GmailSearch,
  GmailSendMessage,
} = require("@langchain/community/tools/gmail");
const { DataSource } = require("typeorm");

class GmailAgentService {
  constructor() {
    this.executor = null;
    this.dataSource = null;
    this.accessToken = null;
    this.tokenExpiry = null;
    this.llm = null;
  }

  log(level, msg, obj) {
    const time = new Date().toISOString();
    if (obj === undefined) {
      console.log(`[GMAIL] [${time}] [${level}] ${msg}`);
    } else {
      console.log(
        `[GMAIL] [${time}] [${level}] ${msg}\n${util.inspect(obj, {
          depth: 3,
          colors: false,
          maxArrayLength: 50,
        })}`
      );
    }
  }

  safeErr(err) {
    if (!err) return 'Unknown error';
    if (err instanceof Error) return err.message;
    if (typeof err === "string") return err;
    return err.message || err.toString?.() || 'An error occurred';
  }

  // ============ LLM Initialization ============
  getLLM() {
    if (!this.llm) {
      this.llm = new ChatOpenAI({
        modelName: process.env.OPENAI_CHAT_MODEL || "gpt-4o",
        temperature: 0.3,
        openAIApiKey: process.env.OPENAI_API_KEY,
        maxTokens: 800,
      });
    }
    return this.llm;
  }

  // ============ ENHANCED LLM Intent Detection ============
  async detectIntent(userInput) {
    try {
      const llm = this.getLLM();
      const prompt = `You are an expert email assistant. Analyze this user request and extract structured information:

User Request: "${userInput}"

Analyze and return JSON with these fields:
{
  "action": "send_email" | "draft_email" | "search_emails" | "read_email" | "bulk_email" | "reply_email" | "list_emails",
  "recipient": "email address or 'all_employers' or null",
  "emailContext": "what the email should be about",
  "searchCriteria": {
    "query": "search keywords or null",
    "category": "primary" | "social" | "promotions" | "updates" | "forums" | "all",
    "timeframe": "today" | "this_week" | "this_month" | "this_year" | "last_year" | "all_time",
    "isUnread": boolean,
    "from": "specific sender email or null",
    "hasAttachment": boolean or null,
    "labels": ["label1", "label2"] or null
  },
  "isPaymentReminder": boolean,
  "tone": "professional" | "friendly" | "formal" | "urgent",
  "count": number (default 10, max 50),
  "sortBy": "date" | "relevance" | "sender"
}

Important:
- Default category is "primary" for inbox searches
- Default timeframe is "this_month" unless specified
- If user says "latest" or "recent", use "this_week" or "today"
- If no timeframe specified but clear context (e.g., "last year"), use appropriate timeframe
- Extract sender email if mentioned
- Detect if user wants unread emails

Return ONLY valid JSON, no explanation.`;

      const response = await llm.invoke(prompt);
      const content = response.content || response.text || "";
      
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const intent = JSON.parse(jsonMatch[0]);
        this.log("DEBUG", "Detected intent", intent);
        return intent;
      }
      
      return null;
    } catch (error) {
      this.log("ERROR", "Intent detection failed", { err: this.safeErr(error) });
      return null;
    }
  }

  // ============ LLM Email Generation ============
  async generateEmail(context, tone = "professional", additionalContext = {}) {
    try {
      const llm = this.getLLM();
      const prompt = `Generate a professional email based on the following:

Context: ${context}
Tone: ${tone}
${additionalContext.replyTo ? `Replying to: ${additionalContext.replyTo}` : ''}
${additionalContext.recipient ? `Recipient: ${additionalContext.recipient}` : ''}

Requirements:
- Subject line (max 60 chars, compelling and clear)
- Well-structured body with proper paragraphs
- Appropriate greeting based on context
- Clear and concise message
- Professional closing
- Sign off as "${additionalContext.signoff || 'Naome'}"

Return ONLY JSON:
{
  "subject": "subject line",
  "body": "email body with proper formatting and line breaks"
}`;

      const response = await llm.invoke(prompt);
      const content = response.content || response.text || "";
      
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const result = JSON.parse(jsonMatch[0]);
        return result;
      }

      return {
        subject: "Important Message",
        body: `Dear Recipient,\n\n${context}\n\nBest regards,\n${additionalContext.signoff || 'Kozi Team'}`
      };
    } catch (error) {
      this.log("ERROR", "Email generation failed", { err: this.safeErr(error) });
      return {
        subject: "Important Message",
        body: `Dear Recipient,\n\n${context}\n\nBest regards,\n${additionalContext.signoff || 'Kozi Team'}`
      };
    }
  }

  // ============ LLM Email Summary ============
  async generateEmailSummary(emailBody, subject = "", from = "") {
    try {
      const llm = this.getLLM();
      const prompt = `Summarize this email in 8-15 words, capturing the key point:

From: ${from}
Subject: ${subject}
Body: ${emailBody.substring(0, 1500)}

Return only a concise, informative summary.`;

      const response = await llm.invoke(prompt);
      const summary = (response.content || response.text || "").trim();
      
      const words = summary.split(/\s+/);
      if (words.length > 15) {
        return words.slice(0, 15).join(" ") + "...";
      }
      return summary;
    } catch (error) {
      this.log("ERROR", "Summary generation failed", { err: this.safeErr(error) });
      return subject || emailBody.split(/\s+/).slice(0, 10).join(" ") + "...";
    }
  }

  // ============ Database Initialization ============
  async initDatabase() {
    if (this.dataSource) return this.dataSource;

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is required");

    this.dataSource = new DataSource({
      type: "mysql",
      url: databaseUrl,
      synchronize: false,
      logging: false,
    });

    await this.dataSource.initialize();
    return this.dataSource;
  }

  // ============ Fetch Employer Emails ============
  async fetchEmployerEmails() {
    try {
      const ds = await this.initDatabase();

      const results = await ds.query(`
        SELECT user.email 
        FROM employer 
        JOIN user ON employer.userId = user.id 
        WHERE user.email IS NOT NULL AND user.email != ''
      `);

      const emails = results.map((row) => row.email).filter(Boolean);
      this.log("INFO", `Fetched ${emails.length} employer emails`);
      return emails;
    } catch (error) {
      this.log("ERROR", "Failed to fetch employer emails", {
        err: this.safeErr(error),
      });
      throw new Error("Could not fetch employer emails from database.");
    }
  }

  // ============ Gmail OAuth2 ============
  async getOAuth2Client() {
    try {
      const { 
        GMAIL_CLIENT_ID, 
        GMAIL_CLIENT_SECRET, 
        GMAIL_REDIRECT_URI, 
        GMAIL_ACCESS_TOKEN, 
        GMAIL_REFRESH_TOKEN 
      } = process.env;

      if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET) {
        throw new Error("Gmail OAuth2 credentials are not configured");
      }

      const oAuth2Client = new google.auth.OAuth2(
        GMAIL_CLIENT_ID, 
        GMAIL_CLIENT_SECRET, 
        GMAIL_REDIRECT_URI
      );

      oAuth2Client.setCredentials({
        access_token: GMAIL_ACCESS_TOKEN,
        refresh_token: GMAIL_REFRESH_TOKEN,
        scope: "https://mail.google.com/",
      });

      return oAuth2Client;
    } catch (error) {
      this.log("ERROR", "OAuth2 client creation failed", { err: this.safeErr(error) });
      throw new Error("Gmail authentication failed.");
    }
  }

  // ============ Access Token (cached) ============
  async getAccessToken() {
    try {
      if (this.accessToken && this.tokenExpiry && Date.now() < this.tokenExpiry) {
        return this.accessToken;
      }

      const client = await this.getOAuth2Client();
      const tokenResponse = await client.getAccessToken();

      if (!tokenResponse.token) {
        throw new Error("Failed to obtain access token");
      }

      this.accessToken = tokenResponse.token;
      this.tokenExpiry = Date.now() + 55 * 60 * 1000;

      this.log("DEBUG", "Access token refreshed");

      return this.accessToken;
    } catch (error) {
      this.log("ERROR", "Token refresh failed", { err: this.safeErr(error) });
      throw new Error("Gmail authentication failed.");
    }
  }

  // ============ BUILD GMAIL QUERY ============
  buildGmailQuery(searchCriteria) {
    const parts = [];
    
    // Category/Label
    if (searchCriteria.category && searchCriteria.category !== 'all') {
      parts.push(`category:${searchCriteria.category}`);
    }
    
    // Timeframe
    if (searchCriteria.timeframe && searchCriteria.timeframe !== 'all_time') {
      const now = new Date();
      let afterDate;
      
      switch (searchCriteria.timeframe) {
        case 'today':
          afterDate = new Date(now.setHours(0, 0, 0, 0));
          break;
        case 'this_week':
          afterDate = new Date(now.setDate(now.getDate() - 7));
          break;
        case 'this_month':
          afterDate = new Date(now.setMonth(now.getMonth() - 1));
          break;
        case 'this_year':
          afterDate = new Date(now.setFullYear(now.getFullYear() - 1));
          break;
        case 'last_year':
          const yearStart = new Date(now.getFullYear() - 1, 0, 1);
          const yearEnd = new Date(now.getFullYear() - 1, 11, 31);
          parts.push(`after:${this.formatDateForGmail(yearStart)}`);
          parts.push(`before:${this.formatDateForGmail(yearEnd)}`);
          break;
      }
      
      if (afterDate && searchCriteria.timeframe !== 'last_year') {
        parts.push(`after:${this.formatDateForGmail(afterDate)}`);
      }
    }
    
    // Unread
    if (searchCriteria.isUnread) {
      parts.push('is:unread');
    }
    
    // From
    if (searchCriteria.from) {
      parts.push(`from:${searchCriteria.from}`);
    }
    
    // Attachment
    if (searchCriteria.hasAttachment) {
      parts.push('has:attachment');
    }
    
    // Labels
    if (searchCriteria.labels && searchCriteria.labels.length > 0) {
      searchCriteria.labels.forEach(label => {
        parts.push(`label:${label}`);
      });
    }
    
    // Search query
    if (searchCriteria.query) {
      parts.push(searchCriteria.query);
    }
    
    const query = parts.join(' ');
    this.log("DEBUG", "Built Gmail query", { query, criteria: searchCriteria });
    return query;
  }

  formatDateForGmail(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}/${month}/${day}`;
  }

  // ============ Send Bulk Email ============
  async sendBulkEmail(toEmails, subject, body) {
    try {
      const oAuth2Client = await this.getOAuth2Client();
      const gmail = google.gmail({ version: "v1", auth: oAuth2Client });

      const results = { success: [], failed: [] };

      for (const email of toEmails) {
        try {
          const message = [
            `To: ${email}`,
            "Content-Type: text/html; charset=utf-8",
            "MIME-Version: 1.0",
            `Subject: ${subject}`,
            "",
            body,
          ].join("\n");

          const encodedMessage = Buffer.from(message)
            .toString("base64")
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");

          await gmail.users.messages.send({
            userId: "me",
            requestBody: { raw: encodedMessage },
          });

          results.success.push(email);
          this.log("INFO", `Email sent to: ${email}`);
        } catch (error) {
          results.failed.push({ email, error: this.safeErr(error) });
          this.log("ERROR", `Failed to send to ${email}`, {
            err: this.safeErr(error),
          });
        }
      }

      return results;
    } catch (error) {
      this.log("ERROR", "Bulk email failed", { err: this.safeErr(error) });
      throw new Error(`Failed to send bulk emails: ${this.safeErr(error)}`);
    }
  }

  // ============ Direct Email Send ============
  async sendDirectEmail(to, subject, body) {
    try {
      const client = await this.getOAuth2Client();
      const gmail = google.gmail({ version: "v1", auth: client });

      const message = [
        `To: ${to}`,
        "Content-Type: text/plain; charset=utf-8",
        "MIME-Version: 1.0",
        `Subject: ${subject}`,
        "",
        body,
      ].join("\n");

      const encoded = Buffer.from(message)
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

      const res = await gmail.users.messages.send({
        userId: "me",
        requestBody: { raw: encoded },
      });

      this.log("INFO", `Email sent to ${to}`, { id: res.data.id });
      return `✅ Email sent successfully to **${to}**\n\n**Subject:** ${subject}`;
    } catch (err) {
      this.log("ERROR", `Send failed to ${to}`, { err: this.safeErr(err) });
      throw new Error(`Failed to send email to ${to}: ${this.safeErr(err)}`);
    }
  }

  // ============ Gmail Search ============
  async searchEmails(searchCriteria, maxResults = 10) {
    try {
      const client = await this.getOAuth2Client();
      const gmail = google.gmail({ version: 'v1', auth: client });
      
      const query = this.buildGmailQuery(searchCriteria);
      
      const res = await gmail.users.messages.list({ 
        userId: 'me', 
        q: query || 'in:inbox', 
        maxResults: Math.min(maxResults, 50)
      });
      
      this.log("INFO", `Found ${res.data.messages?.length || 0} emails`, { query });
      return res.data.messages || [];
    } catch (err) {
      this.log('ERROR', 'Email search failed', { err: this.safeErr(err) });
      throw new Error(`Failed to search emails: ${this.safeErr(err)}`);
    }
  }

  // ============ Get Email Message ============
  async getMessage(id) {
    try {
      const client = await this.getOAuth2Client();
      const gmail = google.gmail({ version: 'v1', auth: client });
      const res = await gmail.users.messages.get({ 
        userId: 'me', 
        id, 
        format: 'full' 
      });

      const headers = {};
      (res.data.payload?.headers || []).forEach((h) => {
        headers[h.name.toLowerCase()] = h.value;
      });

      const snippet = res.data.snippet || '';
      
      let bodyText = '';
      const extractBody = (payload) => {
        if (payload.body?.data) {
          bodyText += Buffer.from(payload.body.data, 'base64').toString('utf-8');
        }
        if (payload.parts) {
          payload.parts.forEach(part => {
            if (part.mimeType === 'text/plain' || part.mimeType === 'text/html') {
              extractBody(part);
            }
          });
        }
      };
      extractBody(res.data.payload);

      // Clean HTML if present
      bodyText = bodyText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

      return { 
        id: res.data.id, 
        headers, 
        snippet, 
        bodyText: bodyText || snippet,
        internalDate: res.data.internalDate,
        raw: res.data 
      };
    } catch (err) {
      this.log('ERROR', 'getMessage failed', { err: this.safeErr(err) });
      throw new Error(`Failed to retrieve email: ${this.safeErr(err)}`);
    }
  }

  // ============ Format Email List with LLM ============
  async formatEmailList(emails, searchContext = '') {
    if (!emails || emails.length === 0) {
      return '📭 No emails found matching your criteria.\n\n**Suggestions:**\n- Try adjusting your search timeframe\n- Check different categories (Primary, Social, Updates)\n- Look for unread messages';
    }
    
    try {
      const llm = this.getLLM();
      
      const emailSummaries = emails.map((email, index) => 
        `${index + 1}. From: ${email.from}\n   Subject: ${email.subject}\n   Date: ${email.date}\n   Summary: ${email.summary}`
      ).join('\n\n');

      const prompt = `Format these email search results in a clear, professional way:

Search Context: ${searchContext || 'General inbox search'}
Number of Results: ${emails.length}

Emails:
${emailSummaries}

Create a response that:
1. Starts with a friendly header showing the count
2. Lists each email with emoji indicators (📧 for regular, ⭐ for important, 📎 for attachments)
3. Shows: sender, subject, date, and brief summary
4. Ends with helpful next step suggestions

Be concise but informative. Use markdown formatting.`;

      const response = await llm.invoke(prompt);
      return response.content || response.text || this.formatEmailListFallback(emails);
      
    } catch (error) {
      this.log("ERROR", "LLM email formatting failed", { err: this.safeErr(error) });
      return this.formatEmailListFallback(emails);
    }
  }

  formatEmailListFallback(emails) {
    let formatted = `📧 **Found ${emails.length} email(s)**\n\n`;
    
    emails.forEach((email, index) => {
      formatted += `**${index + 1}. From:** ${email.from}\n`;
      formatted += `**Subject:** ${email.subject}\n`;
      formatted += `**Date:** ${email.date}\n`;
      formatted += `**Summary:** ${email.summary}\n\n`;
    });
    
    formatted += '**Next Steps:**\n';
    formatted += '- Reply to a specific email\n';
    formatted += '- Search with different criteria\n';
    formatted += '- Mark emails as read/unread';
    
    return formatted.trim();
  }

  // ============ Initialize LangChain Agent ============
  async init() {
    try {
      if (this.executor) return this.executor;

      const model = new ChatOpenAI({
        modelName: process.env.OPENAI_CHAT_MODEL || "gpt-4o",
        temperature: 0,
        openAIApiKey: process.env.OPENAI_API_KEY,
        streaming: false,
        maxTokens: 1024,
      });

      const accessToken = await this.getAccessToken();

      const gmailCredentials = {
        access_token: accessToken,
        client_id: process.env.GMAIL_CLIENT_ID,
        client_secret: process.env.GMAIL_CLIENT_SECRET,
        refresh_token: process.env.GMAIL_REFRESH_TOKEN,
        client_email: process.env.GMAIL_CLIENT_EMAIL || "me@gmail.com",
      };

      this.log("DEBUG", "Initializing Gmail tools");

      const tools = [
        new GmailSendMessage({
          name: "gmail_send_message",
          description: "Send an email message immediately.",
          credentials: gmailCredentials,
        }),
        new GmailCreateDraft({
          name: "gmail_create_draft",
          description: "Create a draft email.",
          credentials: gmailCredentials,
        }),
        new GmailSearch({
          name: "gmail_search",
          description: "Search for emails by query.",
          credentials: gmailCredentials,
        }),
        new GmailGetMessage({
          name: "gmail_get_message",
          description: "Get an email by ID.",
          credentials: gmailCredentials,
        }),
      ];

      this.executor = await initializeAgentExecutorWithOptions(tools, model, {
        agentType: "structured-chat-zero-shot-react-description",
        verbose: true,
        maxIterations: 3,
        earlyStoppingMethod: "generate",
      });

      this.log("INFO", "Gmail agent initialized successfully");
      return this.executor;
    } catch (error) {
      this.log("ERROR", "Agent initialization failed", { err: this.safeErr(error) });
      throw new Error("Failed to initialize Gmail service.");
    }
  }

  // ============ Main Invoke Method ============
  async invoke(input) {
    try {
      this.log("INFO", "Processing request", { input: input.substring(0, 100) });

      const intent = await this.detectIntent(input);
      this.log("DEBUG", "Detected intent", { intent });

      if (intent) {
        // Bulk email to all employers
        if (intent.action === "bulk_email" || intent.recipient === "all_employers") {
          const emailContent = await this.generateEmail(
            intent.emailContext || input,
            intent.tone || "professional"
          );
          
          const emails = await this.fetchEmployerEmails();
          if (!emails.length) {
            return { 
              success: false, 
              output: "❌ No employer emails found in the database." 
            };
          }
          
          const results = await this.sendBulkEmail(emails, emailContent.subject, emailContent.body);
          
          let response = `✅ **Bulk Email Campaign Completed**\n\n`;
          response += `**Subject:** ${emailContent.subject}\n`;
          response += `**Successfully sent:** ${results.success.length} emails\n`;
          if (results.failed.length > 0) {
            response += `**Failed:** ${results.failed.length} emails\n`;
          }
          
          return { success: true, output: response };
        }

        // Single email send or draft
        if (intent.action === "send_email" || intent.action === "draft_email") {
          const emailMatch = input.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/) || 
                            (intent.recipient && intent.recipient.includes("@") ? [intent.recipient] : null);
          
          if (emailMatch) {
            const to = emailMatch[0];
            const emailContent = await this.generateEmail(
              intent.emailContext || input,
              intent.tone || "professional",
              { recipient: to }
            );
            
            if (intent.action === "send_email") {
              const result = await this.sendDirectEmail(to, emailContent.subject, emailContent.body);
              return { success: true, output: result };
            } else {
              const exec = await this.init();
              const res = await exec.invoke({ 
                input: `Create draft to ${to} with subject "${emailContent.subject}" and body: ${emailContent.body}` 
              });
              return { 
                success: true, 
                output: `✅ Draft created to ${to}\n**Subject:** ${emailContent.subject}` 
              };
            }
          } else {
            return {
              success: false,
              output: "❌ Please provide a valid email address."
            };
          }
        }

        // Search/Read emails with enhanced criteria
        if (intent.action === "search_emails" || intent.action === "read_email" || intent.action === "list_emails") {
          const maxResults = intent.count || 10;
          const searchCriteria = intent.searchCriteria || {
            category: 'primary',
            timeframe: 'this_month',
            isUnread: false
          };

          const messages = await this.searchEmails(searchCriteria, maxResults);
          
          if (!messages || messages.length === 0) {
            return { 
              success: true, 
              output: '📭 No emails found matching your criteria.\n\n**Try:**\n- Different timeframe\n- Different category\n- Broader search terms' 
            };
          }

          const full = await Promise.all(messages.map(async (m) => {
            const msg = await this.getMessage(m.id);
            const date = new Date(parseInt(msg.internalDate));
            const summary = await this.generateEmailSummary(
              msg.bodyText || msg.snippet,
              msg.headers['subject'] || '',
              msg.headers['from'] || ''
            );
            
            return { 
              from: msg.headers['from'] || 'Unknown',
              subject: msg.headers['subject'] || '(no subject)',
              date: date.toLocaleDateString('en-US', { 
                month: 'short', 
                day: 'numeric', 
                year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined 
              }),
              summary: summary
            };
          }));

          const formattedOutput = await this.formatEmailList(full, input);
          return { success: true, output: formattedOutput };
        }
      }

      // Fallback: Use LangChain agent
      const exec = await this.init();
      const res = await exec.invoke({ input });
      return { success: true, output: res.output || res };
      
    } catch (err) {
      this.log("ERROR", "Processing failed", { err: this.safeErr(err) });
      
      let friendlyMessage = "❌ I encountered an issue:\n\n";
      
      if (err.message.includes("authentication") || err.message.includes("credentials")) {
        friendlyMessage += "**Issue:** Gmail authentication failed\n";
      } else if (err.message.includes("database")) {
        friendlyMessage += "**Issue:** Database connection failed\n";
      } else if (err.message.includes("quota") || err.message.includes("rate limit")) {
        friendlyMessage += "**Issue:** Gmail API rate limit reached\n";
      } else {
        friendlyMessage += `**Error:** ${this.safeErr(err)}\n`;
      }
      
      return { success: false, output: friendlyMessage };
    }
  }
}

module.exports = { GmailAgentService };