// Signing in, creating an account and choosing a new password.

import { RECOVERING, supabase } from './backend.js';
import { $ } from './dom.js';

const SHORTEST = 6;

function say(id, text, bad = false) {
  const node = $(id);
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle('warn', bad);
}
const tell = (text, bad) => say('gate-message', text, bad);

/** Checked here because Supabase reads an empty sign-up as an anonymous
 *  sign-in, and its refusal says nothing about the form being blank. */
function credentials() {
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!email) tell('Enter your email address.', true);
  else if (password.length < SHORTEST) tell(`Enter a password of at least ${SHORTEST} characters.`, true);
  else return { email, password };
  return null;
}

/** Run an action with its button disabled, whatever happens inside. */
async function busy(button, text, action) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = text;
  try {
    await action();
  } catch (e) {
    console.error('[sutra] sign-in', e);
    tell(e?.message ?? String(e), true);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

/**
 * Show the right first screen. `enter` starts the console and may throw, in
 * which case the reason is shown here rather than on a blank page.
 */
export function startGate(enter) {
  const show = (recovering) => {
    $('gate').hidden = false;
    $('console').hidden = true;
    $('gate-form').hidden = recovering;
    $('recover-form').hidden = !recovering;
    if (recovering) $('new-password').focus();
  };
  const open = async () => {
    try {
      await enter();
    } catch (e) {
      show(false);
      throw new Error(`Signed in, but the console could not start. ${e?.message ?? e}`);
    }
  };

  $('gate-form').addEventListener('submit', (event) => {
    event.preventDefault();
    tell('');
    const given = credentials();
    if (!given) return;
    busy($('gate-submit'), 'Signing in…', async () => {
      const { error } = await supabase.auth.signInWithPassword(given);
      if (error) return tell(error.message, true);
      return open();
    });
  });

  $('gate-signup').addEventListener('click', () => {
    tell('');
    const given = credentials();
    if (!given) return;
    busy($('gate-signup'), 'Creating…', async () => {
      const { data, error } = await supabase.auth.signUp({
        ...given,
        // Otherwise the link goes to the project's default address.
        options: { emailRedirectTo: `${window.location.origin}/confirmed.html` },
      });
      if (error) {
        return tell(/already|registered/i.test(error.message)
          ? 'That address already has an account. Sign in instead.'
          : error.message, true);
      }
      if (!data.session) return tell('Account created. Open the link we emailed you, then sign in.');
      return open();
    });
  });

  $('gate-reset').addEventListener('click', () => {
    const email = $('email').value.trim();
    if (!email) return void tell('Enter your email address first.', true);
    busy($('gate-reset'), 'Sending…', async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + window.location.pathname,
      });
      // The same words either way: whether an address has an account is private.
      tell(error ? error.message : 'If that address has an account, a reset link is on its way.', !!error);
    });
  });

  $('recover-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const password = $('new-password').value;
    if (password.length < SHORTEST) return void say('recover-message', `Use at least ${SHORTEST} characters.`, true);
    busy(event.submitter ?? event.target.querySelector('button'), 'Saving…', async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return say('recover-message', error.message, true);
      return open();
    });
  });

  let recovering = RECOVERING;
  // Nothing here may wait on another auth call: the client holds a lock while
  // it runs this, and would wait for itself.
  supabase.auth.onAuthStateChange((event, session) => {
    // Realtime checks each row against the token it holds. Left with the one
    // from sign-in it goes quiet after an hour, with the socket still open.
    if ((event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') && session?.access_token) {
      Promise.resolve(supabase.realtime.setAuth(session.access_token))
        .catch((e) => console.warn('[sutra] could not refresh realtime auth', e));
    }
    if (event === 'PASSWORD_RECOVERY') {
      recovering = true;
      show(true);
    }
  });

  supabase.auth.getSession().then(({ data }) => {
    if (recovering) return show(true);
    if (!data.session) return show(false);
    return open().catch((e) => {
      console.error('[sutra] console failed to start', e);
      tell(e.message, true);
    });
  });
}
