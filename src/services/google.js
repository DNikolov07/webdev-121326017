// Accept claims only from the verifying OIDC adapter. Never link by email alone.
async function candidate(users, email) {
  const matches = await users.candidates(email);
  if (matches.length !== 1 || matches[0].googleSub !== null) throw new Error('Cannot link');
  return matches[0];
}

async function identify({ sub, email, email_verified }, users) {
  if (typeof sub !== 'string' || !sub.trim() || email_verified !== true ||
      typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Invalid identity');
  const user = await users.bySubject(sub);
  if (user) return { user };
  const { id } = await candidate(users, email);
  return { pending: { id, email, sub } };
}

async function confirm({ id, email, sub }, password, users, compare) {
  if (typeof password !== 'string' || !password) throw new Error('Password required');
  const account = await candidate(users, email);
  if (account.id !== id || !await compare(password, account.passwordHash)) throw new Error('Cannot link');
  const user = await users.bind(sub, id, email, account.passwordHash);
  if (!user) throw new Error('Binding conflict');
  return user;
}

module.exports = { identify, confirm };
