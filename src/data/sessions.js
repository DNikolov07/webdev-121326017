// Data access for study sessions. The only file that writes SQL about sessions.
// Times go in as Date and come out as ISO strings in UTC ("…Z"). Which sessions count as upcoming
// is the caller's `now`: the service decides, this only filters.

const toSession = (r) => ({
  id: r.id,
  groupId: r.group_id,
  title: r.title,
  place: r.place,
  startsAt: r.starts_at.toISOString(),
});

// Reads may use a pool. Group transactions pass their locked client for all session writes.
function createSessions(pool) {
  return {
    async existsAt(groupId, startsAt) {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM sessions WHERE group_id = $1 AND starts_at = $2',
        [groupId, startsAt],
      );
      return rowCount > 0;
    },

    // Throws the database error unchanged: a 23505 means the UNIQUE (group_id, starts_at) caught a duplicate.
    // plan is the owner's text, or NULL when there is none.
    async insert({ groupId, title, place, startsAt, plan = null }) {
      const { rows } = await pool.query(
        `INSERT INTO sessions (group_id, title, place, starts_at, plan) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, group_id, title, place, starts_at`,
        [groupId, title, place, startsAt, plan],
      );
      return toSession(rows[0]);
    },

    async listUpcomingForGroup(groupId, now) {
      const { rows } = await pool.query(
        `SELECT id, group_id, title, place, starts_at
           FROM sessions
          WHERE group_id = $1 AND starts_at > $2
          ORDER BY starts_at, id`,
        [groupId, now],
      );
      return rows.map(({ id, title, place, starts_at: startsAt }) => ({ id, title, place, startsAt: startsAt.toISOString() }));
    },

    // The first lookup locates the parent. Deletion re-reads on the locked client before authorizing.
    async findWithOwner(sessionId) {
      const { rows } = await pool.query(
        `SELECT s.id, s.group_id, g.owner_id
           FROM sessions s
           JOIN groups g ON g.id = s.group_id
          WHERE s.id = $1`,
        [sessionId],
      );
      return rows[0] ? { id: rows[0].id, groupId: rows[0].group_id, ownerId: rows[0].owner_id } : null;
    },

    // How many rows went: 1, or 0 if someone else removed it first.
    async remove(sessionId) {
      const { rowCount } = await pool.query('DELETE FROM sessions WHERE id = $1', [sessionId]);
      return rowCount;
    },

    // The upcoming sessions of every active group the user is a member of, soonest first.
    async listUpcomingForUser(userId, now) {
      const { rows } = await pool.query(
        `SELECT s.id, s.group_id, g.name AS group_name, s.title, s.place, s.starts_at
           FROM sessions s
           JOIN groups g ON g.id = s.group_id
           JOIN memberships m ON m.group_id = s.group_id AND m.user_id = $1
          WHERE g.status = 'active' AND s.starts_at > $2
          ORDER BY s.starts_at, s.id`,
        [userId, now],
      );
      return rows.map((r) => ({ ...toSession(r), groupName: r.group_name }));
    },
  };
}

module.exports = { createSessions };
