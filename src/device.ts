// Browser/device features: alarm sound, screen wake lock, device kind.
// Everything here fails quietly: a missing feature never breaks the timer.

// ---- Sound: soft 880Hz sine beep-beep x3, then silence (Design Guide). ----
let ac: AudioContext | null = null;

/** Call from a tap (Start). Browsers only allow sound after a user gesture. */
export function unlockAudio() {
  try {
    // iPhone/iPad: play even when the ring/silent switch is on silent.
    const session = (navigator as any).audioSession;
    if (session && session.type !== 'playback') session.type = 'playback';
    if (!ac) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      ac = new Ctx();
    }
    if (ac.state !== 'running') void ac.resume();
  } catch { /* no sound available */ }
}

export function beeps() {
  if (!ac) return;
  try {
    if (ac.state !== 'running') void ac.resume();
    const t0 = ac.currentTime + 0.02;
    for (const o of [0, 0.22, 1.0, 1.22, 2.0, 2.22]) {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      g.gain.setValueAtTime(0, t0 + o);
      g.gain.linearRampToValueAtTime(0.22, t0 + o + 0.01);
      g.gain.setValueAtTime(0.22, t0 + o + 0.12);
      g.gain.linearRampToValueAtTime(0, t0 + o + 0.16);
      osc.connect(g);
      g.connect(ac.destination);
      osc.start(t0 + o);
      osc.stop(t0 + o + 0.18);
    }
  } catch { /* ignore */ }
}

// ---- Screen wake lock while a timer runs ----
let lock: WakeLockSentinel | null = null;
let wantLock = false;

/** Keep the screen on (true) or let it sleep (false). Safe to call often. */
export async function keepAwake(on: boolean) {
  wantLock = on;
  if (!on) {
    const l = lock;
    lock = null;
    try { await l?.release(); } catch { /* ignore */ }
    return;
  }
  if (lock || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  try {
    const l = await navigator.wakeLock.request('screen');
    if (!wantLock) { void l.release(); return; }
    lock = l;
    l.addEventListener('release', () => { if (lock === l) lock = null; });
  } catch { /* denied (e.g. battery saver) */ }
}

/** The browser drops the lock when the page is hidden; take it back on return. */
document.addEventListener('visibilitychange', () => {
  if (wantLock && document.visibilityState === 'visible') void keepAwake(true);
});

// ---- Device kind ----

/** Phone or iPad (touch-first). These freeze the timer while the app is hidden. */
export const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;

/** Running as the installed app (home screen / desktop install). */
export const isInstalled = () =>
  window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as any).standalone === true;
