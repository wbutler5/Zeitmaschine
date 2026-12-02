// Timer logic. Pure functions: every function takes the state (and `now` in ms
// where time matters) and returns a new state. No DOM, no timers, no storage.
// Time is tracked as an end timestamp, never by counting ticks.

export type Status = 'idle' | 'running' | 'paused' | 'alarm';

export interface TimerState {
  status: Status;
  /** Seconds on the cards while idle or paused. */
  set: number;
  /** Last time used: what Reset and the end of the alarm return to. */
  last: number;
  /** Running and visible: when it hits zero (ms timestamp). */
  endAt: number | null;
  /** Running but hidden (phone/iPad): frozen remaining ms. */
  frozenMs: number | null;
  /** Index of the chip that was tapped (cleared by dragging the time). */
  sel: number | null;
}

export const MAX = 99 * 3600;
export const PRESETS = [300, 600, 1800, 3600] as const;

export const initial: TimerState = { status: 'idle', set: 0, last: 0, endAt: null, frozenMs: null, sel: null };

const clamp = (v: number) => Math.max(0, Math.min(MAX, Math.round(v)));

export function remainingMs(s: TimerState, now: number): number {
  if (s.status === 'alarm') return 0;
  if (s.status !== 'running') return s.set * 1000;
  if (s.frozenMs !== null) return s.frozenMs;
  return Math.max(0, (s.endAt ?? now) - now);
}

/** Seconds to show on the cards. */
export function shown(s: TimerState, now: number): number {
  return Math.ceil(remainingMs(s, now) / 1000);
}

export function start(s: TimerState, now: number): TimerState {
  if (s.status === 'running' || s.status === 'alarm' || s.set <= 0) return s;
  return {
    ...s,
    status: 'running',
    last: s.status === 'idle' ? s.set : s.last,
    endAt: now + s.set * 1000,
    frozenMs: null,
  };
}

export function stop(s: TimerState, now: number): TimerState {
  if (s.status !== 'running') return s;
  return { ...s, status: 'paused', set: shown(s, now), endAt: null, frozenMs: null };
}

/** The one big button: Start, Stop, or (during the alarm) end the alarm. */
export function main(s: TimerState, now: number): TimerState {
  if (s.status === 'running') return stop(s, now);
  if (s.status === 'alarm') return endAlarm(s);
  return start(s, now);
}

/** Call often while running; switches to alarm at zero. */
export function tick(s: TimerState, now: number): TimerState {
  if (s.status !== 'running' || s.endAt === null || now < s.endAt) return s;
  return { ...s, status: 'alarm', set: 0, endAt: null, frozenMs: null };
}

export function endAlarm(s: TimerState): TimerState {
  if (s.status !== 'alarm') return s;
  return { ...s, status: 'idle', set: s.last };
}

export function reset(s: TimerState): TimerState {
  return { ...s, status: 'idle', set: s.last, endAt: null, frozenMs: null };
}

export function canReset(s: TimerState): boolean {
  return !(s.status === 'idle' && s.set === s.last);
}

/** Tap preset chip i: loads it (idle). Tapping the selected chip clears to 00:00. */
export function pick(s: TimerState, i: number): TimerState {
  const deselect = isSelected(s, i);
  return { ...s, status: 'idle', set: deselect ? 0 : PRESETS[i], endAt: null, frozenMs: null, sel: deselect ? null : i };
}

/** Chip i shows its yellow label: it was tapped, is still loaded, timer idle. */
export function isSelected(s: TimerState, i: number): boolean {
  return s.status === 'idle' && s.sel === i && s.set === PRESETS[i];
}

/** Set a new value from a drag or wheel. While running it adjusts live. */
export function adjust(s: TimerState, value: number, now: number): TimerState {
  const v = clamp(value);
  if (s.status === 'alarm') return s;
  if (s.status !== 'running') return { ...s, set: v, sel: null };
  if (v <= 0) return s; // dragging a running timer to zero would ring instantly
  const delta = (v - shown(s, now)) * 1000; // keep the sub-second phase
  if (s.frozenMs !== null) return { ...s, frozenMs: s.frozenMs + delta };
  return { ...s, endAt: (s.endAt ?? now) + delta };
}

/** Phone/iPad: app hidden or screen off. Freezes a running timer. */
export function hide(s: TimerState, now: number): TimerState {
  if (s.status !== 'running' || s.frozenMs !== null) return s;
  return { ...s, frozenMs: remainingMs(s, now), endAt: null };
}

/** Phone/iPad: app visible again. Resumes a frozen timer. */
export function show(s: TimerState, now: number): TimerState {
  if (s.status !== 'running' || s.frozenMs === null) return s;
  return { ...s, endAt: now + s.frozenMs, frozenMs: null };
}

// ---- Setting time by drag / wheel ----

/** One step up or down. Steps above 1 min snap to that step's grid. */
export function stepValue(v: number, sign: number, stepS: number): number {
  let n: number;
  if (stepS <= 60) n = v + sign * stepS;
  else n = sign > 0 ? Math.floor(v / stepS) * stepS + stepS : Math.ceil(v / stepS) * stepS - stepS;
  return clamp(n);
}

/** Drag speed (px/ms, smoothed) → step size in minutes: 1, 5, 15, 60. */
export function stepMinutes(speed: number): number {
  return speed < 0.35 ? 1 : speed < 0.9 ? 5 : speed < 1.8 ? 15 : 60;
}

export const DRAG_STEP_PX = 14;

export interface Drag {
  /** Unused pixels carried to the next move. */
  acc: number;
  /** Smoothed speed in px/ms. */
  speed: number;
}

export const newDrag = (): Drag => ({ acc: 0, speed: 0 });

/** Apply a pointer move. dy > 0 means the finger moved up (more time). */
export function dragBy(value: number, drag: Drag, dy: number, dtMs: number): { value: number; drag: Drag } {
  const speed = drag.speed * 0.6 + (Math.abs(dy) / Math.max(1, dtMs)) * 0.4;
  let acc = drag.acc + dy;
  let v = value;
  while (Math.abs(acc) >= DRAG_STEP_PX) {
    const sign = Math.sign(acc);
    acc -= sign * DRAG_STEP_PX;
    v = stepValue(v, sign, stepMinutes(speed) * 60);
  }
  return { value: v, drag: { acc, speed } };
}

/** Mouse wheel: up adds time. Big wheel jumps move 5 min. */
export function wheelBy(value: number, deltaY: number): number {
  if (deltaY === 0) return value;
  const sign = deltaY < 0 ? 1 : -1;
  return stepValue(value, sign, (Math.abs(deltaY) > 120 ? 5 : 1) * 60);
}

// ---- Display ----

const pad2 = (n: number) => String(n).padStart(2, '0');

/** MM:SS under an hour, H:MM:SS from one hour. */
export function parts(secs: number): { h?: string; m: string; s: string } {
  const m = pad2(Math.floor((secs % 3600) / 60));
  const s = pad2(secs % 60);
  if (secs >= 3600) return { h: String(Math.floor(secs / 3600)), m, s };
  return { m: pad2(Math.floor(secs / 60)), s };
}

export function format(secs: number): string {
  const p = parts(secs);
  return p.h ? `${p.h}:${p.m}:${p.s}` : `${p.m}:${p.s}`;
}
