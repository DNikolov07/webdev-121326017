// Data access for users. The only file that writes SQL about users.

function toUser(row) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    passwordHash: row.password_hash,
  };
}

function createUsers(pool) {
  return {
    async findByEmail(email) {
      const { rows } = await pool.query(
        'SELECT id, email, display_name, password_hash FROM users WHERE lower(email) = lower($1)',
        [email],
      );
      return rows[0] ? toUser(rows[0]) : null;
    },
  };
}

module.exports = { createUsers };
