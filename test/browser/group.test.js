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
