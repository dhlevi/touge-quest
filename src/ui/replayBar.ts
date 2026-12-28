import { label, touching } from '../keys';
import { CAMERA_NAME, type CameraMode } from '../render/view';
import { t } from '../text';
import { formatTime, h } from './dom';

const SPEEDS: [number, string][] = [[0.25, '¼×'], [0.5, '½×'], [1, '1×'], [2, '2×'], [4, '4×']];
const FLY = () => touching() ? t('Drag to look, two fingers to move, pinch to zoom') : t('Drag to look, {move} to move, {down} {up} down and up, wheel to zoom', { move: (['throttle', 'left', 'brake', 'right'] as const).map(label).join(' '), down: label('shiftDown'), up: label('shiftUp') });

interface Doing {
  /** Seconds of recording, and what the clock read at the start of it. */
  length: number; start: number; cars: number; cameras: CameraMode[];
  play: (on: boolean) => void; speed: (x: number) => void; seek: (t: number) => void; camera: (m: CameraMode) => void; car: () => void; hide: () => void; picture: () => void; stop: () => void;
}

/** Player controls under a replay. */
export class ReplayBar {
  readonly el: HTMLElement;
  private slider: HTMLInputElement;
  private clock = h('span', { class: 'replay-clock' });
  private playing = h('button', { type: 'button', class: 'play', onclick: () => this.toggle() }, t('Pause'));
  private speeds: HTMLElement[];
  private cams: HTMLSelectElement;
  private help = h('p', { class: 'replay-help' });
  private on = true;
  private rate = 2;
  private now = 0;

  constructor(private act: Doing) {
    // Clicking a control must not leave it holding the keyboard.
    const button = (text: string, f: () => void, more: Record<string, unknown> = {}) => h('button', { type: 'button', ...more, onclick: (e: Event) => { f(); (e.currentTarget as HTMLElement).blur(); } }, text);
    this.slider = h('input', { type: 'range', min: 0, max: act.length.toFixed(2), step: 0.05, value: 0, 'aria-label': t('Position in the replay'), oninput: () => this.go(Number(this.slider.value)), onchange: () => this.slider.blur() });
    this.speeds = SPEEDS.map(([, name], i) => button(name, () => this.setRate(i), { 'aria-pressed': i === this.rate, 'aria-label': t('Speed {x}', { x: name }) }));
    this.cams = h('select', { 'aria-label': t('Camera'), onchange: () => { act.camera(this.cams.value as CameraMode); this.cams.blur(); } }, ...act.cameras.map((m) => h('option', { value: m }, t(CAMERA_NAME[m]))));
    this.el = h('div', { class: 'replay-bar', role: 'group', 'aria-label': t('Replay controls') },
      h('div', { class: 'replay-row' }, this.playing, button(t('−5 s'), () => this.skip(-5)), button(t('+5 s'), () => this.skip(5)), this.slider, this.clock, button(t('Stop watching'), act.stop)),
      h('div', { class: 'replay-row' }, h('span', { class: 'speeds' }, ...this.speeds), h('label', {}, `${t('Camera')} `, this.cams),
        act.cars > 1 && button(t('Next car'), act.car), button(touching() ? t('Hide') : t('Hide ({key})', { key: label('photo') }), act.hide), button(t('Save picture'), act.picture)),
      this.help);
    this.playing.addEventListener('click', () => this.playing.blur());
    this.at(0);
  }

  /** Move the needle. */
  at(t: number) {
    this.now = t;
    if (document.activeElement !== this.slider) this.slider.value = String(t);
    const text = formatTime(Math.max(0, t + this.act.start));
    if (this.clock.textContent !== text) this.clock.textContent = text;
  }
  private go(t: number) { this.act.seek(Math.min(this.act.length, Math.max(0, t))); }
  skip(by: number) { this.go(this.now + by); }
  toggle() { this.show(!this.on); this.act.play(this.on); }
  /** It ran out of recording. */
  stopped() { this.show(false); }
  private show(on: boolean) { this.on = on; this.playing.textContent = on ? t('Pause') : t('Play'); }
  faster(by: number) { this.setRate(Math.min(SPEEDS.length - 1, Math.max(0, this.rate + Math.sign(by)))); }
  private setRate(i: number) {
    this.rate = i;
    this.speeds.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    this.act.speed(SPEEDS[i][0]);
  }
  camera(m: CameraMode) { this.cams.value = m; this.help.textContent = m === 'free' ? FLY() : ''; }
}

/** What is on screen while taking a picture of a paused race. */
export const photoBar = (save: () => void, back: () => void) => h('div', { class: 'replay-bar photo', role: 'group', 'aria-label': t('Picture') },
  h('div', { class: 'replay-row' }, h('button', { type: 'button', class: 'play', onclick: (e: Event) => { save(); (e.currentTarget as HTMLElement).blur(); } }, t('Save picture')), h('button', { type: 'button', onclick: back }, t('Back'))), h('p', { class: 'replay-help' }, FLY()));
