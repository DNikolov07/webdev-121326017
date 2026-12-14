// Unit tests for the suggested session plan, with a fake model client or a fake fetch and fake stores.
// No test here ever calls the real model: every client is a fake passed in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  suggestPlan, createModelClient, buildPrompt, TIMEOUT_MS,
} = require('../../src/services/suggest');
const { SessionError } = require('../../src/services/sessions');

const UNAVAILABLE = 'Suggestion unavailable, write the plan yourself';
const FALLBACK = { plan: '', note: UNAVAILABLE };

const OWNER = 4242;
const MEMBER = 5353;

// Names that would only reach the prompt if something other than the title and notes was sent.
const group = (over = {}) => ({
  id: 5, name: 'Zebra Quokka Study Circle', courseCode: 'XQ987', status: 'active', ownerId: OWNER, maxMembers: 5, memberCount: 2, ...over,
});

// A fake client that records every call and answers with `answer`, or runs it when it is a function.
function fakeClient(answer) {
  const calls = [];
  return {
    calls,
    async generate(...args) {
      calls.push(args);
      return typeof answer === 'function' ? answer(...args) : answer;
    },
  };
}

// Fake stores that record every call. The sessions store is there only to show that nothing touches it.
function fakeDeps({ g = group(), client = fakeClient('- Review BFS\n- Practise Dijkstra'), ...over } = {}) {
  const calls = { findById: [], sessions: [] };
  const groups = {
    async findById(id) { calls.findById.push(id); return g && g.id === id ? g : null; },
  };
  const record = (name) => async (...args) => { calls.sessions.push([name, ...args]); };
  const sessions = { insert: record('insert'), existsAt: record('existsAt'), remove: record('remove') };
  return { deps: { groups, sessions, client, ...over }, calls, client };
}

const ask = (over = {}) => ({ userId: OWNER, groupId: 5, title: 'Graphs', notes: 'Shortest paths, we struggle with Dijkstra', ...over });

async function refusal(promise, code, message) {
  const err = await promise.then(() => assert.fail('expected a refusal'), (e) => e);
  assert.ok(err instanceof SessionError, `expected a SessionError, got ${err}`);
  assert.equal(err.code, code);
  if (message !== undefined) assert.equal(err.message, message);
  return err;
}

// A fake fetch for the real client: records the request and answers with `status` and `body`.
function fakeFetch({ status = 200, body, error } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    if (error) throw error;
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fn, calls };
}

const geminiAnswer = (...texts) => ({ candidates: [{ content: { parts: texts.map((text) => ({ text })) } }] });
const ENV = { GEMINI_API_KEY: 'test-key-not-real', MODEL_NAME: 'some-model' };

// AC-29: a plan of one to five short points, from the title and the notes only

test('AC-29 the owner who asks with a title and notes gets the plan as bullet lines and no note; the model is asked once', async () => {
  const { deps, client } = fakeDeps();
  assert.deepEqual(await suggestPlan(deps, ask()), { plan: '- Review BFS\n- Practise Dijkstra', note: null });
  assert.equal(client.calls.length, 1);
});

test('AC-29 bullet markers of any kind and blank lines are tidied into one "- " line per point', async () => {
  const answer = '* Review graphs\r\n\n• BFS and DFS\n1. Dijkstra\n2) Practice problems\n   Quiz each other   \n';
  const { deps } = fakeDeps({ client: fakeClient(answer) });
  assert.deepEqual(await suggestPlan(deps, ask()), {
    plan: '- Review graphs\n- BFS and DFS\n- Dijkstra\n- Practice problems\n- Quiz each other',
    note: null,
  });
});

test('AC-29 exactly five points, and a point of exactly 200 characters, are accepted', async () => {
  const long = 'x'.repeat(200);
  const { deps } = fakeDeps({ client: fakeClient(`- ${long}\n- b\n- c\n- d\n- e`) });
  assert.deepEqual(await suggestPlan(deps, ask()), { plan: `- ${long}\n- b\n- c\n- d\n- e`, note: null });
});

test('AC-29 a formatted plan of exactly 1000 characters is returned intact', async () => {
  const points = [200, 200, 200, 200, 186].map((size) => 'x'.repeat(size));
  const plan = points.map((point) => `- ${point}`).join('\n');
  assert.equal(plan.length, 1000);
  const { deps } = fakeDeps({ client: fakeClient(points.join('\n')) });
  assert.deepEqual(await suggestPlan(deps, ask()), { plan, note: null });
});

test('AC-29 a shorter suggestion keeps its original points after formatting', async () => {
  const { deps } = fakeDeps({ client: fakeClient('1. Review graphs\n2. Solve a problem') });
  assert.deepEqual(await suggestPlan(deps, ask()), { plan: '- Review graphs\n- Solve a problem', note: null });
});

test('AC-29 only the title and the notes are sent: nothing about the group, its owner or any member', async () => {
  const { deps, client } = fakeDeps();
  await suggestPlan(deps, ask({ title: '  Graphs  ', notes: '  Shortest paths  ' }));
  const [args] = client.calls;
  assert.equal(args.length, 2, 'the client gets the prompt and its options, nothing else');
  const [prompt, options] = args;
  assert.equal(prompt, buildPrompt({ title: 'Graphs', notes: 'Shortest paths' }));
  assert.deepEqual(Object.keys(options), ['signal']);
  assert.ok(options.signal instanceof AbortSignal);
  assert.ok(prompt.includes('Graphs') && prompt.includes('Shortest paths'));
  for (const secret of ['Zebra Quokka Study Circle', 'XQ987', String(OWNER), String(MEMBER), '@']) {
    assert.equal(prompt.includes(secret), false, `the prompt does not contain ${secret}`);
  }
});

test('AC-29 the notes may be left out: the prompt then holds the title alone', async () => {
  for (const notes of [undefined, null, '', '   ']) {
    const { deps, client } = fakeDeps();
    assert.equal((await suggestPlan(deps, ask({ notes }))).note, null, JSON.stringify(notes));
    assert.equal(client.calls[0][0], buildPrompt({ title: 'Graphs', notes: '' }));
  }
});

test('AC-29 an empty title, a title over 120 or notes over 1000 characters, or notes that are not text, are refused and the model is not asked', async () => {
  const cases = [
    [{ title: '' }, 'Title is required'],
    [{ title: '   ' }, 'Title is required'],
    [{ title: undefined }, 'Title is required'],
    [{ title: 'a'.repeat(121) }, 'Title must be at most 120 characters'],
    [{ notes: 'n'.repeat(1001) }, 'Notes must be at most 1000 characters'],
    [{ notes: 42 }, 'Notes must be text'],
  ];
  for (const [over, message] of cases) {
    const { deps, client } = fakeDeps();
    await refusal(suggestPlan(deps, ask(over)), 'invalid', message);
    assert.deepEqual(client.calls, [], message);
  }
  const { deps, client } = fakeDeps();
  await suggestPlan(deps, ask({ title: 'a'.repeat(120), notes: 'n'.repeat(1000) }));
  assert.equal(client.calls.length, 1, 'exactly at the limits is fine');
});

test('AC-29 the Gemini client posts only the prompt to the model named in MODEL_NAME, with the key in a header and never in the URL', async () => {
  const fetch = fakeFetch({ body: geminiAnswer('- Review BFS\n', '- Practise Dijkstra') });
  const client = createModelClient({ ...ENV, MODEL_NAME: 'gemini/x y' }, fetch.fn);
  const signal = AbortSignal.timeout(1000);
  assert.equal(await client.generate('the prompt', { signal }), '- Review BFS\n- Practise Dijkstra');

  assert.equal(fetch.calls.length, 1);
  const { url, init } = fetch.calls[0];
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini%2Fx%20y:generateContent');
  assert.equal(url.includes(ENV.GEMINI_API_KEY), false, 'the key is not in the URL');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['x-goog-api-key'], ENV.GEMINI_API_KEY);
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.equal(init.signal, signal);
  assert.deepEqual(JSON.parse(init.body), { contents: [{ parts: [{ text: 'the prompt' }] }] });
});

test('AC-29 the real client works end to end through suggestPlan with a fake fetch', async () => {
  const fetch = fakeFetch({ body: geminiAnswer('- Review BFS\n- Practise Dijkstra') });
  const { deps } = fakeDeps({ client: createModelClient(ENV, fetch.fn) });
  assert.deepEqual(await suggestPlan(deps, ask()), { plan: '- Review BFS\n- Practise Dijkstra', note: null });
  assert.equal(fetch.calls.length, 1);
});

test('AC-29 with a key and a model and no fetch passed in, a client is made without calling anything', () => {
  const client = createModelClient(ENV);
  assert.equal(typeof client.generate, 'function');
});

// AC-30 and AC-5: no key, a timeout, a 429 or any error leave the plan empty with the note

test('AC-30 AC-5 with no key or no model name there is no client, and the owner gets an empty plan with the note', async () => {
  for (const env of [{}, { MODEL_NAME: 'some-model' }, { GEMINI_API_KEY: 'k' }, { GEMINI_API_KEY: '', MODEL_NAME: 'm' }, { GEMINI_API_KEY: '  ', MODEL_NAME: 'm' }, { GEMINI_API_KEY: 'k', MODEL_NAME: ' ' }]) {
    assert.equal(createModelClient(env), null, JSON.stringify(env));
  }
  const { deps } = fakeDeps({ client: null });
  assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK);
});

test('AC-30 AC-5 the model gets 5 seconds; one that does not answer in time gives an empty plan with the note', async () => {
  assert.equal(TIMEOUT_MS, 5000);
  // Waits until the signal aborts, as a model that never answers would. The timer stands for the open
  // request: AbortSignal.timeout does not keep the process alive, so without it the runner would see
  // an empty event loop and cancel this test and every test after it.
  const slow = fakeClient((prompt, { signal }) => new Promise((resolve, reject) => {
    const request = setTimeout(resolve, 60000, '- too late');
    signal.addEventListener('abort', () => {
      clearTimeout(request);
      reject(signal.reason);
    });
  }));
  const { deps } = fakeDeps({ client: slow, timeoutMs: 20 });
  assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK);
  assert.equal(slow.calls.length, 1);
});

test.skip('AC-30 AC-5 a 429 from the model, or any other error status, gives an empty plan with the note', async () => {
  for (const status of [429, 500, 403]) {
    const fetch = fakeFetch({ status, body: { error: { message: 'quota' } } });
    const { deps } = fakeDeps({ client: createModelClient(ENV, fetch.fn) });
    assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK, String(status));
    assert.equal(fetch.calls.length, 1);
  }
});

test('AC-30 AC-5 a network error, a client that throws, or an answer of the wrong shape gives an empty plan with the note', async () => {
  const clients = [
    createModelClient(ENV, fakeFetch({ error: new TypeError('fetch failed') }).fn),
    createModelClient(ENV, fakeFetch({ body: {} }).fn),
    createModelClient(ENV, fakeFetch({ body: { candidates: [] } }).fn),
    createModelClient(ENV, fakeFetch({ body: null }).fn),
    fakeClient(() => { throw new Error('boom'); }),
    fakeClient(42),
    fakeClient(null),
  ];
  for (const client of clients) {
    const { deps } = fakeDeps({ client });
    assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK);
  }
});

// AC-31: an answer that is empty, too long, or has a point too long is thrown away

test('AC-31 an empty answer, or one with only blank lines or bare markers, is discarded: empty plan with the note', async () => {
  for (const answer of ['', '   ', '\n\n', '-\n*\n•']) {
    const { deps } = fakeDeps({ client: fakeClient(answer) });
    assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK, JSON.stringify(answer));
  }
});

test('AC-31 an answer with six points is discarded: empty plan with the note', async () => {
  const { deps } = fakeDeps({ client: fakeClient('- a\n- b\n- c\n- d\n- e\n- f') });
  assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK);
});

test('AC-31 an answer with one point over 200 characters is discarded: empty plan with the note', async () => {
  const { deps } = fakeDeps({ client: fakeClient(`- short\n- ${'x'.repeat(201)}`) });
  assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK);
});

test('AC-31 a formatted plan over 1000 characters falls back even when each point fits', async () => {
  for (const lastSize of [187, 200]) {
    const points = [200, 200, 200, 200, lastSize].map((size) => 'x'.repeat(size));
    const { deps } = fakeDeps({ client: fakeClient(points.join('\n')) });
    assert.deepEqual(await suggestPlan(deps, ask()), FALLBACK, `last point has ${lastSize} characters`);
  }
});

// AC-32: only the owner may ask, and the model is never called for anyone else

test('AC-32 a member who is not the owner gets "Only the group owner can do this", even with an empty title, and the model is never called', async () => {
  for (const input of [ask({ userId: MEMBER }), ask({ userId: MEMBER, title: '' })]) {
    const { deps, client } = fakeDeps();
    await refusal(suggestPlan(deps, input), 'forbidden', 'Only the group owner can do this');
    assert.deepEqual(client.calls, []);
  }
});

test('AC-32 a missing or closed group, or a bad group id, gets "Group not found" and the model is never called', async () => {
  for (const [g, groupId] of [[null, 5], [group({ status: 'closed' }), 5], [group(), 6]]) {
    const { deps, client } = fakeDeps({ g });
    await refusal(suggestPlan(deps, ask({ groupId })), 'group_not_found', 'Group not found');
    assert.deepEqual(client.calls, []);
  }
  for (const groupId of [0, -1, 1.5, '5', NaN, 2147483648, undefined]) {
    const { deps, calls, client } = fakeDeps();
    await refusal(suggestPlan(deps, ask({ groupId })), 'group_not_found', 'Group not found');
    assert.deepEqual(calls.findById, [], `the store is not asked for ${String(groupId)}`);
    assert.deepEqual(client.calls, []);
  }
});

// AC-33: a suggestion saves nothing

test('AC-33 a suggestion, successful or not, writes nothing to sessions', async () => {
  for (const client of [fakeClient('- a\n- b'), fakeClient(''), null]) {
    const { deps, calls } = fakeDeps({ client });
    await suggestPlan(deps, ask());
    assert.deepEqual(calls.sessions, []);
  }
});
