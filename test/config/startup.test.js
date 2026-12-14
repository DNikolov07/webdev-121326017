const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const required = {
  DATABASE_URL: 'postgres://fixture:db-canary@localhost:5432/studygroups',
  SESSION_SECRET: '  session-canary  ',
};

// Serialized into a fresh Node process. Keep both real guards and the model
// factory in the startup path, replacing only external effects.
function probeStartup() {
  let connectionString, sessionSecret, model;
  const { EventEmitter } = require('node:events');
  require('pg').Pool = class extends EventEmitter {
    constructor(options) {
      super();
      connectionString = options.connectionString;
    }
  };
  global.fetch = () => { throw new Error('Unexpected model request'); };
  const app = require('./src/app');
  const createApp = app.createApp;
  app.createApp = (options) => {
    require('node:assert/strict').equal(options.pool.listenerCount('error'), 1);
    sessionSecret = options.sessionSecret;
    model = options.suggestClient === null ? 'disabled' : typeof options.suggestClient?.generate;
    return createApp(options);
  };
  require('express').application.listen = (port) => {
    console.log('LISTEN', JSON.stringify({
      port, model,
      databasePreserved: connectionString === process.env.DATABASE_URL,
      secretPreserved: sessionSecret === process.env.SESSION_SECRET,
    }));
  };
  require('./src/server');
}

function start(env) {
  const result = spawnSync(process.execPath, ['-e', '(' + probeStartup.toString() + ')()'], {
    cwd: path.resolve(__dirname, '../..'), env, encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.doesNotMatch(result.stdout + result.stderr, /db-canary|session-canary|key-canary/);
  return result;
}

const messages = {
  DATABASE_URL: 'DATABASE_URL is not set. Copy .env.example to .env and fill it in.',
  SESSION_SECRET: 'SESSION_SECRET is not set.',
};

function expectFailure(env, name) {
  const { status, stdout, stderr } = start({ ...env, GEMINI_API_KEY: 'key-canary' });
  assert.doesNotMatch(stdout, /LISTEN/);
  assert.notEqual(status, 0);
  assert.ok(stderr.includes(messages[name]), stderr);
}

for (const name of Object.keys(messages)) {
  for (const [label, value] of [['missing', undefined], ['empty', ''], ['whitespace-only', ' \t ']]) {
    test('startup rejects ' + label + ' ' + name, () => {
      const env = { ...required };
      if (value === undefined) delete env[name];
      else env[name] = value;
      expectFailure(env, name);
    });
  }
}

test('startup reports DATABASE_URL first when both required variables are missing', () => {
  expectFailure({}, 'DATABASE_URL');
});

for (const [label, extra, port, model] of [
  ['required values alone use default port and fallback', {}, 3000, 'disabled'],
  ['supplied port', { PORT: '4567' }, 4567, 'disabled'],
  ['zero port uses default', { PORT: '0' }, 3000, 'disabled'],
  ['nonnumeric port uses default', { PORT: 'invalid' }, 3000, 'disabled'],
  ['key alone keeps fallback', { GEMINI_API_KEY: 'key-canary' }, 3000, 'disabled'],
  ['model alone keeps fallback', { MODEL_NAME: 'fixture' }, 3000, 'disabled'],
  ['both model settings enable client', { GEMINI_API_KEY: 'key-canary', MODEL_NAME: 'fixture' }, 3000, 'function'],
]) {
  test('startup with ' + label, () => {
    const { status, stdout, stderr } = start({ ...required, ...extra });
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^LISTEN /);
    assert.deepEqual(JSON.parse(stdout.slice('LISTEN '.length)), {
      port, model, databasePreserved: true, secretPreserved: true,
    });
  });
}
