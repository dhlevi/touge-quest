import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './style.css';
import { Audio } from './audio';
import { Career, outcomeOf, venueOf, type Activity, type Report, type State as CareerState } from './career/career';
import { damageOf, specOf } from './career/garage';
import { sensibleTyre } from './career/world';
import { countryOf } from './sim/country';
import { rollSites } from './sim/hazards';
import { Rng } from './sim/rng';
import { Input } from './input';
import { CAMERA_MODES, SPEED_FX, View } from './render/view';
import { RIVALS } from './sim/names';
import { atMost } from './render/guideLine';
import type { LineMode } from './sim/guide';
import { Recording, Rewinder } from './sim/replay';
import { label } from './keys';
import { openKeys } from './ui/keyPanel';
import { Race, SIM_DT, simulate, type RaceConfig } from './sim/race';
import { ending, Hub, newCareer, reportCard } from './ui/career/hub';
import { formatTime, h } from './ui/dom';
import { Hud } from './ui/hud';
import { DEFAULT_SETUP, drivingOptions, Menu, type Setup } from './ui/menu';
import { results } from './ui/results';

type State = 'menu' | 'racing' | 'paused' | 'results';
const STORE = 'touge-quest:setup', CAREER = 'touge-quest:career';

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
  /** Set while watching a recording: where it is up to, and what to do afterwards. */
  private replaying: { rec: Recording; step: number; done: () => void } | null = null;
  private scene = '';
  private acc = 0;
  private last = performance.now();
  private overFor = 0;
  private rebuild = 0;
  private countShown = 4;

  constructor() {
    this.setup = { ...DEFAULT_SETUP, ...read<Partial<Setup>>(STORE) };
    this.menu = new Menu(this.setup, () => this.changed(), () => this.start(), () => this.title());
    this.input.onAction = (a) => {
      if (a === 'mute') this.audio.toggleMute();
      if (a === 'camera') this.view.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.view.mode) + 1) % CAMERA_MODES.length];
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

  // --- Screens ---------------------------------------------------------------------

  private show(el: HTMLElement) { this.state = 'menu'; this.hud = null; this.audio.update(null, false); this.ui.replaceChildren(el); }

  title() {
    this.career = null;
    const save = read<CareerState>(CAREER), going = save?.version === 1 && !save.over ? save : null;
    this.show(h('main', { class: 'menu title' }, h('h1', {}, h('span', { class: 'kanji', lang: 'ja' }, '峠'), 'Touge Quest'),
      going && h('button', { class: 'go', type: 'button', 'data-key': 'continue', onclick: () => this.openCareer(new Career(going)) }, 'Continue career', h('small', {}, `${going.region.name}, day ${going.day}, $${going.money.toLocaleString('en')}`)),
      h('button', { class: going ? '' : 'go', type: 'button', 'data-key': 'new', onclick: () => this.setUpCareer() }, 'New career', going ? h('small', {}, 'Replaces the one above') : ''),
      h('button', { type: 'button', 'data-key': 'quick', onclick: () => this.garage() }, 'Quick race', h('small', {}, 'Any car, any road, any weather')),
      h('button', { type: 'button', 'data-key': 'keys', onclick: () => openKeys(() => {}) }, 'Controls')));
    this.setScene('quick', this.quickConfig());
  }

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
      options: () => drivingOptions(this.setup, () => write(STORE, this.setup)),
    });
    this.show(hub.el);
  }

  /** Behind the career menus: your car, as it is, on a local road under tonight's sky. */
  private careerScene() {
    const c = this.career!, { s } = c, car = c.car ?? s.lot[0]?.car;
    if (!car) return;
    const pass = s.region.passes[s.day % 5], key = [s.region.index, s.day, car.uid, damageOf(car).toFixed(2)].join();
    this.setScene(key, {
      seed: pass.seed, length: pass.length, direction: 'downhill', road: pass.road ?? 'tarmac', conditions: c.conditions('dusk'),
      entries: [{ carId: car.carId, spec: specOf(car), tyre: car.fitted, condition: { damage: car.damage, lamps: car.lamps, wear: 0, handicap: 0 } }],
    });
  }

  // --- Racing ------------------------------------------------------------------------

  private quickConfig(): RaceConfig {
    const s = this.setup, rival = s.rival === 'none' ? null : RIVALS[s.rival];
    return {
      seed: s.seed, length: s.length, direction: s.direction, road: s.road,
      conditions: { country: s.country, weather: s.weather, time: s.time, season: s.season, ...(s.fog !== 'none' && { fog: s.fog }) }, crowd: 0.35, 
      sites: s.hazards === 'off' ? [] : rollSites(new Rng(`${s.seed}:quick`), s.length, s.hazards === 'some' ? 0.3 : 0.9, { country: countryOf(s.country), road: s.road }),
      entries: [
        { carId: s.carId, tyre: s.tyre, driver: s.mode === 'watch' ? { name: 'Local hero', skill: 0.7, aggression: 0.6 } : undefined },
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
    this.acc = 0; this.focus = 0; this.overFor = 0; this.countShown = 4;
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
      again: () => this.start(), quit: () => this.garage(), quitLabel: 'Back to garage',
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
    this.view.rewound();
  }

  /** Play the last race back, then return to whatever is on screen now. */
  private watchReplay() {
    const rec = this.recording!, screen = [...this.ui.children] as HTMLElement[], after = this.after;
    const done = () => {
      this.replaying = null;
      this.after = after;
      this.state = 'results';
      this.hud = null;
      this.audio.update(null, false);
      this.ui.replaceChildren(...screen);
    };
    this.replaying = { rec, step: 0, done };
    this.load(rec.config, rec.race());
    const { race } = this;
    this.view.line = 'off';
    this.rewinder = null;
    this.after = { done, again: null, quit: done, quitLabel: 'Stop watching' };
    this.hud = new Hud(race);
    this.hud.tag = `Replay  ·  ${label('camera')} camera${race.entries.length > 1 ? `  ·  ${label('watch')} switch car` : ''}  ·  ${label('pause')} stop`;
    this.ui.replaceChildren(this.hud.el);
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
      const extra = race.entries.length < 2 ? null : h('ol', { class: 'finishers' }, ...race.standings().map((e, i) => h('li', { class: !e.ai ? 'me' : '' }, h('span', {}, e.finishTime !== null ? `${i + 1}` : '-'), h('span', {}, `${e.name}, ${e.car.spec.name}`), h('span', {}, e.finishTime !== null ? formatTime(e.finishTime) : 'out'))));
      const rep = c.finish(outcomeOf(race, a.kind !== 'watch'));
      write(CAREER, c.s);
      this.hintLine(rep);
      const card = reportCard(rep, extra, () => this.hub(), instant ? null : () => this.watchReplay(), a.kind === 'spotter' ? 'Back to the car park' : 'Next day');
      this.ui.replaceChildren(card);
      card.focus();
    };
    if (instant) {
      this.ui.replaceChildren(h('div', { class: 'overlay' }, h('h2', {}, 'They’re off'), h('p', {}, 'Word will come down the mountain in a moment.')));
      setTimeout(() => finish(simulate(config, 400)), 60);
      return;
    }
    this.run(config, {
      done: () => finish(this.race), again: null, quitLabel: a.kind === 'watch' ? 'Skip to the result' : a.kind === 'practice' ? 'Stop practising' : a.kind === 'spotter' ? 'Turn back' : 'Give up and drive home',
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
    if (this.setup.racingLine === 'off' && rep.notes.some((n) => n.includes('unlocked'))) rep.notes.push(`Press ${label('line')} on the road to show it.`);
  }

  pause() {
    this.state = 'paused';
    this.audio.update(null, false);
    const { again, quit, quitLabel } = this.after!;
    this.ui.append(h('div', { class: 'overlay pause' }, h('h2', {}, 'Paused'), h('div', { class: 'actions' },
      h('button', { class: 'go', type: 'button', onclick: () => this.resume() }, 'Resume'),
      again && h('button', { type: 'button', onclick: again }, 'Restart'),
      h('button', { type: 'button', onclick: quit }, quitLabel))));
    this.ui.querySelector<HTMLElement>('.overlay .go')?.focus();
  }
  resume() { this.ui.querySelector('.pause')?.remove(); this.state = 'racing'; this.last = performance.now(); }

  /** Advance the world by `dt` seconds of game time. Split out so tests can drive it without real time passing. */
  tick(dt: number) {
    const me = this.race.entries[0];
    if (this.state === 'racing' && !me.ai && !this.replaying) this.input.read(dt, me.controls);
    if (this.state === 'racing' || this.state === 'results') {
      this.acc += dt;
      while (this.acc >= SIM_DT) {
        this.view.beforeStep();
        this.record(me);
        this.race.step();
        this.view.afterStep(SIM_DT);
        // A shift request is an edge: only the first sub-step may see it.
        me.controls.shift = 0;
        { const { car } = this.race.entries[this.focus]; this.audio.update(car, this.config.conditions.weather === 'snow' || this.race.surface.loose(car.proj.s) > 0.5); }
        this.acc -= SIM_DT;
      }
    }
    if (this.state === 'racing') this.progress(dt);
  }

  /** Keep what the player does this step, or play back what they did. */
  private record(me: Race['entries'][number]) {
    const p = this.replaying;
    if (p) {
      if (p.rec.read(p.step++, me.ai ? { ...me.controls } : me.controls)) this.race.recover(me);
      return;
    }
    if (this.state !== 'racing' || !this.recording) return;
    this.rewinder?.tick(this.recording.steps);
    if (this.wantReset && !me.ai) this.race.recover(me);
    this.recording.push(me.controls, this.wantReset && !me.ai);
    this.wantReset = false;
  }

  private progress(dt: number) {
    const { race } = this, e = race.entries[this.focus], me = race.entries[0];
    let big: { text: string; tone?: string } | null = null;
    if (race.time < 0) {
      const n = Math.ceil(-race.time);
      if (n < this.countShown) { this.countShown = n; this.audio.beep(false); }
      big = { text: String(n) };
    } else if (race.time < 0.9) {
      if (this.countShown > 0) { this.countShown = 0; this.audio.beep(true); }
      big = { text: 'Go', tone: 'go' };
    } else if (e.car.tumble) big = e.car.tumble.rolls >= 1 ? { text: `${Math.floor(e.car.tumble.rolls)}× roll`, tone: 'bad' } : e.car.tumble.atRest ? { text: 'Off the road', tone: 'bad' } : null;
    else if (e.out) big = { text: 'Wrecked', tone: 'bad' };
    else if (e.finishTime !== null) big = { text: 'Finish', tone: 'go' };
    const saveable = !me.ai && me.out && !this.replaying && !race.late && this.rewindsLeft > 0 && this.rewinder;
    if (saveable) big = { text: `${label('rewind')} to rewind`, tone: 'bad' };
    this.hud?.update(this.focus, big);

    // Once the player's night is over there is no need to wait for everyone else.
    const mine = me.ai ? race.phase === 'over' : me.finishTime !== null || (me.out && (!me.car.tumble || me.car.tumble.atRest));
    if (mine) this.overFor += dt;
    if (this.replaying) {
      if (this.replaying.step >= this.replaying.rec.steps || (mine && this.overFor > 1.6)) this.replaying.done();
      return;
    }
    // Leave time to think about spending a rewind.
    if (this.overFor > (saveable ? 5 : 1.6)) {
      this.state = 'results';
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
    this.tick(dt);
    this.view.orbit = this.state === 'menu';
    this.view.inset = this.state === 'menu' && innerWidth > 900 ? (this.career ? 600 : 520) : 0;
    this.view.render(this.state === 'paused' ? 0 : dt, this.acc / SIM_DT, this.focus);
    requestAnimationFrame((t) => this.frame(t));
  }
}

const game = new Game();
if (import.meta.env.DEV) Object.assign(window, { game });
