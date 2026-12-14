const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { setImmediate: settle } = require('node:timers/promises');

test('AC-36 group details retain CoLearn in the loaded tab title', async () => {
  const document = {
    getElementById: () => ({ addEventListener() {}, setAttribute() {}, replaceChildren() {} }),
  };
  const fetch = async () => ({
    ok: true, status: 200, json: async () => ({ group: { name: 'Algorithms' }, sessions: [] }),
  });
  runInNewContext(readFileSync(require.resolve('../../public/group.js'), 'utf8'), {
    document, fetch, window: { location: { pathname: '/groups/1' } },
  });
  await settle();
  assert.equal(document.title, 'Algorithms · CoLearn');
});

test('AC-64 direct closed group URL displays the missing group message', async () => {
  const elements = {};
  const document = { getElementById: id => elements[id] ??= { addEventListener() {}, setAttribute() {} } };
  const fetch = async () => ({ status: 404, json: async () => ({ error: 'Group not found' }) });
  runInNewContext(readFileSync(require.resolve('../../public/group.js'), 'utf8'), {
    document, fetch, window: { location: { pathname: '/groups/1' } },
  });
  await settle();
  assert.equal(elements['group-error-text'].textContent, 'Group not found');
  assert.equal(elements['group-error'].hidden, false);
});

function page(owner, ...answers) {
  const elements = {}, requests = [], redirects = [];
  const node = () => ({
    children: [], hidden: true,
    set textContent(value) { this.text = value; this.children = []; },
    get textContent() { return this.text; },
    addEventListener(event, handler) { this[event] = handler; },
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
    replaceChildren(...children) { this.children = children; },
  });
  const document = { getElementById: id => elements[id] ??= node(), createElement: node };
  const fetch = async path => {
    requests.push(path);
    if (path.endsWith('/sessions')) return response(404, { error: 'Group not found' });
    if (answers[0] instanceof Error) throw answers.shift();
    if (!path.endsWith('/members')) return response(200, { group: { name: 'Algorithms' }, sessions: [], isOwner: owner });
    return answers.shift();
  };
  runInNewContext(readFileSync(require.resolve('../../public/group.js'), 'utf8'), {
    document, fetch, window: { location: { pathname: '/groups/1', assign: url => redirects.push(url) } },
  });
  return { elements, requests, redirects };
}
const response = (status, body) => ({ status, ok: status === 200, json: async () => body });
const names = (...values) => response(200, { members: values.map(displayName => ({ displayName })) });

test('AC-3 AC-70 non-organizer has neither member list nor request', async () => {
  const { elements, requests } = page(false);
  await settle();
  assert.equal(elements['members-section'].hidden, true);
  assert.deepEqual(requests, ['/api/groups/1']);
});

test('AC-3 AC-69 AC-71 AC-74 AC-75 organizer sees literal names and independent loading, retry and empty states', async () => {
  const pending = Promise.withResolvers();
  const { elements: e, requests } = page(true, pending.promise, response(500), response(200, {}), names());
  await settle();
  const refresh = e['members-refresh'];
  const list = e['members-list'];
  assert.equal(e['members-section'].hidden, false);
  assert.equal(list['aria-busy'], 'true');
  assert.match(e['members-status'].textContent, /Loading/);
  e['session-title'].value = 'Draft';
  const sessions = e['sessions-list'].children;
  refresh.click();
  assert.deepEqual(requests, ['/api/groups/1', '/api/groups/1/members']);
  pending.resolve(names('<b>A</b>', '<b>A</b>'));
  await settle();
  assert.deepEqual(list.children.map(child => child.textContent), ['<b>A</b>', '<b>A</b>']);
  assert.match(e['members-status'].textContent, /2/);
  for (let i = 0; i < 2; i++) {
    await refresh.click();
    assert.equal(list.children.length, 0);
    assert.match(e['members-status'].textContent, /Could not load/);
  }
  await refresh.click();
  assert.equal(list['aria-busy'], 'false');
  assert.equal(e['members-status'].textContent, 'No members registered.');
  assert.equal(e['session-title'].value, 'Draft');
  assert.equal(e['schedule-section'].hidden, false);
  assert.equal(e['sessions-list'].children, sessions);
});

for (const status of [401, 403, 404]) {
  test('AC-73 AC-74 access loss clears names without retry loops ' + status, async () => {
    const { elements: e, requests, redirects } = page(true, names('Alice'), response(status));
    await settle();
    assert.equal(e['members-list'].children.length, 1);
    await e['members-refresh'].click();
    await settle();
    assert.equal(e['members-list'].children.length, 0);
    assert.equal(e['members-section'].hidden, true);
    assert.equal(requests.filter(path => path.endsWith('/members')).length, 2);
    if (status === 401) assert.deepEqual(redirects, ['/login']);
    if (status === 404) assert.equal(e['group-error-text'].textContent, 'Group not found');
  });
}

test('AC-74 delayed roster cannot restore data after a newer details load loses access', async () => {
  const late = Promise.withResolvers();
  const { elements: e } = page(true, late.promise, response(404));
  await settle();
  await e['group-retry'].click();
  await settle();
  late.resolve(names('Stale'));
  await settle();
  assert.equal(e['members-list'].children.length, 0);
  assert.equal(e['members-section'].hidden, true);
  assert.equal(e['group-error-text'].textContent, 'Group not found');
});

test('AC-74 scheduling detects closure while a roster response is pending', async () => {
  const late = Promise.withResolvers();
  const { elements: e } = page(true, late.promise);
  await settle();
  e['session-starts-at'].value = '2030-01-01T10:00';
  await e['schedule-form'].submit({ preventDefault() {} });
  late.resolve(names('Stale'));
  await settle();
  assert.equal(e['members-list'].children.length, 0);
  assert.equal(e['members-section'].hidden, true);
  assert.equal(e['schedule-error'].textContent, 'Group not found');
});

test('AC-74 network failure removes the last roster and allows a fresh request', async () => {
  const { elements: e } = page(true, names('Alice'), Error('offline'), names('Bob'));
  await settle();
  await e['members-refresh'].click();
  assert.equal(e['members-list'].children.length, 0);
  assert.match(e['members-status'].textContent, /Could not load/);
  await e['members-refresh'].click();
  assert.equal(e['members-list'].children[0].textContent, 'Bob');
});
