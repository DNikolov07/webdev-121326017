const bcrypt = require('bcrypt');
const { insertIfEmpty } = require('../data/provision');

function strong(value) {
  // The public demo password is shorter than the minimum.
  if (typeof value !== 'string' || Buffer.byteLength(value) > 72 ||
      [...value].length < 16 || /[\s\p{C}]/u.test(value)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/];
  return classes.filter(pattern => pattern.test(value)).length >= 3 &&
    new Set(value).size >= 10 && !/(password|studygroups|qwerty|123456|abcdef|(.+)\2{2,})/i.test(value);
}

function validateRecords(users, groups, sessions) {
  for (const g of groups) {
    if (!Number.isInteger(g.max) || g.members.length > g.max ||
        !g.members.includes(g.owner) || new Set(g.members).size !== g.members.length ||
        g.members.some(i => !Number.isInteger(i) || !users[i])) throw new Error('Invalid group');
  }
  const slots = new Set();
  for (const s of sessions) {
    const key = `${s.group}:${s.inDays}`;
    if (!Number.isInteger(s.group) || !groups[s.group] || !Number.isInteger(s.inDays) ||
        slots.has(key)) throw new Error('Invalid session');
    slots.add(key);
  }
}

async function provision(pool, passwords, { USERS, GROUPS, SESSIONS, startsIn }, hash = bcrypt.hash) {
  if (passwords.length !== USERS.length || !passwords.every(strong) ||
      new Set(passwords.map(p => p.normalize('NFKC').toLowerCase())).size !== USERS.length) {
    return 'invalid';
  }
  validateRecords(USERS, GROUPS, SESSIONS);
  const users = [];
  for (const [index, user] of USERS.entries()) {
    users.push({ ...user, hash: await hash(passwords[index], 10) });
  }
  const sessions = SESSIONS.map(s => ({ ...s, startsAt: startsIn(s.inDays) }));
  const inserted = await insertIfEmpty(pool, { users, groups: GROUPS, sessions });
  return inserted ? 'created' : 'occupied';
}

module.exports = { provision };
