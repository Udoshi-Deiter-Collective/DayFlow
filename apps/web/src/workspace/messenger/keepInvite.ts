/**
 * The secret of an invite link leaves the address bar before any other code of the app runs. It stays
 * in this tab, through sign-in and setup. `main` imports this first, so keep it tiny.
 */
const keepInvite = (): void => {
  const secret = /^#invite=(.+)/.exec(location.hash)?.[1];
  if (secret === undefined) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    sessionStorage.setItem('dayflow-invite', secret);
  } catch {
    // Without storage the link can be pasted by hand.
  }
};
keepInvite();
addEventListener('hashchange', keepInvite);

export {};
