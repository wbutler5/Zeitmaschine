import { describe, expect, it } from 'vitest';
import { BACKUP_KEY, decode, defaults, encode, KEY, load, save, type Saved, type Store } from './storage';
import { hide, initial, pick, start, stop } from './timer';

const T0 = 1_000_000;

function fakeStore(init: Record<string, string> = {}): Store & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

const saved = (over: Partial<Saved> = {}): Saved => ({ ...defaults(), ...over });

describe('storage', () => {
  it('first open: defaults (00:00, chips open)', () => {
    expect(load(T0, fakeStore())).toEqual({ timer: initial, chipsOpen: true });
  });

  it('round-trips idle state, last time used and chip row state', () => {
    const s = fakeStore();
    const data = saved({ timer: pick({ ...initial, last: 600 }, 2), chipsOpen: false });
    expect(save(data, s)).toBe(true);
    expect(load(T0, s)).toEqual(data);
  });

  it('a running timer comes back paused at its remaining time', () => {
    const s = fakeStore();
    save(saved({ timer: start({ ...initial, set: 600 }, T0) }), s);
    const back = load(T0 + 100_000, s);
    expect(back.timer).toMatchObject({ status: 'paused', set: 500, last: 600, endAt: null });
  });

  it('a frozen (hidden) timer comes back paused at its frozen time', () => {
    const s = fakeStore();
    save(saved({ timer: hide(start({ ...initial, set: 600 }, T0), T0 + 60_000) }), s);
    expect(load(T0 + 9_999_999, s).timer).toMatchObject({ status: 'paused', set: 540 });
  });

  it('a timer that ran out while closed comes back idle at the last time', () => {
    const s = fakeStore();
    save(saved({ timer: start({ ...initial, set: 60 }, T0) }), s);
    expect(load(T0 + 61_000, s).timer).toMatchObject({ status: 'idle', set: 60 });
  });

  it('paused stays paused', () => {
    const s = fakeStore();
    const p = stop(start({ ...initial, set: 600 }, T0), T0 + 10_000);
    save(saved({ timer: p }), s);
    expect(load(T0 + 999_999, s).timer).toEqual(p);
  });

  it('unreadable data is kept under a backup key, not lost', () => {
    const s = fakeStore({ [KEY]: '{not json' });
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(load(T0, s)).toEqual(defaults());
    } finally {
      console.warn = warn;
    }
    expect(s.data[BACKUP_KEY]).toBe('{not json');
  });

  it('rejects unknown versions and bad values', () => {
    expect(decode(JSON.stringify({ v: 99, timer: initial, chipsOpen: true }), T0)).toBeNull();
    expect(decode(encode(saved({ timer: { ...initial, set: -5 } })), T0)).toBeNull();
    expect(decode(encode(saved({ timer: { ...initial, status: 'running' } })), T0)).toBeNull();
  });

  it('blocked storage falls back to defaults and reports save failure', () => {
    const broken: Store = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
    };
    expect(load(T0, broken)).toEqual(defaults());
    expect(save(defaults(), broken)).toBe(false);
  });
});
