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
    getAttribute(key) { return this[key]; },
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
    addEventListener(type, fn) { this.events[type] = fn; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() { this.focused = true; },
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
      const input = elements['course-code'];
      assert.ok(input, 'missing course input');
      input.value = value;
      await page.fire(elements['groups-search'], 'submit');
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
    page.lastOptions = options;
    page.requests.push([String(url), options.method || 'GET']);
    return page.answers.shift();
  };
  runInNewContext(script, { document, fetch, window: { confirm, location }, confirm, URLSearchParams, AbortController, setTimeout, clearTimeout });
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

async function openForm(page) {
  const e = page.elements;
  await page.fire(e['create-toggle']);
  assert.equal(e['create-name'].focused, true);
  e['create-name'].value = '<Team>';
  e['create-course'].value = 'cs201';
  e['create-capacity'].value = '5';
  e['create-csrf'].value = 'token';
  return e;
}

test('AC-42 AC-44 creation opens in an empty list, rejects invalid capacities and cancels without writes', async () => {
  const page = await screen(empty);
  const e = await openForm(page);
  for (const value of ['0', '101', '1.5', '']) {
    e['create-capacity'].value = value;
    await page.fire(e['create-form'], 'submit');
    assert.equal(e['create-error'].textContent, 'Enter a whole number from 1 to 100.');
    assert.equal(e['create-capacity']['aria-invalid'], 'true');
  }
  await page.fire(e['create-cancel']);
  assert.equal(e['create-panel'].hidden, true);
  assert.equal(e['create-toggle'].focused, true);
  assert.equal(page.requests.length, 1);
});

test('AC-47 AC-48 double submit sends one POST and safe confirmation survives a failed filtered refresh', async () => {
  const page = await screen();
  page.answers.push(reply(empty));
  await page.search('MA102');
  const e = await openForm(page);
  let finish;
  page.answers.push(new Promise(resolve => { finish = resolve; }), reply({}, 500));
  await page.fire(e['create-form'], 'submit');
  await page.fire(e['create-form'], 'submit');
  assert.equal(e['create-submit'].disabled, true);
  assert.equal(page.requests.filter(r => r[1] === 'POST').length, 1);
  assert.equal(page.lastOptions.headers['X-CSRF-Token'], 'token');
  assert.deepEqual(JSON.parse(page.lastOptions.body), { name: '<Team>', courseCode: 'cs201', maxMembers: 5 });
  finish(reply({ group: { id: 9, name: '<Team>', courseCode: 'CS201', freePlaces: 4 } }, 201));
  await settle();
  assert.equal(page.requests.at(-1)[0], '/api/groups?courseCode=MA102');
  assert.equal(e['groups-error'].hidden, false);
  assert.match(e['create-success'].textContent, /<Team>.*CS201.*4 free places/);
  assert.equal(e['create-link'].href, '/groups/9');
  assert.equal(e['create-link'].hidden, false);
  assert.equal(e['create-link'].focused, true);
});

test('AC-44 AC-47 no automatic network retry, draft retained, token errors explained and 401 redirects', async () => {
  const page = await screen();
  const e = await openForm(page);
  page.answers.push(undefined, reply({ error: 'Bad title', field: 'name' }, 400), reply({}, 403), reply({}, 401));
  await page.fire(e['create-form'], 'submit');
  assert.match(e['create-error'].textContent, /check the list/i);
  assert.equal(e['create-submit'].disabled, false);
  assert.equal(e['create-name'].value, '<Team>');
  assert.equal(page.requests.length, 2);
  await page.fire(e['create-form'], 'submit');
  assert.equal(e['create-error'].textContent, 'Bad title');
  assert.equal(e['create-name']['aria-invalid'], 'true');
  await page.fire(e['create-form'], 'submit');
  assert.match(e['create-error'].textContent, /reload/i);
  await page.fire(e['create-form'], 'submit');
  assert.equal(page.redirect, '/login');
});

const owned = { groups: [group], leaveableGroupIds: [], editableGroups: [{ id: 3, maxMembers: 2 }] };

test('AC-50 AC-51 full owner card edits total capacity and protects open drafts', async () => {
  const page = await screen(owned);
  assert.equal(page.lastOptions.headers['X-Include-Editable-Groups'], '1');
  const e = page.elements;
  const edit = page.button('Edit group');
  assert.ok(edit);
  assert.equal(page.button('Join'), undefined);
  assert.equal(page.button('Leave group'), undefined);
  await page.fire(edit);
  assert.equal(e['create-name'].value, group.name);
  assert.equal(e['create-course'].value, 'MA102');
  assert.equal(e['create-capacity'].value, '2');
  assert.equal(e['create-name'].focused, true);
  assert.equal(e['create-submit'].textContent, 'Save changes');
  e['create-name'].value = 'Draft';
  await page.fire(e['create-toggle']);
  assert.equal(e['create-name'].value, 'Draft');
  await page.fire(e['create-cancel']);
  assert.equal(edit.focused, true);
  assert.equal(page.requests.length, 1);
  await openForm(page);
  await page.fire(edit);
  assert.equal(e['create-name'].value, '<Team>');
  assert.equal(e['create-submit'].textContent, 'Create group');
  await page.fire(e['create-cancel']);
  await page.fire(edit);
  e['create-name'].value = 'Keep this draft';
  page.answers.push(reply(empty));
  await page.search('OTHER');
  assert.equal(e['create-name'].value, 'Keep this draft');
  assert.equal(e['create-panel'].hidden, false);
  e['create-toggle'].focused = false;
  await page.fire(e['create-cancel']);
  assert.equal(e['create-toggle'].focused, true);
});

test('AC-57 repeat save, conflict and network failure preserve the draft without automatic retry', async () => {
  const page = await screen(owned);
  const e = page.elements;
  await page.fire(page.button('Edit group'));
  e['edit-csrf'].value = 'edit';
  e['create-capacity'].value = '1';
  let finish;
  page.answers.push(new Promise(resolve => { finish = resolve; }), undefined, reply({}, 401));
  await page.fire(e['create-form'], 'submit');
  await page.fire(e['create-form'], 'submit');
  assert.deepEqual(page.requests.slice(1), [['/api/groups/3', 'PUT']]);
  assert.equal(page.lastOptions.headers['X-CSRF-Token'], 'edit');
  assert.deepEqual(JSON.parse(page.lastOptions.body), { name: group.name, courseCode: 'MA102', maxMembers: 1 });
  finish(reply({ field: 'maxMembers', error: 'At least 2' }, 409));
  await settle();
  assert.equal(e['create-error'].textContent, 'At least 2');
  assert.equal(e['create-capacity']['aria-invalid'], 'true');
  await page.fire(e['create-form'], 'submit');
  assert.equal(page.requests.length, 3);
  assert.equal(e['create-capacity'].value, '1');
  assert.equal(e['create-submit'].disabled, false);
  await page.fire(e['create-form'], 'submit');
  assert.equal(page.redirect, '/login');
});

test('AC-57 changing course preserves the filter and confirmation when refresh fails', async () => {
  const page = await screen(owned);
  const e = page.elements;
  page.answers.push(reply(owned));
  await page.search('MA102');
  await page.fire(page.button('Edit group'));
  e['create-course'].value = 'CS1';
  page.answers.push(reply({ group: { ...group, name: '<Edited>', courseCode: 'CS1', maxMembers: 2 } }), reply({}, 500));
  await page.fire(e['create-form'], 'submit');
  assert.equal(page.requests.at(-1)[0], '/api/groups?courseCode=MA102');
  assert.equal(page.list.children.length, 0);
  assert.equal(e['groups-error'].hidden, false);
  assert.match(e['create-success'].textContent, /<Edited>.*CS1/);
  assert.equal(e['create-link'].href, '/groups/3');
  assert.equal(e['create-link'].focused, true);
});

test('AC-50 AC-57 same IDs refresh in server order with updated title and capacity', async () => {
  const second = { ...group, id: 4, name: 'Zeta' };
  const page = await screen({ ...owned, groups: [group, second] });
  assert.ok(page.button('Join'));
  await page.fire(page.button('Edit group'));
  const e = page.elements;
  e['create-name'].value = 'Zulu';
  e['create-capacity'].value = '6';
  const saved = { ...group, name: 'Zulu', freePlaces: 4 };
  page.answers.push(reply({ group: { ...saved, maxMembers: 6 } }),
    reply({ ...owned, groups: [second, saved], editableGroups: [{ id: 3, maxMembers: 6 }] }));
  await page.fire(e['create-form'], 'submit');
  assert.deepEqual(page.list.children.map(card => card.children[0].textContent), ['Zeta', 'Zulu']);
  await page.fire(page.button('Edit group'));
  assert.equal(e['create-capacity'].value, '6');
});

test('AC-59 AC-60 full organizer card protects drafts, describes closure and focuses Cancel', async () => {
  assert.equal((await screen()).button('Close group'), undefined);
  const page = await screen({ ...owned, groups: [{ ...group, name: '<img>' }] });
  const e = page.elements;
  const trigger = page.button('Close group');
  assert.ok(trigger);
  await page.fire(page.button('Edit group'));
  assert.equal(trigger.disabled, true);
  await page.fire(e['create-cancel']);
  for (const escape of [true, false]) {
    await page.fire(trigger);
    assert.equal(e['close-dialog'].open, true);
    assert.equal(e['close-cancel'].focused, true);
    assert.match(e['close-heading'].textContent, /<img>.*MA102/);
    assert.match(html, /aria-describedby="close-warning"/);
    assert.match(html, /memberships and session records/);
    if (escape) await page.fire(e['close-dialog'], 'cancel');
    else await page.fire(e['close-cancel']);
    assert.equal(trigger.focused, true);
    assert.equal(e['close-dialog'].open, false);
  }
  assert.equal(page.requests.length, 1);
});

test('AC-68 close submits once and retains success and filter across failed refresh', async () => {
  const page = await screen();
  const e = page.elements;
  page.answers.push(reply(owned));
  await page.search('MA102');
  await page.fire(page.button('Close group'));
  e['close-csrf'].value = 'dedicated';
  const pending = Promise.withResolvers();
  page.answers.push(pending.promise, reply({}, 500));
  await page.fire(e['close-confirm']);
  await page.fire(e['close-confirm']);
  assert.equal(page.lastOptions.headers['X-CSRF-Token'], 'dedicated');
  assert.deepEqual(page.requests.slice(2), [['/api/groups/3/close', 'POST']]);
  pending.resolve(reply({ message: 'Group closed', group: { id: 3, status: 'closed' } }));
  await settle();
  assert.equal(e['close-result'].textContent, 'Group closed');
  assert.equal(e['close-result'].focused, true);
  assert.deepEqual(page.requests[3], ['/api/groups?courseCode=MA102', 'GET']);
});

test('AC-68 uncertain response and stale target recover without repeating the mutation', async () => {
  for (const status of [403, 404, 500]) {
    const page = await screen(owned);
    await page.fire(page.button('Close group'));
    page.answers.push(reply({}, status), reply(empty));
    await page.fire(page.elements['close-confirm']);
    assert.equal(page.requests.filter(([, method]) => method === 'POST').length, 1);
    assert.ok(page.elements['close-result'].textContent);
    assert.equal(page.elements['create-toggle'].disabled, false);
    if (status === 404) assert.equal(page.list.children.length, 0);
  }
});
