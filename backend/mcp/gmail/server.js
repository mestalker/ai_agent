import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { google } from "googleapis";
import dotenv from "dotenv";
import OpenAI from "openai";

dotenv.config();

// Initialize OpenAI for summarization and drafting
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Initialize Gmail server
const server = new Server(
  { name: "kozi-gmail-server", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

// Gmail client helper
function getGmailClient() {
  const oAuth2Client = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
    process.env.GMAIL_REDIRECT_URI
  );
  oAuth2Client.setCredentials({
    access_token: process.env.GMAIL_ACCESS_TOKEN,
    refresh_token: process.env.GMAIL_REFRESH_TOKEN
  });
  return google.gmail({ version: "v1", auth: oAuth2Client });
}

// ==========================
// Define MCP Tools
// ==========================
const tools = [
  {
    name: "listEmails",
    description: "Retrieve up to 10 emails according to given conditions",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number", description: "Look back N days", default: 1 },
        isUnread: { type: "boolean" },
        from: { type: "string" },
        subject: { type: "string" }
      }
    }
  },
  {
    name: "summarizeEmails",
    description: "Summarize given emails",
    inputSchema: { type: "object", properties: { messages: { type: "array" } }, required: ["messages"] }
  },
  {
    name: "draftEmail",
    description: "Draft a professional email using OpenAI",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email" },
        subject: { type: "string", description: "Email subject" },
        contextText: { type: "string", description: "Context for drafting" },
        instructions: { type: "string", description: "Additional instructions" }
      },
      required: ["to", "subject", "contextText"]
    }
  },
  {
    name: "draftAndSendEmail",
    description: "Draft an email and send it via Gmail",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email" },
        subject: { type: "string", description: "Email subject" },
        contextText: { type: "string", description: "Context for drafting" },
        instructions: { type: "string", description: "Additional instructions" }
      },
      required: ["to", "subject", "contextText"]
    }
  }
];

// ==========================
// List Tools Handler
// ==========================
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

// ==========================
// Call Tools Handler
// ==========================
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    const gmail = getGmailClient();

    // ------------------------------
    // 1. List emails with filters
    // ------------------------------
    if (name === "listEmails") {
      let query = `after:${new Date(Date.now() - (args.days || 1) * 24 * 60 * 60 * 1000)
        .toISOString().split("T")[0]}`;

      if (args.isUnread) query += " is:unread";
      if (args.from) query += ` from:${args.from}`;
      if (args.subject) query += ` subject:${args.subject}`;

      const res = await gmail.users.messages.list({
        userId: "me",
        q: query,
        maxResults: 10
      });

      const messages = res.data.messages || [];
      // Fetch detailed message content
      const detailed = await Promise.all(
        messages.map(async (m) => {
          const msgRes = await gmail.users.messages.get({ userId: "me", id: m.id });
          return {
            id: m.id,
            threadId: m.threadId,
            snippet: msgRes.data.snippet,
            subject: msgRes.data.payload.headers.find(h => h.name === "Subject")?.value,
            from: msgRes.data.payload.headers.find(h => h.name === "From")?.value,
            date: msgRes.data.payload.headers.find(h => h.name === "Date")?.value
          };
        })
      );

      return { content: [{ type: "text", text: detailed }] };
    }

    // ------------------------------
    // 2. Summarize emails
    // ------------------------------
    if (name === "summarizeEmails") {
      const messages = args.messages || [];
      if (messages.length === 0) return { content: [{ type: "text", text: "No emails to summarize." }] };

      const combinedText = messages.map((m, i) => `Email ${i + 1}: ${m.snippet || m.subject || JSON.stringify(m)}`).join("\n");

      const prompt = `
Summarize the following emails concisely and professionally with actionable points:

${combinedText}
`;

      const completion = await openai.chat.completions.create({
        model: "gpt-4.1-mini",
        messages: [{ role: "user", content: prompt }]
      });

      return { content: [{ type: "text", text: completion.choices[0].message.content }] };
    }

    // ------------------------------
    // 3. Draft email
    // ------------------------------
    if (name === "draftEmail") {
      const { to, subject, contextText, instructions } = args;
      const prompt = `
Draft a professional email to: ${to}
Subject: ${subject}
Context: ${contextText}
Instructions: ${instructions || ""}
`;
      const completion = await openai.chat.completions.create({
        model: "gpt-4.1-mini",
        messages: [{ role: "user", content: prompt }]
      });

      return { content: [{ type: "text", text: completion.choices[0].message.content }] };
    }

    // ------------------------------
    // 4. Draft and send email
    // ------------------------------
    if (name === "draftAndSendEmail") {
      const { to, subject, contextText, instructions } = args;
      const prompt = `
Draft a professional email to: ${to}
Subject: ${subject}
Context: ${contextText}
Instructions: ${instructions || ""}
`;
      const completion = await openai.chat.completions.create({
        model: "gpt-4.1-mini",
        messages: [{ role: "user", content: prompt }]
      });

      const draft = completion.choices[0].message.content;
      const encodedMessage = Buffer.from(
        `To: ${to}\r\nSubject: ${subject}\r\n\r\n${draft}`
      ).toString("base64");

      await gmail.users.messages.send({
        userId: "me",
        requestBody: { raw: encodedMessage }
      });

      return { content: [{ type: "text", text: "Email drafted and sent successfully" }] };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error) {
    return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
  }
});

// ==========================
// Start MCP server
// ==========================
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("✅ Gmail MCP server running on stdio with summarization and drafting");
