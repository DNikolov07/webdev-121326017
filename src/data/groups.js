// Data access for study groups. The only file that writes SQL about groups.

const { createSessions } = require('./sessions');

function createGroups(pool) {
  return {
    async insertWithOwner({ name, courseCode, maxMembers, ownerId }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows: [group] } = await client.query(
          `INSERT INTO groups (name, course_code, max_members, owner_id)
           VALUES ($1, $2, $3, $4) RETURNING id, name, course_code, max_members`,
          [name, courseCode, maxMembers, ownerId],
        );
        const { rowCount } = await client.query(
          'INSERT INTO memberships (group_id, user_id) VALUES ($1, $2)', [group.id, ownerId],
        );
        if (rowCount !== 1) throw new Error('Missing organizer membership');
        await client.query('COMMIT');
        return { id: group.id, name: group.name, courseCode: group.course_code, maxMembers: group.max_members };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    // Active groups with how many members each has. Read fresh on every call: no cache.
    async listActiveWithMemberCounts(userId = null) {
      const { rows } = await pool.query(`
        SELECT g.id, g.name, g.course_code, g.max_members, g.owner_id,
               count(m.user_id)::int AS member_count,
               count(*) FILTER (WHERE m.user_id = $1) > 0 AS is_member
          FROM groups g
          LEFT JOIN memberships m ON m.group_id = g.id
         WHERE g.status = 'active'
         GROUP BY g.id
         ORDER BY g.course_code, g.name, g.id`, [userId]);
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        courseCode: r.course_code,
        maxMembers: r.max_members,
        memberCount: r.member_count,
        ownerId: r.owner_id,
        isMember: r.is_member,
      }));
    },

    // One group of any status, with its owner and member count, or null. The service decides what a status means.
    async findById(groupId) {
      const { rows } = await pool.query(`
        SELECT g.id, g.name, g.course_code, g.status, g.owner_id, g.max_members, count(m.user_id)::int AS member_count
          FROM groups g
          LEFT JOIN memberships m ON m.group_id = g.id
         WHERE g.id = $1
         GROUP BY g.id`, [groupId]);
      const r = rows[0];
      if (!r) return null;
      return {
        id: r.id,
        name: r.name,
        courseCode: r.course_code,
        status: r.status,
        ownerId: r.owner_id,
        maxMembers: r.max_members,
        memberCount: r.member_count,
      };
    },

    // Edits, joins and cancellations take turns under the same group row lock. fn makes every decision;
    // this only reads and writes. A throw from fn rolls everything back.
    async inGroupTransaction(groupId, fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          'SELECT id, status, max_members, owner_id FROM groups WHERE id = $1 FOR UPDATE',
          [groupId],
        );
        const row = rows[0];
        const group = row ? { id: row.id, status: row.status, maxMembers: row.max_members, ownerId: row.owner_id } : null;

        const result = await fn({
          group,
          sessions: createSessions(client),
          async close() {
            const result = await client.query(
              "UPDATE groups SET status = 'closed' WHERE id = $1 RETURNING id, status", [groupId],
            );
            if (result.rowCount !== 1) throw new Error('Expected one group to close');
            return result.rows[0];
          },
          async listMembers() {
            const { rows } = await client.query(
              `SELECT u.display_name AS "displayName"
                 FROM memberships m JOIN users u ON u.id = m.user_id
                WHERE m.group_id = $1
                ORDER BY u.display_name, u.id`, [groupId],
            );
            return rows;
          },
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
          async update({ name, courseCode, maxMembers }) {
            const { rows: [saved] } = await client.query(
              `UPDATE groups SET name = $1, course_code = $2, max_members = $3
               WHERE id = $4 RETURNING id, name, course_code, max_members`,
              [name, courseCode, maxMembers, groupId],
            );
            if (!saved) throw new Error('Locked group update returned no row');
            return { id: saved.id, name: saved.name, courseCode: saved.course_code, maxMembers: saved.max_members };
          },
          async addMember(userId) {
            await client.query('INSERT INTO memberships (group_id, user_id) VALUES ($1, $2)', [groupId, userId]);
          },
          async removeMember(userId) {
            const { rowCount } = await client.query(
              'DELETE FROM memberships WHERE group_id = $1 AND user_id = $2',
              [groupId, userId],
            );
            return rowCount;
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

// Diagnostic for integration tests observing lock ordering from a third connection.
async function isBlockedBy(pool, waiter, blocker) {
  const { rows } = await pool.query(
    'SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS blocked', [waiter, blocker],
  );
  return rows[0].blocked;
}

module.exports = { createGroups, isBlockedBy };
