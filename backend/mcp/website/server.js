import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import fetch from "node-fetch";
import dotenv from "dotenv";

dotenv.config();

const server = new Server(
  {
    name: "kozi-website-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Define tools
const tools = [
  {
    name: "fetchContent",
    description: "Fetch website content as text (HTML or JSON)",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "URL to fetch content from"
        }
      },
      required: ["url"]
    }
  }
];

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: tools,
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "fetchContent") {
      const res = await fetch(args.url);
      const text = await res.text();
      return {
        content: [
          {
            type: "text",
            text: `Content from ${args.url}:\n\n${text.substring(0, 1000)}${text.length > 1000 ? '...' : ''}`
          }
        ]
      };
    } else {
      throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [
        {
          type: "text",
          text: `Error: ${error.message}`
        }
      ],
      isError: true
    };
  }
});

// Start server with stdio transport
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("Web MCP server running on stdio");