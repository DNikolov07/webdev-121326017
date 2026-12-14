// Group screen: one group and its upcoming sessions, with loading, empty, error and success states.
// The owner also gets a form to schedule a session and a Delete button per session; nobody else sees either.
// The server decides who is the owner and enforces it: hiding the controls is only for the screen.
(() => {
  const groupId = (window.location.pathname.match(/^\/groups\/(\d+)\/?$/) || [])[1];

  const nameEl = document.getElementById('group-name');
  const meta = document.getElementById('group-meta');
  const status = document.getElementById('group-status');
  const errorBox = document.getElementById('group-error');
  const errorText = document.getElementById('group-error-text');
  const retry = document.getElementById('group-retry');
  const sessionsSection = document.getElementById('sessions-section');
  const sessionsStatus = document.getElementById('sessions-status');
  const list = document.getElementById('sessions-list');
  const scheduleSection = document.getElementById('schedule-section');
  const form = document.getElementById('schedule-form');
  const scheduleButton = document.getElementById('schedule-button');
  const scheduleError = document.getElementById('schedule-error');
  const scheduleDone = document.getElementById('schedule-done');
  // By id, not form.title: a form's own title property would shadow the input.
  const titleInput = document.getElementById('session-title');
  const placeInput = document.getElementById('session-place');
  const startsAtInput = document.getElementById('session-starts-at');
  const placeholders = list.innerHTML;

  // What the screen shows, from the last answer of the API plus what the owner did since.
  let sessions = [];
  let isOwner = false;

  const freePlacesText = (n) => (n === 1 ? '1 free place' : `${n} free places`);

  // In the reader's own time zone and language, e.g. "Sunday, 20 December 2026 at 18:00".
  const whenText = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });

  // A datetime-local value for now, so the picker starts at the present and not in the past.
  function localNow() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  }

  // The body as JSON, or null when it is not JSON.
  const jsonOf = (res) => res.json().catch(() => null);

  function showSessionsStatus() {
    sessionsStatus.textContent = sessions.length === 0
      ? (isOwner ? 'No upcoming sessions yet. Schedule the first one below.' : 'No upcoming sessions yet. Check back later.')
      : `${sessions.length} upcoming session${sessions.length === 1 ? '' : 's'}.`;
  }

  function sessionItem(session) {
    const li = document.createElement('li');
    li.className = 'card session-card';
    li.dataset.sessionId = session.id;

    const title = document.createElement('h3');
    title.id = `session-${session.id}-title`;
    title.textContent = session.title; // textContent, never innerHTML: titles are user input

    const time = document.createElement('p');
    time.className = 'session-card__time';
    const timeEl = document.createElement('time');
    timeEl.dateTime = session.startsAt;
    timeEl.textContent = whenText(session.startsAt);
    time.append(timeEl);

    const place = document.createElement('p');
    place.className = 'session-card__place';
    place.textContent = session.place;

    li.append(title, time, place);
    if (!isOwner) return li;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button--inline button--danger session-card__remove';
    button.textContent = 'Delete';
    button.setAttribute('aria-describedby', title.id); // "Delete", described by the session's title

    const error = document.createElement('p');
    error.className = 'message';
    error.setAttribute('role', 'alert');
    error.hidden = true;

    button.addEventListener('click', () => removeSession(session, { button, error }));
    li.append(button, error);
    return li;
  }

  function renderSessions() {
    sessions.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id - b.id);
    list.replaceChildren(...sessions.map(sessionItem));
    list.setAttribute('aria-busy', 'false');
    showSessionsStatus();
  }

  async function removeSession(session, { button, error }) {
    button.disabled = true;
    button.textContent = 'Deleting…';
    button.setAttribute('aria-busy', 'true');
    error.hidden = true;

    const fail = (text) => {
      button.disabled = false;
      button.textContent = 'Delete';
      button.removeAttribute('aria-busy');
      error.textContent = text;
      error.hidden = false;
    };

    let res;
    try {
      res = await fetch(`/api/sessions/${session.id}`, { method: 'DELETE', headers: { Accept: 'application/json' } });
    } catch {
      fail('Could not reach the server. Try again.');
      return;
    }
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }
    if (res.status === 204) {
      sessions = sessions.filter((s) => s.id !== session.id);
      renderSessions();
      sessionsStatus.textContent = `Session "${session.title}" deleted. ${sessionsStatus.textContent}`;
      return;
    }
    // 403 and 404 carry a sentence written for the user: "Only the group owner can do this", "Session not found".
    const body = await jsonOf(res);
    if ((res.status === 403 || res.status === 404) && typeof body?.error === 'string') {
      fail(body.error);
      return;
    }
    fail('Could not delete this session right now. Please try again.');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    scheduleError.hidden = true;
    scheduleDone.textContent = '';

    const showFormError = (text) => {
      scheduleError.textContent = text;
      scheduleError.hidden = false;
    };

    // The server checks the title, place and time too; this only catches a time the browser cannot read.
    const start = new Date(startsAtInput.value);
    if (!startsAtInput.value || Number.isNaN(start.getTime())) {
      showFormError('Choose a start date and time.');
      return;
    }

    scheduleButton.disabled = true;
    scheduleButton.textContent = 'Scheduling…';
    scheduleButton.setAttribute('aria-busy', 'true');
    const done = () => {
      scheduleButton.disabled = false;
      scheduleButton.textContent = 'Schedule session';
      scheduleButton.removeAttribute('aria-busy');
    };

    let res;
    try {
      res = await fetch(`/api/groups/${groupId}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        // The local time from the picker, sent as an ISO string with its offset (UTC, "Z").
        body: JSON.stringify({ title: titleInput.value, place: placeInput.value, startsAt: start.toISOString() }),
      });
    } catch {
      done();
      showFormError('Could not reach the server. Try again.');
      return;
    }
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }

    const body = await jsonOf(res);
    done();
    if (res.status === 201 && body?.session) {
      sessions.push(body.session);
      renderSessions();
      form.reset();
      startsAtInput.min = localNow();
      scheduleDone.textContent = `${body.message}: ${body.session.title}, ${whenText(body.session.startsAt)}.`;
      return;
    }
    // 400, 403, 404 and 409 carry a sentence written for the user, e.g. "There is already a session at that time".
    if ([400, 403, 404, 409].includes(res.status) && typeof body?.error === 'string') {
      showFormError(body.error);
      return;
    }
    showFormError('Could not schedule this session right now. Please try again.');
  });

  function showError(text, canRetry) {
    status.textContent = '';
    sessionsSection.hidden = true;
    scheduleSection.hidden = true;
    errorText.textContent = text;
    retry.hidden = !canRetry;
    errorBox.hidden = false;
  }

  async function load() {
    errorBox.hidden = true;
    sessionsSection.hidden = false;
    list.innerHTML = placeholders;
    list.setAttribute('aria-busy', 'true');
    sessionsStatus.textContent = '';
    status.textContent = 'Loading group…';

    if (!groupId) {
      showError('Group not found', false);
      return;
    }

    let res;
    try {
      res = await fetch(`/api/groups/${groupId}`, { headers: { Accept: 'application/json' } });
    } catch {
      showError('Could not reach the server. Check your connection and try again.', true);
      return;
    }
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }
    const body = await jsonOf(res);
    if (res.status === 404) {
      showError(typeof body?.error === 'string' ? body.error : 'Group not found', false);
      return;
    }
    if (!res.ok || !body?.group) {
      showError('This group could not be loaded right now. Please try again.', true);
      return;
    }

    status.textContent = '';
    nameEl.textContent = body.group.name;
    document.title = `${body.group.name} · Study Groups`;
    meta.textContent = `${body.group.courseCode} · ${freePlacesText(body.group.freePlaces)}`;
    isOwner = body.isOwner === true;
    sessions = body.sessions;
    scheduleSection.hidden = !isOwner;
    startsAtInput.min = localNow();
    renderSessions();
  }

  retry.addEventListener('click', load);
  load();
})();
