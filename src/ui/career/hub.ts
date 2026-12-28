import * as B from '../../career/balance';
import { cash, days, recordKey, type Activity, type Career, type Match, type Offer, type Report, type SafetyRun, STARTERS } from '../../career/career';
import { damageOf, dealerStock, needsRepair, repairCost, repairDays, specOf, tyreCost, upgradeCost, UPGRADES, valueOf, type OwnedCar } from '../../career/garage';
import { fogDay, quarterOn, ruleLabel, sensibleTyre, weatherOn, type Racer, type Venue } from '../../career/world';
import { carById, carClass, peakPower, type CarSpec } from '../../sim/cars';
import { TYRES, type TyreId } from '../../sim/conditions';
import { formatTime, h, svg } from '../dom';
import { fogOn } from '../../sim/fog';
import { ANIMAL_NAME, COUNTRIES, countryOf, ROAD_NAME, speedText, type CountryId } from '../../sim/country';
import { fogPaths, loosePaths, routePath } from '../hud';
import { hex, paintShop } from '../paintShop';

type Tab = 'tonight' | 'garage' | 'dealer' | 'region';
const FOG = { valley: 'fog in the valleys', bank: 'a band of fog half way up', cloud: 'cloud on the tops' } as const;
const DUST = { valley: 'dust in the valleys', bank: 'a band of dust half way up', cloud: 'dust on the tops' } as const;
const WEATHER = { dry: 'Dry', rain: 'Rain', snow: 'Snow', ice: 'Black ice' } as const;
const money = (n: number) => `$${n.toLocaleString('en')}`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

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
        h('div', {}, h('h1', {}, s.region.name), h('p', {}, `${this.c.country.name}. Day ${s.day}, ${quarterOn(s.day, s.region.country).name}. Tonight: ${this.sky(s.day)}. Tomorrow: ${this.sky(s.day + 1)}.`)),
        h('dl', {}, h('dt', {}, 'Money'), h('dd', {}, money(s.money)), h('dt', {}, 'Reputation'), h('dd', {}, s.proBeaten ? String(s.rep) : `${s.rep} / ${this.c.repNeeded}`), h('dt', {}, 'Rewinds'), h('dd', {}, String(s.rewinds)), fame && h('dt', {}, 'Known as'), fame && h('dd', {}, fame.name))),
      s.injury && h('p', { class: 'hurt' }, `${s.injury.name}: ${days(s.injury.days)} to heal. Your hands and feet are slower until then.`),
      h('nav', { role: 'tablist' }, tab('tonight', 'Tonight'), tab('garage', 'Garage'), tab('dealer', 'Buy a car'), tab('region', 'Region')),
      h('div', { class: 'menu-scroll' },
        this.message && h('p', { class: 'refused', role: 'alert' }, this.message),
        ...{ tonight: () => this.tonight(), garage: () => this.garage(), dealer: () => this.dealer(), region: () => this.region() }[this.tab]()),
      h('footer', { class: 'hub-foot' },
        h('button', { type: 'button', 'data-key': 'rest', onclick: () => this.try(() => this.c.rest(), true) }, s.injury ? 'Rest today (heals faster)' : 'Skip to tomorrow'),
        h('button', { type: 'button', 'data-key': 'leave', onclick: () => this.act.leave() }, 'Save and quit'))].filter((x): x is HTMLElement => !!x));
    this.el.querySelector('.menu-scroll')!.scrollTop = top;
    if (focus) this.el.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus();
  }

  private sky(day: number) {
    const { run, region } = this.c.s, fog = fogDay(run, day, region.country), w = WEATHER[weatherOn(run, day, region.country)].toLowerCase();
    return fog ? `${w}, ${(this.c.country.dust ? DUST : FOG)[fog]}` : w;
  }
  private place(v: Venue) {
    const p = this.c.s.region.passes[v.pass];
    return `${p.name}, ${(p.length / 1000).toFixed(1)} km ${v.direction}, ${v.time}${p.coast ? ', by the sea' : ''}${p.road && p.road !== 'tarmac' ? `, ${ROAD_NAME[p.road].toLowerCase()}` : ''}`;
  }
  /** What they think of you, if they think anything. */
  private feeling(r: Racer) {
    const { c } = this, g = c.grudge(r);
    const text = c.refuses(r) ? 'Won’t race you' : g >= 3 ? 'Out to get you' : g === 2 ? 'Bears a grudge' : g === 1 ? 'Cross with you' : c.wary(r) ? 'Will give you room' : r.followed ? 'Followed you here' : '';
    return text ? h('em', { class: g >= 2 ? 'cross' : '' }, text) : null;
  }
  private who(r: Racer) {
    const [lo, hi] = this.c.guess(r), spec = specOf(r);
    return h('li', {}, h('b', {}, r.name), h('span', {}, `${spec.name} (${carClass(spec)})`), skillBar(lo, hi, r.seen), this.feeling(r));
  }

  // --- Tonight -------------------------------------------------------------------------

  private tonight(): (Node | false | null)[] {
    const { c } = this, { s } = c, out: (Node | false | null)[] = [];
    const grounded = c.grounded(), car = c.car;
    if (s.proBeaten && !s.over) out.push(h('section', { class: 'card pro' }, h('h2', {}, `${s.region.name} is yours`), h('p', {}, 'New roads, faster people, better cars. Your garage and money come with you. There is no coming back.'),
      h('button', { class: 'go', type: 'button', onclick: () => this.try(() => { c.moveOn(); this.tab = 'tonight'; }, true) }, 'Move to the next region')));
    if (car && !car.job) {
      const want = sensibleTyre(c.conditions('night').weather);
      if (car.fitted !== want) out.push(h('p', { class: 'advice' }, `You are on ${TYRES[car.fitted].name.toLowerCase()} tyres. Locals will be on ${TYRES[want].name.toLowerCase()} tonight${want === 'street' && s.region.passes.some((p) => p.road && p.road !== 'tarmac') ? ', or gravel tyres where the road is loose' : ''}.`));
      if (damageOf(car) > 0.35) out.push(h('p', { class: 'advice' }, `The ${specOf(car).name} is in a bad way. Another hit could finish it.`));
    }
    if (grounded) out.push(h('p', { class: 'advice' }, `${grounded}. You can still watch and bet.`));

    if (!s.proBeaten) {
      const o = c.proOffer(), why = c.proBlocked(), pro = s.region.pro;
      out.push(h('section', { class: 'card pro' }, h('h2', {}, `The regional pro: ${pro.name}`), h('ul', { class: 'who' }, this.who(pro)),
        h('p', {}, this.place(o)), this.terms(o), h('div', { class: 'actions' }, h('button', { class: why ? '' : 'go', type: 'button', disabled: !!why, onclick: () => this.act.go({ kind: 'race', offer: o }, false) }, why ?? 'Challenge them'), !why && this.spotter(o))));
    }
    out.push(h('h2', {}, 'Find a race'));
    for (const o of c.offers()) out.push(this.offer(o));
    const safe = c.safety();
    if (safe) out.push(this.safety(safe));
    const m = c.match();
    if (m) out.push(this.betting(m));
    out.push(h('section', { class: 'card' }, h('h2', {}, 'Practice'), h('p', {}, 'Learn a pass on your own. No reputation, and the scrapes are real. Every outing on a pass teaches you more of its racing line.'),
      h('div', { class: 'practice' }, ...s.region.passes.flatMap((p, pass) => [
        h('span', {}, p.name, h('small', { class: 'lines' }, LINE_NOTE[c.lineFor(pass)])), ...(['downhill', 'uphill'] as const).map((direction) => {
          const best = s.records[recordKey(p.seed, direction)];
          return h('button', { type: 'button', disabled: !!grounded, 'data-key': `prac-${pass}-${direction}`, onclick: () => this.act.go({ kind: 'practice', venue: { pass, direction, time: 'dusk' } }, false) }, cap(direction), h('small', {}, best ? formatTime(best) : 'not driven'));
        })]))));
    return out;
  }

  private terms(o: Offer) {
    const n = o.rivals.length + 1;
    return h('p', { class: 'terms' }, o.stake ? h('span', {}, 'Stake ', h('b', {}, money(o.stake))) : h('span', {}, h('b', {}, 'Free to enter')),
      h('span', {}, 'Win ', h('b', {}, money(o.prizes[0]))), n > 2 && o.prizes[1] ? h('span', {}, '2nd ', h('b', {}, money(o.prizes[1]))) : null, h('span', {}, h('b', {}, `+${o.rep[0]}`), ' reputation'));
  }
  private offer(o: Offer) {
    const why = this.c.blocked(o);
    return h('section', { class: `card ${o.kind}${why ? ' shut' : ''}` },
      h('div', { class: 'card-head' }, h('h3', {}, o.title), o.rule.kind !== 'open' && h('span', { class: 'rule' }, ruleLabel(o.rule))),
      h('p', {}, this.place(o)), h('ul', { class: 'who' }, ...o.rivals.map((id) => this.who(this.c.racer(id)))), this.terms(o), o.note && h('p', { class: 'small-print' }, o.note),
      h('div', { class: 'actions' }, h('button', { type: 'button', disabled: !!why, 'data-key': `offer-${o.id}`, onclick: () => this.act.go({ kind: 'race', offer: o }, false) }, why ?? (o.mode ? 'Enter' : 'Race')), !why && this.spotter(o, o.id)));
  }

  /** Go and look at the road first. */
  private spotter(v: Venue, id = 'pro') {
    const { c } = this, found = c.spotted(v);
    if (found) return h('span', { class: 'spotted' }, found.length ? `Road checked: ${found.length} marked` : 'Road checked: nothing found');
    const why = c.spotterBlocked();
    return h('button', { type: 'button', disabled: !!why, 'data-key': `spot-${id}`, onclick: () => this.act.go({ kind: 'spotter', venue: { pass: v.pass, direction: v.direction, time: v.time } }, false) }, why ? 'Spotter run used' : 'Spotter run first');
  }

  private safety(run: SafetyRun) {
    const why = this.c.grounded();
    return h('section', { class: 'card' }, h('h2', {}, 'Safety touge'), h('p', {}, `${this.place(run)}. Hold an average of ${speedText(this.c.country, run.target)} through the traffic. Not faster, not slower. Points for every 100 m, lost for every incident.`),
      h('p', { class: 'terms' }, h('span', {}, 'Gold ', h('b', {}, money(run.pay[0]))), h('span', {}, 'Silver ', h('b', {}, money(run.pay[1]))), h('span', {}, 'Bronze ', h('b', {}, money(run.pay[2]))), h('span', {}, h('b', {}, `+${run.rep[0]}`), ' reputation')),
      h('button', { type: 'button', disabled: !!why, 'data-key': 'safety', onclick: () => this.act.go({ kind: 'safety', run }, false) }, why ?? 'Take part'));
  }

  private betting(m: Match) {
    const { c } = this, most = Math.min(c.s.money, B.MAX_BET(c.r)), R = B.STAKE(c.r);
    const amounts = [0, R * 0.25, R, R * 2.5, B.MAX_BET(c.r)].map((x) => Math.round(x / 25) * 25).filter((x) => x <= most);
    if (!amounts.includes(this.bet.amount)) this.bet.amount = 0;
    if (this.bet.on >= m.racers.length) this.bet.on = 0;
    const go = (instant: boolean) => this.act.go({ kind: 'watch', match: m, bet: this.bet.amount ? { ...this.bet } : null }, instant);
    return h('section', { class: 'card' }, h('h2', {}, 'Watch and bet'), h('p', {}, `${this.place(m)}. Watching also shows you how good people really are.`),
      h('div', { class: 'runners', role: 'group', 'aria-label': 'Back a driver' }, ...m.racers.map((id, i) => {
        const r = c.racer(id), [lo, hi] = c.guess(r), spec = specOf(r);
        return h('button', { type: 'button', 'aria-pressed': this.bet.on === i, 'data-key': `run-${i}`, onclick: () => { this.bet.on = i; this.build(); } },
          h('b', {}, r.name), h('span', {}, `${spec.name} (${carClass(spec)}), starts ${['first', 'second', 'third', 'fourth'][m.grid[i]]}`), skillBar(lo, hi, r.seen), h('strong', {}, `×${m.odds[i].toFixed(2)}`));
      })),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Bet' }, ...amounts.map((a) => h('button', { type: 'button', 'aria-pressed': this.bet.amount === a, 'data-key': `bet-${a}`, onclick: () => { this.bet.amount = a; this.build(); } }, a ? money(a) : 'No bet'))),
      h('div', { class: 'actions' }, h('button', { type: 'button', 'data-key': 'watch', onclick: () => go(false) }, 'Watch it'), h('button', { type: 'button', 'data-key': 'result', onclick: () => go(true) }, 'Just the result')));
  }

  // --- Garage --------------------------------------------------------------------------

  private garage(): Node[] {
    const { c } = this, { s } = c, out: Node[] = [];
    out.push(h('div', { class: 'cars' }, ...s.cars.map((x) => carButton(specOf(x), x.job ? `Workshop, ${days(x.job.days)}` : damageOf(x) > 0.02 ? `${Math.round(damageOf(x) * 100)}% damaged` : 'Ready', x.uid === s.active, () => this.try(() => { s.active = x.uid; }, true), `car-${x.uid}`, x.paint?.color)),
      ...Array.from({ length: s.slots - s.cars.length }, () => h('div', { class: 'slot' }, 'Empty space'))));
    if (s.slots < B.MAX_SLOTS) out.push(h('p', { class: 'line' }, h('span', {}, `Room for ${s.slots === 1 ? 'one car' : `${s.slots} cars`}.`), this.buy(`Rent another space, ${money(B.SLOT_COST[s.slots - 1])}`, B.SLOT_COST[s.slots - 1], () => c.buySlot(), 'slot')));
    const car = c.car;
    if (!car) { out.push(h('p', { class: 'advice' }, 'The garage is empty. You need a car.')); return out; }
    const spec = specOf(car), busy = !!car.job;
    out.push(h('h2', {}, spec.name), statList(spec, car));
    if (car.job) out.push(h('p', { class: 'advice' }, `${car.job.label}: ready in ${days(car.job.days)}. Nothing else can be done until then.`));
    if (needsRepair(car) && !busy) out.push(h('p', { class: 'line' }, h('span', {}, `${Math.round(damageOf(car) * 100)}% damage${car.lamps.some((l) => l < 0.6) ? ', broken lights' : ''}`), this.buy(`Repair, ${money(repairCost(car))}, ${days(repairDays(car))}`, repairCost(car), () => c.repair(car), 'repair')));
    out.push(h('h3', {}, 'Tyres'), h('div', { class: 'rows' }, ...(Object.keys(TYRES) as TyreId[]).map((t) => {
      const wear = car.tyres[t], own = wear !== undefined, cost = tyreCost(car.carId, t);
      return h('div', {}, h('b', {}, TYRES[t].name), h('span', {}, own ? `${Math.round((1 - wear) * 100)}% tread` : TYRE_NOTE[t]),
        own && car.fitted !== t ? h('button', { type: 'button', disabled: busy, 'data-key': `fit-${t}`, onclick: () => this.try(() => c.fit(car, t)) }, 'Fit') : own ? h('em', {}, 'Fitted') : null,
        !own || wear > 0.15 ? this.buy(`${own ? 'New set' : 'Buy'}, ${money(cost)}`, cost, () => c.buyTyres(car, t), `tyre-${t}`, busy) : null);
    })));
    out.push(h('h3', {}, 'Upgrades'), h('div', { class: 'rows' }, ...UPGRADES.filter((u) => !u.allowed || u.allowed(spec)).map((u) => {
      const have = car.upgrades[u.id] ?? 0, next = u.levels[have], cost = next ? upgradeCost(car.carId, u, have + 1) : 0;
      return h('div', {}, h('b', {}, u.name, ' ', h('i', { class: 'pips', 'aria-label': `level ${have} of ${u.levels.length}` }, '●'.repeat(have) + '○'.repeat(u.levels.length - have))),
        h('span', {}, next ?? 'Nothing left to add'), next ? this.buy(`${money(cost)}, ${days(u.days[have])}`, cost, () => c.upgrade(car, u.id), `up-${u.id}`, busy) : null);
    })));
    out.push(h('h3', {}, 'Paint'), paintShop(car.paint, carById(car.carId).color, (p) => this.try(() => { if (p) car.paint = p; else delete car.paint; }, true), busy));
    out.push(h('p', { class: 'line' }, h('span', {}, 'A buyer would give you'), h('button', { type: 'button', disabled: busy, 'data-key': 'sell', onclick: () => { if (this.sure === car.uid) this.try(() => c.sell(car), true); else { this.sure = car.uid; this.build(); } } }, this.sure === car.uid ? 'Really sell it?' : `Sell, ${money(valueOf(car))}`)));
    return out;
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
      ...(full ? [h('p', { class: 'advice' }, 'Your garage is full. Sell something, or rent another space.')] : []),
      h('h2', {}, 'Used'), h('p', {}, `Changes in ${days(Math.max(1, s.lotUntil - s.day))}.`),
      ...s.lot.map((l, i) => row(specOf(l.car), `${l.note}. ${Math.round(damageOf(l.car) * 100)}% damaged${Object.keys(l.car.upgrades).length ? `, with ${Object.keys(l.car.upgrades).map((u) => UPGRADES.find((x) => x.id === u)!.name.toLowerCase()).join(' and ')} work` : ''}.`, l.price, () => c.buyUsed(i), `used-${l.car.uid}`)),
      h('h2', {}, 'New'), h('p', {}, 'Better regions stock better cars.'),
      ...dealerStock(c.r).map((spec) => row(spec, spec.blurb, spec.price, () => c.buyNew(spec.id), `new-${spec.id}`)),
    ];
  }

  // --- Region --------------------------------------------------------------------------

  private region(): Node[] {
    const { c } = this, { s } = c;
    return [
      h('h2', {}, 'Passes'),
      h('div', { class: 'passes' }, ...s.region.passes.map((p, i) => {
        const { track } = c.line({ pass: i, direction: 'downhill', time: 'night' }), { d, at } = routePath(track, 70, 110, 5), mist = fogPaths(track, fogOn(track, c.conditions('night')), at);
        const best = (dir: string) => s.records[recordKey(p.seed, dir)];
        return h('div', {}, svg(`<svg viewBox="0 0 70 110" aria-hidden="true">${mist}<path d="${d}" class="route-bg"/><path d="${d}" class="route-fg"/>${loosePaths(track, at)}</svg>`), h('b', {}, p.name),
          h('span', {}, `${(p.length / 1000).toFixed(1)} km, ${track.corners.filter((k) => k.kind === 'hairpin').length} hairpins`), p.road && p.road !== 'tarmac' && h('span', {}, ROAD_NAME[p.road]), p.coast && h('span', {}, 'By the sea'), h('span', {}, `Down ${best('downhill') ? formatTime(best('downhill')) : '-'}`), h('span', {}, `Up ${best('uphill') ? formatTime(best('uphill')) : '-'}`));
      })),
      h('h2', {}, 'Drivers'), h('p', {}, 'The bar is how good you reckon they are. Race or watch them to narrow it down.'),
      h('ul', { class: 'who roster' }, ...[s.region.pro, ...[...s.region.racers].sort((a, b) => b.reputed - a.reputed)].map((r) => {
        const li = this.who(r);
        li.append(h('small', {}, `${r.wins} wins from ${r.starts}${r.outUntil > s.day ? ', out hurt' : ''}`));
        return li;
      })),
      h('h2', {}, 'How you drive'), h('div', { class: 'names' }, ...NAMES.map(([key, name, how, what]) => { const f = c.fame(), on = f?.name === name; return h('div', { class: on ? 'on' : '' }, h('b', {}, name), nameBar(s.style[key] * (key === 'dirty' ? 1.5 : 1)), h('span', {}, on ? what : how)); })),
      h('p', {}, `The strongest is what you are known as, and it fades if you stop. ${s.rewinds < B.MAX_REWINDS ? `${(B.DRIFT_PER_REWIND - s.drift).toLocaleString('en')} more drift points for a rewind.` : 'You can’t carry any more rewinds.'}`),
      h('h2', {}, 'Diary'), h('ul', { class: 'diary' }, ...s.diary.map((d) => h('li', {}, h('span', {}, `Day ${d.day}`), d.text))),
      h('h2', {}, 'Driving options'), this.act.options(),
    ];
  }
}

const NAMES = [
  ['clean', 'Gentleman', 'Finish without touching anything', 'Invitations: no stake, good company, fat purses'],
  ['drift', 'Drifter', 'Drift for most of a race', 'Bigger crowds, bigger tips, bigger purses'],
  ['fast', 'Rocket', 'Beat the time your car should do', 'Challengers put up more money'],
  ['dirty', 'Menace', 'Drive into people', 'Calm drivers get out of your way. Hot ones come looking for you'],
] as const;
const nameBar = (n: number) => h('i', { class: 'fame', role: 'img', 'aria-label': `Level ${B.NAME_LEVELS.filter((x) => n >= x).length} of 3`, style: `--n:${Math.min(100, (n / B.NAME_LEVELS[2]) * 100)}%` });
const LINE_NOTE = { off: 'line unknown', shape: 'corners known', corners: 'braking known', on: 'whole line known' } as const;
const TYRE_NOTE: Record<TyreId, string> = { street: 'Good all round', semislick: 'Dry grip, hopeless in the wet', gravel: 'For loose roads, fair on tarmac', winter: 'For snow', ice: 'Studs for black ice' };

function skillBar(lo: number, hi: number, seen: number) {
  return h('i', { class: 'skill', role: 'img', 'aria-label': `Skill between ${Math.round(lo * 100)} and ${Math.round(hi * 100)} out of 100, seen ${seen} times`, style: `--lo:${lo * 100}%;--hi:${hi * 100}%` });
}
const describe = (s: CarSpec) => `Class ${carClass(s)}. ${peakPower(s)} PS, ${Math.round(s.mass)} kg, ${s.power === 'EV' ? 'electric ' : ''}${s.drivetrain}, ${s.year}`;
function statList(s: CarSpec, car: OwnedCar) {
  const base = carById(car.carId), row = (k: string, v: string, was: string) => [h('dt', {}, k), h('dd', {}, v, v !== was && h('small', {}, `was ${was}`))];
  return h('dl', { class: 'stats' }, ...row('Class', carClass(s), carClass(base)), ...row('Power', `${peakPower(s)} PS`, `${peakPower(base)} PS`), ...row('Weight', `${Math.round(s.mass)} kg`, `${Math.round(base.mass)} kg`), ...row('Body roll', `${s.rollPerG.toFixed(1)}° per g`, `${base.rollPerG.toFixed(1)}° per g`), ...row('Drive', s.drivetrain, s.drivetrain));
}
function carButton(s: CarSpec, state: string, on: boolean, f: () => void, key: string, color = s.color) {
  return h('button', { type: 'button', class: 'car', 'aria-pressed': on, 'data-key': key, style: `--paint:${hex(color)}`, onclick: f }, h('b', {}, s.name), h('span', {}, `Class ${carClass(s)} ${s.drivetrain}`), h('span', {}, state));
}

// --- Other career screens --------------------------------------------------------------

/** What a country is like to race in, read off its own numbers. */
function landCard(id: CountryId) {
  const c = countryOf(id), row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  const loose = c.gravel + c.mixed, bad = [c.potholes >= 0.6 && 'potholes', c.sand >= 0.3 && 'drifting sand', c.dust ? 'dust' : c.year.some((x) => x.fog >= 0.3) && 'fog', c.year.some((x) => x.snow > 0.25) && 'snow', ANIMAL_NAME[c.animal].toLowerCase()].filter((x) => x);
  return h('section', { class: 'card land-card' }, h('h2', {}, c.name), h('p', {}, c.blurb), h('dl', {},
    ...row('Traffic', `Keeps ${c.keep}, speeds in ${c.mph ? 'mph' : 'km/h'}`),
    ...row('Year', cap([...new Set(c.year.map((x) => x.name))].join(', '))),
    ...row('Roads', c.gravel >= 0.25 ? 'A lot of gravel' : loose >= 0.2 ? 'Some gravel' : loose > 0 ? 'Nearly all tarmac' : 'All tarmac'),
    ...row('Look out for', cap(bad.join(', ')))));
}

export function newCareer(start: (seed: string, starter: number, country: CountryId) => void, back: () => void): HTMLElement {
  let pick = 0, land: CountryId = 'japan';
  const all = Object.values(COUNTRIES), continents = [...new Set(all.map((c) => c.continent))];
  const el = h('main', { class: 'menu hub' });
  const seed = h('input', { id: 'run', value: `run-${Math.floor(Math.random() * 9000 + 1000)}`, maxlength: 24, autocomplete: 'off', spellcheck: 'false' });
  const draw = () => { const top = el.querySelector('.menu-scroll')?.scrollTop ?? 0, focus = (document.activeElement as HTMLElement | null)?.dataset.key; el.replaceChildren(
    h('header', { class: 'status' }, h('div', {}, h('h1', {}, 'New career'), h('p', {}, 'A cheap car, a little money, and nobody knows your name.'))),
    h('div', { class: 'menu-scroll' }, h('h2', {}, 'Where are you from?'),
      h('div', { class: 'lands' }, ...continents.map((k) => h('div', {}, h('h3', {}, k), h('div', { class: 'chips', role: 'group', 'aria-label': k }, ...all.filter((c) => c.continent === k).map((c) => h('button', { type: 'button', 'aria-pressed': land === c.id, 'data-key': `land-${c.id}`, onclick: () => { land = c.id; draw(); } }, c.name)))))),
      landCard(land), h('h2', {}, 'Pick your first car'),
      ...STARTERS.map(({ carId, extra }, i) => { const s = carById(carId); return h('button', { type: 'button', class: 'car wide', 'aria-pressed': pick === i, 'data-key': `start-${i}`, style: `--paint:#${s.color.toString(16).padStart(6, '0')}`, onclick: () => { pick = i; draw(); } }, h('b', {}, s.name), h('span', {}, describe(s)), h('span', {}, s.blurb), h('span', {}, `Leaves you ${money(B.START_MONEY + extra)}`)); }),
      h('p', {}, 'Leave the road and your race is over. Smash the car beyond repair and you need the cash for another, or the run is over. Work your reputation up, beat the regional pro, and move on. Five regions make a legend.'),
      h('div', { class: 'seed' }, h('label', { for: 'run' }, 'World seed'), seed)),
    h('footer', { class: 'hub-foot' }, h('button', { class: 'go', type: 'button', 'data-key': 'begin', onclick: () => start(seed.value.trim() || 'touge', pick, land) }, 'Start'), h('button', { type: 'button', onclick: back }, 'Back')));
    el.querySelector('.menu-scroll')!.scrollTop = top;
    if (focus) el.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus(); };
  draw();
  return el;
}

export function reportCard(r: Report, extra: HTMLElement | null, next: () => void, replay: (() => void) | null = null, nextLabel = 'Next day') {
  return h('div', { class: 'overlay results', tabindex: -1 }, h('h2', { class: r.tone === 'flat' ? '' : r.tone }, r.title),
    h('dl', { class: 'report' }, ...r.lines.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), ...r.notes.map((n) => h('p', {}, n)), extra,
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', 'data-key': 'next', onclick: next }, nextLabel), replay && h('button', { type: 'button', 'data-key': 'replay', onclick: replay }, 'Watch replay')));
}

export function ending(c: Career, again: () => void) {
  const { s } = c, o = s.over!;
  const row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  return h('div', { class: 'overlay results', tabindex: -1 }, h('h2', { class: o.won ? 'good' : 'bad' }, o.won ? 'Legend' : 'End of the road'), h('p', {}, o.text),
    h('dl', { class: 'report' }, ...row('Days', String(s.day)), ...row('Regions beaten', String(c.r + (s.proBeaten ? 1 : 0))), ...row('Races won', `${s.stats.wins} of ${s.stats.races}`), ...row('Cars written off', String(s.stats.wrecks)), ...row('Best night', cash(s.stats.best)), ...row('Betting', cash(s.stats.bets))),
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: again }, 'New career')));
}
