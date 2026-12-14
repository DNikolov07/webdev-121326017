// Creates an MCP token for an existing user and prints it once. Only its hash is stored.
// Usage: npm run token -- ana@example.com
// Put the printed token in MCP_TOKEN. It cannot be shown again; run this again for a new one.
// Re-seeding deletes every token, because seeding empties users.
const { createPool } = require('../src/db');
const { createUsers } = require('../src/data/users');
const { createTokens } = require('../src/data/tokens');
const { newToken, hashToken } = require('../src/services/tokens');

async function createToken(pool, email) {
  const user = await createUsers(pool).findTokenOwner(email);
  if (!user) throw new Error(`No user with the e-mail ${email}.`);
  const token = newToken();
  await createTokens(pool).create(user.id, hashToken(token));
  return { token, user };
}

module.exports = { createToken };

if (require.main === module) {
  const email = process.argv[2];
  if (!email) {
    console.error('Usage: npm run token -- <e-mail of an existing user>');
    process.exit(2);
  }
  const pool = createPool();
  createToken(pool, email)
    .then(({ token, user }) => {
      console.error(`Token for ${user.email} (user ${user.id}). Shown once; put it in MCP_TOKEN:`);
      console.log(token);
    })
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
