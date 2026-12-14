// Rules for creating, listing, joining and leaving study groups. Knows nothing about HTTP or MCP.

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

const LEAVE_MESSAGES = {
  not_found: JOIN_MESSAGES.not_found,
  owner: 'Group owners cannot leave their group',
  not_member: 'You are not in this group',
};

class LeaveError extends Error {
  constructor(code) {
    super(LEAVE_MESSAGES[code]);
    this.name = 'LeaveError';
    this.code = code;
  }
}

// The largest id a Postgres integer column can hold. A larger id cannot name a group.
const MAX_GROUP_ID = 2147483647;
const validGroupId = id => Number.isInteger(id) && id >= 1 && id <= MAX_GROUP_ID;
const isOwner = (group, userId) => group.ownerId === userId;

// Never negative, even if a group was shrunk below its current member count.
const freePlaces = (maxMembers, memberCount) => Math.max(0, maxMembers - memberCount);

class CreateGroupError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'CreateGroupError';
    this.field = field;
  }
}

// The authenticated user is a separate argument, never a property of the submitted form.
async function createGroup({ groups }, userId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['name', 'courseCode', 'maxMembers'].includes(key))) {
    throw new CreateGroupError('Submit only the group title, course code and maximum participants.');
  }
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120 || /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(name)) {
    throw new CreateGroupError('Enter a single-line group title of 1 to 120 characters.', 'name');
  }
  const course = typeof input.courseCode === 'string' ? input.courseCode.trim() : '';
  if (!/^[A-Za-z][A-Za-z0-9]{0,19}$/.test(course)) {
    throw new CreateGroupError('Use 1 to 20 letters or digits, starting with a letter (for example CS201).', 'courseCode');
  }
  const { maxMembers } = input;
  if (!Number.isInteger(maxMembers) || maxMembers < 1 || maxMembers > 100) {
    throw new CreateGroupError('Enter a whole number from 1 to 100.', 'maxMembers');
  }
  const saved = await groups.insertWithOwner({ name, courseCode: course.toUpperCase(), maxMembers, ownerId: userId });
  return {
    message: 'Study group created',
    group: { id: saved.id, name: saved.name, courseCode: saved.courseCode, freePlaces: freePlaces(saved.maxMembers, 1) },
  };
}

// Course codes are compared without regard to case or surrounding spaces: " cs201 " is CS201.
const sameCourse = (a, b) => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * The active study groups, each with its free places, optionally for one course only.
 * @param {{groups: {listActiveWithMemberCounts(): Promise<Array<{id: number, name: string, courseCode: string, maxMembers: number, memberCount: number}>>}}} deps
 * @param {{courseCode?: string|string[]}} [filter] omission selects all courses, blank or repeated values select none
 * @returns {Promise<Array<{id: number, name: string, courseCode: string, freePlaces: number}>>}
 */
async function listActiveGroups(deps, { courseCode } = {}) {
  return (await listGroupsForViewer(deps, { courseCode })).groups;
}

// Only the matching groups contribute IDs. Keep viewer information out of the public group objects.
async function listGroupsForViewer({ groups }, { courseCode, userId }) {
  if (courseCode !== undefined && (typeof courseCode !== 'string' || !courseCode.trim())) {
    return { groups: [], leaveableGroupIds: [] };
  }
  const rows = await groups.listActiveWithMemberCounts(userId);
  const wanted = courseCode === undefined ? rows : rows.filter((g) => sameCourse(g.courseCode, courseCode));
  const visible = wanted.map((g) => ({
    id: g.id,
    name: g.name,
    courseCode: g.courseCode,
    freePlaces: freePlaces(g.maxMembers, g.memberCount),
  }));
  const leaveableGroupIds = wanted.filter(g => g.isMember && !isOwner(g, userId)).map(g => g.id);
  return { groups: visible, leaveableGroupIds };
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
  if (!validGroupId(groupId)) throw new JoinError('not_found');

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

async function leaveGroup({ groups }, { userId, groupId }) {
  if (!validGroupId(groupId)) throw new LeaveError('not_found');

  return groups.inGroupTransaction(groupId, async (tx) => {
    if (!tx.group || tx.group.status !== 'active') throw new LeaveError('not_found');
    if (isOwner(tx.group, userId)) throw new LeaveError('owner');

    const removed = await tx.removeMember(userId);
    if (removed === 0) throw new LeaveError('not_member');
    if (removed !== 1) throw new Error('Unexpected number of memberships removed');

    const memberCount = await tx.countMembers();
    return {
      message: 'You left this group',
      group: { id: tx.group.id, freePlaces: freePlaces(tx.group.maxMembers, memberCount) },
    };
  });
}

module.exports = { createGroup, CreateGroupError, listActiveGroups, listGroupsForViewer, joinGroup, JoinError, leaveGroup, LeaveError, MAX_GROUP_ID, freePlaces };
