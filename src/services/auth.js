// Sign-in rules. Knows nothing about HTTP or MCP.

const WRONG_CREDENTIALS = 'Wrong e-mail or password';

// A bcrypt hash of a random throwaway string. Comparing against it when the e-mail is unknown
// makes an unknown e-mail take as long as a wrong password, so timing does not reveal accounts.
const DUMMY_HASH = '$2b$10$W/AVrcJNFqdE4d2vbyNpUecFkN0CCEQpJqLvXvUnKtFhBucXlzU8i';

class AuthError extends Error {
  constructor(message = WRONG_CREDENTIALS) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * @param {{email: unknown, password: unknown}} input
 * @param {{users: {findByEmail(email: string): Promise<object|null>}, compare(plain: string, hash: string): Promise<boolean>}} deps
 * @returns {Promise<{id: number, email: string, displayName: string}>}
 */
async function signIn({ email, password }, { users, compare }) {
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    throw new AuthError();
  }
  const user = await users.findByEmail(email.trim());
  if (typeof user?.passwordHash !== 'string' || !user.passwordHash.trim()) {
    await compare(password, DUMMY_HASH);
    throw new AuthError();
  }
  if (!(await compare(password, user.passwordHash))) {
    throw new AuthError();
  }
  return { id: user.id, email: user.email, displayName: user.displayName };
}

module.exports = { signIn, AuthError, WRONG_CREDENTIALS };
