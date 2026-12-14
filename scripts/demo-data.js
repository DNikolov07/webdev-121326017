const USERS = [
  { email: 'ana@example.com', name: 'Ana Petrova' },
  { email: 'boris@example.com', name: 'Boris Ivanov' },
  { email: 'carla@example.com', name: 'Carla Dimitrova' }, // in no group: a student who has not joined anything yet
];

// owner is an index into USERS; members are indexes into USERS
const GROUPS = [
  { name: 'Algorithms exam prep', course: 'CS201', max: 5, status: 'active', owner: 0, members: [0, 1] },
  { name: 'Databases weekly',     course: 'CS305', max: 4, status: 'active', owner: 1, members: [1] },
  { name: 'Linear algebra duo',   course: 'MA102', max: 2, status: 'active', owner: 0, members: [0, 1] }, // full
  { name: 'Old networks group',   course: 'CS310', max: 6, status: 'closed', owner: 1, members: [1] },
];

// group is an index into GROUPS; inDays is counted from the moment the seed runs, so "upcoming" stays true.
// Listed out of order on purpose: whoever shows them must sort by start time.
const SESSIONS = [
  { group: 0, title: 'Graphs and shortest paths', place: 'Library room 2', inDays: 3 },
  { group: 0, title: 'Sorting and recursion',     place: 'Room 101',       inDays: 1 },
  { group: 0, title: 'Big-O warm-up',             place: 'Library room 2', inDays: -1 }, // past: never listed as upcoming
];

// A whole minute inDays from now.
const startsIn = (inDays) => new Date(Math.floor((Date.now() + inDays * 86400000) / 60000) * 60000);

module.exports = { USERS, GROUPS, SESSIONS, startsIn };
