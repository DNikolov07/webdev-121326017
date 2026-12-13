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
  };
}

module.exports = { createGroups };
