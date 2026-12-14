// The MCP server as CI runs it: started as its own process, with no database and no MCP_TOKEN.
// initialize, tools/list and the lecture tools must still work; the project tools must refuse, not crash.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freshTestDatabase, testDatabaseUrl } = require('../helpers/db');
const { createToken } = require('../../scripts/create-token');

const SERVER = path.join(__dirname, '..', '..', 'mcp-server', 'server.js');

// Starts the server with the given extra environment, minus anything npm test loaded from .env.
function startServer(extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  for (const name of ['DATABASE_URL', 'TEST_DATABASE_URL', 'MCP_TOKEN']) {
    if (!(name in extraEnv)) delete env[name];
  }
  const child = spawn(process.execPath, [SERVER], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const replies = [];
  const junk = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      try { replies.push(JSON.parse(line)); } catch { junk.push(line); }
    }
  });
  child.stderr.resume(); // the server logs there; keep the pipe drained

  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  async function request(id, method, params) {
    send({ jsonrpc: '2.0', id, method, params });
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      const reply = replies.find((r) => r.id === id);
      if (reply) return reply;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(`no reply to ${method} (id ${id}) within 5s`);
  }
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill();
  });
  return { send, request, stop, replies, junk, child };
}

// Sends every message, closes stdin at once (as a pipe or a client that hangs up does), and collects the replies until the server exits.
function runToEnd(extraEnv, messages) {
  const server = startServer(extraEnv);
  for (const msg of messages) server.send(msg);
  server.child.stdin.end();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { server.child.kill(); reject(new Error('the server did not exit within 10s of stdin closing')); }, 10000);
    server.child.once('exit', () => { clearTimeout(timer); resolve(server); });
  }).then(() => server);
}

const initialize = (server) => server.request(1, 'initialize', {
  protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' },
});

test('AC-22 with no database and no MCP_TOKEN the server still answers initialize, tools/list and find_lecture, and refuses the project tools', async (t) => {
  const server = startServer();
  t.after(server.stop);

  const init = await initialize(server);
  assert.ok(init.result?.serverInfo?.name, 'initialize answered');
  server.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

  const list = await server.request(2, 'tools/list');
  const tools = list.result.tools;
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['find_lecture', 'join_group', 'my_upcoming_sessions', 'open_groups', 'search_lectures']);
  for (const tool of tools) {
    assert.ok(typeof tool.description === 'string' && tool.description.length >= 20, `${tool.name} has a real description`);
    assert.equal(tool.inputSchema?.type, 'object', `${tool.name} has an input schema`);
  }
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  assert.deepEqual(byName.open_groups.inputSchema.required, ['courseCode']);
  assert.deepEqual(byName.join_group.inputSchema.required, ['groupId']);

  const lecture = await server.request(3, 'tools/call', { name: 'find_lecture', arguments: { number: 5 } });
  assert.equal(lecture.result.isError, false);

  for (const [id, name, args] of [[4, 'join_group', { groupId: 1 }], [5, 'open_groups', { courseCode: 'CS201' }], [6, 'my_upcoming_sessions', {}]]) {
    const reply = await server.request(id, 'tools/call', { name, arguments: args });
    assert.equal(reply.error, undefined, `${name}: a tool result, not a protocol error`);
    assert.equal(reply.result.isError, true, name);
    assert.equal(reply.result.content[0].text, 'A valid MCP_TOKEN is required', name);
  }

  assert.equal(server.child.exitCode, null, 'the server is still running');
  assert.deepEqual(server.junk, [], 'nothing but protocol on stdout');
});

test('AC-22 with a token but no database, join_group is refused with a readable message, and the server keeps answering', async (t) => {
  const server = startServer({ MCP_TOKEN: 'some-token-that-cannot-be-checked' });
  t.after(server.stop);

  await initialize(server);
  const reply = await server.request(2, 'tools/call', { name: 'join_group', arguments: { groupId: 1 } });
  assert.equal(reply.error, undefined, 'a tool result, not a protocol error');
  assert.equal(reply.result.isError, true);
  assert.equal(reply.result.content[0].text, 'Could not reach the database right now');
  assert.doesNotMatch(reply.result.content[0].text, /DATABASE_URL|at .*\.js/, 'no internals in the reply');

  const list = await server.request(3, 'tools/list');
  assert.ok(Array.isArray(list.result.tools), 'still answering after the failed call');
  assert.deepEqual(server.junk, [], 'nothing but protocol on stdout');
});

test('AC-20 a join_group sent just before the client closes stdin is still carried out and answered, and then the server exits', async (t) => {
  const pool = await freshTestDatabase();
  t.after(() => pool.end());
  const { token, user } = await createToken(pool, 'carla@example.com');
  const { rows } = await pool.query("SELECT id FROM groups WHERE name = 'Databases weekly'");
  const groupId = rows[0].id;

  const call = (id, name, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const server = await runToEnd({ DATABASE_URL: testDatabaseUrl(), MCP_TOKEN: token }, [
    call(1, 'open_groups', { courseCode: 'CS305' }),
    call(2, 'join_group', { groupId }),
  ]);

  const reply = (id) => server.replies.find((r) => r.id === id);
  assert.equal(reply(1)?.result?.isError, false, `open_groups answered: ${JSON.stringify(reply(1))}`);
  assert.equal(reply(2)?.result?.content?.[0]?.text, 'You joined this group', `join_group answered: ${JSON.stringify(reply(2))}`);
  const { rows: count } = await pool.query('SELECT count(*)::int AS n FROM memberships WHERE group_id = $1 AND user_id = $2', [groupId, user.id]);
  assert.equal(count[0].n, 1, 'exactly one row for Carla');
  assert.deepEqual(server.junk, [], 'nothing but protocol on stdout');
});
