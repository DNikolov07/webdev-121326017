// Sign-in screen: loading, error and success states.
(() => {
  const form = document.getElementById('login-form');
  const button = document.getElementById('login-button');
  const message = document.getElementById('login-message');

  function showError(text) {
    message.textContent = text;
    message.hidden = false;
  }

  if (new URLSearchParams(location.search).get("google") === "failed") {
    showError("Google sign-in failed. Try again or use your password.");
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.hidden = true;

    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) {
      showError('Enter your e-mail and password.');
      return;
    }

    button.disabled = true;
    button.textContent = 'Signing in…';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        button.textContent = 'Signed in';
        window.location.assign('/groups');
        return;
      }
      const body = await res.json().catch(() => ({}));
      showError(res.status === 401 && body.error ? body.error : 'Signing in failed. Please try again.');
    } catch {
      showError('Could not reach the server. Check your connection and try again.');
    }
    button.disabled = false;
    button.textContent = 'Sign in';
  });
})();
