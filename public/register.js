(() => {
  // A restored tab may hold controls and a token from a replaced session.
  globalThis.addEventListener?.('pageshow', event => {
    if (event.persisted) window.location.reload();
  });
  const byId = id => document.getElementById(id);
  const fields = ['displayName', 'email', 'password', 'passwordConfirmation'];
  const form = byId('register');
  const status = byId('status');
  const error = byId('error');
  const button = byId('submit');
  let pending = false;

  const google = byId('google-start');
  google?.addEventListener('click', async () => {
    if (pending) return;
    pending = true;
    button.disabled = google.disabled = true;
    form.setAttribute('aria-busy', 'true');
    error.textContent = '';
    status.textContent = 'Opening Google…';
    byId('password').value = byId('passwordConfirmation').value = '';
    try {
      const response = await fetch('/auth/google/register/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="google-start-csrf"]').content },
        body: '{}',
      });
      const result = await response.json();
      if (response.ok && typeof result.authorizationUrl === 'string') {
        window.location.assign(result.authorizationUrl);
        return;
      }
      const wait = response.headers.get('Retry-After');
      error.textContent = (result.error || 'Could not open Google.') + (wait ? ' Try again in ' + wait + ' seconds.' : '');
    } catch {
      error.textContent = 'Could not open Google. Check your connection and reload the page.';
    }
    byId('reload').hidden = false;
    status.textContent = '';
    button.disabled = google.disabled = pending = false;
    form.setAttribute('aria-busy', 'false');
    error.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    pending = true;
    const body = {};
    for (const field of fields) {
      const input = byId(field);
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-errormessage');
      input.readOnly = true;
      body[field] = input.value;
    }
    byId('reload').hidden = true;
    error.textContent = '';
    button.disabled = true;
    if (google) google.disabled = true;
    form.setAttribute('aria-busy', 'true');
    status.textContent = 'Creating account…';
    let target = error;
    try {
      const response = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="registration-csrf"]').content },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (response.status === 201 && result?.user?.id) {
        form.hidden = true;
        if (google) google.hidden = true;
        byId('signin').hidden = true;
        status.textContent = 'Account created. You’re signed in.';
        target = byId('continue');
        target.hidden = false;
        return;
      }
      if (typeof result?.error !== 'string' || !result.error) throw Error();
      const wait = response.headers.get('Retry-After');
      error.textContent = result.error + (wait ? ' Try again in ' + wait + ' seconds.' : '');
      if (response.status >= 500 && !result.error.startsWith('Account created.')) {
        error.textContent += ' Try signing in before registering again.';
      }
      byId('reload').hidden = response.status !== 403;
      if (fields.includes(result.field)) {
        target = byId(result.field);
        target.setAttribute('aria-invalid', 'true');
        target.setAttribute('aria-errormessage', 'error');
      }
    } catch {
      error.textContent = 'Could not confirm account creation. Check your connection and try signing in before registering again.';
    } finally {
      byId('password').value = '';
      byId('passwordConfirmation').value = '';
      form.setAttribute('aria-busy', 'false');
      if (!form.hidden) {
        for (const field of fields) byId(field).readOnly = false;
        pending = false;
        status.textContent = '';
        button.disabled = false;
        if (google) google.disabled = false;
      }
      target.focus();
    }
  });
})();
