// The only place that reads or writes saved data (localStorage).
// Format is versioned; a future format change must migrate old data in `migrate`.

import { initial, MAX, PRESETS, remainingMs, type TimerState } from './timer';

export const KEY = 'zeitmaschine';
/** Unreadable data is moved here instead of being thrown away. */
export const BACKUP_KEY = 'zeitmaschine.unreadable';
export const VERSION = 1;

export interface Saved {
  timer: TimerState;
  chipsOpen: boolean;
}

export const defaults = (): Saved => ({ timer: { ...initial }, chipsOpen: true });

/** Minimal Storage surface so tests can pass a fake. */
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null; // blocked storage (private mode, settings)
  }
}

export function encode(saved: Saved): string {
  return JSON.stringify({ v: VERSION, timer: saved.timer, chipsOpen: saved.chipsOpen });
}

const isSecs = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX;
const isMs = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Bring any older format up to the current one. Returns null if unknown. */
function migrate(data: any): any | null {
  if (data && data.v === VERSION) return data;
  return null;
}

/**
 * Parse saved text. Returns null if it can't be read.
 * A timer that was running comes back paused at its remaining time (sound
 * needs a tap to start), or idle at the last time if it ran out meanwhile.
 */
export function decode(text: string, now: number): Saved | null {
  let data: any;
  try {
    data = migrate(JSON.parse(text));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const t = data.timer;
  if (!t || !['idle', 'running', 'paused', 'alarm'].includes(t.status) || !isSecs(t.set) || !isSecs(t.last)) return null;
  const sel = Number.isInteger(t.sel) && t.sel >= 0 && t.sel < PRESETS.length ? t.sel : null;
  let timer: TimerState = { status: t.status, set: t.set, last: t.last, endAt: null, frozenMs: null, sel };

  if (t.status === 'running') {
    const endAt = isMs(t.endAt) ? t.endAt : null;
    const frozenMs = isMs(t.frozenMs) ? t.frozenMs : null;
    if (endAt === null && frozenMs === null) return null;
    const ms = remainingMs({ ...timer, endAt, frozenMs }, now);
    const left = Math.ceil(ms / 1000);
    timer = left > 0 ? { ...timer, status: 'paused', set: left } : { ...timer, status: 'idle', set: timer.last };
  } else if (t.status === 'alarm') {
    timer = { ...timer, status: 'idle', set: timer.last };
  }
  return { timer, chipsOpen: data.chipsOpen !== false };
}

export function load(now = Date.now(), store: Store | null = browserStore()): Saved {
  if (!store) return defaults();
  let text: string | null = null;
  try {
    text = store.getItem(KEY);
  } catch {
    return defaults();
  }
  if (text === null) return defaults();
  const saved = decode(text, now);
  if (saved) return saved;
  // Never lose data silently: keep the unreadable text and say so.
  try {
    store.setItem(BACKUP_KEY, text);
  } catch {
    /* nothing more we can do */
  }
  console.warn(`Zeitmaschine: saved data could not be read; kept it under "${BACKUP_KEY}".`);
  return defaults();
}

/** Returns false if the browser refused to save. */
export function save(saved: Saved, store: Store | null = browserStore()): boolean {
  if (!store) return false;
  try {
    store.setItem(KEY, encode(saved));
    return true;
  } catch {
    return false;
  }
}
