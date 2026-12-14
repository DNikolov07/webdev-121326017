// The project's MCP tools: open_groups, join_group and my_upcoming_sessions.
// Each tool calls the same service function the HTTP API calls, so the same rules and messages apply.
// The caller is the owner of MCP_TOKEN, checked on every call. Nothing here talks to the database:
// the data layer is handed in through getDeps, which server.js builds only when a project tool is first called.
const { listActiveGroups, joinGroup, JoinError } = require('../src/services/groups');
const { listUpcomingSessionsForUser, SessionError } = require('../src/services/sessions');
const { userIdForToken, TokenError } = require('../src/services/tokens');

// Shown when the database cannot be reached or something else goes wrong. The details go to stderr only.
const UNAVAILABLE = 'Could not reach the database right now';
const NO_GROUPS = 'No study groups found for this course';
const COURSE_REQUIRED = 'courseCode is required';
const NO_SESSIONS = 'You have no upcoming study sessions';

const projectTools = [
  {
    name: 'open_groups',
    description: 'Lists the active study groups for one course code (for example CS201) that a student can still join, each with its id and number of free places. Use this before join_group to find a group id.',
    inputSchema: {
      type: 'object',
      properties: { courseCode: { type: 'string', description: 'The course code, for example CS201' } },
      required: ['courseCode'],
    },
  },
  {
    name: 'join_group',
    description: 'Adds the owner of this MCP token to an active study group by its id, if the group has a free place and they are not in it yet. Returns "You joined this group", or the reason it was refused.',
    inputSchema: {
      type: 'object',
      properties: { groupId: { type: 'integer', description: 'The id of the group, as open_groups lists it' } },
      required: ['groupId'],
    },
  },
  {
    name: 'my_upcoming_sessions',
    description: 'Lists the upcoming study sessions of every group the owner of this MCP token is a member of, soonest first, each with its start time (ISO 8601, UTC), group, title and place. Past sessions are left out. Takes no arguments.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function toolResult(id, text, isError, structuredContent) {
  const result = { content: [{ type: 'text', text }], isError };
  if (structuredContent !== undefined) result.structuredContent = structuredContent;
  return { jsonrpc: '2.0', id, result };
}

const freePlacesText = (n) => `${n} free place${n === 1 ? '' : 's'}`;

/**
 * The handler for tools/call on the project tools, acting as the owner of `token`.
 * @param {{token: string|undefined, getDeps: () => {groups: object, tokens: object}}} options
 * @returns {(msg: object) => Promise<object>} the JSON-RPC reply
 */
function createHandler({ token, getDeps }) {
  // The token is checked by the service. A blank one is refused before getDeps is ever called,
  // so a server with no token and no database still answers with the token message.
  const lazyTokens = { findUserIdByHash: (hash) => getDeps().tokens.findUserIdByHash(hash) };
  const caller = () => userIdForToken({ tokens: lazyTokens }, token);

  const run = {
    async open_groups(args) {
      await caller();
      if (typeof args.courseCode !== 'string' || args.courseCode.trim() === '') return [COURSE_REQUIRED, true];
      const groups = await listActiveGroups({ groups: getDeps().groups }, { courseCode: args.courseCode });
      if (groups.length === 0) return [NO_GROUPS, false, { groups }];
      const lines = groups.map((g) => `#${g.id} ${g.name} (${g.courseCode}): ${freePlacesText(g.freePlaces)}`);
      return [lines.join('\n'), false, { groups }];
    },

    async join_group(args) {
      const userId = await caller();
      const result = await joinGroup({ groups: getDeps().groups }, { userId, groupId: args.groupId });
      return [result.message, false, result];
    },

    async my_upcoming_sessions() {
      const userId = await caller();
      const sessions = await listUpcomingSessionsForUser({ sessions: getDeps().sessions }, { userId });
      if (sessions.length === 0) return [NO_SESSIONS, false, { sessions }];
      const lines = sessions.map((s) => `${s.startsAt} · ${s.groupName} · ${s.title} · ${s.place}`);
      return [lines.join('\n'), false, { sessions }];
    },
  };

  return async function handle(msg) {
    const name = msg.params.name;
    const args = msg.params.arguments || {};
    if (!Object.hasOwn(run, name)) {
      return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool: ' + name } };
    }
    try {
      const [text, isError, structured] = await run[name](args);
      return toolResult(msg.id, text, isError, structured);
    } catch (err) {
      // A refusal from the rules: the service's own message, unchanged.
      if (err instanceof TokenError || err instanceof JoinError || err instanceof SessionError) {
        return toolResult(msg.id, err.message, true);
      }
      console.error(`${name} failed: ${err.message}`);
      return toolResult(msg.id, UNAVAILABLE, true);
    }
  };
}

module.exports = { projectTools, createHandler };
