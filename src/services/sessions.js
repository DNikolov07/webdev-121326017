// Rules for study sessions: only the owner of an active group schedules or removes them,
// and every member sees the upcoming ones. Knows nothing about HTTP or MCP.
const { MAX_GROUP_ID, freePlaces } = require('./groups');

// The messages a user sees. They live here so the HTTP API and the MCP server say the same thing.
const SCHEDULED = 'Session scheduled';
const MESSAGES = {
  group_not_found: 'Group not found',
  session_not_found: 'Session not found',
  forbidden: 'Only the group owner can do this',
  duplicate: 'There is already a session at that time',
};
const TITLE_MAX = 120;
const PLACE_MAX = 200;
const PLAN_MAX = 1000;

/**
 * A request the rules refuse. `code` is one of group_not_found, session_not_found, forbidden,
 * invalid or duplicate. An invalid request carries its own message, naming the field.
 */
class SessionError extends Error {
  constructor(code, message = MESSAGES[code]) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
  }
}

// Session ids are Postgres integers too, so the same range applies to both.
const validId = (id) => Number.isInteger(id) && id >= 1 && id <= MAX_GROUP_ID;

// The current time. Tests pass a fixed clock as deps.now.
const timeNow = (deps) => (deps.now ? deps.now() : new Date());

// A date and a time with seconds and milliseconds optional, and a time zone that must be there: Z or ±hh:mm.
// Without one the same text means a different instant on every machine.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

// An active group, or group_not_found. A closed group is treated as one that does not exist, as for joining.
async function activeGroup(groups, groupId) {
  if (!validId(groupId)) throw new SessionError('group_not_found');
  const group = await groups.findById(groupId);
  if (!group || group.status !== 'active') throw new SessionError('group_not_found');
  return group;
}

function requiredText(value, field, max) {
  if (typeof value !== 'string' || value.trim() === '') throw new SessionError('invalid', `${field} is required`);
  const text = value.trim();
  if (text.length > max) throw new SessionError('invalid', `${field} must be at most ${max} characters`);
  return text;
}

// The plan as the owner left it, trimmed, or null when there is none.
function optionalPlan(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new SessionError('invalid', 'Plan must be text');
  const text = value.trim();
  if (text.length > PLAN_MAX) throw new SessionError('invalid', `Plan must be at most ${PLAN_MAX} characters`);
  return text === '' ? null : text;
}

function futureStart(value, now) {
  const when = typeof value === 'string' && ISO_WITH_ZONE.test(value) ? new Date(value) : null;
  if (!when || Number.isNaN(when.getTime())) {
    throw new SessionError('invalid', 'Start time must be a date and time with a time zone');
  }
  if (when.getTime() <= now.getTime()) throw new SessionError('invalid', 'Start time must be in the future');
  return when;
}

/**
 * Schedules a session in an active group. Checked in this order: the group exists and is active,
 * the user owns it, the title, place, plan and start time are valid, and no other session of the group starts then.
 * The owner check comes before validation, so someone who may not schedule learns nothing from the answer.
 * The plan is optional: the text the owner wrote or edited after a suggestion, at most 1000 characters.
 * @param {{groups: object, sessions: object, now?: () => Date}} deps
 * @param {{userId: number, groupId: number, title: string, place: string, startsAt: string, plan?: string}} input startsAt in ISO form with a time zone
 * @returns {Promise<{message: string, session: {id: number, groupId: number, title: string, place: string, startsAt: string}}>}
 * @throws {SessionError}
 */
async function scheduleSession(deps, { userId, groupId, title, place, startsAt, plan }) {
  if (!validId(groupId)) throw new SessionError('group_not_found');
  return deps.groups.inGroupTransaction(groupId, async ({ group, sessions }) => {
    if (!group || group.status !== 'active') throw new SessionError('group_not_found');
    if (group.ownerId !== userId) throw new SessionError('forbidden');

    const cleanTitle = requiredText(title, 'Title', TITLE_MAX);
    const cleanPlace = requiredText(place, 'Place', PLACE_MAX);
    const cleanPlan = optionalPlan(plan);
    const when = futureStart(startsAt, timeNow(deps));

    if (await sessions.existsAt(group.id, when)) throw new SessionError('duplicate');
    let row;
    try {
      row = await sessions.insert({
        groupId: group.id, title: cleanTitle, place: cleanPlace, startsAt: when, ...(cleanPlan === null ? {} : { plan: cleanPlan }),
      });
    } catch (err) {
      // The unique constraint on (group_id, starts_at) is the last line of defence against two at once.
      if (err.code === '23505') throw new SessionError('duplicate');
      throw err;
    }
    return {
      message: SCHEDULED,
      session: { id: row.id, groupId: row.groupId, title: row.title, place: row.place, startsAt: row.startsAt },
    };
  });
}

/**
 * Removes a session. Only the owner of its active group may.
 * @param {{groups: object, sessions: object}} deps
 * @param {{userId: number, sessionId: number}} input
 * @returns {Promise<void>}
 * @throws {SessionError}
 */
async function deleteSession({ groups, sessions }, { userId, sessionId }) {
  if (!validId(sessionId)) throw new SessionError('session_not_found');
  const session = await sessions.findWithOwner(sessionId);
  if (!session) throw new SessionError('session_not_found');
  return groups.inGroupTransaction(session.groupId, async tx => {
    if (!tx.group || tx.group.status !== 'active') throw new SessionError('session_not_found');
    const current = await tx.sessions.findWithOwner(sessionId);
    if (!current || current.groupId !== tx.group.id) throw new SessionError('session_not_found');
    if (tx.group.ownerId !== userId) throw new SessionError('forbidden');
    if ((await tx.sessions.remove(sessionId)) === 0) throw new SessionError('session_not_found');
  });
}

/**
 * One active group with its upcoming sessions, soonest first, and whether the user owns it.
 * Any signed-in user may look, as anyone may see the list of groups.
 * @param {{groups: object, sessions: object, now?: () => Date}} deps
 * @param {{userId: number, groupId: number}} input
 * @returns {Promise<{group: {id: number, name: string, courseCode: string, freePlaces: number}, isOwner: boolean, sessions: Array<{id: number, title: string, place: string, startsAt: string}>}>}
 * @throws {SessionError}
 */
async function listGroupSessions(deps, { userId, groupId }) {
  const group = await activeGroup(deps.groups, groupId);
  const upcoming = await deps.sessions.listUpcomingForGroup(group.id, timeNow(deps));
  return {
    group: { id: group.id, name: group.name, courseCode: group.courseCode, freePlaces: freePlaces(group.maxMembers, group.memberCount) },
    isOwner: group.ownerId === userId,
    sessions: upcoming.map((s) => ({ id: s.id, title: s.title, place: s.place, startsAt: s.startsAt })),
  };
}

/**
 * The upcoming sessions of every active group the user is a member of, soonest first.
 * @param {{sessions: object, now?: () => Date}} deps
 * @param {{userId: number}} input
 * @returns {Promise<Array<{id: number, groupId: number, groupName: string, title: string, place: string, startsAt: string}>>}
 */
async function listUpcomingSessionsForUser(deps, { userId }) {
  const rows = await deps.sessions.listUpcomingForUser(userId, timeNow(deps));
  return rows.map((s) => ({ id: s.id, groupId: s.groupId, groupName: s.groupName, title: s.title, place: s.place, startsAt: s.startsAt }));
}

module.exports = {
  scheduleSession,
  deleteSession,
  listGroupSessions,
  listUpcomingSessionsForUser,
  SessionError,
  // For suggest.js, so a suggestion checks the group, the owner and the title exactly as scheduling does.
  activeGroup,
  requiredText,
  TITLE_MAX,
  PLAN_MAX,
};
