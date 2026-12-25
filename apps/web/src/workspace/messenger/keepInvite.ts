/**
 * The secret of an invite link leaves the address bar before any other code of the app runs. It stays
 * in this tab, through sign-in and setup. `main` imports this first, so keep it tiny.
 */
const keepInvite = (): void => {
  const { hash } = location;
  const secret = /^#invite=(.+)/.exec(hash)?.[1];
  if (secret) history.replaceState(null, '', location.pathname + location.search);
  try {
    if (secret) sessionStorage.setItem('dayflow-invite', secret);
    // Back from Google or another provider. The rest of the hash is for the sign-in.
    else if (hash === '#welcome?oauth=ok' && sessionStorage.getItem('dayflow-invite'))
      history.replaceState(null, '', `/messages${hash}`);
  } catch {
    // Without storage the link can be pasted by hand.
  }
};
keepInvite();
addEventListener('hashchange', keepInvite);

export {};
