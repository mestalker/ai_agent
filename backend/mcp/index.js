import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const servers = [
  { name: "SQL", file: "./sql/server.js" },
  { name: "GMAIL", file: "./gmail/server.js" },
  { name: "WEB", file: "./website/server.js" },
];

console.log('🎯 Starting all MCP servers...\n');

for (const { name, file } of servers) {
  const fullPath = path.join(__dirname, file);
  console.log(`🚀 Launching MCP ${name} server...`);
  
  const proc = spawn("node", [fullPath], { 
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: __dirname
  });

  // Handle stdout (normal output)
  proc.stdout.on('data', (data) => {
    console.log(`[${name}] ${data.toString().trim()}`);
  });

  // Handle stderr (MCP servers typically log to stderr)
  proc.stderr.on('data', (data) => {
    const message = data.toString().trim();
    // Check if this is actually an error or just normal MCP server logging
    if (message.includes('server running on stdio') || 
        message.includes('MCP server running')) {
      console.log(`✅ [${name}] ${message}`);
    } else if (message.toLowerCase().includes('error')) {
      console.error(`❌ [${name} ERROR] ${message}`);
    } else {
      console.log(`[${name}] ${message}`);
    }
  });

  proc.on('close', (code) => {
    if (code === 0) {
      console.log(`✅ [${name}] Process exited normally`);
    } else {
      console.log(`⚠️ [${name}] Process exited with code ${code}`);
    }
  });

  proc.on('error', (error) => {
    console.error(`❌ [${name} SPAWN ERROR] ${error.message}`);
  });
}

console.log('\n🎉 All MCP servers started! They are now listening for MCP client connections.');
console.log('💡 These servers communicate via stdio and are ready to accept MCP protocol messages.');