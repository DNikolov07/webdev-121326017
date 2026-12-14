// Execute the shipped script. Model only element state and events used by the groups page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { setImmediate: settle } = require('node:timers/promises');

const script = readFileSync(require.resolve('../../public/groups.js'), 'utf8');
const html = readFileSync(require.resolve('../../views/groups.html'), 'utf8');
const group = { id: 3, name: 'Linear algebra duo', courseCode: 'MA102', freePlaces: 0 };
const full = { groups: [group], leaveableGroupIds: [3] };
const empty = { groups: [], leaveableGroupIds: [] };
const reply = (data, status = 200) => ({ status, ok: status < 400, json: async () => data });

function element(tag) {
  return {
    tag, children: [], events: {}, dataset: {}, classList: { add() {}, remove() {} },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
    addEventListener(type, fn) { this.events[type] = fn; },
    focus() {},
  };
}

async function screen(first = full) {
  const elements = {};
  for (const [, tag, id] of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"/g)) elements[id] = element(tag);
  const document = { getElementById: id => elements[id] ?? null, createElement: element };
  const page = {
    requests: [], answers: [reply(first)], confirmations: 0, allow: true,
    list: elements['groups-list'], status: elements['groups-status'],
    async fire(target, type = 'click') {
      assert.ok(target?.events[type], 'missing ' + type + ' handler for ' + target?.tag);
      target.events[type]({ preventDefault() {}, target });
      await settle();
    },
    async search(value) {
      const input = Object.values(elements).find(el => el.tag === 'input');
      assert.ok(input, 'missing course input');
      input.value = value;
      await page.fire(Object.values(elements).find(el => el.tag === 'form'), 'submit');
    },
    button(label) {
      return page.list.children.flatMap(card => card.children)
        .find(el => el.tag === 'button' && el.textContent === label && !el.hidden);
    },
    elements,
  };
  const confirm = () => { page.confirmations++; return page.allow; };
  const location = { assign(url) { page.redirect = url; } };
  const fetch = async (url, options = {}) => {
    page.requests.push([String(url), options.method || 'GET']);
    return page.answers.shift();
  };
  runInNewContext(script, { document, fetch, window: { confirm, location }, confirm, URLSearchParams, AbortController });
  await settle();
  return page;
}

for (const code of ['?&+', 'XX999', '   ']) {
  test('AC-6 submitting ' + JSON.stringify(code) + ' clears previous cards and announces exact empty text', async () => {
    const page = await screen();
    assert.equal(page.list.children.length, 1);
    page.answers.push(reply(empty));
    await page.search(code);
    const url = new URL(page.requests.at(-1)[0], 'http://localhost');
    assert.equal(url.pathname, '/api/groups');
    assert.equal(url.searchParams.get('courseCode')?.trim(), code.trim());
    assert.equal(page.list.children.length, 0);
    assert.equal(page.list['aria-busy'], 'false');
    assert.equal(page.status.textContent, 'No study groups found for this course');
    assert.equal(page.elements['groups-error'].hidden, true);
  });
}

test('AC-6 browsing an empty catalog keeps the general empty state', async () => {
  const page = await screen(empty);
  assert.equal(page.list.children.length, 0);
  assert.equal(page.status.textContent, 'No active study groups yet. Check back later, or ask a course mate to start one.');
});

test('AC-6 retry keeps the submitted course and Show all restores browsing', async () => {
  const page = await screen();
  page.answers.push(reply({}, 500), reply(empty), reply(full));
  await page.search('XX999');
  assert.equal(page.elements['groups-error'].hidden, false);
  await page.fire(page.elements['groups-retry']);
  assert.deepEqual(page.requests.at(-1), ['/api/groups?courseCode=XX999', 'GET']);
  await page.fire(page.elements['groups-show-all']);
  assert.deepEqual(page.requests.at(-1), ['/api/groups', 'GET']);
  assert.equal(page.list.children.length, 1);
});

test('AC-6 a late successful search cannot overwrite a newer empty result', async () => {
  const page = await screen();
  let resolve;
  page.answers.push(new Promise(done => { resolve = done; }), reply(empty));
  await page.search('MA102');
  await page.search('XX999');
  resolve(reply(full));
  await settle();
  assert.equal(page.list.children.length, 0);
  assert.equal(page.status.textContent, 'No study groups found for this course');
});

test('AC-7 Leave group is absent for an ineligible viewer', async () => {
  const page = await screen({ groups: [group], leaveableGroupIds: [] });
  assert.ok(page.button('Join'));
  assert.equal(page.button('Leave group'), undefined);
});

test('AC-7 declining confirmation leaves the membership intact', async () => {
  const page = await screen();
  page.allow = false;
  await page.fire(page.button('Leave group'));
  assert.equal(page.confirmations, 1);
  assert.equal(page.requests.length, 1);
  assert.ok(page.button('Leave group'));
});

test('AC-7 joined student can leave with confirmation and keep the searched course and server count', async () => {
  const available = { groups: [{ ...group, freePlaces: 1 }], leaveableGroupIds: [] };
  const page = await screen(available);
  page.answers.push(reply(available), reply({ message: 'You joined this group', group }, 201), reply(full));
  await page.search('MA102');
  await page.fire(page.button('Join'));
  assert.ok(page.button('Leave group'));
  page.answers = [reply({ message: 'You left this group', group: available.groups[0] }), reply(available)];
  await page.fire(page.button('Leave group'));
  assert.equal(page.confirmations, 1);
  assert.ok(page.requests.some(([url, method]) => url === '/api/groups/3/membership' && method === 'DELETE'));
  assert.ok(page.requests.slice(1).every(([url, method]) => method !== 'GET' || url === '/api/groups?courseCode=MA102'));
  assert.equal(page.button('Leave group'), undefined);
  assert.ok(page.button('Join') && !page.button('Join').disabled);
  assert.ok(page.list.children[0].children.some(el => el.textContent === '1 free place'));
});

test('AC-7 leaving disables repeat clicks, recovers from server failure and redirects on 401', async () => {
  const page = await screen();
  let resolve;
  page.answers.push(new Promise(done => { resolve = done; }), reply({}, 401));
  const leave = page.button('Leave group');
  await page.fire(leave);
  assert.equal(leave.disabled, true);
  resolve(reply({}, 500));
  await settle();
  assert.equal(page.button('Leave group').disabled, false);
  await page.fire(page.button('Leave group'));
  assert.equal(page.redirect, '/login');
});
