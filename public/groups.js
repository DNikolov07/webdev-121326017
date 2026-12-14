// Groups screen: loading, empty, error and success states for the list of active study groups,
// and for joining or leaving a group.
(() => {
  const list = document.getElementById('groups-list');
  const status = document.getElementById('groups-status');
  const errorBox = document.getElementById('groups-error');
  const errorText = document.getElementById('groups-error-text');
  const retry = document.getElementById('groups-retry');
  const placeholders = list.innerHTML;
  const search = document.getElementById('groups-search');
  const courseInput = document.getElementById('course-code');
  const showAll = document.getElementById('groups-show-all');
  let submittedCourse;
  let latestRequest = 0;
  // A new search can replace a card while its membership request is still in flight.
  const pending = new Map();
  const cards = new Map();

  function freePlacesText(n) {
    if (n === 0) return 'Full · 0 free places';
    return n === 1 ? '1 free place' : `${n} free places`;
  }

  function showFreePlaces(free, n) {
    free.className = n === 0 ? 'group-card__free group-card__free--full' : 'group-card__free';
    free.textContent = freePlacesText(n);
  }

  function card(group, eligible) {
    const li = document.createElement('li');
    li.className = 'card group-card';
    li.dataset.groupId = group.id;

    const name = document.createElement('h2');
    name.id = `group-${group.id}-name`;
    name.textContent = group.name; // textContent, never innerHTML: names are user input

    const course = document.createElement('p');
    course.className = 'group-card__course';
    course.textContent = group.courseCode;

    const link = document.createElement('a');
    link.className = 'group-card__link';
    link.href = `/groups/${group.id}`;
    link.textContent = 'View sessions';
    link.setAttribute('aria-describedby', name.id); // "View sessions", described by the group's name

    const free = document.createElement('p');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button group-card__join';
    button.textContent = 'Join';
    button.setAttribute('aria-describedby', name.id); // "Join", described by the group's name

    const leave = document.createElement('button');
    leave.type = 'button';
    leave.className = 'button button--secondary';
    leave.textContent = 'Leave group';
    leave.setAttribute('aria-describedby', name.id);

    // Success is announced politely; a refusal is an alert. Both stay empty until the student acts.
    const done = document.createElement('p');
    done.className = 'group-card__done';
    done.setAttribute('role', 'status');

    const error = document.createElement('p');
    error.className = 'message';
    error.setAttribute('role', 'alert');
    error.hidden = true;

    const feedback = document.createElement('div');
    feedback.className = 'group-card__feedback';
    feedback.append(done, error);

    let joined = false;
    let canLeave;
    function update(count, allowed) {
      showFreePlaces(free, count);
      if (allowed === canLeave) return;
      canLeave = allowed;
      const focused = document.activeElement;
      li.replaceChildren(name, course, link, free, button, ...(canLeave ? [leave] : []), feedback);
      if (focused === link || focused === button) focused.focus();
      if (focused === leave && !canLeave) button.focus();
    }

    function controls() {
      const action = pending.get(group.id);
      button.disabled = !!action || joined;
      leave.disabled = !!action;
      button.textContent = action === 'join' ? 'Joining…' : joined ? 'Joined' : 'Join';
      leave.textContent = action === 'leave' ? 'Leaving…' : 'Leave group';
      button.className = 'button group-card__join' + (joined ? ' group-card__join--done' : '');
      for (const [control, kind] of [[button, 'join'], [leave, 'leave']]) {
        if (action === kind) control.setAttribute('aria-busy', 'true');
        else control.removeAttribute('aria-busy');
      }
    }

    function finish(action, result, problem) {
      if (result) {
        joined = action === 'join';
        update(result.group.freePlaces, action === 'leave' ? false : canLeave);
        done.textContent = result.message;
      } else {
        error.textContent = problem;
        error.hidden = false;
      }
      controls();
      // Don't take focus back if the student has moved elsewhere.
      if (document.body && document.activeElement === document.body) {
        if (problem && action === 'leave' && canLeave) leave.focus();
        else if (joined) link.focus();
        else button.focus();
      }
    }

    function start(action) {
      if (pending.has(group.id)) return;
      if (action === 'leave' && !window.confirm(`Leave ${group.name}? Someone else may take your place.`)) return;
      pending.set(group.id, action);
      done.textContent = '';
      error.hidden = true;
      error.textContent = '';
      controls();
      changeMembership(group.id, action);
    }

    button.addEventListener('click', () => start('join'));
    leave.addEventListener('click', () => start('leave'));
    controls();
    update(group.freePlaces, eligible);
    cards.set(group.id, { update, finish });
    return li;
  }

  async function changeMembership(id, action) {
    const leaving = action === 'leave';
    const endpoint = leaving ? 'membership' : 'join';
    let result;
    let problem;
    try {
      const res = await fetch(`/api/groups/${id}/${endpoint}`, {
        method: leaving ? 'DELETE' : 'POST',
        headers: { Accept: 'application/json' },
      });
      if (res.status === 401) {
        window.location.assign('/login');
        return;
      }
      const body = await res.json().catch(() => null);
      if (res.status === (leaving ? 200 : 201) && body?.group) {
        result = body;
      } else {
        problem = typeof body?.error === 'string' ? body.error : `Could not ${action} this group right now. Please try again.`;
      }
    } catch {
      problem = 'Could not reach the server. Try again.';
    } finally {
      pending.delete(id);
    }
    cards.get(id)?.finish(action, result, problem);
    if (result) load(true);
  }

  function showError(text) {
    if (!cards.size) list.replaceChildren();
    list.setAttribute('aria-busy', 'false');
    status.textContent = '';
    errorText.textContent = text;
    errorBox.hidden = false;
  }

  async function load(refresh = false) {
    const request = ++latestRequest;
    const filtered = submittedCourse !== undefined;
    const query = filtered ? '?' + new URLSearchParams({ courseCode: submittedCourse }) : '';
    errorBox.hidden = true;
    if (!refresh || !cards.size) {
      cards.clear();
      list.innerHTML = placeholders;
      status.textContent = 'Loading study groups…';
    }
    list.setAttribute('aria-busy', 'true');

    let res;
    try {
      res = await fetch('/api/groups' + query, { headers: { Accept: 'application/json' } });
    } catch {
      if (request !== latestRequest) return;
      showError('Could not reach the server. Check your connection and try again.');
      return;
    }
    if (request !== latestRequest) return;
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }
    const body = res.ok ? await res.json().catch(() => null) : null;
    if (request !== latestRequest) return;
    if (!Array.isArray(body?.groups)) {
      showError('The study groups could not be loaded right now. Please try again.');
      return;
    }

    const { groups, leaveableGroupIds } = body;
    const eligible = new Set(leaveableGroupIds);
    // Keep existing cards during a refresh so live feedback and keyboard focus survive.
    if (refresh && cards.size && cards.size === groups.length && groups.every(g => cards.has(g.id))) {
      for (const group of groups) cards.get(group.id).update(group.freePlaces, eligible.has(group.id));
    } else {
      cards.clear();
      list.replaceChildren(...groups.map(group => card(group, eligible.has(group.id))));
    }
    list.setAttribute('aria-busy', 'false');
    if (groups.length === 0) {
      status.textContent = filtered
        ? 'No study groups found for this course'
        : 'No active study groups yet. Check back later, or ask a course mate to start one.';
    } else {
      status.textContent = `${groups.length} active study group${groups.length === 1 ? '' : 's'}.`;
    }
  }

  function setupCreation() {
    const byId = id => document.getElementById('create-' + id);
    const form = byId('form');
    const toggle = byId('toggle');
    const panel = byId('panel');
    const cancel = byId('cancel');
    const submit = byId('submit');
    const error = byId('error');
    const progress = byId('progress');
    const success = byId('success');
    const link = byId('link');
    const fields = { name: byId('name'), courseCode: byId('course'), maxMembers: byId('capacity') };
    const hints = { name: '', courseCode: 'course-hint', maxMembers: 'capacity-hint' };
    let busy = false;

    function clearError() {
      error.hidden = true;
      error.textContent = '';
      for (const [key, input] of Object.entries(fields)) {
        input.removeAttribute('aria-invalid');
        if (hints[key]) input.setAttribute('aria-describedby', hints[key]);
        else input.removeAttribute('aria-describedby');
      }
    }

    function showProblem(message, field) {
      error.textContent = message;
      error.hidden = false;
      if (Object.hasOwn(fields, field)) {
        const input = fields[field];
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', (hints[field] + ' create-error').trim());
        input.focus();
      }
    }

    function setOpen(open) {
      if (busy) return;
      clearError();
      toggle.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
      if (open) fields.name.focus();
      else for (const input of Object.values(fields)) input.value = '';
    }

    function close() {
      setOpen(false);
      toggle.focus();
    }

    toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
    cancel.addEventListener('click', close);

    function setBusy(value) {
      busy = value;
      form.setAttribute('aria-busy', String(value));
      for (const control of [toggle, submit, cancel, ...Object.values(fields)]) control.disabled = value;
      progress.textContent = value ? 'Creating group…' : '';
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      clearError();
      const name = fields.name.value.trim();
      const courseCode = fields.courseCode.value.trim();
      const maxMembers = Number(fields.maxMembers.value);
      if (!name || name.length > 120 || /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(name)) {
        return showProblem('Enter a single-line group title of 1 to 120 characters.', 'name');
      }
      if (!/^[A-Za-z][A-Za-z0-9]{0,19}$/.test(courseCode)) {
        return showProblem('Use 1 to 20 letters or digits, starting with a letter (for example CS201).', 'courseCode');
      }
      if (!Number.isInteger(maxMembers) || maxMembers < 1 || maxMembers > 100) {
        return showProblem('Enter a whole number from 1 to 100.', 'maxMembers');
      }

      setBusy(true);
      success.textContent = '';
      link.hidden = true;
      let res, body;
      try {
        res = await fetch('/api/groups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': byId('csrf').value },
          body: JSON.stringify({ name, courseCode, maxMembers }),
        });
        body = await res.json().catch(() => null);
      } catch {
        // The server might already have committed. Never replay a creation request.
        res = null;
      } finally {
        setBusy(false);
      }
      if (res?.status === 401) return window.location.assign('/login');
      if (res?.status === 403) return showProblem('Reload the page before creating a group.');
      if (res?.status === 400 && body?.error) return showProblem(body.error, body.field);
      const group = body?.group;
      if (res?.status !== 201 || !Number.isInteger(group?.id)) {
        return showProblem('Could not confirm creation. Check the list before trying again.');
      }

      setOpen(false);
      success.textContent = `Study group created: ${group.name} · ${group.courseCode} · ${freePlacesText(group.freePlaces)}. `;
      link.href = '/groups/' + group.id;
      link.hidden = false;
      link.focus();
      load(true);
    });
  }

  setupCreation();
  search.addEventListener('submit', (event) => {
    event.preventDefault();
    submittedCourse = courseInput.value;
    load();
  });
  showAll.addEventListener('click', () => {
    courseInput.value = '';
    submittedCourse = undefined;
    load();
  });
  retry.addEventListener('click', () => load(cards.size > 0));
  load();
})();
