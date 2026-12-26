/** Two short notes, again and again. Answers with the way to stop. */
export function ringTone(): () => void {
  if (typeof AudioContext === 'undefined') return () => undefined;
  const audio = new AudioContext();
  const beep = (): void => {
    // A browser may keep a page silent until it was touched. Then the dialog alone rings.
    if (audio.state !== 'running') return void audio.resume().catch(() => undefined);
    for (const [at, pitch] of [
      [0, 660],
      [0.25, 880],
    ] as const) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      volume.gain.value = 0.08;
      tone.frequency.value = pitch;
      tone.connect(volume).connect(audio.destination);
      tone.start(audio.currentTime + at);
      tone.stop(audio.currentTime + at + 0.2);
    }
  };
  beep();
  const timer = setInterval(beep, 2000);
  return () => {
    clearInterval(timer);
    void audio.close().catch(() => undefined);
  };
}
