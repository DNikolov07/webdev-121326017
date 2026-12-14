// Only the verifying OIDC adapter supplies claims. Email never proves local account ownership.
const { RegistrationError, validName, validEmail, messages } = require('./registration');

function candidate(matches) {
  const account = matches[0];
  if (matches.length !== 1 || account.googleSub !== null ||
      typeof account.passwordHash !== 'string' || !account.passwordHash.trim()) throw new Error('Cannot link');
  return account;
}

async function identify({ sub, email, email_verified }, users, intent = 'login') {
  if (!['login', 'register'].includes(intent) || typeof sub !== 'string' || !/^[!-~]{1,255}$/.test(sub) ||
      email_verified !== true || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new Error('Invalid identity');
  }
  const user = await users.bySubject(sub);
  if (user) return { user };
  const matches = await users.candidates(email);
  if (intent === 'register' && !matches.length) {
    if (!validEmail(email)) throw new Error('Invalid registration address');
    // candidates and the unique index use the same ASCII case-insensitive lookup.
    return { signup: { sub, email: email.toLowerCase() } };
  }
  const { id } = candidate(matches);
  return { pending: { id, email, sub } };
}

async function confirm({ id, email, sub }, password, users, compare) {
  if (typeof password !== 'string' || !password) throw new Error('Password required');
  const account = candidate(await users.candidates(email));
  if (account.id !== id || !await compare(password, account.passwordHash)) throw new Error('Cannot link');
  const user = await users.bind(sub, id, email, account.passwordHash);
  if (!user) throw new Error('Binding conflict');
  return user;
}

function registrationName(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || !validName(value)) {
    throw new RegistrationError('invalid', messages.displayName, 'displayName');
  }
  return value.trim();
}

async function createGoogleUser({ email, sub }, displayName, users) {
  const user = await users.insertGoogleUser({ email, sub, displayName });
  if (!user) throw new RegistrationError('duplicate', 'Unable to create this account. Try signing in.');
  return user;
}

module.exports = { identify, confirm, registrationName, createGoogleUser };
