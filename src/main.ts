// Wires the timer logic, storage and view together. Event handlers mirror
// the design file's component (drag, wheel, chips fold, flip animation).

import { beeps, isInstalled, isTouchDevice, keepAwake, unlockAudio } from './device';
import { load, save } from './storage';
import {
  adjust, dragBy, endAlarm, format, hide, isSelected, main as mainAction, newDrag, parts, pick, reset,
  show, shown, tick, wheelBy, type Drag, type TimerState,
} from './timer';
import { View, type CardKey, type Flip } from './view';

const ALARM_MS = 3300; // flash length; the beeps fit inside it
const FLASH_MS = 250;
const TICK_MS = 100;

const saved = load();
let state: TimerState = saved.timer;
let collapsed = !saved.chipsOpen;
let chipDy = 0;
let flash = false;
let flips: Partial<Record<CardKey, Flip>> = {};

const view = new View(document.getElementById('app')!);

// ---- safe areas (notches), read from CSS env() ----
const probe = document.createElement('div');
probe.style.cssText = 'position: fixed; left: 0; top: 0; visibility: hidden; pointer-events: none; padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);';
document.body.appendChild(probe);
function safeAreas() {
  const cs = getComputedStyle(probe);
  const n = (v: string) => parseFloat(v) || 0;
  return { sT: n(cs.paddingTop), sR: n(cs.paddingRight), sB: n(cs.paddingBottom), sL: n(cs.paddingLeft) };
}

// ---- render ----
const APP_TITLE = 'Zeitmaschine';

function render() {
  const secs = shown(state, Date.now());
  syncFlips(secs);
  // Browser tab shows the remaining time (not the installed app's title bar).
  const title = state.status !== 'idle' && !isInstalled() ? `${format(secs)} · ${APP_TITLE}` : APP_TITLE;
  if (document.title !== title) document.title = title;
  view.update({
    W: window.innerWidth,
    H: window.innerHeight,
    ...safeAreas(),
    status: state.status,
    secs,
    last: state.last,
    collapsed,
    chipDy,
    flash,
    selected: (i) => isSelected(state, i),
    flips,
  });
}

const FLIP_MS = 200; // top falls 85ms + bottom lands 95ms, plus slack

function syncFlips(secs: number) {
  const p = parts(secs);
  const keys: CardKey[] = p.h ? ['h', 'm', 's'] : ['m', 's'];
  if (Object.keys(flips).join() !== keys.join()) {
    flips = {};
    for (const k of keys) flips[k] = { cur: p[k]!, prev: p[k]!, phase: 3, tok: 0, at: 0 };
    return;
  }
  const now = performance.now();
  for (const k of keys) {
    const f = flips[k]!;
    if (f.cur !== p[k]) flip(k, p[k]!);
    // Phase follows the clock, not callbacks: a flip older than its length is done.
    else if (f.phase !== 3 && now - f.at > FLIP_MS + 100) f.phase = 3;
  }
}

/** Every number change flips: top half falls (85ms), bottom lands (95ms).
 *  A new value mid-flip replaces the old flip; hidden tabs skip the animation. */
function flip(k: CardKey, val: string) {
  const c = flips[k]!;
  const tok = c.tok + 1;
  if (document.visibilityState === 'hidden') {
    flips[k] = { cur: val, prev: val, phase: 3, tok, at: 0 };
    return;
  }
  flips[k] = { cur: val, prev: c.cur, phase: 0, tok, at: performance.now() };
  // Phases only move forward, so late callbacks (e.g. rAF held back in a
  // background tab) can never rewind a finished flip.
  const go = (phase: Flip['phase']) => {
    const x = flips[k];
    if (x && x.tok === tok && x.phase < phase) { x.phase = phase; render(); }
  };
  requestAnimationFrame(() => requestAnimationFrame(() => go(1)));
  setTimeout(() => go(2), 105);
  setTimeout(() => go(3), FLIP_MS);
}

/** Back from a hidden tab or another window: end every flip without animation. */
function snapFlips() {
  for (const f of Object.values(flips)) {
    if (!f) continue;
    f.tok++;
    f.prev = f.cur;
    f.phase = 3;
  }
}

// ---- state changes ----
let tickTimer = 0;
let endTimer = 0;
let flashTimer = 0;
let alarmTimer = 0;

function setState(next: TimerState) {
  if (next === state) return;
  const prev = state;
  state = next;
  save({ timer: state, chipsOpen: !collapsed });

  if (state.status === 'running' && !tickTimer) tickTimer = window.setInterval(onTick, TICK_MS);
  if (state.status !== 'running' && tickTimer) { clearInterval(tickTimer); tickTimer = 0; }
  // One-shot timer at the end time: background tabs throttle repeating timers
  // (up to once a minute), but a single timeout still fires on time.
  clearTimeout(endTimer);
  if (state.status === 'running' && state.endAt !== null) {
    endTimer = window.setTimeout(onTick, Math.max(0, state.endAt - Date.now()) + 5);
  }
  void keepAwake(state.status === 'running' || state.status === 'alarm');

  if (state.status === 'alarm' && prev.status !== 'alarm') startAlarm();
  if (state.status !== 'alarm' && prev.status === 'alarm') stopAlarm();
  render();
}

function onTick() {
  const before = state;
  setState(tick(state, Date.now()));
  if (state === before) render(); // seconds changed: flip
}

function startAlarm() {
  beeps();
  flash = true;
  flashTimer = window.setInterval(() => { flash = !flash; render(); }, FLASH_MS);
  alarmTimer = window.setTimeout(() => setState(endAlarm(state)), ALARM_MS);
}

function stopAlarm() {
  clearInterval(flashTimer);
  clearTimeout(alarmTimer);
  flash = false;
}

function setCollapsed(next: boolean) {
  collapsed = next;
  save({ timer: state, chipsOpen: !collapsed });
}

// ---- digits: drag and wheel set the time ----
let dg: { y: number; t: number; drag: Drag } | null = null;

view.digits.addEventListener('pointerdown', (e) => {
  if (state.status === 'alarm') return;
  dg = { y: e.clientY, t: performance.now(), drag: newDrag() };
  try { view.digits.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});
view.digits.addEventListener('pointermove', (e) => {
  if (!dg) return;
  const t = performance.now();
  const now = Date.now();
  const cur = shown(state, now);
  const r = dragBy(cur, dg.drag, dg.y - e.clientY, t - dg.t);
  dg = { y: e.clientY, t, drag: r.drag };
  if (r.value !== cur) setState(adjust(state, r.value, now));
});
const endDrag = () => { dg = null; };
view.digits.addEventListener('pointerup', endDrag);
view.digits.addEventListener('pointercancel', endDrag);
view.digits.addEventListener('wheel', (e) => {
  e.preventDefault();
  const now = Date.now();
  setState(adjust(state, wheelBy(shown(state, now), e.deltaY), now));
}, { passive: false });

// ---- chips: tap to load; drag the row (or tap the handle) to fold away ----
let justDragged = false;
let cd: { x: number; y: number; moved: boolean } | null = null;

view.chips.forEach((b, i) => b.addEventListener('click', () => {
  if (justDragged) return;
  setState(pick(state, i));
}));
view.slot.addEventListener('click', () => {
  if (justDragged) return;
  setCollapsed(!collapsed);
  render();
});

const chipDelta = (e: PointerEvent, c: { x: number; y: number }) => (view.tight ? c.x - e.clientX : e.clientY - c.y);
view.chipsWrap.addEventListener('pointerdown', (e) => { cd = { x: e.clientX, y: e.clientY, moved: false }; });
view.chipsWrap.addEventListener('pointermove', (e) => {
  if (!cd) return;
  const dy = chipDelta(e, cd);
  if (!cd.moved && Math.abs(dy) > 6) {
    cd.moved = true;
    try { view.chipsWrap.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  if (cd.moved) { chipDy = dy; render(); }
});
const chipsUp = (e: PointerEvent) => {
  if (!cd) return;
  const dy = chipDelta(e, cd);
  let next = collapsed;
  if (cd.moved) {
    if (!collapsed && dy > 28) next = true;
    if (collapsed && dy < -20) next = false;
  }
  justDragged = cd.moved;
  cd = null;
  setTimeout(() => { justDragged = false; }, 0);
  chipDy = 0;
  if (next !== collapsed) setCollapsed(next);
  render();
};
view.chipsWrap.addEventListener('pointerup', chipsUp);
view.chipsWrap.addEventListener('pointercancel', chipsUp);

// ---- buttons and keys ----
view.main.addEventListener('click', () => {
  unlockAudio();
  setState(mainAction(state, Date.now()));
});
view.reset.addEventListener('click', () => setState(reset(state)));

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Enter') {
    e.preventDefault(); // stop a focused button also getting "clicked"
    unlockAudio();
    setState(mainAction(state, Date.now()));
  } else if (e.key === 'r' || e.key === 'R') {
    setState(reset(state));
  }
});

// Phone/iPad: screen off or app left -> freeze; back -> resume.
// Computer: keeps running in a hidden tab; just catch up on return.
document.addEventListener('visibilitychange', () => {
  const now = Date.now();
  if (document.visibilityState === 'hidden') {
    if (isTouchDevice()) setState(hide(state, now));
  } else {
    snapFlips();
    setState(show(state, now));
    setState(tick(state, now));
    render();
  }
});

// Any tap keeps sound unlocked (iOS can suspend audio after the app was hidden).
window.addEventListener('pointerdown', unlockAudio, { passive: true });

window.addEventListener('focus', () => { snapFlips(); render(); });
window.addEventListener('resize', render);
document.fonts?.ready.then(render);
render();
