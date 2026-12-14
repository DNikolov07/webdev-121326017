// Rules for listing and joining study groups. Knows nothing about HTTP or MCP.

// The messages a student sees. They live here so the HTTP API and the MCP server say the same thing.
const JOINED = 'You joined this group';
const JOIN_MESSAGES = {
  not_found: 'Group not found',
  already_member: 'You are already in this group',
  full: 'Group Full',
};

/** A join that the rules refuse. `code` is one of not_found, already_member, full. */
class JoinError extends Error {
  constructor(code) {
    super(JOIN_MESSAGES[code]);
    this.name = 'JoinError';
    this.code = code;
  }
}

// The largest id a Postgres integer column can hold. A larger id cannot name a group.
const MAX_GROUP_ID = 2147483647;

// Never negative, even if a group was shrunk below its current member count.
const freePlaces = (maxMembers, memberCount) => Math.max(0, maxMembers - memberCount);

// Course codes are compared without regard to case or surrounding spaces: " cs201 " is CS201.
const sameCourse = (a, b) => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * The active study groups, each with its free places, optionally for one course only.
 * @param {{groups: {listActiveWithMemberCounts(): Promise<Array<{id: number, name: string, courseCode: string, maxMembers: number, memberCount: number}>>}}} deps
 * @param {{courseCode?: string}} [filter] without a course code, every course
 * @returns {Promise<Array<{id: number, name: string, courseCode: string, freePlaces: number}>>}
 */
async function listActiveGroups({ groups }, { courseCode } = {}) {
  const rows = await groups.listActiveWithMemberCounts();
  const wanted = courseCode === undefined ? rows : rows.filter((g) => sameCourse(g.courseCode, courseCode));
  return wanted.map((g) => ({
    id: g.id,
    name: g.name,
    courseCode: g.courseCode,
    freePlaces: freePlaces(g.maxMembers, g.memberCount),
  }));
}

/**
 * Adds a student to an active study group that still has a free place.
 * Checked in this order, inside one transaction that locks the group:
 * the group must exist and be active, the student must not be a member yet, and a place must be free.
 * @param {{groups: {inGroupTransaction: Function}}} deps
 * @param {{userId: number, groupId: number}} input
 * @returns {Promise<{message: string, group: {id: number, freePlaces: number}}>}
 * @throws {JoinError}
 */
async function joinGroup({ groups }, { userId, groupId }) {
  if (!Number.isInteger(groupId) || groupId < 1 || groupId > MAX_GROUP_ID) throw new JoinError('not_found');

  return groups.inGroupTransaction(groupId, async (tx) => {
    if (!tx.group || tx.group.status !== 'active') throw new JoinError('not_found');
    // Before the full check: a member of a full group is told they are already in it.
    if (await tx.isMember(userId)) throw new JoinError('already_member');

    const memberCount = await tx.countMembers();
    if (memberCount >= tx.group.maxMembers) throw new JoinError('full');

    try {
      await tx.addMember(userId);
    } catch (err) {
      // The primary key on memberships is the last line of defence against a double join.
      if (err.code === '23505') throw new JoinError('already_member');
      throw err;
    }

    return { message: JOINED, group: { id: tx.group.id, freePlaces: freePlaces(tx.group.maxMembers, memberCount + 1) } };
  });
}

module.exports = { listActiveGroups, joinGroup, JoinError, MAX_GROUP_ID, freePlaces };
