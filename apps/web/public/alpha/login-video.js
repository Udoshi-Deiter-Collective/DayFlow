(() => {
  if (location.protocol === 'file:') return;

  const playlist = [
    '129938-745943774_medium.mp4',
    '147239-791344486_medium.mp4',
    '221872_medium.mp4',
    '223763_medium.mp4',
  ];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const video = document.createElement('video');
  video.className = 'login-backdrop';
  video.defaultMuted = true;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'none';
  video.setAttribute('aria-hidden', 'true');

  let index = 0;
  let consecutiveErrors = 0;
  let enabled = false;

  const label = () => (enabled ? 'Pause background video' : 'Play background video');

  function updateControl() {
    const control = document.querySelector('[data-action="login-video-toggle"]');
    if (control) control.textContent = label();
  }

  function playClip() {
    if (!enabled || document.hidden || !video.isConnected) return;
    if (!video.hasAttribute('src')) video.src = `media/login/${playlist[index]}`;
    video.play().catch((error) => {
      if (error.name === 'NotAllowedError') {
        enabled = false;
        updateControl();
      }
    });
  }

  function nextClip() {
    index = (index + 1) % playlist.length;
    video.removeAttribute('src');
    playClip();
  }

  video.addEventListener('playing', () => {
    consecutiveErrors = 0;
    video.classList.add('is-playing');
  });
  video.addEventListener('ended', nextClip);
  video.addEventListener('error', () => {
    if (!video.isConnected || !enabled) return;
    consecutiveErrors += 1;
    if (consecutiveErrors < playlist.length) {
      nextClip();
    } else {
      enabled = false;
      video.classList.remove('is-playing');
      video.removeAttribute('src');
      updateControl();
    }
  });

  function syncPage() {
    if (location.hash.split('?')[0] === '#login') {
      if (video.isConnected) return;
      enabled = !reducedMotion.matches;
      document.body.prepend(video);
      playClip();
    } else if (video.isConnected) {
      enabled = false;
      index = consecutiveErrors = 0;
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.classList.remove('is-playing');
      video.remove();
    }
  }

  window.alphaLoginVideo = {
    label,
    toggle() {
      enabled = !enabled;
      if (enabled) {
        consecutiveErrors = 0;
        playClip();
      } else {
        video.pause();
      }
      updateControl();
    },
  };

  reducedMotion.addEventListener('change', (event) => {
    if (event.matches && enabled) window.alphaLoginVideo.toggle();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause();
    else playClip();
  });
  window.addEventListener('hashchange', syncPage);
  syncPage();
})();
