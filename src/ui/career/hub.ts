import * as B from '../../career/balance';
import { language, measure, num, t } from '../../text';
import { cash, days, recordKey, type Activity, type Career, type Match, type Offer, type Report, type SafetyRun, STARTERS } from '../../career/career';
import { damageOf, dealerStock, needsRepair, repairCost, repairDays, specOf, canTune, TUNE_STEPS, TUNING, upgradeById, tyreCost, upgradeCost, UPGRADES, valueOf, type OwnedCar } from '../../career/garage';
import { fogDay, quarterOn, ruleLabel, sensibleTyre, weatherOn, type Racer, type Venue } from '../../career/world';
import { carById, carClass, peakPower, type CarSpec } from '../../sim/cars';
import { TYRES, type TyreId } from '../../sim/conditions';
import { formatTime, h, svg } from '../dom';
import { fogOn } from '../../sim/fog';
import { ANIMAL_NAME, COUNTRIES, countryOf, ROAD_NAME, speedText, type CountryId } from '../../sim/country';
import { fogPaths, loosePaths, routePath } from '../hud';
import { hex, paintShop } from '../paintShop';

type Tab = 'tonight' | 'garage' | 'dealer' | 'region';
// Functions, because the language can change while the page is open.
const FOG = () => ({ valley: t('fog in the valleys'), bank: t('a band of fog half way up'), cloud: t('cloud on the tops') });
const DUST = () => ({ valley: t('dust in the valleys'), bank: t('a band of dust half way up'), cloud: t('dust on the tops') });
const WEATHER = () => ({ dry: t('dry|sky'), rain: t('rain|sky'), snow: t('snow|sky'), ice: t('black ice|sky') });
const money = (n: number) => `$${num(n)}`;
const cap = (s: string) => s[0].toLocaleUpperCase() + s.slice(1);
/** Parts of a line, with the language's own comma. */
const join = (...parts: (string | false | undefined)[]) => parts.filter((x) => x).join(t(', '));
/** The same, from words written as headings. German keeps its capitals. */
const list = (words: string[]) => join(...words.map((w, i) => (i && language() !== 'de' ? w.toLocaleLowerCase() : w)));

export interface HubActions {
  go(a: Activity, instant: boolean): void;
  /** The active car, its look or the evening changed: redraw the scene behind. */
  showCar(): void;
  changed(): void;
  leave(): void;
  options(): HTMLElement;
}

export class Hub {
  readonly el = h('main', { class: 'menu hub' });
  private tab: Tab = 'tonight';
  private message = '';
  private bet = { on: 0, amount: 0 };
  private sure: number | null = null;
  private ally = '';

  constructor(private c: Career, private act: HubActions) { this.build(); }

  /** Run something that may refuse, then redraw. */
  private try(f: () => void, look = false) {
    this.message = '';
    try { f(); } catch (e) { this.message = (e as Error).message; }
    this.sure = null;
    this.act.changed();
    if (look) this.act.showCar();
    this.build();
  }

  build() {
    const { s } = this.c, fame = this.c.fame(), top = this.el.querySelector('.menu-scroll')?.scrollTop ?? 0;
    const focus = (document.activeElement as HTMLElement | null)?.dataset.key;
    const tab = (id: Tab, name: string) => h('button', { type: 'button', role: 'tab', 'aria-selected': this.tab === id, 'data-key': `tab-${id}`, onclick: () => { this.tab = id; this.message = ''; this.build(); this.el.querySelector('.menu-scroll')!.scrollTop = 0; } }, name);
    this.el.replaceChildren(...[
      h('header', { class: 'status' },
        h('div', {}, h('h1', {}, s.region.name), h('p', {}, t('{country}. Day {n}, {season}. Tonight: {now}. Tomorrow: {next}.', { country: `@${this.c.country.name}`, n: s.day, season: `@${quarterOn(s.day, s.region.country).name}`, now: this.sky(s.day), next: this.sky(s.day + 1) }))),
        h('dl', {}, h('dt', {}, t('Money')), h('dd', {}, money(s.money)), h('dt', {}, t('Reputation')), h('dd', {}, s.proBeaten ? String(s.rep) : `${s.rep} / ${this.c.repNeeded}`), h('dt', {}, t('Rewinds')), h('dd', {}, String(s.rewinds)), fame && h('dt', {}, t('Known as')), fame && h('dd', {}, t(fame.name)))),
      s.injury && h('p', { class: 'hurt' }, t('{injury}: {days} to heal. Your hands and feet are slower until then.', { injury: `@${s.injury.name}`, days: days(s.injury.days) })),
      h('nav', { role: 'tablist' }, tab('tonight', t('Tonight')), tab('garage', t('Garage')), tab('dealer', t('Buy a car')), tab('region', t('Region'))),
      h('div', { class: 'menu-scroll' },
        this.message && h('p', { class: 'refused', role: 'alert' }, this.message),
        ...{ tonight: () => this.tonight(), garage: () => this.garage(), dealer: () => this.dealer(), region: () => this.region() }[this.tab]()),
      h('footer', { class: 'hub-foot' },
        h('button', { type: 'button', 'data-key': 'rest', onclick: () => this.try(() => this.c.rest(), true) }, s.injury ? t('Rest today (heals faster)') : t('Skip to tomorrow')),
        h('button', { type: 'button', 'data-key': 'leave', onclick: () => this.act.leave() }, t('Save and quit')))].filter((x): x is HTMLElement => !!x));
    this.el.querySelector('.menu-scroll')!.scrollTop = top;
    if (focus) this.el.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus();
  }

  private sky(day: number) {
    const { run, region } = this.c.s, fog = fogDay(run, day, region.country), w = WEATHER()[weatherOn(run, day, region.country)];
    return fog ? join(w, (this.c.country.dust ? DUST : FOG)()[fog]) : w;
  }
  private place(v: Venue) {
    const p = this.c.s.region.passes[v.pass];
    return join(p.name, t(v.direction === 'downhill' ? '{length} downhill' : '{length} uphill', { length: `${(p.length / 1000).toFixed(1)} km` }), { day: t('day|when'), dusk: t('dusk|when'), night: t('night|when') }[v.time], p.coast && t('by the sea'), p.road === 'gravel' ? t('gravel|road') : p.road === 'mixed' && t('part gravel|road'));
  }
  /** What they think of you, if they think anything. */
  private feeling(r: Racer) {
    const { c } = this, g = c.grudge(r);
    const text = c.refuses(r) ? t('Won’t race you') : g >= 3 ? t('Out to get you') : g === 2 ? t('Bears a grudge') : g === 1 ? t('Cross with you') : c.wary(r) ? t('Will give you room') : c.bond(r) >= B.BOND.close ? t('Good friend') : c.bond(r) >= B.BOND.ally ? t('Friend') : r.followed ? t('Followed you here') : '';
    return text ? h('em', { class: g >= 2 ? 'cross' : !g && c.bond(r) ? 'warm' : '' }, text) : null;
  }
  /** What the police make of a pass. */
  private law(v: Pick<Venue, 'pass'>) {
    const n = this.c.heat(v.pass);
    return n ? h('p', { class: 'law' }, n > 1 ? t('Police waiting: a patrol car will chase you') : t('Police watching: an extra speed trap')) : null;
  }
  private who(r: Racer) {
    const [lo, hi] = this.c.guess(r), spec = specOf(r);
    return h('li', {}, h('b', {}, r.name), h('span', {}, `${spec.name} (${carClass(spec)})`), skillBar(lo, hi, r.seen), this.feeling(r));
  }

  // --- Tonight -------------------------------------------------------------------------

  private tonight(): (Node | false | null)[] {
    const { c } = this, { s } = c, out: (Node | false | null)[] = [];
    const grounded = c.grounded(), car = c.car;
    if (s.proBeaten && !s.over) out.push(h('section', { class: 'card pro' }, h('h2', {}, t('{place} is yours', { place: s.region.name })), h('p', {}, t('New roads, faster people, better cars. Your garage and money come with you. There is no coming back.')),
      h('button', { class: 'go', type: 'button', onclick: () => this.try(() => { c.moveOn(); this.tab = 'tonight'; }, true) }, t('Move to the next region'))));
    if (car && !car.job) {
      const want = sensibleTyre(c.conditions('night').weather);
      if (car.fitted !== want) out.push(h('p', { class: 'advice' }, t(want === 'street' && s.region.passes.some((p) => p.road && p.road !== 'tarmac') ? 'You are on {mine} tyres. Locals will be on {theirs} tonight, or gravel tyres where the road is loose.' : 'You are on {mine} tyres. Locals will be on {theirs} tonight.', { mine: TYRE_WORD()[car.fitted], theirs: TYRE_WORD()[want] })));
      if (damageOf(car) > 0.35) out.push(h('p', { class: 'advice' }, t('The {car} is in a bad way. Another hit could finish it.', { car: specOf(car).name })));
    }
    if (grounded) out.push(h('p', { class: 'advice' }, t('{reason}. You can still watch and bet.', { reason: grounded })));

    if (!s.proBeaten) {
      const o = c.proOffer(), why = c.proBlocked(), pro = s.region.pro;
      out.push(h('section', { class: 'card pro' }, h('h2', {}, t('The regional pro: {name}', { name: pro.name })), h('ul', { class: 'who' }, this.who(pro)),
        h('p', {}, this.place(o)), this.law(o), this.terms(o), h('div', { class: 'actions' }, h('button', { class: why ? '' : 'go', type: 'button', disabled: !!why, onclick: () => this.act.go({ kind: 'race', offer: o }, false) }, why ?? t('Challenge them')), !why && this.spotter(o))));
    }
    if (s.news.length) out.push(h('section', { class: 'card news' }, h('h3', {}, t('Word on the street')), h('ul', {}, ...s.news.slice(0, 3).map((n) => h('li', {}, t(n.text, n.vars))))));
    out.push(h('h2', {}, t('Find a race')));
    for (const o of c.offers()) out.push(this.offer(o));
    const safe = c.safety();
    if (safe) out.push(this.safety(safe));
    const m = c.match();
    if (m) out.push(this.betting(m));
    out.push(h('section', { class: 'card' }, h('h2', {}, t('Practice')), h('p', {}, t('Learn a pass on your own. No reputation, and the scrapes are real. Every outing on a pass teaches you more of its racing line.')),
      h('div', { class: 'practice' }, ...s.region.passes.flatMap((p, pass) => [
        h('span', {}, p.name, h('small', { class: 'lines' }, LINE_NOTE()[c.lineFor(pass)])), ...(['downhill', 'uphill'] as const).map((direction) => {
          const best = s.records[recordKey(p.seed, direction)];
          return h('button', { type: 'button', disabled: !!grounded, 'data-key': `prac-${pass}-${direction}`, onclick: () => this.act.go({ kind: 'practice', venue: { pass, direction, time: 'dusk' } }, false) }, direction === 'downhill' ? t('Downhill') : t('Uphill'), h('small', {}, best ? formatTime(best) : t('not driven')));
        })]))));
    return out;
  }

  private terms(o: Offer) {
    const n = o.rivals.length + 1;
    return h('p', { class: 'terms' }, o.stake ? h('span', {}, `${t('Stake')} `, h('b', {}, money(o.stake))) : h('span', {}, h('b', {}, t('Free to enter'))),
      h('span', {}, `${t('Win')} `, h('b', {}, money(o.prizes[0]))), n > 2 && o.prizes[1] ? h('span', {}, `${t('2nd place')} `, h('b', {}, money(o.prizes[1]))) : null, h('span', {}, h('b', {}, `+${o.rep[0]}`), ` ${t('reputation')}`));
  }
  private offer(o: Offer) {
    const why = this.c.blocked(o), mates = o.friends ?? [], ally = mates.includes(this.ally) ? this.ally : mates[0];
    return h('section', { class: `card ${o.kind}${why ? ' shut' : ''}` },
      h('div', { class: 'card-head' }, h('h3', {}, o.title), o.rule.kind !== 'open' && h('span', { class: 'rule' }, ruleLabel(o.rule))),
      h('p', {}, this.place(o)), this.law(o), h('ul', { class: 'who' }, ...o.rivals.map((id) => this.who(this.c.racer(id)))), this.terms(o), o.note && h('p', { class: 'small-print' }, o.note), o.chasing !== undefined && h('p', {}, h('b', {}, o.chasing ? t('You follow') : t('You lead'))),
      mates.length > 0 && h('div', { class: 'ally' }, h('span', {}, t('On your side')), h('div', { class: 'chips', role: 'group', 'aria-label': t('On your side') }, ...mates.map((id) => h('button', { type: 'button', 'aria-pressed': id === ally, 'data-key': `ally-${id}`, onclick: () => { this.ally = id; this.build(); } }, `${this.c.racer(id).name}${t(', ')}${specOf(this.c.racer(id)).name}`)))),
      h('div', { class: 'actions' }, h('button', { type: 'button', disabled: !!why, 'data-key': `offer-${o.id}`, onclick: () => this.act.go({ kind: 'race', offer: ally ? { ...o, ally } : o }, false) }, why ?? (o.mode ? t('Enter') : t('Race'))), !why && this.spotter(o, o.id)));
  }

  /** Go and look at the road first. */
  private spotter(v: Venue, id = 'pro') {
    const { c } = this, found = c.spotted(v);
    if (found) return h('span', { class: 'spotted' }, found.length ? t('Road checked: {n} marked', { n: found.length }) : t('Road checked: nothing found'));
    const why = c.spotterBlocked();
    return h('button', { type: 'button', disabled: !!why, 'data-key': `spot-${id}`, onclick: () => this.act.go({ kind: 'spotter', venue: { pass: v.pass, direction: v.direction, time: v.time } }, false) }, why ? t('Spotter run used') : t('Spotter run first'));
  }

  private safety(run: SafetyRun) {
    const why = this.c.grounded();
    return h('section', { class: 'card' }, h('h2', {}, t('Safety touge')), h('p', {}, t('{place}. Hold an average of {speed} through the traffic. Not faster, not slower. Points for every {step}, lost for every incident.', { place: this.place(run), speed: speedText(this.c.country, run.target), step: '100 m' })),
      h('p', { class: 'terms' }, h('span', {}, `${t('Gold')} `, h('b', {}, money(run.pay[0]))), h('span', {}, `${t('Silver')} `, h('b', {}, money(run.pay[1]))), h('span', {}, `${t('Bronze')} `, h('b', {}, money(run.pay[2]))), h('span', {}, h('b', {}, `+${run.rep[0]}`), ` ${t('reputation')}`)),
      h('button', { type: 'button', disabled: !!why, 'data-key': 'safety', onclick: () => this.act.go({ kind: 'safety', run }, false) }, why ?? t('Take part')));
  }

  private betting(m: Match) {
    const { c } = this, most = Math.min(c.s.money, B.MAX_BET(c.r)), R = B.STAKE(c.r);
    const amounts = [0, R * 0.25, R, R * 2.5, B.MAX_BET(c.r)].map((x) => Math.round(x / 25) * 25).filter((x) => x <= most);
    if (!amounts.includes(this.bet.amount)) this.bet.amount = 0;
    if (this.bet.on >= m.racers.length) this.bet.on = 0;
    const go = (instant: boolean) => this.act.go({ kind: 'watch', match: m, bet: this.bet.amount ? { ...this.bet } : null }, instant);
    return h('section', { class: 'card' }, h('h2', {}, t('Watch and bet')), h('p', {}, t('{place}. Watching also shows you how good people really are.', { place: this.place(m) })),
      h('div', { class: 'runners', role: 'group', 'aria-label': t('Back a driver') }, ...m.racers.map((id, i) => {
        const r = c.racer(id), [lo, hi] = c.guess(r), spec = specOf(r);
        return h('button', { type: 'button', 'aria-pressed': this.bet.on === i, 'data-key': `run-${i}`, onclick: () => { this.bet.on = i; this.build(); } },
          h('b', {}, r.name), h('span', {}, join(`${spec.name} (${carClass(spec)})`, [t('starts first'), t('starts second'), t('starts third'), t('starts fourth')][m.grid[i]])), skillBar(lo, hi, r.seen), h('strong', {}, `×${num(m.odds[i], 2)}`));
      })),
      h('div', { class: 'chips', role: 'group', 'aria-label': t('Bet') }, ...amounts.map((a) => h('button', { type: 'button', 'aria-pressed': this.bet.amount === a, 'data-key': `bet-${a}`, onclick: () => { this.bet.amount = a; this.build(); } }, a ? money(a) : t('No bet')))),
      h('div', { class: 'actions' }, h('button', { type: 'button', 'data-key': 'watch', onclick: () => go(false) }, t('Watch it')), h('button', { type: 'button', 'data-key': 'result', onclick: () => go(true) }, t('Just the result'))));
  }

  // --- Garage --------------------------------------------------------------------------

  private garage(): Node[] {
    const { c } = this, { s } = c, out: Node[] = [];
    out.push(h('div', { class: 'cars' }, ...s.cars.map((x) => carButton(specOf(x), x.job ? t('Workshop, {days}', { days: days(x.job.days) }) : damageOf(x) > 0.02 ? t('{n}% damaged', { n: Math.round(damageOf(x) * 100) }) : t('Ready'), x.uid === s.active, () => this.try(() => { s.active = x.uid; }, true), `car-${x.uid}`, x.paint?.color)),
      ...Array.from({ length: s.slots - s.cars.length }, () => h('div', { class: 'slot' }, t('Empty space')))));
    if (s.slots < B.MAX_SLOTS) out.push(h('p', { class: 'line' }, h('span', {}, t(s.slots === 1 ? 'Room for one car.' : 'Room for {n} cars.', { n: s.slots })), this.buy(t('Rent another space, {money}', { money: money(B.SLOT_COST[s.slots - 1]) }), B.SLOT_COST[s.slots - 1], () => c.buySlot(), 'slot')));
    const car = c.car;
    if (!car) { out.push(h('p', { class: 'advice' }, t('The garage is empty. You need a car.'))); return out; }
    const spec = specOf(car), busy = !!car.job;
    out.push(h('h2', {}, spec.name), statList(spec, car));
    if (car.job) out.push(h('p', { class: 'advice' }, t('{work}: ready in {days}. Nothing else can be done until then.', { work: `@${car.job.label}`, days: days(car.job.days) })));
    if (needsRepair(car) && !busy) out.push(h('p', { class: 'line' }, h('span', {}, join(t('{n}% damage', { n: Math.round(damageOf(car) * 100) }), car.lamps.some((l) => l < 0.6) && t('broken lights'))), this.buy(join(t('Repair'), money(repairCost(car)), days(repairDays(car))), repairCost(car), () => c.repair(car), 'repair')));
    out.push(h('h3', {}, t('Tyres')), h('div', { class: 'rows' }, ...(Object.keys(TYRES) as TyreId[]).map((id) => {
      const wear = car.tyres[id], own = wear !== undefined, cost = tyreCost(car.carId, id), { name } = TYRES[id];
      return h('div', {}, h('b', {}, t(name === 'Snow' || name === 'Gravel' ? `${name}|tyre` : name)), h('span', {}, own ? t('{n}% tread', { n: Math.round((1 - wear) * 100) }) : TYRE_NOTE()[id]),
        own && car.fitted !== id ? h('button', { type: 'button', disabled: busy, 'data-key': `fit-${id}`, onclick: () => this.try(() => c.fit(car, id)) }, t('Fit')) : own ? h('em', {}, t('Fitted')) : null,
        !own || wear > 0.15 ? this.buy(join(own ? t('New set') : t('Buy'), money(cost)), cost, () => c.buyTyres(car, id), `tyre-${id}`, busy) : null);
    })));
    out.push(h('h3', {}, t('Upgrades')), h('div', { class: 'rows' }, ...UPGRADES.filter((u) => !u.allowed || u.allowed(spec)).map((u) => {
      const have = car.upgrades[u.id] ?? 0, next = u.levels[have], cost = next ? upgradeCost(car.carId, u, have + 1) : 0;
      return h('div', {}, h('b', {}, t(u.name), ' ', h('i', { class: 'pips', 'aria-label': t('Level {n} of {all}', { n: have, all: u.levels.length }) }, '●'.repeat(have) + '○'.repeat(u.levels.length - have))),
        h('span', {}, next ? t(next, { weight: '15 kg' }) : t('Nothing left to add')), next ? this.buy(join(money(cost), days(u.days[have])), cost, () => c.upgrade(car, u.id), `up-${u.id}`, busy) : null);
    })));
    out.push(h('h3', {}, t('Setup')), h('p', {}, t('Change your setup to adjust vehicle behaviour')), h('div', { class: 'tuning' }, ...TUNING.map((a) => this.adjust(car, a, busy))));
    out.push(h('h3', {}, t('Paint')), paintShop(car.paint, carById(car.carId).color, (p) => this.try(() => { if (p) car.paint = p; else delete car.paint; }, true), busy));
    out.push(h('p', { class: 'line' }, h('span', {}, t('A buyer would give you')), h('button', { type: 'button', disabled: busy, 'data-key': 'sell', onclick: () => { if (this.sure === car.uid) this.try(() => c.sell(car), true); else { this.sure = car.uid; this.build(); } } }, this.sure === car.uid ? t('Really sell it?') : join(t('Sell'), money(valueOf(car))))));
    return out;
  }
  /** One thing to adjust, or what you would need first. */
  private adjust(car: OwnedCar, a: (typeof TUNING)[number], busy: boolean) {
    const part = upgradeById(a.needs.id), now = car.tune?.[a.id] ?? 0, name = t(a.name);
    if (part.allowed && !part.allowed(specOf(car))) return null;
    if (!canTune(car, a)) return h('div', { class: 'off' }, h('b', {}, name), h('span', {}, t('Needs {part}, level {n}', { part: `@${part.name}`, n: a.needs.level })));
    return h('div', {}, h('b', {}, name), h('div', { class: 'steps', role: 'group', 'aria-label': name }, ...Array.from({ length: TUNE_STEPS * 2 + 1 }, (_, i) => i - TUNE_STEPS).map((k) => h('button', { type: 'button', disabled: busy, 'aria-pressed': k === now, 'aria-label': k ? `${k > 0 ? '+' : '−'}${Math.abs(k)}` : '0', 'data-key': `tune-${a.id}-${k}`, onclick: () => this.try(() => this.c.tune(car, a.id, k)) }))),
      h('span', {}, now < 0 ? t(a.low) : now > 0 ? t(a.high) : t('In the middle')));
  }
  private buy(label: string, cost: number, f: () => void, key: string, off = false) {
    return h('button', { type: 'button', disabled: off || cost > this.c.s.money, 'data-key': key, onclick: () => this.try(f, true) }, label);
  }

  // --- Dealer --------------------------------------------------------------------------

  private dealer(): Node[] {
    const { c } = this, { s } = c, full = s.cars.length >= s.slots;
    const row = (spec: CarSpec, note: string, price: number, f: () => void, key: string) => h('div', { class: 'sale', style: `--paint:#${spec.color.toString(16).padStart(6, '0')}` },
      h('div', {}, h('b', {}, spec.name), h('span', {}, describe(spec)), h('span', {}, note)), this.buy(money(price), price, f, key, full));
    return [
      ...(full ? [h('p', { class: 'advice' }, t('Your garage is full. Sell something, or rent another space.'))] : []),
      h('h2', {}, t('Used')), h('p', {}, t('Changes in {days}.', { days: days(Math.max(1, s.lotUntil - s.day)) })),
      ...s.lot.map((l, i) => row(specOf(l.car), join(t(l.note), t('{n}% damaged', { n: Math.round(damageOf(l.car) * 100) }), Object.keys(l.car.upgrades).length > 0 && t('upgraded: {list}', { list: list(Object.keys(l.car.upgrades).map((u) => t(UPGRADES.find((x) => x.id === u)!.name))) })), l.price, () => c.buyUsed(i), `used-${l.car.uid}`)),
      h('h2', {}, t('New')), h('p', {}, t('Better regions stock better cars.')),
      ...dealerStock(c.r).map((spec) => row(spec, t(spec.blurb), spec.price, () => c.buyNew(spec.id), `new-${spec.id}`)),
    ];
  }

  // --- Region --------------------------------------------------------------------------

  private region(): Node[] {
    const { c } = this, { s } = c;
    return [
      h('h2', {}, t('Passes')),
      h('div', { class: 'passes' }, ...s.region.passes.map((p, i) => {
        const { track } = c.line({ pass: i, direction: 'downhill', time: 'night' }), { d, at } = routePath(track, 70, 110, 5), mist = fogPaths(track, fogOn(track, c.conditions('night')), at);
        const best = (dir: string) => s.records[recordKey(p.seed, dir)];
        return h('div', {}, svg(`<svg viewBox="0 0 70 110" aria-hidden="true">${mist}<path d="${d}" class="route-bg"/><path d="${d}" class="route-fg"/>${loosePaths(track, at)}</svg>`), h('b', {}, p.name),
          h('span', {}, t('{length}, {n} hairpins', { length: `${(p.length / 1000).toFixed(1)} km`, n: track.corners.filter((k) => k.kind === 'hairpin').length })), p.road && p.road !== 'tarmac' && h('span', {}, t(ROAD_NAME[p.road])), p.coast && h('span', {}, t('By the sea')), c.heat(i) > 0 && h('span', { class: 'law' }, c.heat(i) > 1 ? t('Police waiting') : t('Police watching')), h('span', {}, t('Down {time}', { time: best('downhill') ? formatTime(best('downhill')) : '-' })), h('span', {}, t('Up {time}', { time: best('uphill') ? formatTime(best('uphill')) : '-' })));
      })),
      h('h2', {}, t('Drivers')), h('p', {}, t('The bar indicates how much you know of their skill. Race or watch them to learn more')),
      h('ul', { class: 'who roster' }, ...[s.region.pro, ...[...s.region.racers].sort((a, b) => b.reputed - a.reputed)].map((r) => {
        const li = this.who(r);
        li.append(h('small', {}, join(t('{n} wins from {all}', { n: r.wins, all: r.starts }), r.outUntil > s.day && t('out hurt'))));
        return li;
      })),
      h('h2', {}, t('How you drive')), h('div', { class: 'names' }, ...NAMES().map(([key, name, how, what]) => { const f = c.fame(), on = f?.name === name; return h('div', { class: on ? 'on' : '' }, h('b', {}, t(name)), nameBar(s.style[key] * (key === 'dirty' ? 1.5 : 1)), h('span', {}, on ? what : how)); })),
      h('p', {}, `${t('Your reputation as a driver. ')} ${s.rewinds < B.MAX_REWINDS ? t('{n} more drift points for a rewind.', { n: num(B.DRIFT_PER_REWIND - s.drift) }) : t('You can’t carry any more rewinds.')}`),
      h('h2', {}, t('Diary')), h('ul', { class: 'diary' }, ...s.diary.map((d) => h('li', {}, h('span', {}, t('Day {n}', { n: d.day })), t(d.text, d.vars)))),
      h('h2', {}, t('Driving options')), this.act.options(),
    ];
  }
}

const NAMES = () => [
  ['clean', 'Gentleman', t('Finish without touching anything'), t('Invitations: no stake, good company, fat purses')],
  ['drift', 'Drifter', t('Drift for most of a race'), t('Bigger crowds, bigger tips, bigger purses')],
  ['fast', 'Rocket', t('Beat the time your car should do'), t('Challengers put up more money')],
  ['dirty', 'Menace', t('Drive into people'), t('Calm drivers get out of your way, aggressive ones come looking for you')],
] as const;
const nameBar = (n: number) => h('i', { class: 'fame', role: 'img', 'aria-label': t('Level {n} of {all}', { n: B.NAME_LEVELS.filter((x) => n >= x).length, all: 3 }), style: `--n:${Math.min(100, (n / B.NAME_LEVELS[2]) * 100)}%` });
const LINE_NOTE = () => ({ off: t('line unknown'), shape: t('corners known'), corners: t('braking known'), on: t('whole line known') });
const TYRE_NOTE = (): Record<TyreId, string> => ({ street: t('Good all round'), semislick: t('Dry grip, hopeless in the wet'), gravel: t('For loose roads, fair on tarmac'), winter: t('For snow'), ice: t('Studs for black ice') });
const TYRE_WORD = (): Record<TyreId, string> => ({ street: t('street|tyres'), semislick: t('semi-slick|tyres'), gravel: t('gravel|tyres'), winter: t('snow|tyres'), ice: t('ice|tyres') });

function skillBar(lo: number, hi: number, seen: number) {
  return h('i', { class: 'skill', role: 'img', 'aria-label': t('Skill between {lo} and {hi} out of 100, seen {n} times', { lo: Math.round(lo * 100), hi: Math.round(hi * 100), n: seen }), style: `--lo:${lo * 100}%;--hi:${hi * 100}%` });
}
const describe = (s: CarSpec) => `${t('Class {c}', { c: carClass(s) })}${t('. ')}${join(measure(`${peakPower(s)} PS`), measure(`${Math.round(s.mass)} kg`), `${s.power === 'EV' ? `${t('electric')} ` : ''}${s.drivetrain}`, String(s.year))}`;
function statList(s: CarSpec, car: OwnedCar) {
  const base = carById(car.carId), row = (k: string, v: string, was: string) => [h('dt', {}, k), h('dd', {}, v, v !== was && h('small', {}, t('was {x}', { x: was })))];
  return h('dl', { class: 'stats' }, ...row(t('Class'), carClass(s), carClass(base)), ...row(t('Power'), measure(`${peakPower(s)} PS`), measure(`${peakPower(base)} PS`)), ...row(t('Weight'), measure(`${Math.round(s.mass)} kg`), measure(`${Math.round(base.mass)} kg`)), ...row(t('Body roll'), t('{n}° per g', { n: num(s.rollPerG, 1) }), t('{n}° per g', { n: num(base.rollPerG, 1) })), ...row(t('Drive'), s.drivetrain, s.drivetrain));
}
function carButton(s: CarSpec, state: string, on: boolean, f: () => void, key: string, color = s.color) {
  return h('button', { type: 'button', class: 'car', 'aria-pressed': on, 'data-key': key, style: `--paint:${hex(color)}`, onclick: f }, h('b', {}, s.name), h('span', {}, `${t('Class {c}', { c: carClass(s) })} ${s.drivetrain}`), h('span', {}, state));
}

// --- Other career screens --------------------------------------------------------------

/** What a country is like to race in, read off its own numbers. */
function landCard(id: CountryId) {
  const c = countryOf(id), row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  const loose = c.gravel + c.mixed, bad = [c.potholes >= 0.6 && t('Potholes'), c.sand >= 0.3 && t('Drifting sand'), c.dust ? t('Dust') : c.year.some((x) => x.fog >= 0.3) && t('Fog'), c.year.some((x) => x.snow > 0.25) && t('Snow'), t(ANIMAL_NAME[c.animal])].filter((x) => x !== false);
  return h('section', { class: 'card land-card' }, h('h2', {}, t(c.name)), h('p', {}, t(c.blurb)), h('dl', {},
    ...row(t('Traffic'), join(c.keep === 'left' ? t('Keeps left') : t('Keeps right'), t('speeds in {unit}', { unit: c.mph ? 'mph' : 'km/h' }))),
    ...row(t('Year'), cap(join(...new Set(c.year.map((x) => t(x.name)))))),
    ...row(t('Roads'), c.gravel >= 0.25 ? t('A lot of gravel') : loose >= 0.2 ? t('Some gravel') : loose > 0 ? t('Nearly all tarmac') : t('All tarmac')),
    ...row(t('Look out for'), list(bad))));
}

export function newCareer(start: (seed: string, starter: number, country: CountryId) => void, back: () => void): HTMLElement {
  let pick = 0, land: CountryId = 'japan';
  const all = Object.values(COUNTRIES), continents = [...new Set(all.map((c) => c.continent))];
  const el = h('main', { class: 'menu hub' });
  const seed = h('input', { id: 'run', value: `run-${Math.floor(Math.random() * 9000 + 1000)}`, maxlength: 24, autocomplete: 'off', spellcheck: 'false' });
  const draw = () => { const top = el.querySelector('.menu-scroll')?.scrollTop ?? 0, focus = (document.activeElement as HTMLElement | null)?.dataset.key; el.replaceChildren(
    h('header', { class: 'status' }, h('div', {}, h('h1', {}, t('New career')), h('p', {}, t('A cheap car, a little money, and nobody knows your name.')))),
    h('div', { class: 'menu-scroll' }, h('h2', {}, t('Where are you from?')),
      h('div', { class: 'lands' }, ...continents.map((k) => h('div', {}, h('h3', {}, t(k)), h('div', { class: 'chips', role: 'group', 'aria-label': t(k) }, ...all.filter((c) => c.continent === k).map((c) => h('button', { type: 'button', 'aria-pressed': land === c.id, 'data-key': `land-${c.id}`, onclick: () => { land = c.id; draw(); } }, t(c.name))))))),
      landCard(land), h('h2', {}, t('Pick your first car')),
      ...STARTERS.map(({ carId, extra }, i) => { const s = carById(carId); return h('button', { type: 'button', class: 'car wide', 'aria-pressed': pick === i, 'data-key': `start-${i}`, style: `--paint:#${s.color.toString(16).padStart(6, '0')}`, onclick: () => { pick = i; draw(); } }, h('b', {}, s.name), h('span', {}, describe(s)), h('span', {}, t(s.blurb)), h('span', {}, t('Leaves you {money}', { money: money(B.START_MONEY + extra) }))); }),
      h('p', {}, t('Leave the road and your race is over. Smash the car beyond repair and you need the cash for another, or the run is over. Work your reputation up, beat the regional pro, and move on. Five regions make a legend.')),
      h('div', { class: 'seed' }, h('label', { for: 'run' }, t('World seed')), seed)),
    h('footer', { class: 'hub-foot' }, h('button', { class: 'go', type: 'button', 'data-key': 'begin', onclick: () => start(seed.value.trim() || 'touge', pick, land) }, t('Start')), h('button', { type: 'button', onclick: back }, t('Back'))));
    el.querySelector('.menu-scroll')!.scrollTop = top;
    if (focus) el.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus(); };
  draw();
  return el;
}

export function reportCard(r: Report, extra: HTMLElement | null, next: () => void, replay: (() => void) | null = null, nextLabel = t('Next day')) {
  return h('div', { class: 'overlay results', tabindex: -1 }, h('h2', { class: r.tone === 'flat' ? '' : r.tone }, r.title),
    h('dl', { class: 'report' }, ...r.lines.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), ...r.notes.map((n) => h('p', {}, n)), extra,
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', 'data-key': 'next', onclick: next }, nextLabel), replay && h('button', { type: 'button', 'data-key': 'replay', onclick: replay }, t('Watch replay'))));
}

export function ending(c: Career, again: () => void) {
  const { s } = c, o = s.over!;
  const row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  return h('div', { class: 'overlay results', tabindex: -1 }, h('h2', { class: o.won ? 'good' : 'bad' }, o.won ? t('Legend') : t('End of the road')), h('p', {}, t(o.text, o.vars)),
    h('dl', { class: 'report' }, ...row(t('Days'), String(s.day)), ...row(t('Regions beaten'), String(c.r + (s.proBeaten ? 1 : 0))), ...row(t('Races won'), t('{n} of {all}', { n: s.stats.wins, all: s.stats.races })), ...row(t('Cars written off'), String(s.stats.wrecks)), ...row(t('Best night'), cash(s.stats.best)), ...row(t('Betting'), cash(s.stats.bets))),
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: again }, t('New career'))));
}
