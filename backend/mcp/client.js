const { spawn } = require('child_process');
const path = require('path');
const EventEmitter = require('events');

const servers = [
  { name: 'GMAIL', file: path.join(__dirname, 'gmail', 'server.js') },
  { name: 'SQL', file: path.join(__dirname, 'sql', 'server.js') },
  { name: 'WEB', file: path.join(__dirname, 'website', 'server.js') },
];

const procs = {};
const clients = {};
const emitter = new EventEmitter();
let sdkAvailable = false;
let ClientClass = null;
let StdioClientTransport = null;

async function initSdk() {
  try {
    const modClient = await import('@modelcontextprotocol/sdk/client/index.js');
    const modStdio = await import('@modelcontextprotocol/sdk/client/stdio.js');
    ClientClass = modClient.Client;
    StdioClientTransport = modStdio.StdioClientTransport;
    sdkAvailable = true;
  } catch (err) {
    console.warn('MCP SDK client not available; falling back to direct requires for tools:', err.message);
    sdkAvailable = false;
  }
}

async function spawnAndConnect(name, file) {
  return new Promise(async (resolve) => {
    const proc = spawn('node', [file], { stdio: ['pipe', 'pipe', 'pipe'] });
    procs[name] = proc;

    proc.stdout.on('data', (d) => console.log(`[MCP ${name} STDOUT] ${d.toString().trim()}`));
    proc.stderr.on('data', (d) => console.error(`[MCP ${name} STDERR] ${d.toString().trim()}`));
    proc.on('exit', (code) => console.log(`[MCP ${name}] exited ${code}`));

    if (sdkAvailable && ClientClass && StdioClientTransport) {
      try {
        // create transport using stdout (from server) and stdin (to server)
        const transport = new StdioClientTransport(proc.stdout, proc.stdin, proc.stderr);
        const client = new ClientClass({ name: `client-${name}` });
        await client.connect(transport);
        clients[name] = client;
        console.log(`[MCP CLIENT] connected to ${name}`);
        resolve(true);
        return;
      } catch (err) {
        console.error(`[MCP CLIENT] failed to connect to ${name} via SDK:`, err.message);
      }
    }

    // fallback: no SDK or failed — resolve anyway (we'll use direct require fallback later)
    resolve(false);
  });
}

async function startAll({ persistent = true } = {}) {
  await initSdk();

  // Spawn persistent processes
  for (const s of servers) {
    await spawnAndConnect(s.name, s.file);
  }

  // If ephemeral behavior required it can be implemented per-call
  emitter.emit('ready');
}

async function callTool(serverName, toolName, args = {}) {
  // If SDK client is connected for this server, use it
  const client = clients[serverName];
  if (client && typeof client.callTool === 'function') {
    try {
      return await client.callTool({ name: toolName, arguments: args });
    } catch (err) {
      console.error(`[MCP CLIENT] callTool error ${serverName}:${toolName}`, err.message);
    }
  }

  // Some SDKs expose request method; try generic request
  if (client && typeof client.request === 'function') {
    try {
      return await client.request('callTool', { name: toolName, arguments: args });
    } catch (err) {
      console.error(`[MCP CLIENT] request error ${serverName}:${toolName}`, err.message);
    }
  }

  // Final fallback: require the tools.js implementation directly (synchronous module fallback)
  try {
    const toolsPath = path.join(__dirname, serverName.toLowerCase(), 'tools.js');
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const tools = require(toolsPath);
    if (typeof tools[toolName] === 'function') {
      return await tools[toolName](args || {});
    }

    // try some common mapping names
    const map = {
      listEmails: 'listEmails',
      summarizeEmails: 'summarizeEmails',
      draftEmail: 'draftEmail',
      draftAndSendEmail: 'draftAndSendEmail',
      queryRaw: 'queryRaw',
      findMany: 'findMany',
      notifyAdminPayments: 'notifyAdminPayments',
      fetchContent: 'fetchContent',
      koziContext: 'koziContext',
      answerWithWebsite: 'answerWithWebsite',
    };
    const fn = tools[toolName] || tools[map[toolName]];
    if (typeof fn === 'function') return await fn(args || {});
  } catch (err) {
    console.warn(`[MCP CLIENT] fallback require failed for ${serverName}:${toolName}:`, err.message);
  }

  throw new Error(`Tool ${toolName} on server ${serverName} not available`);
}

function onReady(cb) {
  emitter.on('ready', cb);
}

function stopAll() {
  for (const k of Object.keys(procs)) {
    try { procs[k].kill(); } catch (e) {}
  }
}

module.exports = { startAll, callTool, onReady, stopAll, clients, procs };
