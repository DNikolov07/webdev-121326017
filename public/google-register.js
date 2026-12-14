(() => {
  // A restored tab may hold controls and a token from a replaced session.
  globalThis.addEventListener?.('pageshow', event => {
    if (event.persisted) window.location.reload();
  });
  const byId = id => document.getElementById(id);
  const form = byId('confirm');
  const input = byId('displayName');
  const status = byId('status');
  const error = byId('error');
  let pending = false;

  function busy(value) {
    pending = value;
    form.setAttribute('aria-busy', String(value));
    input.readOnly = byId('create').disabled = byId('cancel').disabled = value;
  }

  async function send(cancel) {
    if (pending) return;
    busy(true);
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-errormessage');
    error.textContent = '';
    status.textContent = cancel ? 'Cancelling…' : 'Creating account…';
    let target = error;
    try {
      const response = await fetch('/auth/google/register/' + (cancel ? 'cancel' : 'confirm'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="google-confirm-csrf"]').content },
        body: JSON.stringify(cancel ? {} : { displayName: input.value }),
      });
      if (cancel && response.status === 204) {
        window.location.replace('/register');
        return;
      }
      const result = await response.json();
      if (!cancel && response.status === 201 && result?.user?.id) {
        input.value = '';
        form.hidden = byId('signin').hidden = true;
        form.setAttribute('aria-busy', 'false');
        status.textContent = 'Account created. You’re signed in.';
        byId('continue').hidden = false;
        byId('continue').focus();
        return;
      }
      if (!result?.error) throw Error();
      const wait = response.headers.get('Retry-After');
      error.textContent = result.error + (wait ? ' Try again in ' + wait + ' seconds. You may need to start again.' : '');
      if (result.field === 'displayName') {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-errormessage', 'error');
        target = input;
      }
      if ([409, 410, 500].includes(response.status)) form.hidden = true;
    } catch {
      error.textContent = 'Could not confirm the result. Check your connection and try signing in with Google before starting again.';
    }
    busy(false);
    status.textContent = '';
    byId('restart').hidden = !form.hidden;
    target.focus();
  }

  form.addEventListener('submit', event => { event.preventDefault(); return send(false); });
  byId('cancel').addEventListener('click', () => send(true));
})();
