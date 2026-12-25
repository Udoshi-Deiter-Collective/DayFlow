/*
 * The page behind the link in the email (03-UI-SPEC S1). No sign-in, no app code, nothing from
 * other servers. Opening the page asks the relay nothing: only the button does. The page names
 * no account, and the answers never say whether one exists.
 */
(() => {
  const IN_DAYFLOW =
    'You can also stop it in DayFlow: open it on a device where you are signed in and choose “Stop it” above your board.';
  const PROTECT =
    'Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.';

  /** `button`: what it says, or null where there is none. `isProblem`: read out as an alert. */
  const STATES = {
    before: {
      heading: 'Stop this request?',
      text: [
        'Someone asked to start the messages of a DayFlow account again. If you got the email and it wasn’t you, stop it here.',
        'Stopping deletes nothing. If it was you, just close this page.',
      ],
      button: 'Stop it',
    },
    stopped: {
      heading: 'It was stopped',
      text: [
        `Nothing was changed. Someone may have got into the email or the DayFlow account. ${PROTECT} You find both in DayFlow under Account & devices. Open DayFlow the way you always do.`,
      ],
      button: null,
    },
    stopped_used: {
      heading: 'It was stopped, but maybe too late',
      text: [
        `It was stopped, but messages may already have been started again. Open DayFlow Messenger to check, the way you always open it. ${PROTECT}`,
      ],
      button: null,
    },
    nothing: {
      heading: 'There is nothing to stop',
      text: [
        'This request was already stopped or has ended, or the link is too old. If there is a newer email, use the link in that one. To be sure, open DayFlow the way you always do and look at DayFlow Messenger.',
      ],
      button: null,
    },
    unreached: {
      heading: 'We couldn’t reach DayFlow',
      text: [`We don’t know if the request was stopped. Try again. ${IN_DAYFLOW}`],
      button: 'Try again',
      isProblem: true,
    },
    incomplete: {
      heading: 'This link is not complete',
      text: [`Open the link in the email once more. ${IN_DAYFLOW}`],
      button: null,
      isProblem: true,
    },
  };

  const TIMEOUT_MS = 20000;
  const heading = document.getElementById('heading');
  const text = document.getElementById('text');
  const problem = document.getElementById('problem');
  const actions = document.getElementById('actions');
  const button = document.getElementById('stop');
  const note = document.getElementById('note');

  // The token stands behind "#", so no server ever saw it. It leaves the address and the history
  // before anything else happens, and lives on only in this variable.
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  const isComplete = /^[A-Za-z0-9._~-]{16,512}$/.test(token);

  let isWorking = false;

  const show = (name, takesFocus) => {
    const state = STATES[name];
    heading.textContent = state.heading;
    document.title = `${state.heading} - DayFlow`;
    const paragraphs = state.text.map((words) => {
      const p = document.createElement('p');
      p.textContent = words;
      return p;
    });
    text.replaceChildren(...(state.isProblem ? [] : paragraphs));
    problem.replaceChildren(...(state.isProblem ? paragraphs : []));
    actions.hidden = state.button === null;
    if (state.button !== null) button.textContent = state.button;
    button.removeAttribute('aria-disabled');
    note.hidden = name !== 'before';
    if (takesFocus) heading.focus();
  };

  /** What the relay said, as one of the states. Nothing else of its answer is shown. */
  const ask = async () => {
    try {
      const response = await fetch('/v1/messenger/reset-waits/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 400) return 'incomplete';
      if (response.status !== 200) return 'unreached';
      const answer = await response.json();
      const result = answer === null || typeof answer !== 'object' ? undefined : answer.result;
      if (result === 'nothing') return 'nothing';
      if (result !== 'stopped') return 'unreached';
      // Only a certain "not used" may say that nothing was changed.
      return answer.used === false ? 'stopped' : 'stopped_used';
    } catch {
      return 'unreached';
    }
  };

  button.addEventListener('click', () => {
    if (isWorking) return;
    isWorking = true;
    // It stays focusable, so that the focus is not lost while it works.
    button.setAttribute('aria-disabled', 'true');
    button.textContent = 'Stopping…';
    problem.replaceChildren();
    void ask().then((name) => {
      isWorking = false;
      show(name, true);
    });
  });

  show(isComplete ? 'before' : 'incomplete', false);
})();
