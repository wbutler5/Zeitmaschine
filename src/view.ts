// The timer screen. A direct port of the design's renderVals() (Bahnhof theme),
// so sizes, colours and motion match the design file exactly.
// Builds the DOM once; update() only rewrites styles/text that changed.

import { parts, type Status } from './timer';

const T = {
  ground: '#0F1C2E', flapTop: '#171717', flapBot: '#111111', split: '#04070C', digit: '#FFD23F', digitDim: '#9C8540', hinge: '#2C3B50',
  chipText: '#E8EDF3', chipSel: '#FFD23F', slot: '#4A5A70',
  startBg: '#FFD23F', startFg: '#0F1C2E', stopBg: '#E8EDF3', stopFg: '#0F1C2E', resetBorder: '#33445C', resetIcon: '#E8EDF3',
  alarm: '#FFD23F', alarmText: '#0F1C2E', alarmBtnBg: '#0F1C2E', alarmBtnFg: '#FFD23F',
  font: "'Barlow Condensed', sans-serif", dw: 600,
  // Barlow digits sit 0.05em below the line box centre (ascent 1.0, descent 0.2,
  // digit ink 0.705 tall on the baseline). Lift them so the split cuts their middle.
  dy: 0.05, wf: 0.47, ui: "'Barlow Condensed', sans-serif", uw: 600, ls: 0.01,
  shadow: '0 10px 24px rgba(0,0,0,0.45)',
};

const CHIPS = [
  { label: '5m', aria: '5 minutes' },
  { label: '10m', aria: '10 minutes' },
  { label: '30m', aria: '30 minutes' },
  { label: '1h', aria: '1 hour' },
];

/** Pressed state (Design Guide): scale to 96% for 80ms. Added to button transitions. */
const PRESS = 'scale 80ms ease-out';

export type CardKey = 'h' | 'm' | 's';
export interface Flip { cur: string; prev: string; phase: 0 | 1 | 2 | 3; tok: number; at: number }

export interface ViewInput {
  W: number; H: number; sT: number; sB: number; sL: number; sR: number;
  status: Status;
  secs: number;
  last: number;
  collapsed: boolean;
  chipDy: number;
  flash: boolean;
  selected: (i: number) => boolean;
  flips: Partial<Record<CardKey, Flip>>;
}

interface CardEls {
  box: HTMLElement; hingeL: HTMLElement; hingeR: HTMLElement;
  upper: HTMLElement; upperT: HTMLElement; lower: HTMLElement; lowerT: HTMLElement;
  flapTop: HTMLElement; flapTopT: HTMLElement; flapBot: HTMLElement; flapBotT: HTMLElement;
}

const CARD_HTML = '<span><span></span><span></span><span><span></span></span><span><span></span></span><span><span></span></span><span><span></span></span></span>';

const TEMPLATE = `
<div data-r="area">
  <button type="button" data-r="digits">${CARD_HTML.repeat(3)}</button>
</div>
<div data-r="controls">
  <div data-r="wrap">
    <div data-r="row">${CHIPS.map((c) => `<button type="button" aria-label="Load ${c.aria}">${c.label}</button>`).join('')}</div>
    <button type="button" data-r="slot">
      <span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6l-6 6 6 6"></path></svg>
    </button>
  </div>
  <button type="button" data-r="reset" aria-label="Reset"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"></path><path d="M3.5 3.5v5h5"></path></svg></button>
  <button type="button" data-r="main"></button>
</div>`;

const cssCache = new WeakMap<Element, string>();
function css(el: Element, s: string) {
  if (cssCache.get(el) === s) return;
  cssCache.set(el, s);
  (el as HTMLElement).style.cssText = s;
}
function text(el: Element, s: string) {
  if (el.textContent !== s) el.textContent = s;
}
function attr(el: Element, name: string, v: string) {
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
}

export class View {
  readonly root: HTMLElement;
  readonly digits: HTMLButtonElement;
  readonly chipsWrap: HTMLElement;
  readonly chips: HTMLButtonElement[];
  readonly slot: HTMLButtonElement;
  readonly reset: HTMLButtonElement;
  readonly main: HTMLButtonElement;
  /** Phone held sideways (chip row folds sideways). Set by update(). */
  tight = false;

  private area: HTMLElement;
  private controls: HTMLElement;
  private row: HTMLElement;
  private dots: HTMLElement[];
  private chev: SVGElement;
  private cards: Record<CardKey, CardEls>;

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = TEMPLATE;
    const q = <E extends Element>(r: string) => root.querySelector(`[data-r="${r}"]`) as E;
    this.area = q('area');
    this.digits = q('digits');
    this.controls = q('controls');
    this.chipsWrap = q('wrap');
    this.row = q('row');
    this.chips = [...this.row.children] as HTMLButtonElement[];
    this.slot = q('slot');
    this.dots = [...this.slot.querySelectorAll('span')] as HTMLElement[];
    this.chev = this.slot.querySelector('svg')!;
    this.reset = q('reset');
    this.main = q('main');
    const boxes = [...this.digits.children] as HTMLElement[];
    const card = (box: HTMLElement): CardEls => {
      const [hingeL, hingeR, upper, lower, flapTop, flapBot] = [...box.children] as HTMLElement[];
      const t = (e: HTMLElement) => e.firstElementChild as HTMLElement;
      return { box, hingeL, hingeR, upper, upperT: t(upper), lower, lowerT: t(lower), flapTop, flapTopT: t(flapTop), flapBot, flapBotT: t(flapBot) };
    };
    this.cards = { h: card(boxes[0]), m: card(boxes[1]), s: card(boxes[2]) };
  }

  update(v: ViewInput) {
    const { W, H, sT, sB, sL, sR, status, secs, last, collapsed, chipDy, flash, flips } = v;
    const p = parts(secs);
    const alarm = status === 'alarm';
    const big = Math.min(W, H) >= 700;

    // sizes
    const land = W > H * 1.05;
    const padX = Math.round(Math.min(48, Math.max(24, W * 0.05)));
    const tight = land && !big; // phone held sideways
    this.tight = tight;
    const chipW = big ? 88 : 70, chipH = big ? 62 : tight ? 48 : 52, chipGap = big ? 14 : 10;
    const btnH = big ? 80 : tight ? 52 : 72;
    const showHint = !tight; // the design keeps this space even though the hint text is gone
    const padY = tight ? 10 : 20;
    const rowBottom = tight ? 36 : 52;
    const wrapExp = tight ? 52 : chipH + rowBottom, wrapCol = tight ? 52 : 48;
    const barTop = 20;
    const ctrlH = (wrapH: number) => (tight ? Math.max(wrapH, btnH) + 8 : wrapH + barTop + btnH + 8);
    const availW = Math.min(W - sL - sR - 2 * padX, 1240);
    const baseH = H - sT - sB - 2 * padY - (showHint ? 44 : 0) - 24;
    const availH = baseH - ctrlH(wrapExp);
    const ratio = land ? 0.95 : 1.18; // card height / width: wider cards when sideways

    const shownKeys = new Set<CardKey>();
    const mkCard = (key: CardKey, w: number, h: number, fs: number, dim: boolean) => {
      shownKeys.add(key);
      const el = this.cards[key];
      const val = p[key] ?? '';
      const fl = flips[key] ?? { cur: val, prev: val, phase: 3, tok: 0, at: 0 };
      const hh = Math.floor(h / 2) - 1;
      const r = Math.max(4, Math.round(h * 0.055));
      const txt = `display: block; height: ${2 * hh + 2}px; line-height: ${2 * hh + 2}px; text-align: center; font-size: ${Math.round(fs)}px; font-family: ${T.font}; font-weight: ${T.dw}; color: ${dim ? T.digitDim : T.digit}; font-variant-numeric: tabular-nums; letter-spacing: ${T.ls}em; white-space: nowrap; transform: translateY(-${T.dy}em);`;
      const upper = `display: block; position: absolute; left: 0; right: 0; top: 0; height: ${hh}px; overflow: hidden; background: ${T.flapTop}; border-radius: ${r}px ${r}px 0 0;`;
      const lower = `display: block; position: absolute; left: 0; right: 0; top: ${hh + 2}px; height: ${hh}px; overflow: hidden; background: ${T.flapBot}; border-radius: 0 0 ${r}px ${r}px;`;
      let topT = 'rotateX(0deg)', topTr = 'none', botT = 'rotateX(90deg)', botTr = 'none';
      if (fl.phase === 1) { topT = 'rotateX(-90deg)'; topTr = 'transform 85ms cubic-bezier(0.55, 0, 1, 0.45)'; }
      if (fl.phase === 2) { topT = 'rotateX(-90deg)'; botT = 'rotateX(0deg)'; botTr = 'transform 95ms cubic-bezier(0.2, 0.9, 0.3, 1.25)'; }
      const nubW = Math.max(4, Math.round(h * 0.028)), nubH = Math.round(h * 0.13);
      const nub = `display: block; position: absolute; top: ${hh + 1 - nubH / 2}px; width: ${nubW}px; height: ${nubH}px; background: ${T.hinge}; border-radius: 2px; z-index: 3;`;
      const flapping = fl.phase !== 3;
      css(el.box, `display: block; position: relative; flex: none; width: ${Math.round(w)}px; height: ${2 * hh + 2}px; border-radius: ${r}px; background: ${T.split}; perspective: ${Math.round(h * 4)}px; box-shadow: ${T.shadow};`);
      css(el.hingeL, nub + `left: -${Math.round(nubW * 0.6)}px;`);
      css(el.hingeR, nub + `right: -${Math.round(nubW * 0.6)}px;`);
      css(el.upper, upper);
      css(el.lower, lower);
      css(el.upperT, txt);
      css(el.lowerT, txt + `margin-top: -${hh + 2}px;`);
      text(el.upperT, fl.cur);
      text(el.lowerT, fl.phase === 3 ? fl.cur : fl.prev);
      if (flapping) {
        css(el.flapTop, upper + `z-index: 2; transform-origin: 50% 100%; transform: ${topT}; transition: ${topTr}; backface-visibility: hidden; filter: none;`);
        css(el.flapBot, lower + `z-index: 2; transform-origin: 50% 0%; transform: ${botT}; transition: ${botTr}; backface-visibility: hidden;`);
        css(el.flapTopT, txt);
        css(el.flapBotT, txt + `margin-top: -${hh + 2}px;`);
        text(el.flapTopT, fl.prev);
        text(el.flapBotT, fl.cur);
      } else {
        css(el.flapTop, 'display: none;');
        css(el.flapBot, 'display: none;');
      }
    };

    let gap: number;
    if (!p.h) {
      let cw = Math.min((availW - 16) / 2, (availH * 0.95) / ratio);
      gap = Math.max(12, Math.round(cw * 0.07));
      cw = Math.min((availW - gap) / 2, (availH * 0.95) / ratio);
      const ch = cw * ratio;
      const fs = Math.min(ch * 0.8, (cw * 0.86) / (2 * T.wf));
      const dim = status === 'paused';
      mkCard('m', cw, ch, fs, dim);
      mkCard('s', cw, ch, fs, dim);
    } else {
      const hu = p.h.length === 1 ? 0.62 : 1.0;
      gap = 12;
      let u = Math.min((availW - 2 * gap) / (hu + 2), (availH * 0.95) / ratio);
      gap = Math.max(10, Math.round(u * 0.07));
      u = Math.min((availW - 2 * gap) / (hu + 2), (availH * 0.95) / ratio);
      const ch = u * ratio;
      const fs = Math.min(ch * 0.8, (u * 0.86) / (2 * T.wf));
      const dim = status === 'paused';
      mkCard('h', u * hu, ch, fs, dim);
      mkCard('m', u, ch, fs, dim);
      mkCard('s', u, ch, fs, true);
    }
    for (const k of ['h', 'm', 's'] as CardKey[]) if (!shownKeys.has(k)) css(this.cards[k].box, 'display: none;');

    const ground = flash ? T.alarm : T.ground;

    // chips
    const dragging = chipDy !== 0;
    const pull = !collapsed && chipDy > 0 ? Math.min(chipDy, 70) : 0;
    this.chips.forEach((b, i) => {
      const off = i - 1.5;
      const dotX = off * 12;
      const chipX = off * (chipW + chipGap);
      const ty = rowBottom + chipH / 2 - 24;
      const outer = Math.abs(off) > 1;
      let delay = collapsed ? (outer ? 0 : 30) : outer ? 30 : 0;
      const sel = v.selected(i);
      let transform = collapsed
        ? `translate(${dotX - chipX}px, ${ty}px) scale(0.1)`
        : `translateY(${pull * 0.45}px) scale(${1 - pull / 700})`;
      if (tight) {
        // chips live in a row to the right of the toggle; they pop out of it and tuck back into it
        const fromToggle = -(12 + i * (chipW + chipGap) + chipW / 2 + 26);
        transform = collapsed ? `translateX(${fromToggle}px) scale(0.1)` : `translateX(${-pull * 0.45}px)`;
        delay = collapsed ? (3 - i) * 30 : i * 30;
      }
      const tr = dragging ? 'none' : `transform 190ms cubic-bezier(0.5, 0, 0.15, 1) ${delay}ms, opacity 120ms linear ${collapsed ? delay + 70 : delay}ms, ${PRESS}`;
      css(b, `flex: none; width: ${chipW}px; height: ${chipH}px; padding: 0; border: 0; border-radius: ${big ? 10 : 8}px; background: linear-gradient(to bottom, ${T.flapTop} 0, ${T.flapTop} calc(50% - 1px), ${T.split} calc(50% - 1px), ${T.split} calc(50% + 1px), ${T.flapBot} calc(50% + 1px)); color: ${sel ? T.chipSel : T.chipText}; font-family: ${T.ui}; font-weight: ${T.uw}; font-size: ${big ? 24 : 20}px; letter-spacing: 0.04em; text-transform: uppercase; cursor: pointer; box-shadow: ${T.shadow}; transform: ${transform}; opacity: ${collapsed ? 0 : 1}; transition: ${tr}; touch-action: none; -webkit-tap-highlight-color: transparent;`);
      b.tabIndex = collapsed ? -1 : 0;
    });
    const slotColor = alarm ? T.alarmText : T.slot;
    const lift = collapsed && chipDy < 0 ? Math.max(chipDy, -40) * 0.3 : 0;
    this.dots.forEach((d, i) => {
      if (tight) {
        const dx = collapsed ? (i % 2 ? 5 : -5) : 0, dy2 = collapsed ? (i < 2 ? -5 : 5) : 0;
        css(d, `display: block; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 3px; background: ${alarm ? T.alarmText : T.chipText}; opacity: ${collapsed ? 1 : 0}; transform: translate(${dx}px, ${dy2}px) scale(${collapsed ? 1 : 0.3}); transition: ${dragging ? 'none' : `transform 170ms cubic-bezier(0.3, 0, 0.2, 1) ${collapsed ? 120 : 0}ms, opacity 120ms linear ${collapsed ? 120 : 0}ms`};`);
        return;
      }
      const rad = collapsed ? '3px' : i === 0 ? '2px 0 0 2px' : i === 3 ? '0 2px 2px 0' : '0';
      css(d, `display: block; flex: none; width: ${collapsed ? 6 : 9}px; height: ${collapsed ? 6 : 4}px; margin: 0 ${collapsed ? 3 : 0}px; border-radius: ${rad}; background: ${slotColor}; opacity: ${collapsed ? 0.95 : 0.7}; transform: translateY(${collapsed ? lift : pull * 0.15}px); transition: ${dragging ? 'none' : `all 170ms cubic-bezier(0.3, 0, 0.2, 1) ${collapsed ? 150 : 0}ms`};`);
    });

    // main button
    let mainLabel = 'Start', bg = T.startBg, fg = T.startFg;
    if (status === 'running') { mainLabel = 'Stop'; bg = T.stopBg; fg = T.stopFg; }
    if (alarm) { mainLabel = 'Stop'; bg = T.alarmBtnBg; fg = T.alarmBtnFg; }
    const startDisabled = mainLabel === 'Start' && secs <= 0;
    const resetDim = status === 'idle' && secs === last;
    const timeStr = p.h ? `${p.h}:${p.m}:${p.s}` : `${p.m}:${p.s}`;

    css(this.root, `position: fixed; left: 0; top: 0; width: ${W}px; height: ${H}px; box-sizing: border-box; overflow: hidden; display: flex; flex-direction: column; align-items: center; padding: ${sT + padY}px ${sR + padX}px ${sB + padY}px ${sL + padX}px; background: ${ground}; transition: background-color 90ms linear; font-family: ${T.ui}; user-select: none; -webkit-user-select: none;`);
    css(this.area, `display: flex; flex: 1 1 auto; min-height: 0; min-width: 0; align-self: stretch; flex-direction: column; align-items: center; justify-content: center; gap: ${showHint ? 20 : 0}px;`);
    css(this.controls, tight
      ? `flex: none; width: 100%; display: flex; justify-content: center; align-items: center; margin-top: 8px;`
      : `flex: none; width: 100%; max-width: ${big ? 560 : 520}px; display: grid; grid-template-columns: 56px minmax(0, 1fr); column-gap: 14px; row-gap: ${barTop}px; align-items: center; margin-top: 8px;`);
    css(this.digits, `display: flex; align-items: flex-end; justify-content: center; gap: ${gap}px; padding: 12px; margin: 0; transform: scale(1); transition: ${dragging ? 'none' : 'transform 230ms cubic-bezier(0.4, 0, 0.2, 1)'}; background: none; border: 0; cursor: ns-resize; touch-action: none; font: inherit; -webkit-tap-highlight-color: transparent;`);
    attr(this.digits, 'aria-label', `Time ${timeStr}. Drag up or down to change.`);
    css(this.chipsWrap, tight
      ? `position: relative; flex: none; display: flex; flex-direction: row-reverse; align-items: center; height: 52px; touch-action: none;`
      : `position: relative; flex: none; width: 100%; height: ${collapsed ? wrapCol : wrapExp}px; grid-column: 1 / span 2; grid-row: 1; align-self: auto; transition: ${dragging ? 'none' : `height 230ms cubic-bezier(0.4, 0, 0.2, 1) ${collapsed ? 40 : 0}ms`}; touch-action: none;`);
    css(this.row, tight
      ? `position: relative; z-index: 2; flex: none; display: flex; gap: ${chipGap}px; padding-left: 12px; box-sizing: border-box; width: ${collapsed ? 0 : 12 + 4 * chipW + 3 * chipGap}px; transition: ${dragging ? 'none' : `width 230ms cubic-bezier(0.4, 0, 0.2, 1) ${collapsed ? 60 : 0}ms`}; pointer-events: ${collapsed ? 'none' : 'auto'};`
      : `position: absolute; z-index: 2; left: 0; right: 0; bottom: ${rowBottom}px; display: flex; justify-content: center; gap: ${chipGap}px; pointer-events: ${collapsed ? 'none' : 'auto'};`);
    css(this.slot, tight
      ? `position: relative; flex: none; width: 52px; height: 52px; padding: 0; border-radius: 26px; background: transparent; border: 1.5px solid ${alarm ? T.alarmText : T.resetBorder}; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: ${PRESS};`
      : `position: absolute; left: 50%; bottom: 0; width: 128px; height: 48px; margin-left: -64px; padding: 0; border: 0; background: none; display: flex; align-items: center; justify-content: center; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: ${PRESS};`);
    css(this.chev, tight
      ? `position: absolute; left: 50%; top: 50%; margin: -11px 0 0 -11px; color: ${alarm ? T.alarmText : T.chipText}; opacity: ${collapsed ? 0 : 1}; transform: translateX(${collapsed ? 6 : 0}px) scale(${collapsed ? 0.5 : 1}); transition: transform 170ms cubic-bezier(0.3, 0, 0.2, 1) ${collapsed ? 0 : 120}ms, opacity 120ms linear ${collapsed ? 0 : 120}ms;`
      : 'display: none;');
    attr(this.slot, 'aria-label', collapsed ? 'Show presets' : 'Hide presets');
    attr(this.slot, 'aria-expanded', collapsed ? 'false' : 'true');
    css(this.reset, `flex: none; margin-left: ${tight ? 16 : 0}px; grid-column: 1; grid-row: ${tight ? 1 : 2}; justify-self: start; width: ${tight ? 52 : 56}px; height: ${tight ? 52 : 56}px; padding: 0; border-radius: 28px; background: transparent; border: 1.5px solid ${alarm ? T.alarmText : T.resetBorder}; color: ${alarm ? T.alarmText : T.resetIcon}; display: flex; align-items: center; justify-content: center; cursor: pointer; opacity: ${resetDim ? 0.35 : 1}; transition: opacity 150ms, ${PRESS};`);
    css(this.main, `flex: none; margin-left: ${tight ? 12 : 0}px; grid-column: ${tight ? 3 : 2}; grid-row: ${tight ? 1 : 2}; justify-self: ${tight ? 'end' : 'stretch'}; width: ${tight ? '176px' : 'auto'}; height: ${btnH}px; border: 0; border-radius: ${btnH / 2}px; background: ${bg}; color: ${fg}; font-family: ${T.ui}; font-weight: ${T.uw}; font-size: ${big ? 30 : tight ? 22 : 26}px; letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer; opacity: ${startDisabled ? 0.45 : 1}; transition: background-color 120ms, color 120ms, ${PRESS};`);
    text(this.main, mainLabel);
  }
}
