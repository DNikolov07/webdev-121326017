const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const { createPool } = require('../src/db');
const { createGroups } = require('../src/data/groups');
const { createTokens } = require('../src/data/tokens');
const { createSessions } = require('../src/data/sessions');
const { projectTools, createHandler } = require('./tools');

// The data layer the project tools need, built on their first call and not at start-up,
// so initialize, tools/list and the lecture tools work with no database at all.
// createPool throws without DATABASE_URL; the tool reports that as a readable error.
let pool;
let deps;
function getDeps() {
  if (!deps) {
    pool = createPool();
    pool.on('error', (err) => console.error('database: ' + err.message)); // an idle connection dropped: log, don't crash
    deps = { groups: createGroups(pool), tokens: createTokens(pool), sessions: createSessions(pool) };
  }
  return deps;
}

// The project tools act as the owner of MCP_TOKEN.
const callProjectTool = createHandler({ token: process.env.MCP_TOKEN, getDeps });

// The lectures, read once when the server starts.
const lectures = JSON.parse(fs.readFileSync(path.join(__dirname, 'lectures.json'), 'utf8'));

// A tool result: one text part, and whether the tool failed.
function textResult(id, text, isError) {
  return { jsonrpc: '2.0', id: id, result: { content: [{ type: 'text', text: text }], isError: isError } };
}

// The tools this server offers. The description is what the model reads to choose.
const tools = [
  {
    name: 'find_lecture',
    description: 'Retrieves the title and specific topics for a single course lecture by its number (1 to 10). Use this when the user asks what a specific lecture covers, rather than for a broad overview of the whole course.',
    inputSchema: {
      type: 'object',
      properties: { number: { type: 'integer', description: 'Lecture number, 1 to 10' } },
      required: ['number'],
    },
  },
  {
    name: 'search_lectures',
    description: 'Search for lectures containing a specific keyword or topic in their title or description. Use this when the user is looking for lectures related to a specific subject.',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: 'Keyword to search for in lecture titles or topics' }
      },
      required: ['keyword'],
    },
  },
  ...projectTools,
];

// Print one reply as one line of JSON on stdout.
function send(reply) {
  process.stdout.write(JSON.stringify(reply) + '\n');
}

// Decide what to answer. Return the reply (or a promise of it, for a project tool), or null to answer nothing.
function handle(msg) {
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'lectures', version: '0.1.0' },
      },
    };
  }
  if (msg.method === 'notifications/initialized') {
    return null; // a notification: it has no id and gets no reply
  }
  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id: msg.id, result: { tools: tools } };
  }
  if (msg.method === 'tools/call') {
    const name = msg.params.name;
    const args = msg.params.arguments || {};
    if (projectTools.some((t) => t.name === name)) {
      return callProjectTool(msg); // open_groups, join_group and my_upcoming_sessions: the token and the service decide
    }
    if (name === 'find_lecture') {
      const lecture = lectures.find((l) => l.number === args.number);
      if (!lecture) {
        // The tool ran and failed: a normal result the model can read, marked isError.
        return textResult(msg.id, 'There is no lecture ' + args.number + '. The course has lectures 1 to 10.', true);
      }
      return textResult(msg.id, 'Lecture ' + lecture.number + ': ' + lecture.title + '. Topics: ' + lecture.topics, false);
    }
    if (name === 'search_lectures') {
      const query = (args.keyword || '').toLowerCase();
      const matches = lectures.filter((l) =>
        l.title.toLowerCase().includes(query) ||
        l.topics.toLowerCase().includes(query)
      );
      if (matches.length === 0) {
        return textResult(msg.id, 'No lectures found matching "' + args.keyword + '".', false);
      }
      const resultText = matches.map((l) => 'Lecture ' + l.number + ': ' + l.title + ' (Topics: ' + l.topics + ')').join('\n');
      return textResult(msg.id, resultText, false);
    }
    // A tool we never offered: the message itself is wrong, so it is a protocol error.
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool: ' + name } };
  }
  if (msg.id !== undefined) {
    // Any other request we do not know.
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unknown method: ' + msg.method } };
  }
  return null;
}

const lines = readline.createInterface({ input: process.stdin });

// Replies still being worked on. stdin can close while a project tool is waiting for the database.
const inFlight = new Set();

lines.on('line', (line) => {
  console.error('got: ' + line);
  const work = Promise.resolve(handle(JSON.parse(line)))
    .then((reply) => { if (reply) send(reply); })
    .catch((err) => console.error('could not answer: ' + err.message))
    .finally(() => inFlight.delete(work));
  inFlight.add(work);
});

// When the client goes away, finish what it already asked for, then close the database
// connections so the process can exit. Ending the pool first would fail those calls.
lines.on('close', async () => {
  await Promise.all(inFlight);
  if (pool) await pool.end().catch(() => {});
});