// Rules for listing study groups. Knows nothing about HTTP or MCP.

/**
 * The active study groups, each with its free places.
 * @param {{groups: {listActiveWithMemberCounts(): Promise<Array<{id: number, name: string, courseCode: string, maxMembers: number, memberCount: number}>>}}} deps
 * @returns {Promise<Array<{id: number, name: string, courseCode: string, freePlaces: number}>>}
 */
async function listActiveGroups({ groups }) {
  const rows = await groups.listActiveWithMemberCounts();
  return rows.map((g) => ({
    id: g.id,
    name: g.name,
    courseCode: g.courseCode,
    // Never negative, even if a group was shrunk below its current member count.
    freePlaces: Math.max(0, g.maxMembers - g.memberCount),
  }));
}

module.exports = { listActiveGroups };
