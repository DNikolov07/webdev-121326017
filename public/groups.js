// Groups screen: loading, empty, error and success states for the list of active study groups.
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

  function card(group) {
    const li = document.createElement('li');
    li.className = 'card group-card';
    li.dataset.groupId = group.id;

    const name = document.createElement('h2');
    name.textContent = group.name; // textContent, never innerHTML: names are user input

    const course = document.createElement('p');
    course.className = 'group-card__course';
    course.textContent = group.courseCode;

    const free = document.createElement('p');
    free.className = group.freePlaces === 0 ? 'group-card__free group-card__free--full' : 'group-card__free';
    free.textContent = freePlacesText(group.freePlaces);

    li.append(name, course, free);
    return li;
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
