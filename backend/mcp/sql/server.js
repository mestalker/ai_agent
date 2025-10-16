import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";

dotenv.config();
const prisma = new PrismaClient();

// Initialize SQL MCP Server
const server = new Server(
  { name: "kozi-sql-server", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

// ==========================
// Define Tools
// ==========================
const tools = [
  {
    name: "queryRaw",
    description: "Run raw SQL query via Prisma",
    inputSchema: {
      type: "object",
      properties: { sql: { type: "string" } },
      required: ["sql"]
    }
  },
  {
    name: "findMany",
    description: "Fetch records from a Prisma model",
    inputSchema: {
      type: "object",
      properties: {
        model: { type: "string" },
        where: { type: "object" }
      },
      required: ["model"]
    }
  },
  {
    name: "notifyAdminPayments",
    description: "Notify admins of payments that are due or overdue",
    inputSchema: { type: "object", properties: {} }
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
    if (name === "queryRaw") {
      const result = await prisma.$queryRawUnsafe(args.sql);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }

    if (name === "findMany") {
      const { model, where } = args;
      if (!prisma[model]) throw new Error(`Model '${model}' not found`);
      const result = await prisma[model].findMany({ where });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }

    // -------------------------
    // Notify Admin Payments
    // -------------------------
    if (name === "notifyAdminPayments") {
      const today = new Date();
      const twoDaysLater = new Date();
      twoDaysLater.setDate(today.getDate() + 2);

      // Fetch payments due or overdue
      const payments = await prisma.payment.findMany({
        where: {
          OR: [
            { dueDate: { lt: today } }, // overdue
            { dueDate: { gte: today, lte: twoDaysLater } } // due in 2 days
          ]
        },
        include: { user: true } // include user details if needed
      });

      if (payments.length === 0) {
        return { content: [{ type: "text", text: "No upcoming or overdue payments." }] };
      }

      // Format notifications
      const notifications = payments.map(p => {
        const due = new Date(p.dueDate);
        const isOverdue = due < today;
        return {
          message: `${isOverdue ? "⚠️ OVERDUE" : "🟡 Upcoming"}: Payment of ${p.amount} for ${p.user.firstName} ${p.user.lastName} (Due: ${due.toDateString()})`
        };
      });

      // Optionally: send emails via Gmail MCP
      // (You can call Gmail MCP server from your chatbot or directly using MCP client)

      return { content: [{ type: "text", text: notifications.map(n => n.message).join("\n") }] };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error) {
    return { content: [{ type: "text", text: `Error: ${error.message}` }], isError: true };
  }
});

// ==========================
// Start Server
// ==========================
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("✅ SQL MCP server running on stdio with admin payment notifications");
