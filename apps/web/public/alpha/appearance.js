// Run before first paint. The standalone bundle requires neither storage nor a framework.
(() => {
  const modes = { mixed: 'Dark orbit, light reader', light: 'Light', dark: 'Dark' };
  const key = 'df-alpha-appearance';
  const root = document.documentElement;
  let initial;
  try {
    initial = localStorage.getItem(key);
  } catch {
    /* Restricted storage. */
  }
  root.dataset.appearance = Object.hasOwn(modes, initial) ? initial : 'mixed';
  window.orbitAppearance = {
    modes,
    select(mode) {
      if (!Object.hasOwn(modes, mode)) return;
      root.dataset.appearance = mode;
      try {
        localStorage.setItem(key, mode);
      } catch {
        /* Keep the in-session choice. */
      }
    },
  };
})();
