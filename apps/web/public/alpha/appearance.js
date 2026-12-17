// Run before first paint. The standalone bundle requires neither storage nor a framework.
(() => {
  let accountId = null;
  const workspaceKey = (key, id = accountId) => (id ? `${key}:${id}` : key);
  window.alphaWorkspace = {
    key: workspaceKey,
    select(id) {
      if (id === accountId) return false;
      accountId = id;
      return true;
    },
  };
  const modes = { mixed: 'Dark orbit, light reader', light: 'Light', dark: 'Dark' };
  const key = 'df-alpha-appearance';
  const root = document.documentElement;
  function load() {
    let initial;
    try {
      initial = localStorage.getItem(workspaceKey(key));
    } catch {
      /* Restricted storage. */
    }
    root.dataset.appearance = Object.hasOwn(modes, initial) ? initial : 'mixed';
  }
  load();
  window.orbitAppearance = {
    modes,
    load,
    select(mode) {
      if (!Object.hasOwn(modes, mode)) return;
      root.dataset.appearance = mode;
      try {
        localStorage.setItem(workspaceKey(key), mode);
      } catch {
        /* Keep the in-session choice. */
      }
    },
  };
})();
