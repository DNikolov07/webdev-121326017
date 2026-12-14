// Groups screen: loading, empty, error and success states for the list of active study groups,
// and for the Join button on each card.
(() => {
  const list = document.getElementById('groups-list');
  const status = document.getElementById('groups-status');
  const errorBox = document.getElementById('groups-error');
  const errorText = document.getElementById('groups-error-text');
  const retry = document.getElementById('groups-retry');
  const placeholders = list.innerHTML;

  function freePlacesText(n) {
    if (n === 0) return 'Full · 0 free places';
    return n === 1 ? '1 free place' : `${n} free places`;
  }

  function showFreePlaces(free, n) {
    free.className = n === 0 ? 'group-card__free group-card__free--full' : 'group-card__free';
    free.textContent = freePlacesText(n);
  }

  function card(group) {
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
    showFreePlaces(free, group.freePlaces);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button group-card__join';
    button.textContent = 'Join';
    button.setAttribute('aria-describedby', name.id); // "Join", described by the group's name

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

    button.addEventListener('click', () => join(group.id, { button, free, done, error }));

    li.append(name, course, link, free, button, feedback);
    return li;
  }

  async function join(groupId, { button, free, done, error }) {
    button.disabled = true;
    button.textContent = 'Joining…';
    button.setAttribute('aria-busy', 'true');
    done.textContent = '';
    error.hidden = true;
    error.textContent = '';

    const fail = (text) => {
      button.disabled = false;
      button.textContent = 'Join';
      button.removeAttribute('aria-busy');
      error.textContent = text;
      error.hidden = false;
    };

    let res;
    try {
      res = await fetch(`/api/groups/${groupId}/join`, { method: 'POST', headers: { Accept: 'application/json' } });
    } catch {
      fail('Could not reach the server. Try again.');
      return;
    }
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      // Not JSON: fall through to the general message below.
    }

    if (res.status === 201 && body?.group) {
      showFreePlaces(free, body.group.freePlaces);
      button.textContent = 'Joined';
      button.removeAttribute('aria-busy');
      button.classList.add('group-card__join--done');
      done.textContent = body.message;
      return;
    }
    // 404 and 409 carry a sentence written for the student: "Group Full", "You are already in this group", "Group not found".
    if ((res.status === 404 || res.status === 409) && typeof body?.error === 'string') {
      fail(body.error);
      return;
    }
    fail('Could not join this group right now. Please try again.');
  }

  function showError(text) {
    list.replaceChildren();
    list.setAttribute('aria-busy', 'false');
    status.textContent = '';
    errorText.textContent = text;
    errorBox.hidden = false;
  }

  async function load() {
    errorBox.hidden = true;
    list.innerHTML = placeholders;
    list.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading study groups…';

    let res;
    try {
      res = await fetch('/api/groups', { headers: { Accept: 'application/json' } });
    } catch {
      showError('Could not reach the server. Check your connection and try again.');
      return;
    }
    if (res.status === 401) {
      window.location.assign('/login');
      return;
    }
    if (!res.ok) {
      showError('The study groups could not be loaded right now. Please try again.');
      return;
    }

    const { groups } = await res.json();
    list.replaceChildren(...groups.map(card));
    list.setAttribute('aria-busy', 'false');
    status.textContent = groups.length === 0
      ? 'No active study groups yet. Check back later, or ask a course mate to start one.'
      : `${groups.length} active study group${groups.length === 1 ? '' : 's'}.`;
  }

  retry.addEventListener('click', load);
  load();
})();
