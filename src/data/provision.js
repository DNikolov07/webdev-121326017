// One client holds the write exclusion lock until commit or rollback.
async function insertIfEmpty(pool, { users, groups, sessions }) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query(`LOCK TABLE public.users, public.groups, public.memberships,
      public.sessions, public.mcp_tokens IN SHARE ROW EXCLUSIVE MODE NOWAIT`);
    const { rows } = await client.query(`SELECT
      EXISTS (SELECT FROM public.users) OR EXISTS (SELECT FROM public.groups)
      OR EXISTS (SELECT FROM public.memberships) OR EXISTS (SELECT FROM public.sessions)
      OR EXISTS (SELECT FROM public.mcp_tokens) AS occupied`);
    if (rows[0].occupied !== false) {
      await client.query('ROLLBACK');
      return false;
    }

    const userIds = [];
    for (const user of users) {
      const result = await client.query(
        'INSERT INTO public.users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING id',
        [user.email, user.hash, user.name]);
      userIds.push(result.rows[0].id);
    }
    const groupIds = [];
    for (const group of groups) {
      const result = await client.query(
        'INSERT INTO public.groups (name, course_code, max_members, status, owner_id) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [group.name, group.course, group.max, group.status, userIds[group.owner]]);
      const id = result.rows[0].id;
      groupIds.push(id);
      for (const member of group.members) {
        await client.query('INSERT INTO public.memberships (group_id, user_id) VALUES ($1,$2)', [id, userIds[member]]);
      }
    }
    for (const session of sessions) {
      await client.query(
        'INSERT INTO public.sessions (group_id, title, place, starts_at) VALUES ($1,$2,$3,$4)',
        [groupIds[session.group], session.title, session.place, session.startsAt]);
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

module.exports = { insertIfEmpty };
