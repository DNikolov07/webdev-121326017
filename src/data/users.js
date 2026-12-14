// Data access for users. The only file that writes SQL about users.

function identity(row) {
  return row ? { id: row.id, displayName: row.display_name } : null;
}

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
    async findTokenOwner(email) {
      const { rows } = await pool.query(
        'SELECT id, email FROM users WHERE lower(email) = lower($1)', [email]);
      return rows[0] || null;
    },
    async insertGoogleUser({ displayName, email, sub }) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO users (display_name, email, google_sub, password_hash)
           VALUES ($1,$2,$3,NULL) RETURNING id, display_name`, [displayName, email, sub]);
        return identity(rows[0]);
      } catch (error) {
        if (error.code === '23505' &&
            ['users_email_key', 'users_email_lower_uidx', 'users_google_sub_key'].includes(error.constraint)) return null;
        throw error;
      }
    },
    async insertPasswordUser({ displayName, email, passwordHash }) {
      try {
        const { rows } = await pool.query(
          'INSERT INTO users (display_name, email, password_hash) VALUES ($1,$2,$3) RETURNING id, display_name',
          [displayName, email, passwordHash]);
        return { id: rows[0].id, displayName: rows[0].display_name };
      } catch (error) {
        if (error.code === '23505' && ['users_email_key', 'users_email_lower_uidx'].includes(error.constraint)) return null;
        throw error;
      }
    },
    async bySubject(sub) {
      const { rows } = await pool.query(
        'SELECT id, display_name FROM users WHERE google_sub = $1', [sub]);
      return identity(rows[0]);
    },
    async candidates(email) {
      const { rows } = await pool.query(
        'SELECT id, google_sub, password_hash FROM users WHERE lower(email) = lower($1) LIMIT 2', [email]);
      return rows.map(row => ({ id: row.id, googleSub: row.google_sub, passwordHash: row.password_hash }));
    },
    async bind(sub, id, email, hash) {
      // Recheck the proof target at write time. UNIQUE also prevents cross-account races.
      const { rows } = await pool.query(
        `UPDATE users SET google_sub = $1
         WHERE id = $2 AND google_sub IS NULL AND lower(email) = lower($3)
           AND password_hash IS NOT NULL AND password_hash = $4
           AND (SELECT count(*) FROM users WHERE lower(email) = lower($3)) = 1
         RETURNING id, display_name`, [sub, id, email, hash]);
      return identity(rows[0]);
    },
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
