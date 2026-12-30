import { CARS, peakPower } from '../sim/cars';
import { TYRES, type FogKind, type Season, type TimeOfDay, type TyreId, type Weather } from '../sim/conditions';
import { passIdentity, RIVALS, type RivalId } from '../sim/names';
import { ORIGIN_NAME, type Origin } from '../sim/cars';
import type { Paint } from '../sim/paint';
import type { RaceMode } from '../sim/race';
import { hex, paintShop } from './paintShop';
import { MODE_NAME } from './results';
import type { LineMode } from '../sim/guide';
import type { Gearbox } from '../sim/vehicle';
import type { Direction, Track } from '../sim/track';
import { label } from '../keys';
import { measure, t } from '../text';
import { h, svg } from './dom';
import type { Steering } from './touch';
import { useUnits, type Power, type Units } from '../units';
import { openKeys } from './keyPanel';
import { COUNTRIES, countryOf, ROAD_NAME, type CountryId, type RoadKind } from '../sim/country';
import { fogPaths, loosePaths, routePath } from './hud';
import { fogOn } from '../sim/fog';

export interface Setup {
  seed: string; length: number; direction: Direction;
  weather: Weather; time: TimeOfDay; season: Season; fog: FogKind | 'none'; country: CountryId; road: RoadKind; coast: boolean; hazards: 'off' | 'some' | 'busy';
  carId: string; tyre: TyreId; paint: Paint | null; format: RaceMode;
  rival: RivalId | 'none'; rivalCar: string;
  /** Cat and mouse and drift battles: who goes first. */
  start: 'front' | 'behind';
  mode: 'drive' | 'watch';
  gearbox: Gearbox;
  /** On a touch screen. */
  steering: Steering;
  driftAssist: 'on' | 'off';
  racingLine: LineMode;
  speedFx: 'full' | 'subtle' | 'off';
  units: Units;
  /** Engine power in metric or mechanical horses. */
  power: Power;
}
export const DEFAULT_SETUP: Setup = {
  seed: 'akagi', length: 2200, direction: 'downhill', weather: 'dry', time: 'dusk', season: 'autumn', fog: 'none', country: 'japan', road: 'tarmac', coast: false, hazards: 'off',
  carId: 'tanuki', tyre: 'street', paint: null, format: 'race', rival: 'regular', rivalCar: 'suzume', start: 'front', mode: 'drive', gearbox: 'auto', steering: 'slide', driftAssist: 'on', racingLine: 'off',
  // Blur and shake can make people ill, so respect the system setting.
  speedFx: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'off' : 'full',
  units: 'auto', power: 'ps',
};

const WORDS = ['akagi', 'momiji', 'tengu', 'kumo', 'inoshishi', 'ramen', 'hotaru', 'arashi', 'yokai', 'mikan', 'suzuki', 'tofu', 'kappa', 'shinrin', 'raiu', 'kogarashi'];
export const randomSeed = () => `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${Math.floor(Math.random() * 900 + 100)}`;

/** Keyboard controls that matter for the chosen gearbox. */
function keyList(gearbox: Gearbox): [string, string][] {
  const steer = (['throttle', 'brake', 'left', 'right'] as const).map(label).join('');
  return [
    [steer, 'drive'], [label('handbrake'), 'handbrake'],
    ...(gearbox === 'auto' ? [] : [[label('shiftUp'), 'shift up'], [label('shiftDown'), 'shift down']] as [string, string][]),
    ...(gearbox === 'clutch' ? [[label('clutch'), 'clutch (hold)']] as [string, string][] : []),
    [label('nitrous'), 'nitrous, if fitted'], [label('rewind'), 'rewind'], [label('camera'), 'camera angle'], [`${label('zoomOut')} ${label('zoomIn')}`, 'zoom'], [`${label('tiltDown')} ${label('tiltUp')}`, 'tilt'], [label('line'), 'racing line'], [label('recover'), 'reset to road'],
  ];
}

function choice<K extends keyof Setup>(s: Setup, set: (p: Partial<Setup>) => void, key: K, label: string, options: [Setup[K], string][]) {
  return h('fieldset', { class: 'choice' }, h('legend', {}, t(label)), h('div', {}, ...options.map(([v, name]) =>
    h('button', { type: 'button', 'aria-pressed': s[key] === v, 'data-key': `${key}-${v}`, onclick: () => set({ [key]: v }) }, t(name)))));
}
/** How to steer with thumbs. Only seen on a touch screen. */
export function steeringChoice(s: Setup, set: (p: Partial<Setup>) => void) {
  const el = choice(s, set, 'steering', 'Steering', [['slide', 'Slide a thumb'], ['buttons', 'Left and right buttons']]);
  el.classList.add('touch-only');
  return el;
}
/** What things are measured in. Takes effect before anything is redrawn. */
export function unitChoices(s: Setup, change: (p: Partial<Setup>) => void) {
  const set = (p: Partial<Setup>) => { useUnits({ ...s, ...p }); change(p); };
  return [
    choice(s, set, 'units', 'Units', [['auto', 'As the country'], ['metric', 'Metric'], ['imperial', 'Imperial']]),
    choice(s, set, 'power', 'Engine power', [['ps', 'PS'], ['hp', 'hp']]),
  ];
}
function drivingChoices(s: Setup, set: (p: Partial<Setup>) => void) {
  return [
    steeringChoice(s, set),
    choice(s, set, 'gearbox', 'Gearbox', [['auto', 'Auto'], ['manual', 'Manual (no clutch)'], ['clutch', 'Manual (clutch)']]),
    choice(s, set, 'driftAssist', 'Drift assist', [['on', 'On'], ['off', 'Off']]),
    choice(s, set, 'racingLine', 'Racing line', [['on', 'Full'], ['corners', 'Corners only'], ['off', 'Off']]),
    choice(s, set, 'speedFx', 'Speed effects', [['full', 'Full'], ['subtle', 'Subtle'], ['off', 'Off']]),
    ...unitChoices(s, set),
  ];
}
const keyHelp = (g: Gearbox): HTMLElement => {
  const el = h('ul', { class: 'keys' }, ...keyList(g).map(([k, what]) => h('li', {}, h('kbd', {}, k), ` ${t(what)}`)),
    h('li', {}, h('button', { type: 'button', class: 'link', 'data-key': 'keys', onclick: () => openKeys(() => el.replaceWith(keyHelp(g))) }, t('Change keys'))));
  return el;
};

/** The settings that apply to any driving, for screens other than the quick race. */
export function drivingOptions(s: Setup, changed: () => void): HTMLElement {
  const el = h('div', { class: 'options' });
  const draw = () => el.replaceChildren(h('div', { class: 'row' }, ...drivingChoices(s, (p) => { Object.assign(s, p); changed(); draw(); })), keyHelp(s.gearbox));
  draw();
  return el;
}

export class Menu {
  readonly el: HTMLElement;
  private map = h('div', { class: 'pass-map' });

  constructor(private s: Setup, private onChange: (s: Setup) => void, private onStart: () => void, private onBack: () => void) {
    this.el = h('main', { class: 'menu' });
    this.build();
  }

  private set(patch: Partial<Setup>) {
    // Sensible defaults: nobody drives a blizzard in summer.
    const cold = (x: TyreId) => x === 'winter' || x === 'ice';
    if (patch.weather === 'snow' || patch.weather === 'ice') patch = { season: 'winter', tyre: patch.weather === 'ice' ? 'ice' : 'winter', ...patch };
    else if (patch.weather && cold(this.s.tyre)) patch = { tyre: 'street', ...patch };
    if (patch.road && !cold(this.s.tyre) && patch.tyre === undefined && (patch.road === 'tarmac' ? this.s.tyre === 'gravel' : this.s.tyre !== 'gravel')) patch = { tyre: patch.road === 'tarmac' ? 'street' : 'gravel', ...patch };
    if (patch.season && patch.season !== 'winter' && (this.s.weather === 'snow' || this.s.weather === 'ice')) patch = { weather: 'dry', tyre: 'street', ...patch };
    Object.assign(this.s, patch);
    const focus = (document.activeElement as HTMLElement | null)?.dataset.key;
    const scroll = this.el.querySelector('.menu-scroll')?.scrollTop ?? 0;
    this.build();
    this.el.querySelector('.menu-scroll')!.scrollTop = scroll;
    if (focus) this.el.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus();
    this.onChange(this.s);
  }

  /** Redraw after the setup was changed from outside, e.g. by a hotkey. */
  refresh() { this.build(); }

  showTrack(track: Track) {
    const { d, at } = routePath(track, 132, 200), { fog, time, weather, season, country } = this.s;
    const mist = fogPaths(track, fogOn(track, { weather, time, season, country, fog: fog === 'none' ? undefined : fog }), at);
    const hairpins = track.corners.filter((c) => c.kind === 'hairpin').length;
    const drop = Math.abs(track.y[0] - track.y[track.n - 1]);
    this.map.replaceChildren(
      svg(`<svg viewBox="0 0 132 200" role="img" aria-label="${t('Map of the pass')}">${mist}<path d="${d}" class="route-bg"/><path d="${d}" class="route-fg"/>${loosePaths(track, at)}</svg>`),
      h('dl', {}, h('dt', {}, t('Corners')), h('dd', {}, String(track.corners.length)), h('dt', {}, t('Hairpins')), h('dd', {}, String(hairpins)), h('dt', {}, track.direction === 'downhill' ? t('Drop') : t('Climb')), h('dd', {}, measure(`${drop.toFixed(0)} m`))));
  }

  private choice<K extends keyof Setup>(key: K, label: string, options: [Setup[K], string][]) {
    return choice(this.s, (p) => this.set(p), key, label, options);
  }

  private build() {
    const s = this.s, id = passIdentity(s.seed, s.country, s.coast), land = countryOf(s.country), dust = land.dust;
    const seed = h('input', { value: s.seed, id: 'seed', spellcheck: 'false', autocomplete: 'off', maxlength: 24, 'data-key': 'seed', onchange: (e: Event) => this.set({ seed: (e.target as HTMLInputElement).value.trim() || randomSeed() }) });
    const car = CARS.find((c) => c.id === s.carId)!;
    const rivalOn = s.rival !== 'none';
    this.el.replaceChildren(
      h('div', { class: 'menu-scroll' },
        h('header', {}, h('h1', {}, h('span', { class: 'kanji', lang: 'ja' }, '峠'), 'Touge Quest')),
        h('section', { class: 'pass' },
          h('div', { class: 'pass-head' },
            svg(`<svg class="shield" viewBox="0 0 100 90" aria-hidden="true"><path d="M26 4h48q5 0 7.500 4l16 32q2.500 5 0 10l-16 32q-2.500 4-7.500 4H26q-5 0-7.500-4l-16-32q-2.500-5 0-10l16-32Q21 4 26 4z" fill="${land.signs.shield}" stroke="#fff" stroke-width="4"/>${land.id === 'japan' ? '<text x="50" y="30" lang="ja">県道</text>' : ''}<text x="50" y="${land.id === 'japan' ? 66 : 58}" class="num">${id.route}</text></svg>`),
            h('div', {}, h('h2', {}, land.id === 'japan' && !s.coast ? t('{name} Pass', { name: id.name }) : id.name), h('div', { class: 'seed' }, h('label', { for: 'seed' }, t('Seed')), seed, h('button', { type: 'button', 'data-key': 'reroll', onclick: () => this.set({ seed: randomSeed() }) }, t('New road'))))),
          h('div', { class: 'pass-body' }, this.map, h('div', { class: 'stack' },
            h('fieldset', { class: 'choice countries' }, h('legend', {}, t('Country')), ...[...new Set(Object.values(COUNTRIES).map((c) => c.continent))].map((k) => h('div', { role: 'group', 'aria-label': t(k) }, h('span', {}, t(k)), ...Object.values(COUNTRIES).filter((c) => c.continent === k).map((c) => h('button', { type: 'button', 'aria-pressed': s.country === c.id, 'data-key': `country-${c.id}`, onclick: () => this.set({ country: c.id }) }, t(c.name)))))),
            this.choice('coast', 'Where', [[false, 'In the mountains'], [true, 'By the sea']]),
            this.choice('road', 'Road', (Object.keys(ROAD_NAME) as RoadKind[]).map((r) => [r, ROAD_NAME[r]])),
            this.choice('direction', 'Direction', [['downhill', 'Downhill'], ['uphill', 'Uphill']]),
            this.choice('length', 'Distance', [[1300, 'Short'], [2200, 'Medium'], [3800, 'Long']]),
            this.choice('time', 'Time of day', [['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']]),
            this.choice('weather', 'Weather', [['dry', 'Dry'], ['rain', 'Rain'], ['snow', 'Snow'], ['ice', 'Black ice']]),
            this.choice('fog', dust ? 'Dust' : 'Fog', [['none', 'None|fog'], ['valley', 'In the valley'], ['bank', 'Half way'], ['cloud', 'On the top']]),
            this.choice('hazards', 'Hazards', [['off', 'None'], ['some', 'Some'], ['busy', 'Lots']]),
            this.choice('season', 'Season', [['spring', 'Spring'], ['summer', 'Summer'], ['autumn', 'Autumn'], ['winter', 'Winter']])))),
        h('section', {},
          h('h2', {}, t('Car')),
          ...(Object.keys(ORIGIN_NAME) as Origin[]).flatMap((from) => [h('h3', { class: 'origin' }, t(ORIGIN_NAME[from])), h('div', { class: 'cars', role: 'group', 'aria-label': t(ORIGIN_NAME[from]) }, ...CARS.filter((c) => (c.origin ?? 'japan') === from).map((c) => h('button', { type: 'button', class: 'car', 'data-key': `car-${c.id}`, 'aria-pressed': c.id === s.carId, style: `--paint:${hex(c.id === s.carId && s.paint ? s.paint.color : c.color)}`, onclick: () => this.set({ carId: c.id, ...(s.paint?.color === car.color && { paint: null }) }) },
            h('b', {}, c.name), h('span', {}, `${c.engine === 'mid' ? t('Mid-engine') : t('Front-engine')} ${c.drivetrain}`), h('span', {}, `${measure(`${peakPower(c)} PS`)}${t(', ')}${measure(`${Math.round(c.mass)} kg`)}`))))]),
          h('p', { class: 'blurb' }, t(car.blurb)),
          paintShop(s.paint ?? undefined, car.color, (p) => this.set({ paint: p ?? null })),
          h('div', { class: 'row' },
            this.choice('tyre', 'Tyres', (Object.keys(TYRES) as TyreId[]).map((x) => [x, TYRES[x].name === 'Snow' || TYRES[x].name === 'Gravel' ? `${TYRES[x].name}|tyre` : TYRES[x].name])),
            ...drivingChoices(s, (p) => this.set(p)))),
        h('section', {},
          h('h2', {}, t('Rival')),
          this.choice('format', 'What wins', (Object.keys(MODE_NAME) as RaceMode[]).map((m) => [m, { race: 'First to the line', drift: 'Most drift points', rally: 'Rally: fastest run', regularity: 'Rally: closest to target speed', timed: 'Timed: one at a time', chase: 'Cat and mouse', battle: 'Drift battle' }[m]])),
          this.choice('rival', 'Who shows up', [['none', 'Nobody'], ['rookie', RIVALS.rookie.name], ['regular', RIVALS.regular.name], ['ace', RIVALS.ace.name]]),
          rivalOn && h('p', { class: 'blurb' }, t(RIVALS[s.rival as RivalId].note)),
          rivalOn && (s.format === 'chase' || s.format === 'battle') && this.choice('start', 'You start', [['front', 'In front'], ['behind', 'Behind']]),
          rivalOn && this.choice('rivalCar', 'Their car', CARS.map((c) => [c.id, c.name.split(' ')[0]])),
          this.choice('mode', 'You are', [['drive', 'Driving'], ['watch', 'Watching']]))),
      h('footer', {},
        h('button', { class: 'go', type: 'button', 'data-key': 'go', onclick: this.onStart }, s.mode === 'watch' ? t('Watch the race') : rivalOn ? t('Race {name}', { name: RIVALS[s.rival as RivalId].name }) : t('Drive it alone')),
        h('button', { class: 'back', type: 'button', 'data-key': 'back', onclick: this.onBack }, t('Back to title')),
        s.mode === 'drive' && keyHelp(s.gearbox)));
  }
}
