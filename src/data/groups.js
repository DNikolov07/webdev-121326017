// Data access for study groups. The only file that writes SQL about groups.

function createGroups(pool) {
  return {
    // Active groups with how many members each has. Read fresh on every call: no cache.
    async listActiveWithMemberCounts() {
      const { rows } = await pool.query(`
        SELECT g.id, g.name, g.course_code, g.max_members, count(m.user_id)::int AS member_count
          FROM groups g
          LEFT JOIN memberships m ON m.group_id = g.id
         WHERE g.status = 'active'
         GROUP BY g.id
         ORDER BY g.course_code, g.name, g.id`);
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        courseCode: r.course_code,
        maxMembers: r.max_members,
        memberCount: r.member_count,
      }));
    },

    // Runs fn inside one transaction that holds a lock on the group row, so two joins for the
    // last place take turns instead of both seeing a free place. fn makes every decision;
    // this only reads and writes. A throw from fn rolls everything back.
    async inGroupTransaction(groupId, fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          'SELECT id, status, max_members FROM groups WHERE id = $1 FOR UPDATE',
          [groupId],
        );
        const group = rows[0] ? { id: rows[0].id, status: rows[0].status, maxMembers: rows[0].max_members } : null;

        const result = await fn({
          group,
          async isMember(userId) {
            const { rowCount } = await client.query(
              'SELECT 1 FROM memberships WHERE group_id = $1 AND user_id = $2',
              [groupId, userId],
            );
            return rowCount > 0;
          },
          async countMembers() {
            const { rows: counted } = await client.query(
              'SELECT count(*)::int AS n FROM memberships WHERE group_id = $1',
              [groupId],
            );
            return counted[0].n;
          },
          async addMember(userId) {
            await client.query('INSERT INTO memberships (group_id, user_id) VALUES ($1, $2)', [groupId, userId]);
          },
        });

        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {}); // keep the original error, not a failed rollback
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

module.exports = { createGroups };
