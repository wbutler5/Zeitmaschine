import { describe, expect, it } from 'vitest';
import {
  adjust, canReset, dragBy, endAlarm, format, hide, initial, isSelected, main, MAX, newDrag,
  parts, pick, reset, show, shown, start, stepMinutes, stepValue, stop, tick, wheelBy, type TimerState,
} from './timer';

const T0 = 1_000_000;
const idle = (set: number, last = 0): TimerState => ({ ...initial, set, last });

describe('first open', () => {
  it('shows 00:00 and cannot start', () => {
    expect(shown(initial, T0)).toBe(0);
    expect(start(initial, T0)).toBe(initial);
    expect(canReset(initial)).toBe(false);
  });
});

describe('running uses the end timestamp', () => {
  it('counts down from wall-clock time, not ticks', () => {
    const r = start(idle(600), T0);
    expect(r.status).toBe('running');
    expect(r.last).toBe(600);
    expect(shown(r, T0)).toBe(600);
    expect(shown(r, T0 + 1)).toBe(600); // ceil: still 10:00 until a full second passes
    expect(shown(r, T0 + 1000)).toBe(599);
    expect(shown(r, T0 + 137_400)).toBe(463); // e.g. after a throttled background tab
  });

  it('rings at zero, then the alarm ends at the last time used', () => {
    const r = start(idle(5), T0);
    expect(tick(r, T0 + 4999).status).toBe('running');
    const a = tick(r, T0 + 5000);
    expect(a.status).toBe('alarm');
    expect(shown(a, T0 + 5000)).toBe(0);
    const back = endAlarm(a);
    expect(back.status).toBe('idle');
    expect(back.set).toBe(5);
  });

  it('a tick long after the end still rings once', () => {
    const r = start(idle(5), T0);
    expect(tick(r, T0 + 3_600_000).status).toBe('alarm');
  });
});

describe('Start / Stop', () => {
  it('Stop pauses where it is; Start resumes; last stays the original', () => {
    let s = start(idle(600), T0);
    s = main(s, T0 + 2500); // Stop
    expect(s.status).toBe('paused');
    expect(s.set).toBe(598);
    s = main(s, T0 + 60_000); // Start (resume) — paused time does not count
    expect(s.status).toBe('running');
    expect(s.last).toBe(600);
    expect(shown(s, T0 + 61_000)).toBe(597);
  });

  it('main during the alarm ends it', () => {
    const a = tick(start(idle(1), T0), T0 + 1000);
    expect(main(a, T0 + 1200).status).toBe('idle');
  });

  it('stop does nothing unless running', () => {
    const s = idle(60);
    expect(stop(s, T0)).toBe(s);
  });
});

describe('Reset', () => {
  it('goes back to the last time used from any state', () => {
    const paused = stop(start(idle(600), T0), T0 + 30_000);
    expect(canReset(paused)).toBe(true);
    const r = reset(paused);
    expect(r).toMatchObject({ status: 'idle', set: 600, endAt: null });
    expect(canReset(r)).toBe(false);
  });
});

describe('preset chips', () => {
  it('tapping loads the time, only Start starts it', () => {
    const s = pick(initial, 1);
    expect(s).toMatchObject({ status: 'idle', set: 600, sel: 1 });
    expect(isSelected(s, 1)).toBe(true);
    expect(isSelected(s, 0)).toBe(false);
  });

  it('tapping the selected chip again clears to 00:00', () => {
    const s = pick(pick(initial, 2), 2);
    expect(s.set).toBe(0);
    expect(isSelected(s, 2)).toBe(false);
  });

  it('dragging to a chip value does not select it', () => {
    expect(isSelected(adjust(initial, 300, T0), 0)).toBe(false);
  });

  it('dragging after picking deselects', () => {
    expect(isSelected(adjust(pick(initial, 0), 360, T0), 0)).toBe(false);
  });

  it('is not selected while running', () => {
    expect(isSelected(start(pick(initial, 0), T0), 0)).toBe(false);
  });

  it('tapping a chip while running loads it idle', () => {
    const s = pick(start(idle(600), T0), 3);
    expect(s).toMatchObject({ status: 'idle', set: 3600, endAt: null });
  });
});

describe('adjusting time', () => {
  it('sets the idle value, clamped to 0..99h', () => {
    expect(adjust(initial, -50, T0).set).toBe(0);
    expect(adjust(initial, MAX + 999, T0).set).toBe(MAX);
  });

  it('adjusts a running timer live and keeps the sub-second phase', () => {
    const r = start(idle(600), T0);
    const later = T0 + 10_400; // shows 590
    const a = adjust(r, 650, later);
    expect(shown(a, later)).toBe(650);
    expect(a.endAt! - r.endAt!).toBe(60_000);
  });

  it('ignores dragging a running timer to zero', () => {
    const r = start(idle(600), T0);
    expect(adjust(r, 0, T0 + 1000)).toBe(r);
  });

  it('is locked during the alarm', () => {
    const a = tick(start(idle(1), T0), T0 + 1000);
    expect(adjust(a, 300, T0 + 1000)).toBe(a);
  });
});

describe('phone/iPad: freeze while hidden', () => {
  it('freezes at the remaining time and resumes on return', () => {
    const r = start(idle(600), T0);
    const h = hide(r, T0 + 100_000);
    expect(h.endAt).toBeNull();
    expect(shown(h, T0 + 900_000)).toBe(500); // hidden time does not count
    expect(tick(h, T0 + 900_000).status).toBe('running'); // and never rings while hidden
    const v = show(h, T0 + 900_000);
    expect(shown(v, T0 + 901_000)).toBe(499);
  });

  it('hide/show do nothing unless running', () => {
    const s = idle(60);
    expect(hide(s, T0)).toBe(s);
    expect(show(s, T0)).toBe(s);
  });

  it('adjusting while frozen moves the frozen time', () => {
    const h = hide(start(idle(600), T0), T0);
    expect(shown(adjust(h, 900, T0 + 5000), T0 + 5000)).toBe(900);
  });
});

describe('drag and wheel steps', () => {
  it('maps speed to 1, 5, 15, 60 minute steps', () => {
    expect([0.1, 0.5, 1, 3].map(stepMinutes)).toEqual([1, 5, 15, 60]);
  });

  it('bigger steps snap to their grid', () => {
    expect(stepValue(420, 1, 300)).toBe(600); // 7 min → 10 min
    expect(stepValue(420, -1, 300)).toBe(300); // 7 min → 5 min
    expect(stepValue(0, -1, 60)).toBe(0);
    expect(stepValue(MAX, 1, 3600)).toBe(MAX);
  });

  it('slow drag moves 1 min per 14px and carries the rest', () => {
    let d = newDrag();
    let v = 0;
    ({ value: v, drag: d } = dragBy(v, d, 10, 100)); // 0.1 px/ms
    expect(v).toBe(0);
    ({ value: v, drag: d } = dragBy(v, d, 10, 100));
    expect(v).toBe(60);
    expect(d.acc).toBe(6);
  });

  it('dragging down reduces time', () => {
    expect(dragBy(600, newDrag(), -14, 200).value).toBe(540);
  });

  it('fast drag takes bigger steps', () => {
    const d = { acc: 0, speed: 3 };
    expect(dragBy(0, d, 14, 4).value).toBe(3600);
  });

  it('wheel up adds 1 min, big wheel jumps add 5', () => {
    expect(wheelBy(0, -100)).toBe(60);
    expect(wheelBy(0, -300)).toBe(300);
    expect(wheelBy(600, 100)).toBe(540);
    expect(wheelBy(600, 0)).toBe(600);
  });
});

describe('display', () => {
  it('MM:SS under an hour, H:MM:SS from an hour', () => {
    expect(format(0)).toBe('00:00');
    expect(format(599)).toBe('09:59');
    expect(format(3599)).toBe('59:59');
    expect(format(3600)).toBe('1:00:00');
    expect(format(MAX)).toBe('99:00:00');
    expect(parts(5077)).toEqual({ h: '1', m: '24', s: '37' });
  });
});
