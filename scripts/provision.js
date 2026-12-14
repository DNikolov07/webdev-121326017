const fs = require('node:fs');
const { Writable } = require('node:stream');
const { createInterface } = require('node:readline');
const { createPool } = require('../src/db');
const { provision } = require('../src/services/provision');
const data = require('./demo-data');

// Accept a single unambiguous assignment. Never merge local or inherited settings.
function target(config) {
  const lines = [];
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    // Ignore unrelated single-line settings without importing them into process.env.
    if (!/^[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?:'[^']*'|"[^"]*"|[^'"\s]*)$/.test(line)) throw new Error();
    if (/^DATABASE_URL\s*=/.test(line)) lines.push(line);
  }
  if (lines.length !== 1) throw new Error();
  const match = /^DATABASE_URL\s*=\s*(["']?)([^"'\s]+)\1$/.exec(lines[0]);
  if (!match) throw new Error();
  const value = match[2];
  // Restrict the raw spelling too, before URL normalization can hide extra parameters.
  const [base, query, extra] = value.split('?');
  const ssl = 'sslmode=verify-full';
  const binding = 'channel_binding=require';
  if (extra !== undefined || ![ssl, `${ssl}&${binding}`, `${binding}&${ssl}`].includes(query)) throw new Error();
  const parts = /^postgres(?:ql)?:\/\/([^:/@?#\\]+):([^:/@?#\\]+)@([a-z0-9.-]+)(?::5432)?\/([A-Za-z0-9_-]+)$/.exec(base);
  if (!parts || !parts[3].endsWith('.neon.tech') || parts[3].length > 253 ||
      !parts[3].split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error();
  }
  for (const field of parts.slice(1, 3)) {
    if (/[\s\p{C}]/u.test(decodeURIComponent(field))) throw new Error();
  }
  return value;
}

async function promptPasswords(input, output) {
  if (!input.isTTY || !output.isTTY || input.isRaw) throw new Error();
  // readline controls raw mode. Its entire echo stream goes to a private sink.
  const sink = new Writable({ write(chunk, encoding, done) { done(); } });
  const reader = createInterface({ input, output: sink, terminal: true, historySize: 0 });
  let cancelled = false;
  const stop = () => {
    cancelled = true;
    reader.close();
  };
  reader.on('SIGINT', stop);
  reader.on('error', stop);
  output.on('error', stop);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);
  try {
    const lines = reader[Symbol.asyncIterator]();
    async function ask(label) {
      output.write(label);
      const line = await lines.next();
      output.write('\n');
      if (cancelled || line.done) throw new Error();
      return line.value;
    }
    const passwords = [];
    for (const user of data.USERS) {
      const first = await ask(`New independently generated password for ${user.name}: `);
      if (first !== await ask('Confirm: ')) throw new Error();
      passwords.push(first);
    }
    return passwords;
  } finally {
    reader.close();
    output.off('error', stop);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.off('SIGHUP', stop);
    sink.end();
  }
}

// Never source this file or put its contents into the process environment.
function filePasswords(files) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  if (!O_NOFOLLOW || !O_NONBLOCK || !process.getuid) throw new Error();
  const fd = files.openSync('.env.provision', O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    // Check and read the same descriptor, even if the path is replaced.
    const stat = files.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 ||
        (stat.mode & 0o7777) !== 0o600 || stat.size > 1024) throw new Error();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(files.readFileSync(fd));
    const entries = new Map();
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      const match = /^(ANA|BORIS|CARLA)_PASSWORD=(\S+)$/.exec(line);
      if (!match || entries.has(match[1])) throw new Error();
      entries.set(match[1], match[2]);
    }
    return data.USERS.map(user => {
      const key = user.email.split('@')[0].toUpperCase();
      if (!entries.has(key)) throw new Error();
      return entries.get(key);
    });
  } finally {
    files.closeSync(fd);
  }
}

async function run({
  args = [], files = fs, env = process.env, read = fs.readFileSync, poolFor = createPool,
  prompt = promptPasswords, input = process.stdin, output = process.stderr,
  hash,
} = {}) {
  let failure = 'Use no arguments or --password-file.';
  try {
    const fromFile = args.length === 1 && args[0] === '--password-file';
    if (args.length && !fromFile) throw new Error();
    failure = 'Check .env.neon and unset inherited DATABASE_URL.';
    if (Object.hasOwn(env, 'DATABASE_URL')) throw new Error();
    const url = target(read('.env.neon', 'utf8'));
    failure = fromFile ? 'Check .env.provision ownership, mode 600 and account entries.' :
      'Private password entry cancelled or confirmation failed.';
    const passwords = fromFile ? filePasswords(files) : await prompt(input, output);
    failure = 'Provisioning failed. Verify the database state before retrying.';
    const pool = poolFor(url);
    let result;
    try {
      result = await provision(pool, passwords, data, hash);
    } finally {
      await pool.end();
    }
    if (result === 'created') {
      output.write('Production records created.\n');
      return 0;
    }
    failure = result === 'occupied' ? 'Refused. Application tables contain data.' :
      'Use distinct, strong, independently generated passwords.';
  } catch {
    // Driver, configuration and terminal errors can contain private values.
  }
  output.write(failure + '\n');
  return 1;
}

if (require.main === module) {
  run({ args: process.argv.slice(2) }).then(code => { process.exitCode = code; }).catch(() => { process.exitCode = 1; });
}

module.exports = { run, promptPasswords };
