import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './style.css';
import { Audio } from './audio';
import { Career, outcomeOf, venueOf, type Activity, type Report, type State as CareerState } from './career/career';
import { damageOf, specOf } from './career/garage';
import { sensibleTyre } from './career/world';
import { carById } from './sim/cars';
import { RoadSurface } from './sim/conditions';
import { countryOf } from './sim/country';
import { RacingLine } from './sim/driver';
import { Track } from './sim/track';
import { rollSites } from './sim/hazards';
import { Rng } from './sim/rng';
import { Input } from './input';
import { CAMERA_MODES, CAMERA_NAME, REPLAY_CAMERAS, SPEED_FX, View, type CameraMode } from './render/view';
import { photoBar, ReplayBar } from './ui/replayBar';
import { neutral } from './sim/vehicle';
import { clamp } from './sim/math';
import { RIVALS } from './sim/names';
import { atMost } from './render/guideLine';
import type { LineMode } from './sim/guide';
import { Recording, Rewinder } from './sim/replay';
import { label } from './keys';
import { language, LANGUAGES, num, preferred, setLanguage, t, type Lang } from './text';
import { canFill, openKeys } from './ui/keyPanel';
import { Race, regularityTarget, SIM_DT, simulate, type RaceConfig } from './sim/race';
import { ending, Hub, newCareer, reportCard } from './ui/career/hub';
import { h } from './ui/dom';
import { Hud } from './ui/hud';
import { DEFAULT_SETUP, drivingOptions, Menu, steeringChoice, unitChoices, type Setup } from './ui/menu';
import { useUnits } from './units';
import { TouchPad } from './ui/touch';
import { averages, results, scoreText, whose } from './ui/results';

type State = 'menu' | 'racing' | 'paused' | 'results';
const REWIND_HOLD = 3;
const STORE = 'touge-quest:setup', CAREER = 'touge-quest:career', CAMERA = 'touge-quest:camera', LANGUAGE = 'touge-quest:language';

function read<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; }
}
function write(key: string, value: unknown) {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked */ }
}

class Game {
  readonly view = new View(document.querySelector('canvas')!);
  readonly ui = document.querySelector<HTMLElement>('#ui')!;
  readonly input = new Input();
  readonly audio = new Audio();
  setup: Setup;
  menu: Menu;
  race!: Race;
  hud: Hud | null = null;
  state: State = 'menu';
  focus = 0;
  career: Career | null = null;
  /** What to do when the current race is over or abandoned. */
  private after: { done: () => void; again: (() => void) | null; quit: () => void; quitLabel: string } | null = null;
  private config!: RaceConfig;
  /** The best racing line allowed here: earned pass by pass in the career. */
  private lineCap: LineMode = 'on';
  private recording: Recording | null = null;
  private rewinder: Rewinder | null = null;
  private rewindsLeft = 0;
  private wantReset = false;
  /** Seconds the race is held still after a rewind, so there is time to get ready. */
  private hold = 0;
  /** Set while watching a recording: where it is up to, and what to do afterwards. */
  private replaying: { rec: Recording; step: number; done: () => void; bar: ReplayBar; tape: Rewinder; speed: number; still: boolean; /** Step being wound to. */ goal: number | null } | null = null;
  /** Set while taking a picture of a paused race: puts everything back. */
  private leavePhoto: (() => void) | null = null;
  /** On-screen controls for this race. Hidden by the stylesheet unless a finger was used last. */
  private touch: TouchPad | null = null;
  /** The player is out, and a rewind would put that right. */
  private saveable = false;
  private pad = neutral();
  private padWas = { hold: false, side: 0 };
  /** The angle to go back to after a replay. */
  private drivingCamera: CameraMode = 'follow';
  private scene = '';
  private acc = 0;
  private last = performance.now();
  private overFor = 0;
  private rebuild = 0;
  private countShown = 4;

  constructor() {
    this.setup = { ...DEFAULT_SETUP, ...read<Partial<Setup>>(STORE) };
    // English speakers mostly count horses in hp, everyone else in PS, ch or CV.
    if (!read<Partial<Setup>>(STORE)?.power) this.setup.power = language() === 'en' ? 'hp' : 'ps';
    useUnits(this.setup);
    this.menu = this.quickMenu();
    const cam = read<{ mode?: CameraMode; zoom?: number; tilt?: number }>(CAMERA);
    if (cam) { if (cam.mode && CAMERA_MODES.includes(cam.mode)) this.view.mode = cam.mode; this.view.tune.zoom = clamp(Number(cam.zoom) || 1, 0.5, 1.7); this.view.tune.tilt = clamp(Number(cam.tilt) || 0, -0.5, 0.6); }
    this.watchMouse();
    this.input.onAction = (a) => {
      if (this.leavePhoto) { if (a === 'pause' || a === 'photo') this.leavePhoto(); else this.aim(a); return; }
      if (a === 'mute') this.audio.toggleMute();
      if (a === 'camera' && this.state !== 'menu') { const list = this.replaying ? REPLAY_CAMERAS : CAMERA_MODES; this.useCamera(list[(list.indexOf(this.view.mode) + 1) % list.length]); }
      if (a === 'photo' && this.replaying) this.ui.classList.toggle('bare');
      if (this.state !== 'menu') this.aim(a);
      if (a === 'line') {
        this.setup.racingLine = this.nextLine();
        this.view.line = atMost(this.setup.racingLine, this.lineCap);
        write(STORE, this.setup);
        if (this.state === 'menu' && !this.career) this.menu.refresh();
      }
      if (a === 'watch') this.focus = (this.focus + 1) % this.race.entries.length;
      if (a === 'recover' && this.state === 'racing' && !this.replaying) this.wantReset = true;
      if (a === 'rewind') this.rewind();
      if (a === 'pause') { if (this.state === 'racing') this.pause(); else if (this.state === 'paused') this.resume(); }
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'racing') this.pause(); });
    this.title();
    requestAnimationFrame((t) => this.frame(t));
  }

  // --- Cameras ---------------------------------------------------------------------

  private useCamera(mode: CameraMode) {
    if (mode === 'free') this.view.startFlying(); else this.view.mode = mode;
    this.replaying?.bar.camera(mode);
    this.hud?.say(t(CAMERA_NAME[mode]));
    this.keepCamera();
  }
  /** Zoom and tilt keys. */
  private aim(a: string) {
    if (a === 'zoomIn') this.view.zoomBy(0.9); else if (a === 'zoomOut') this.view.zoomBy(1 / 0.9);
    else if (a === 'tiltUp') this.view.tiltBy(-0.08); else if (a === 'tiltDown') this.view.tiltBy(0.08); else return;
    this.keepCamera();
  }
  private keepCamera() {
    // What you do to a replay or a picture is not how you want to drive.
    if (this.replaying || this.leavePhoto) return;
    this.drivingCamera = this.view.mode;
    write(CAMERA, { mode: this.drivingCamera, ...this.view.tune });
  }
  private watchMouse() {
    const on = new Map<number, { x: number; y: number }>();
    let moved = 0;
    const busy = (e: Event) => this.state === 'menu' || (e.target instanceof Element && !!e.target.closest('.overlay, .replay-bar, .touch-pad'));
    /** Middle of the fingers, and how far apart they are. */
    const grip = () => { const [a, b = a] = [...on.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) }; };
    addEventListener('wheel', (e) => { if (busy(e)) return; this.view.zoomBy(Math.exp(clamp(e.deltaY, -120, 120) * 0.0012)); this.keepCamera(); }, { passive: true });
    addEventListener('pointerdown', (e) => {
      if (this.view.mode !== 'free') this.ui.classList.remove('bare');
      if (busy(e) || on.size > 1) return;
      if (!on.size) moved = 0;
      on.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    addEventListener('pointermove', (e) => {
      if (!on.has(e.pointerId)) return;
      const was = grip();
      on.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = grip(), dx = now.x - was.x, dy = now.y - was.y, free = this.view.mode === 'free';
      moved += Math.abs(dx) + Math.abs(dy);
      if (on.size < 2) { if (free) this.view.turn(dx * 0.004, -dy * 0.004); return; }
      // Two fingers: carry the camera along, and pinch to zoom.
      if (free) this.view.move(dy * 0.07, -dx * 0.07, 0);
      this.view.zoomBy(clamp(was.gap / Math.max(1, now.gap), 0.8, 1.25));
      this.keepCamera();
    });
    for (const end of ['pointerup', 'pointercancel'] as const) addEventListener(end, (e) => {
      // With no key to press, a tap brings the replay controls back.
      if (on.delete(e.pointerId) && end === 'pointerup' && e.pointerType === 'touch' && moved < 12) this.ui.classList.remove('bare');
    });
    addEventListener('blur', () => on.clear());
  }
  /** Keys and pad while nobody is driving: fly the free camera, or run the replay. */
  private operate(dt: number) {
    const { pad, padWas, replaying: r } = this, free = this.view.mode === 'free';
    this.input.read(dt, pad);
    const up = this.input.lift();
    if (free) {
      const v = dt * 22;
      this.view.move((pad.throttle - pad.brake) * v, pad.steer * v, up * v);
      this.view.turn(this.input.look.x * dt * 1.8, -this.input.look.y * dt * 1.3);
    }
    const side = Math.abs(pad.steer) > 0.05 ? Math.sign(pad.steer) : 0;
    if (r) {
      if (pad.handbrake && !padWas.hold) r.bar.toggle();
      if (!free && side && side !== padWas.side) r.bar.skip(side * 5);
      if (!free && pad.shift) r.bar.faster(pad.shift);
    }
    this.padWas = { hold: pad.handbrake, side };
  }
  private async savePicture() {
    const blob = await this.view.picture();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    h('a', { href: url, download: `touge-quest-${this.race.config.seed}-${Math.round(this.race.time * 10)}.png` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  /** Walk round a paused race with a camera. */
  private takePhoto() {
    const overlay = this.ui.querySelector<HTMLElement>('.pause'), hud = this.hud?.el, mode = this.view.mode;
    const bar = photoBar(() => void this.savePicture(), () => this.leavePhoto?.());
    this.leavePhoto = () => {
      this.leavePhoto = null;
      bar.remove();
      this.view.mode = mode;
      for (const e of [overlay, hud]) if (e) e.hidden = false;
      overlay?.querySelector<HTMLElement>('.go')?.focus();
    };
    for (const e of [overlay, hud]) if (e) e.hidden = true;
    (document.activeElement as HTMLElement | null)?.blur();
    this.view.startFlying();
    this.ui.append(bar);
  }

  // --- Screens ---------------------------------------------------------------------

  /** Put up controls for thumbs, to suit the car and the settings. */
  private addTouch() {
    this.dropTouch();
    const me = this.race.entries[0], { gearbox } = me.car.assists, ev = me.car.spec.power === 'EV';
    this.touch = new TouchPad({
      driving: !me.ai, steering: this.setup.steering, gearbox: gearbox === 'clutch' && ev ? 'manual' : gearbox, nitrous: me.car.nitrous > 0, cars: this.race.entries.length,
      press: (a) => { if (a === 'shiftUp' || a === 'shiftDown') this.input.tapShift(a, gearbox === 'clutch' && !ev); else this.input.press(a); },
    });
    this.input.touch = this.touch;
    this.hud!.el.after(this.touch.el);
  }
  private dropTouch() { this.touch?.el.remove(); this.touch = this.input.touch = null; }

  private show(el: HTMLElement) { this.state = 'menu'; this.hud = null; this.dropTouch(); this.audio.update(null, false); this.ui.replaceChildren(el); }

  title() {
    this.career = null;
    const save = read<CareerState>(CAREER), going = save?.version === 1 && !save.over ? save : null;
    this.show(h('main', { class: 'menu title' }, h('h1', {}, h('span', { class: 'kanji', lang: 'ja' }, '峠'), 'Touge Quest'),
      going && h('button', { class: 'go', type: 'button', 'data-key': 'continue', onclick: () => this.openCareer(new Career(going)) }, t('Continue career'), h('small', {}, t('{place}, day {n}, {money}', { place: going.region.name, n: going.day, money: `$${num(going.money)}` }))),
      h('button', { class: going ? '' : 'go', type: 'button', 'data-key': 'new', onclick: () => this.setUpCareer() }, t('New career'), going ? h('small', {}, t('Replaces the one above')) : ''),
      h('button', { type: 'button', 'data-key': 'quick', onclick: () => this.garage() }, t('Quick race'), h('small', {}, t('Any car, any road, any weather'))),
      h('button', { type: 'button', 'data-key': 'keys', onclick: () => openKeys(() => {}) }, t('Controls')),
      canFill() && h('button', { type: 'button', class: 'touch-only', 'data-key': 'fill', onclick: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' })).catch(() => {}) }, t('Full screen')), this.languages(), this.unitRow()));
    this.setScene('quick', this.quickConfig());
  }

  /** Pick a language. The title screen is redrawn in it at once. */
  private languages() {
    const pick = h('select', { 'aria-label': t('Language'), onchange: async () => {
      try { await setLanguage(pick.value as Lang); } catch { pick.value = language(); return; }
      write(LANGUAGE, language());
      document.documentElement.lang = language();
      this.menu = this.quickMenu();
      this.title();
      this.ui.querySelector<HTMLElement>('.languages select')?.focus();
    } }, ...(Object.keys(LANGUAGES) as Lang[]).map((l) => h('option', { value: l, lang: l, selected: l === language() }, LANGUAGES[l])));
    return h('label', { class: 'languages' }, h('span', { 'aria-hidden': 'true' }, '文A'), pick);
  }
  /** The same choices as in the driving options, where they are easy to find. */
  private unitRow(): HTMLElement {
    const el = h('div', { class: 'unit-row' }, ...unitChoices(this.setup, (p) => {
      const key = (document.activeElement as HTMLElement | null)?.dataset.key;
      Object.assign(this.setup, p); write(STORE, this.setup); el.replaceWith(this.unitRow());
      if (key) this.ui.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
    }));
    return el;
  }
  private quickMenu() { return new Menu(this.setup, () => this.changed(), () => this.start(), () => this.title()); }

  /** The quick race menu. */
  garage() {
    this.career = null;
    this.lineCap = 'on';
    if (this.setup.racingLine === 'shape') this.setup.racingLine = 'corners';
    this.show(this.menu.el);
    this.menu.refresh();
    this.setScene('quick', this.quickConfig());
    this.menu.showTrack(this.race.track);
  }

  private setUpCareer() {
    this.show(newCareer((seed, starter, country) => { const c = Career.start(seed, starter, country); write(CAREER, c.s); this.openCareer(c); }, () => this.title()));
  }

  private openCareer(c: Career) {
    this.career = c;
    // The window was closed mid-race. That is the same as driving home.
    if (c.s.pending) {
      const rep = c.forfeit();
      write(CAREER, c.s);
      this.careerScene();
      this.show(reportCard(rep, null, () => this.hub()));
      return;
    }
    this.hub();
  }

  private hub() {
    const c = this.career!;
    write(CAREER, c.s);
    if (c.s.over) { this.show(ending(c, () => this.setUpCareer())); write(CAREER, null); return; }
    this.careerScene();
    const hub = new Hub(c, {
      go: (a, instant) => this.goOut(a, instant), changed: () => write(CAREER, c.s), leave: () => this.title(),
      showCar: () => { if (c.s.over) this.hub(); else this.careerScene(); },
      options: () => drivingOptions(this.setup, () => { write(STORE, this.setup); hub.build(); }),
    });
    this.show(hub.el);
  }

  /** Behind the career menus: your car, as it is, on a local road under tonight's sky. */
  private careerScene() {
    const c = this.career!, { s } = c, car = c.car ?? s.lot[0]?.car;
    if (!car) return;
    const pass = s.region.passes[s.day % 5], key = [s.region.index, s.day, car.uid, damageOf(car).toFixed(2), JSON.stringify(car.paint)].join();
    this.setScene(key, {
      seed: pass.seed, length: pass.length, direction: 'downhill', road: pass.road ?? 'tarmac', coast: pass.coast, conditions: c.conditions('dusk'),
      entries: [{ carId: car.carId, spec: specOf(car), paint: car.paint, tyre: car.fitted, condition: { damage: car.damage, lamps: car.lamps, wear: 0, handicap: 0 } }],
    });
  }

  // --- Racing ------------------------------------------------------------------------

  /** A fair average for the chosen car on the chosen road. */
  private quickTarget(): number {
    const s = this.setup, road = new Track({ seed: s.seed, length: s.length, direction: s.direction, road: s.road, coast: s.coast }), country = countryOf(s.country);
    return regularityTarget(new RacingLine(road), new RoadSurface({ country: s.country, weather: s.weather, time: s.time, season: s.season, ...(s.fog !== 'none' && { fog: s.fog }) }, s.seed, road), sensibleTyre(s.weather, s.road), carById(s.carId), country.mph);
  }
  private quickConfig(): RaceConfig {
    const s = this.setup, rival = s.rival === 'none' ? null : RIVALS[s.rival];
    return {
      seed: s.seed, length: s.length, direction: s.direction, road: s.road, coast: s.coast,
      conditions: { country: s.country, weather: s.weather, time: s.time, season: s.season, ...(s.fog !== 'none' && { fog: s.fog }) }, crowd: 0.35, 
      sites: s.hazards === 'off' || s.format === 'rally' || s.format === 'regularity' ? [] : rollSites(new Rng(`${s.seed}:quick`), s.length, s.hazards === 'some' ? 0.3 : 0.9, { country: countryOf(s.country), road: s.road }),
      // Two-car contests need two cars.
      mode: !rival && (s.format === 'chase' || s.format === 'battle') ? 'race' : s.format, lead: s.start === 'behind' ? 1 : 0, ...(s.format === 'regularity' && { target: this.quickTarget() }),
      entries: [
        { carId: s.carId, tyre: s.tyre, paint: s.paint ?? undefined, driver: s.mode === 'watch' ? { name: 'Local hero', skill: 0.7, aggression: 0.6 } : undefined },
        // Rivals know what the weather is doing.
        ...(rival ? [{ carId: s.rivalCar, tyre: sensibleTyre(s.weather, s.road), driver: rival }] : []),
      ],
    };
  }

  /** Load a race into the world unless it is already showing. */
  private setScene(key: string, config: RaceConfig) {
    const full = key === 'quick' ? JSON.stringify(config) : key;
    if (full === this.scene) return;
    this.load(config);
    this.scene = full;
  }

  private load(config: RaceConfig, race = new Race(config)) {
    this.config = config;
    this.scene = '';
    this.race = race;
    const { assists } = this.race.entries[0].car;
    if (!this.race.entries[0].ai && !this.replaying) { assists.gearbox = this.setup.gearbox; assists.drift = this.setup.driftAssist === 'on' ? 1 : 0; }
    this.view.load(this.race);
    this.view.line = atMost(this.setup.racingLine, this.lineCap);
    this.view.speedFx = SPEED_FX[this.setup.speedFx] ?? 1;
    this.acc = 0; this.focus = 0; this.overFor = 0; this.countShown = 4; this.hold = 0;
  }

  private changed() {
    write(STORE, this.setup);
    clearTimeout(this.rebuild);
    this.rebuild = window.setTimeout(() => { if (this.state === 'menu' && !this.career) { this.setScene('quick', this.quickConfig()); this.menu.showTrack(this.race.track); } }, 60);
  }

  /** Start the quick race. */
  start() {
    clearTimeout(this.rebuild);
    this.lineCap = 'on';
    this.rewindsLeft = 3;
    this.run(this.quickConfig(), {
      done: () => this.ui.replaceChildren(results(this.race, this.race.entries[0].ai ? null : this.race.entries[0], () => this.start(), () => this.garage(), () => this.watchReplay())),
      again: () => this.start(), quit: () => this.garage(), quitLabel: t('Back to garage'),
    });
  }

  private run(config: RaceConfig, after: NonNullable<Game['after']>) {
    this.after = after;
    this.replaying = null;
    this.audio.start();
    this.load(config);
    this.recording = new Recording(config, { ...this.race.entries[0].car.assists });
    this.rewinder = this.race.entries[0].ai ? null : new Rewinder(this.race);
    this.wantReset = false;
    this.hud = new Hud(this.race);
    this.hud.rewinds = this.rewinder ? this.rewindsLeft : null;
    this.ui.replaceChildren(this.hud.el);
    this.addTouch();
    (document.activeElement as HTMLElement | null)?.blur();
    this.state = 'racing';
  }

  /** Spend a rewind: back a few seconds, with everything as it was. */
  private rewind() {
    const { race, rewinder, recording } = this;
    if (this.state !== 'racing' || !rewinder || !recording || this.replaying || this.rewindsLeft <= 0 || race.time < 1 || race.entries[0].finishTime !== null) return;
    const step = rewinder.back(4);
    if (step === null) return;
    recording.cut(step);
    this.rewindsLeft--;
    if (this.career) { this.career.s.rewinds = this.rewindsLeft; write(CAREER, this.career.s); }
    if (this.hud) this.hud.rewinds = this.rewindsLeft;
    race.notices.push({ time: race.time, text: 'Rewound', tone: 'good' });
    this.overFor = 0; this.acc = 0;
    this.hold = REWIND_HOLD; this.countShown = REWIND_HOLD + 1;
    this.audio.update(null, false);
    this.view.rewound();
  }

  /** Play the last race back, then return to whatever is on screen now. */
  private watchReplay() {
    const rec = this.recording!, screen = [...this.ui.children] as HTMLElement[], after = this.after;
    const done = () => {
      this.replaying = null;
      this.view.mode = this.drivingCamera;
      Object.assign(this.view.tune, tune);
      this.ui.classList.remove('bare');
      this.after = after;
      this.state = 'results';
      this.hud = null;
      this.audio.update(null, false);
      this.ui.replaceChildren(...screen);
    };
    this.drivingCamera = CAMERA_MODES.includes(this.view.mode) ? this.view.mode : this.drivingCamera;
    const tune = { ...this.view.tune };
    Object.assign(this.view.tune, { zoom: 1, tilt: 0 });
    const again = rec.race(), start = again.time;
    const bar = new ReplayBar({
      length: rec.steps * SIM_DT, start, cars: again.entries.length, cameras: REPLAY_CAMERAS,
      camera: (m) => this.useCamera(m), car: () => { this.focus = (this.focus + 1) % this.race.entries.length; },
      play: (on) => { const p = this.replaying!; p.still = !on; if (on && p.step >= rec.steps) p.goal = 0; }, speed: (x) => { this.replaying!.speed = x; },
      seek: (t) => { this.replaying!.goal = Math.round(clamp(t / SIM_DT, 0, rec.steps)); },
      hide: () => this.ui.classList.add('bare'), picture: () => void this.savePicture(), stop: done,
    });
    this.replaying = { rec, step: 0, done, bar, tape: new Rewinder(again, 240, Infinity), speed: 1, still: false, goal: null };
    this.load(rec.config, again);
    const { race } = this;
    this.dropTouch();
    this.view.mode = 'trackside';
    this.view.line = 'off';
    this.rewinder = null;
    this.after = { done, again: null, quit: done, quitLabel: t('Stop watching') };
    this.hud = new Hud(race);
    this.hud.replay = true;
    this.ui.replaceChildren(this.hud.el, bar.el);
    (document.activeElement as HTMLElement | null)?.blur();
    this.state = 'racing';
  }

  /** Step through the racing line settings, skipping any not earned here yet. */
  private nextLine(): LineMode {
    if (!this.career) return ({ off: 'on', on: 'corners', corners: 'off', shape: 'off' } as const)[this.setup.racingLine];
    const order: LineMode[] = ['off', 'shape', 'corners', 'on'], cap = order.indexOf(this.lineCap), now = order.indexOf(atMost(this.setup.racingLine, this.lineCap));
    // At the top of what is allowed, ask for everything, so later unlocks appear by themselves.
    return now + 1 > cap ? 'off' : now + 1 === cap ? 'on' : order[now + 1];
  }

  /** An evening out in the career. */
  private goOut(a: Activity, instant: boolean) {
    const c = this.career!, config = c.begin(a), cap = c.lineFor(venueOf(a).pass);
    write(CAREER, c.s);
    this.lineCap = a.kind === 'watch' ? 'off' : cap;
    this.rewindsLeft = c.s.rewinds;
    const finish = (race: Race) => {
      const extra = race.mode === 'regularity' ? averages(race) : race.entries.length < 2 ? null : h('ol', { class: 'finishers' }, ...race.standings().map((e, i) => h('li', { class: !e.ai ? 'me' : e.team !== undefined && e.team === race.entries[0].team ? 'mate' : '' }, h('span', {}, e.finishTime !== null ? `${i + 1}` : '-'), h('span', {}, `${whose(e)}, ${e.car.spec.name}`), h('span', {}, scoreText(race, e)))));
      const rep = c.finish(outcomeOf(race, a.kind !== 'watch'));
      write(CAREER, c.s);
      this.hintLine(rep);
      const card = reportCard(rep, extra, () => this.hub(), instant ? null : () => this.watchReplay(), a.kind === 'spotter' ? t('Back to the car park') : t('Next day'));
      this.ui.replaceChildren(card);
      card.focus();
    };
    if (instant) {
      this.ui.replaceChildren(h('div', { class: 'overlay' }, h('h2', {}, t('They’re off')), h('p', {}, t('Word will come down the mountain in a moment.'))));
      setTimeout(() => finish(simulate(config, 400)), 60);
      return;
    }
    this.run(config, {
      done: () => finish(this.race), again: null, quitLabel: a.kind === 'watch' ? t('Skip to the result') : a.kind === 'practice' ? t('Stop practising') : a.kind === 'spotter' ? t('Turn back') : t('Give up and drive home'),
      quit: () => {
        // Leaving a race you are only watching doesn't stop it; practice just ends where you are.
        if (a.kind === 'watch') { this.settle(); this.state = 'results'; finish(this.race); return; }
        if (a.kind === 'practice' || a.kind === 'spotter') { this.state = 'results'; this.audio.update(null, false); finish(this.race); return; }
        const rep = c.forfeit();
        write(CAREER, c.s);
        this.show(reportCard(rep, null, () => this.hub()));
      },
    });
  }

  private hintLine(rep: Report) {
    if (this.setup.racingLine === 'off' && rep.learnt) rep.notes.push(t('Press {key} on the road to show it.', { key: label('line') }));
  }

  pause() {
    this.state = 'paused';
    this.audio.update(null, false);
    this.touch?.release();
    const { again, quit, quitLabel } = this.after!;
    this.ui.append(h('div', { class: 'overlay pause' }, h('h2', {}, t('Paused')), h('div', { class: 'actions' },
      h('button', { class: 'go', type: 'button', onclick: () => this.resume() }, t('Resume')),
      again && h('button', { type: 'button', onclick: again }, t('Restart')),
      !this.replaying && h('button', { type: 'button', onclick: () => this.takePhoto() }, t('Take a picture')),
      h('button', { type: 'button', onclick: quit }, quitLabel)), this.touch && !this.race.entries[0].ai && this.steeringRow()));
    this.ui.querySelector<HTMLElement>('.overlay .go')?.focus();
  }
  /** Change how the wheel works without leaving the race. */
  private steeringRow(): HTMLElement {
    const el = steeringChoice(this.setup, (p) => { Object.assign(this.setup, p); write(STORE, this.setup); this.addTouch(); el.replaceWith(this.steeringRow()); });
    return el;
  }
  resume() { this.audio.start(); this.ui.querySelector('.pause')?.remove(); this.state = 'racing'; this.last = performance.now(); }

  /** Advance the world by `dt` seconds of game time. Split out so tests can drive it without real time passing. */
  tick(dt: number) {
    const me = this.race.entries[0];
    if (this.state === 'racing' && !me.ai && !this.replaying) this.input.read(dt, me.controls);
    if (this.state === 'racing' && this.hold > 0) {
      // Nothing moves and nothing is recorded. The steering still follows the keys, ready to go.
      this.hold = Math.max(0, this.hold - dt);
      me.controls.shift = 0;
      this.countdown();
      return;
    }
    const tape = this.state === 'racing' ? this.replaying : null;
    if (tape) {
      if (tape.goal !== null) this.wind(tape);
      dt = tape.still ? 0 : dt * tape.speed;
      if (!dt) this.audio.update(null, false);
    }
    if (this.state === 'racing' || this.state === 'results') {
      this.acc += dt;
      while (this.acc >= SIM_DT) {
        if (tape && tape.step >= tape.rec.steps) { this.acc = 0; tape.still = true; tape.bar.stopped(); break; }
        this.view.beforeStep();
        this.record(me);
        this.race.step();
        this.view.afterStep(SIM_DT);
        // A shift request is an edge: only the first sub-step may see it.
        me.controls.shift = 0;
        { const { car } = this.race.entries[this.focus]; this.audio.update(car, this.config.conditions.weather === 'snow' || this.race.surface.loose(car.proj.s) > 0.5, this.siren(car)); }
        this.acc -= SIM_DT;
      }
    }
    if (this.state === 'racing') this.progress(dt);
  }

  /** Wind a recording to where it was asked to be, a slice per frame so the page keeps up. */
  private wind(p: NonNullable<Game['replaying']>) {
    const goal = p.goal!, until = performance.now() + 30, me = this.race.entries[0];
    const nearest = p.tape.latest(goal);
    // Snapshots ahead of here are as good as those behind.
    if (nearest !== null && (goal < p.step || nearest > p.step)) p.step = p.tape.jump(goal) ?? p.step;
    while (p.step < goal && performance.now() < until) { this.record(me); this.race.step(); me.controls.shift = 0; }
    if (p.step >= goal) p.goal = null;
    this.acc = 0; this.overFor = 0; this.countShown = this.race.time < 0 ? Math.ceil(-this.race.time) : 0;
    this.view.beforeStep();
    this.view.rewound();
  }

  /** Keep what the player does this step, or play back what they did. */
  private record(me: Race['entries'][number]) {
    const p = this.replaying;
    if (p) {
      p.tape.tick(p.step);
      if (p.rec.read(p.step++, me.ai ? { ...me.controls } : me.controls)) this.race.recover(me);
      return;
    }
    if (this.state !== 'racing' || !this.recording) return;
    this.rewinder?.tick(this.recording.steps);
    if (this.wantReset && !me.ai) this.race.recover(me);
    this.recording.push(me.controls, this.wantReset && !me.ai);
    this.wantReset = false;
  }

  /** How loud the police are from here, 0..1. */
  private siren(car: { x: number; z: number }) { const b = this.race.police; return b ? clamp(1.1 - Math.hypot(b.x - car.x, b.z - car.z) / 130, 0, 1) : 0; }

  /** Three, two, one after a rewind. */
  private countdown() {
    const n = Math.ceil(this.hold);
    if (n < this.countShown) { this.countShown = n; this.audio.beep(n === 0); }
    this.hud?.update(this.focus, n ? { text: String(n) } : null);
  }

  private progress(dt: number) {
    const { race } = this, e = race.entries[this.focus], me = race.entries[0];
    let big: { text: string; tone?: string } | null = null;
    if (race.time < 0) {
      const n = Math.ceil(-race.time);
      if (n < this.countShown) { this.countShown = n; this.audio.beep(false); }
      big = { text: String(n) };
    } else if (race.time < 0.9 && !e.startsAt) {
      if (this.countShown > 0) { this.countShown = 0; this.audio.beep(true); }
      big = { text: t('Go'), tone: 'go' };
    } else if (race.time < e.startsAt + 0.9 && e.startsAt) {
      const n = Math.ceil(e.startsAt - race.time);
      if (n > 3) { big = { text: t('Wait for your turn'), tone: 'wait' }; this.countShown = 4; }
      else {
        if (n < this.countShown) { this.countShown = Math.max(0, n); this.audio.beep(n <= 0); }
        big = n > 0 ? { text: String(n) } : { text: t('Go'), tone: 'go' };
      }
    } else if (e.car.tumble) big = e.car.tumble.rolls >= 1 ? { text: t('{n}× roll', { n: Math.floor(e.car.tumble.rolls) }), tone: 'bad' } : e.car.tumble.atRest ? { text: t('Off the road'), tone: 'bad' } : null;
    else if (e.out) big = { text: e.dq === 'Pulled over by the police' ? t('Pulled over') : e.dq ? t('Disqualified') : t('Wrecked'), tone: 'bad' };
    else if (race.verdict !== null) big = race.entries[race.verdict] === e ? { text: t('Won'), tone: 'go' } : { text: t('Lost'), tone: 'bad' };
    else if (e.finishTime !== null) big = { text: t('Finish'), tone: 'go' };
    const saveable = this.saveable = !me.ai && me.out && !this.replaying && !race.late && this.rewindsLeft > 0 && !!this.rewinder;
    if (saveable) big = { text: t('{key} to rewind', { key: label('rewind') }), tone: 'bad' };
    this.hud?.update(this.focus, big);

    // Once the player's night is over there is no need to wait for everyone else.
    const mine = me.ai ? race.phase === 'over' : me.finishTime !== null || (me.out && (!me.car.tumble || me.car.tumble.atRest));
    if (mine) this.overFor += dt;
    if (this.replaying) {
      this.replaying.bar.at(this.replaying.step * SIM_DT);
      return;
    }
    // Leave time to think about spending a rewind.
    if (this.overFor > (saveable ? 5 : 1.6)) {
      this.state = 'results';
      this.dropTouch();
      this.settle();
      this.after!.done();
      // Focus the panel, not a button: a held handbrake key would press it.
      this.ui.querySelector<HTMLElement>('.overlay')?.focus();
    }
  }

  /** Fast-forward whoever is still on the road, so the results show their real times. */
  private settle() {
    const limit = this.race.time + 400;
    while (this.race.phase !== 'over' && this.race.time < limit) this.race.step();
    this.view.beforeStep();
    this.audio.update(null, false);
  }

  private frame(now: number) {
    // Clamp long frames: better to slow down than to teleport.
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if ((this.replaying && this.state === 'racing') || this.leavePhoto) this.operate(dt);
    this.tick(dt);
    this.touch?.update(this.rewinder ? this.rewindsLeft : null, this.state === 'racing' && this.saveable);
    this.view.orbit = this.state === 'menu';
    this.view.held = this.hold > 0;
    this.view.inset = this.state === 'menu' && innerWidth > 900 ? (this.career ? 600 : 520) : 0;
    const tape = this.replaying, pace = this.state === 'paused' ? 0 : tape && this.state === 'racing' ? (tape.still ? 0 : tape.speed) : 1;
    this.view.render(dt * pace, this.acc / SIM_DT, this.focus, dt);
    requestAnimationFrame((t) => this.frame(t));
  }
}

{
  // What was picked before, or else whatever the browser is set to. Never let a failed download stop the game.
  const saved = read<Lang>(LANGUAGE);
  await setLanguage(saved && saved in LANGUAGES ? saved : preferred(navigator.languages)).catch(() => {});
  document.documentElement.lang = language();
}
const game = new Game();
if (import.meta.env.DEV) Object.assign(window, { game });
