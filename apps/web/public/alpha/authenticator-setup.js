/**
 * Setting up an authenticator app, for the account panel. Loaded with the first setup.
 * The workspace has the same panel in src/workspace/auth/AuthenticatorSetup.tsx: keep the texts equal.
 */

// The build puts the library there (apps/web/alpha-qr.ts), so it is not in the source tree.
const LIBRARY = './generated/lean-qr.mjs';
const { correction, generate } = await import(LIBRARY);

/** For a relay that does not say how long a setup stays open. */
const DEFAULT_SECONDS = 15 * 60;
/** Empty modules around a QR code, as its standard asks for. */
const QUIET_ZONE = 4;

const NOT_SIX_DIGITS = 'Type the 6 digits that the app shows for DayFlow now.';
const PROBLEMS = {
  recoveryCode: `That is a recovery code. Keep it for when you lose your phone. ${NOT_SIX_DIGITS}`,
  setupKey: `That is the setup key. It belongs in the app, not here. ${NOT_SIX_DIGITS}`,
};
const REFUSALS = {
  TOTP_INVALID:
    'That code did not match. Wait until the app shows a new code, then type that one. If it still does not match, check that the clock on your phone is set automatically. Do not enter a recovery code or the setup key here.',
  TOTP_REPLAYED:
    'That code was already used. Wait until the app shows a new code, then type that one.',
};
const NO_ANSWER = 'DayFlow got no answer. Check your connection and try again.';

/** The relay's answer, with the time at which it forgets this setup. */
export const opened = (setup) => ({
  ...setup,
  closesAt: Date.now() + (setup.expiresInSeconds ?? DEFAULT_SECONDS) * 1000,
});

const lettersAndDigits = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The code to send, or what is wrong with the entry. Recovery codes and the key never get sent. */
function checkEntry(entry, { secret, recoveryCodes }) {
  const typed = lettersAndDigits(entry);
  if (/^\d{6}$/.test(typed)) return { code: typed };
  const hasLetter = /[A-Z]/.test(typed);
  if (
    typed.includes(secret) ||
    (hasLetter && typed.length >= 4 && secret.includes(typed)) ||
    /^[A-Z2-7]{16,}$/.test(typed)
  ) {
    return { problem: PROBLEMS.setupKey };
  }
  // The second test finds codes of the app in use now, by the letters the relay makes them from.
  if (
    recoveryCodes.some((code) => lettersAndDigits(code) === typed) ||
    (hasLetter && /^[2-9A-HJKMNP-Z]{8}$/.test(typed))
  ) {
    return { problem: PROBLEMS.recoveryCode };
  }
  return { problem: NOT_SIX_DIGITS };
}

/** The QR code as one SVG path, quiet zone included. It is made here and goes nowhere else. */
function qrCode(uri) {
  const code = generate(uri, { minCorrectionLevel: correction.M });
  let path = '';
  for (let y = 0; y < code.size; y += 1) {
    for (let x = 0; x < code.size; x += 1) {
      const start = x;
      while (code.get(x, y)) x += 1;
      if (x > start)
        path += `M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`;
    }
  }
  return { size: code.size + 2 * QUIET_ZONE, path };
}

function markup(setup, esc) {
  const { closesAt, otpauthUri, recoveryCodes, replacesCurrent, secret } = setup;
  const qr = qrCode(otpauthUri);
  const closes = new Date(closesAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `<div class="setup">
    <h4 tabindex="-1">${replacesCurrent ? 'Set up your new authenticator app' : 'Set up your authenticator app'}</h4>
    <p>An authenticator app on your phone shows a 6-digit code for DayFlow, and a new one every 30 seconds. With it you can show that it is you.</p>
    <p>Nothing changes until you finish step 3.${replacesCurrent ? ' Until then, your current app and its recovery codes keep working.' : ''} This setup stays open until ${esc(closes)}.</p>
    <ol>
      <li>
        <h5>Scan this code with the app</h5>
        <p>Open the app, choose to add an account, and point the camera at the code. Any authenticator app works, for example Google Authenticator, Microsoft Authenticator, 1Password or Passwords on an iPhone.</p>
        <div class="setup-phone">
          <p>Is the app on this phone? Then you do not have to scan.</p>
          <a class="soft" href="${esc(otpauthUri)}">Open my authenticator app</a>
        </div>
        <svg class="setup-qr" viewBox="0 0 ${qr.size} ${qr.size}" role="img" aria-label="QR code that adds DayFlow to an authenticator app. The setup key below does the same."><path d="${qr.path}"/></svg>
        <details>
          <summary>Can’t scan it?</summary>
          <p>In the app, choose to enter a setup key. Type or paste this key and choose “time-based”. The account name can be anything, for example DayFlow.</p>
          <code class="setup-key">${esc((secret.match(/.{1,4}/g) ?? []).join(' '))}</code>
          <button type="button" class="soft" id="setup-copy-key">Copy setup key</button>
          <p role="status" id="setup-key-note"></p>
        </details>
      </li>
      <li>
        <h5>Save your recovery codes</h5>
        <p>If you lose your phone, use one of these codes instead of a code from the app. Each one works once. Keep them in a password manager or on paper, not only on that phone.${replacesCurrent ? ' They replace your old recovery codes when you finish step 3.' : ''}</p>
        <ul class="setup-codes" aria-label="Recovery codes">${recoveryCodes
          .map((code) => `<li><code>${esc(code)}</code></li>`)
          .join('')}</ul>
        <div class="tune-row">
          <button type="button" class="soft" id="setup-copy-codes">Copy codes</button>
          <button type="button" class="soft" id="setup-download">Download as text file</button>
        </div>
        <p role="status" id="setup-codes-note"></p>
      </li>
      <li>
        <h5>Type the code that the app shows now</h5>
        <form novalidate>
          <label for="setup-code">6-digit code from the app</label>
          <input id="setup-code" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" aria-describedby="setup-hint">
          <p id="setup-hint">Look for DayFlow in the app. The code changes every 30 seconds, so type the one you see now.</p>
          <p id="setup-error" class="onb-field-err" role="alert"></p>
          <div class="tune-row">
            <button type="submit" class="primary">${replacesCurrent ? 'Use the new app' : 'Turn on authenticator'}</button>
            <button type="button" class="soft" data-action="acct-totp-cancel">Cancel setup</button>
          </div>
        </form>
      </li>
    </ol>
  </div>`;
}

/**
 * Show an open setup in `root`. `confirm` sends a code and resolves to the relay's answer. Returns a
 * function that stops the clock; call it when the setup leaves the page.
 */
export function mountSetup(root, setup, { esc, confirm, done, ended }) {
  root.innerHTML = markup(setup, esc);
  const at = (selector) => root.querySelector(selector);
  const field = at('#setup-code');
  const submit = at('[type="submit"]');
  const action = submit.textContent;
  let busy = false;
  let unanswered = false;

  // While a code is on its way, its answer decides.
  const timer = setTimeout(
    () => {
      if (!busy) ended(unanswered ? 'unknown' : 'gone');
    },
    Math.max(0, setup.closesAt - Date.now()),
  );

  const showError = (message) => {
    at('#setup-error').textContent = message;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'setup-hint setup-error');
    field.focus();
    field.select();
  };
  const wait = (on) => {
    busy = on;
    submit.textContent = on ? 'Please wait…' : action;
    // Not `disabled`: that would drop keyboard focus out of the dialog.
    if (on) submit.setAttribute('aria-disabled', 'true');
    else submit.removeAttribute('aria-disabled');
  };

  at('form').onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const { code, problem } = checkEntry(field.value, setup);
    if (problem) {
      showError(problem);
      return;
    }
    wait(true);
    at('#setup-error').textContent = '';
    field.removeAttribute('aria-invalid');
    field.setAttribute('aria-describedby', 'setup-hint');
    const res = await confirm(code);
    if (res.ok) {
      clearTimeout(timer);
      await done();
      return;
    }
    // Closed, cancelled or drawn again in the meantime.
    if (!root.isConnected || !root.contains(field)) return;
    wait(false);
    if (res.status === 0 || res.status >= 500) {
      unanswered = true;
      showError(NO_ANSWER);
    } else if (res.code === 'TOTP_NOT_ENROLLED') ended(unanswered ? 'unknown' : 'gone');
    else if (res.code === 'TOTP_CHANGED') ended('changed');
    else showError(REFUSALS[res.code] ?? res.error);
  };

  const copy = async (text, note, done) => {
    let result = done;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = 'Copying did not work. Select the text and copy it yourself.';
    }
    at('#setup-key-note').textContent = '';
    at('#setup-codes-note').textContent = '';
    at(note).textContent = result;
  };
  at('#setup-copy-key').onclick = () => copy(setup.secret, '#setup-key-note', 'Setup key copied.');
  at('#setup-copy-codes').onclick = () =>
    copy(setup.recoveryCodes.join('\n'), '#setup-codes-note', 'Recovery codes copied.');
  at('#setup-download').onclick = () => {
    // It names neither the account nor the setup key.
    const text = `DayFlow recovery codes\n\nIf you lose your phone, use one of these instead of a code from your authenticator app.\nEach code works once. They start to work when the setup is finished.\n\n${setup.recoveryCodes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dayflow-recovery-codes.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return () => clearTimeout(timer);
}

/** Stands where the setup was, without its secret, and offers a new one. */
export function showEnd(root, { end, replacesCurrent }, { esc, button }) {
  const reason =
    end === 'changed'
      ? 'Your sign-in methods were changed in the meantime, so this setup was not used.'
      : 'It ran out of time or was started again in another window. Nothing was changed.';
  const current =
    replacesCurrent && end === 'gone' ? ' Your current app and its recovery codes still work.' : '';
  const [title, text] =
    end === 'unknown'
      ? [
          'Check if the setup worked',
          'DayFlow lost the connection while it checked your code, so the app may already be in use. Close this and look at the security log on this page. If the app is not listed there, start again.',
        ]
      : [
          'This setup is no longer open',
          `${reason}${current} If you already added DayFlow to the app, delete that entry there. The recovery codes from this setup do not work.`,
        ];
  root.innerHTML = `<div class="setup">
    <h4 tabindex="-1">${esc(title)}</h4>
    <p role="alert">${esc(text)}</p>
    <div class="tune-row">
      ${button('acct-totp-enroll', 'Start again', 'primary')}
      ${button('acct-totp-cancel', 'Close', 'soft')}
    </div>
  </div>`;
}
