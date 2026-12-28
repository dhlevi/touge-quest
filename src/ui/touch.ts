import type { Action } from '../keys';
import { ACTIONS } from '../keys';
import { clamp } from '../sim/math';
import type { Gearbox } from '../sim/vehicle';
import { t } from '../text';
import { h, svg } from './dom';

export type Steering = 'slide' | 'buttons';

/** How far a thumb slides for full lock, in CSS pixels. */
const REACH = 62;
/** Pads answer this far outside their edges, so a thumb resting between two presses both. */
const SLACK = 13;

const ICON = {
  pause: '<path d="M8 5v14M16 5v14"/>',
  rewind: '<path d="M4 4v6h6"/><path d="M4.500 10a8.500 8.500 0 1 1-1 5"/>',
  recover: '<path d="M8 21 10 3M16 21 14 3"/><path d="M12 6v2M12 12v2M12 18v2"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.500"/>',
  line: '<path d="M7 21c0-7 10-6 10-11 0-4-4-3-4-7"/>',
  watch: '<path d="M4 9h14l-4-4M20 15H6l4 4"/>',
  left: '<path d="M15 5l-8 7 8 7"/>', right: '<path d="M9 5l8 7-8 7"/>',
  throttle: '<path d="M5 13l7-7 7 7M5 20l7-7 7 7"/>',
  brake: '<path d="M5 7h14M5 12h14M5 17h14"/>',
  handbrake: '<circle cx="12" cy="12" r="6"/><path d="M12 8.800v3.600M12 15.100v.1M3.500 6a10.500 10.500 0 0 0 0 12M20.500 6a10.500 10.500 0 0 1 0 12"/>',
  nitrous: '<path d="M13 3 6 13.500h5L10 21l8-11h-5.500z"/>',
  shiftUp: '<path d="M12 6v12M6 12h12"/>', shiftDown: '<path d="M6 12h12"/>',
  clutch: '<path d="M16.500 8a5.800 5.800 0 1 0 0 8"/>',
} as const satisfies Partial<Record<Action, string>>;
type Pad = keyof typeof ICON;

interface Options {
  /** False when only watching: no wheel and no pedals. */
  driving: boolean;
  steering: Steering;
  gearbox: Gearbox;
  nitrous: boolean;
  cars: number;
  press: (a: Action) => void;
}

/** Which of these boxes is a finger on? Between two, both. */
export function under<K>(x: number, y: number, boxes: Iterable<readonly [K, { left: number; right: number; top: number; bottom: number }]>, slack = SLACK): K[] {
  return [...boxes].filter(([, b]) => x >= b.left - slack && x <= b.right + slack && y >= b.top - slack && y <= b.bottom + slack).map(([k]) => k);
}

/** Where the wheel is for a thumb at `x`. Going past full lock drags the centre along, so coming back answers at once. */
export function slide(from: number, x: number): { from: number; steer: number } {
  const centre = clamp(from, x - REACH, x + REACH), k = (x - centre) / REACH;
  return { from: centre, steer: Math.sign(k) * Math.abs(k) ** 1.25 };
}

/** Wheel, pedals and buttons for thumbs. Input reads `held` and `steer`. */
export class TouchPad {
  readonly el: HTMLElement;
  readonly held = new Set<Action>();
  /** -1..1 while a thumb is on the wheel, otherwise null. */
  steer: number | null = null;
  private pads = new Map<Pad, HTMLElement>();
  private fingers = new Map<number, { pads: Pad[] } | { from: number }>();
  private knob = h('i', { class: 'knob' });
  private rail = h('div', { class: 'rail', 'aria-hidden': 'true' }, this.knob);
  private count = h('b', { class: 'count' });

  constructor(private o: Options) {
    const pad = (a: Pad) => {
      const b = h('div', { class: `pad pad-${a}`, role: 'button', 'aria-label': t(ACTIONS[a][0]) }, svg(`<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[a]}</svg>`), a === 'rewind' && this.count);
      this.pads.set(a, b);
      return b;
    };
    const small: Pad[] = o.driving ? ['pause', 'rewind', 'recover', 'camera', 'line'] : ['pause', 'camera', ...(o.cars > 1 ? ['watch' as const] : [])];
    const pedals: Pad[] = [...(o.gearbox !== 'auto' ? ['shiftUp', 'shiftDown'] as const : []), ...(o.gearbox === 'clutch' ? ['clutch'] as const : []), ...(o.nitrous ? ['nitrous'] as const : []), 'handbrake', 'brake', 'throttle'];
    const wheel = h('div', { class: `wheel ${o.steering}` }, ...(o.steering === 'slide' ? [this.rail] : [pad('left'), pad('right')]));
    this.el = h('div', { class: 'touch-pad', role: 'group', 'aria-label': t('Controls') }, h('div', { class: 'small-pads' }, ...small.map(pad)), ...(o.driving ? [wheel, h('div', { class: 'pedals' }, ...pedals.map(pad))] : []));

    this.el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const on = e.target as HTMLElement;
      try { on.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
      if (o.steering === 'slide' && wheel.contains(on)) this.fingers.set(e.pointerId, { from: e.clientX });
      else if (on.closest('.small-pads')) { const [a] = this.at(e, small, 3); if (a) { this.pads.get(a)!.classList.add('on'); setTimeout(() => this.pads.get(a)!.classList.remove('on'), 140); o.press(a); } return; }
      else this.fingers.set(e.pointerId, { pads: [] });
      this.follow(e);
    });
    this.el.addEventListener('pointermove', (e) => this.follow(e));
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) this.el.addEventListener(end, (e) => { if (this.fingers.delete(e.pointerId)) this.sum(); });
    // Stops phones turning a long or double press into a zoom, a menu, a swipe back, or a click on whatever appears next.
    this.el.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private at(e: PointerEvent, among: Iterable<Pad>, slack?: number) {
    return under(e.clientX, e.clientY, [...among].map((a) => [a, this.pads.get(a)!.getBoundingClientRect()] as const), slack);
  }
  private follow(e: PointerEvent) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    if ('from' in f) ({ from: f.from, steer: this.steer } = slide(f.from, e.clientX));
    else f.pads = this.at(e, [...this.pads.keys()].filter((a) => !this.pads.get(a)!.closest('.small-pads')));
    this.sum();
  }
  /** Work out what all the fingers together are doing. */
  private sum() {
    const was = new Set(this.held);
    this.held.clear();
    let steering = false;
    for (const f of this.fingers.values()) if ('from' in f) steering = true; else f.pads.forEach((a) => this.held.add(a));
    if (!steering) this.steer = null;
    for (const [a, el] of this.pads) if (this.held.has(a) !== was.has(a)) el.classList.toggle('on', this.held.has(a));
    for (const a of ['shiftUp', 'shiftDown'] as const) if (this.held.has(a) && !was.has(a)) this.o.press(a);
    this.knob.style.translate = `${(this.steer ?? 0) * 46}px 0`;
    this.rail.classList.toggle('on', steering);
  }
  /** Lift every finger, as when the race is paused under them. */
  release() { this.fingers.clear(); this.sum(); }

  /** Rewinds left, or null when there are none to be had here. `now` is when one would save the race. */
  update(rewinds: number | null, now: boolean) {
    const b = this.pads.get('rewind');
    if (!b) return;
    const text = String(rewinds ?? '');
    if (this.count.textContent !== text) this.count.textContent = text;
    b.classList.toggle('empty', !rewinds);
    b.classList.toggle('now', now);
  }
}
