import { carById, type CarSpec } from '../sim/cars';
import { num, t as tr } from '../text';
import type { LineMode } from '../sim/guide';
import { RoadSurface, TYRES, type TyreId } from '../sim/conditions';
import { estimateTime, RacingLine } from '../sim/driver';
import { countryOf, speedText, type CountryId } from '../sim/country';
import { rollSites, siteName, type SiteConfig } from '../sim/hazards';
import { someonesPaint } from '../sim/paint';
import { AWAY, CAUGHT, INTERVAL, regularityTarget, type EntryConfig, type Race, type RaceConfig, type RaceMode, type Tally } from '../sim/race';
import { Rng } from '../sim/rng';
import { Track } from '../sim/track';
import type { Damage } from '../sim/vehicle';
import * as B from './balance';
import { carClass, CARS, CLASSES } from '../sim/cars';
import { damageOf, dealerStock, needsRepair, newCar, repairCost, repairDays, specOf, stockLot, TUNE_STEPS, TUNING, tyreCost, upgradeById, upgradeCost, UPGRADES, valueOf, canTune, type Listing, type OwnedCar, type TuneId, type UpgradeId } from './garage';
import { combine, injuryFrom, type Injury } from './injury';
import { allows, BAND, conditionsOn, makeRegion, nextSeason, quarterOn, sensibleTyre, shuffle, type Racer, type Region, type Rule, type Venue } from './world';

/** A race you could enter tonight. */
export interface Offer extends Venue {
  id: string;
  kind: 'race' | 'meet' | 'pro' | 'invite' | 'grudge' | 'event' | 'team';
  /** What wins it. Left out: first across the line. */
  mode?: RaceMode;
  /** Regularity: the average to hold, m/s. */
  target?: number;
  /** Cat and mouse and drift battles: you go second. */
  chasing?: boolean;
  /** Team races: friends who would come, and the one you picked. */
  friends?: string[];
  ally?: string;
  title: string;
  rule: Rule;
  rivals: string[];
  /** Entry money. Zero for a casual meet. */
  stake: number;
  /** Prize by finishing position. */
  prizes: number[];
  /** Small print. */
  note?: string;
  rep: number[];
}
/** A race other people are having, that you can bet on. */
export interface Match extends Venue { racers: string[]; odds: number[]; /** Starting place of each racer, 0 at the front. */ grid: number[] }

/** A road-safety evening: hold an average speed through traffic. */
export interface SafetyRun extends Venue { /** m/s */ target: number; pay: number[]; rep: number[] }

export type Activity =
  | { kind: 'spotter'; venue: Venue }
  | { kind: 'safety'; run: SafetyRun }
  | { kind: 'race'; offer: Offer }
  | { kind: 'practice'; venue: Venue }
  | { kind: 'watch'; match: Match; bet: { on: number; amount: number } | null };

export interface State {
  version: 1;
  run: string;
  day: number;
  money: number;
  rep: number;
  slots: number;
  cars: OwnedCar[];
  active: number;
  nextUid: number;
  injury: Injury | null;
  region: Region;
  proBeaten: boolean;
  proAgain: number;
  lot: Listing[];
  lotUntil: number;
  /** Best time per pass and direction. */
  records: Record<string, number>;
  /** Outings on each pass, by seed. Knowledge of the road. */
  known: Record<string, number>;
  rewinds: number;
  /** Drift points toward the next rewind. */
  drift: number;
  /** What tonight's spotter run found. */
  spot: null | { day: number; pass: number; direction: string; found: number[] };
  /** Police interest in each pass, by seed. */
  heat: Record<string, number>;
  /** What people are talking about, newest first. */
  news: { day: number; text: string; vars?: Words }[];
  /** How you are known to drive. */
  style: { clean: number; dirty: number; drift: number; fast: number };
  stats: { races: number; wins: number; wrecks: number; best: number; bets: number };
  /** Newest first. */
  /** English, with gaps to fill, so it can be read back in any language. */
  diary: { day: number; text: string; vars?: Words }[];
  /** Set while an event is being driven, so closing the window counts as walking away. */
  pending: Activity | null;
  over: null | { won: boolean; text: string; vars?: Words };
}

/** What a finished race means for the career, taken from the sim. */
export interface Outcome {
  /** Entry indexes, best first. */
  order: number[];
  finished: boolean[];
  times: (number | null)[];
  player: null | { damage: Damage; lamps: [number, number]; wear: number; hit: number; /** Didn't make it to the end. */ wrecked: boolean; /** The car is scrap. */ writtenOff: boolean; /** Why they were thrown out. */ dq?: string | null; tally?: Tally; drift?: number; topSpeed?: number };
  /** Spotter runs: sites recognised, and whether the evening ran out. Safety runs: points and the most possible. */
  found?: number[];
  late?: boolean;
  paper?: { points: number; most: number };
  /** Team races. */
  team?: { mine: number; theirs: number; won: boolean };
}
export function outcomeOf(race: Race, playerDrives: boolean): Outcome {
  const e = race.entries[0];
  return {
    order: race.standings().map((x) => race.entries.indexOf(x)),
    finished: race.entries.map((x) => x.finishTime !== null),
    // Cat and mouse can be over well before the finish, so its times mean nothing.
    times: race.entries.map((x) => (race.mode === 'chase' ? null : x.finishTime)),
    player: playerDrives ? {
      damage: { ...e.car.damage }, lamps: [...e.car.lamps], wear: e.car.wheels.reduce((a, w) => a + w.wear, 0) / 4,
      hit: Math.max(e.car.maxHit, e.car.tumble?.maxHit ?? 0), wrecked: e.car.wrecked, writtenOff: e.car.beyondRepair, dq: e.dq,
      tally: { ...e.tally }, drift: e.driftScore, topSpeed: e.topSpeed,
    } : null,
    found: race.road.sites.filter((x) => race.knows(x.id)).map((x) => x.id), late: race.late, paper: race.paper ? { points: race.paper.points, most: race.paper.most } : undefined, team: race.teams() ?? undefined,
  };
}

export interface Fame { name: 'Gentleman' | 'Menace' | 'Drifter' | 'Rocket'; level: number }

type Words = Record<string, string | number>;
export interface Report { /** You know more of the racing line than you did. */ learnt?: boolean;  title: string; tone: 'good' | 'bad' | 'flat'; lines: [string, string][]; notes: string[] }

export const STARTERS = [{ carId: 'hotaru', extra: 0 }, { carId: 'kuma', extra: -700 }, { carId: 'tanuki', extra: -1900 }];

/** The rules of the career. Holds plain data in `s`, so saving is just JSON. */
export class Career {
  constructor(public s: State) {
    // Saves from before these existed.
    s.known ??= {}; s.rewinds ??= B.START_REWINDS; s.drift ??= 0; s.spot ??= null; s.style ??= { clean: 0, dirty: 0, drift: 0, fast: 0 }; s.heat ??= {}; s.news ??= [];
    // The second pro used to have a car nobody could match by then.
    const { pro } = s.region;
    if (s.region.index === 1 && pro.carId === 'raijin') { pro.carId = 'yamaneko'; pro.upgrades = { suspension: 1 }; }
  }

  static start(run: string, starter: number, country: CountryId = 'japan'): Career {
    const { carId, extra } = STARTERS[starter];
    const c = new Career({
      version: 1, run, day: 1, money: B.START_MONEY + extra, rep: 0, slots: 1, cars: [newCar(1, carId)], active: 1, nextUid: 2,
      injury: null, region: makeRegion(run, 0, country), proBeaten: false, proAgain: 0, lot: [], lotUntil: 0, records: {}, known: {}, rewinds: B.START_REWINDS, drift: 0, spot: null, heat: {}, news: [], style: { clean: 0, dirty: 0, drift: 0, fast: 0 },
      stats: { races: 0, wins: 0, wrecks: 0, best: 0, bets: 0 }, diary: [], pending: null, over: null,
    });
    c.restock();
    c.note('Arrived in {place} with a tired {car} and {money}.', { place: c.s.region.name, car: specOf(c.s.cars[0]).name, money: `$${c.s.money}` });
    return c;
  }

  // --- Looking things up -----------------------------------------------------------

  get car(): OwnedCar | undefined { return this.s.cars.find((c) => c.uid === this.s.active); }
  get country() { return countryOf(this.s.region.country); }
  get r() { return this.s.region.index; }
  get repNeeded() { return B.REP_FOR_PRO(this.r); }
  racer(id: string): Racer { return id === this.s.region.pro.id ? this.s.region.pro : this.s.region.racers.find((x) => x.id === id)!; }
  spec(r: Racer): CarSpec { return specOf(r); }
  note(text: string, vars?: Words) { this.s.diary.unshift({ day: this.s.day, text, ...(vars && { vars }) }); this.s.diary.length = Math.min(this.s.diary.length, 40); }

  /** Why the active car can't be driven tonight, or null if it can. */
  grounded(): string | null {
    const c = this.car;
    if (!c) return tr('You have no car');
    if (c.job) return tr('In the workshop for {days}', { days: days(c.job.days) });
    return null;
  }
  /** Why an offer can't be taken, or null if it can. */
  blocked(o: Offer): string | null {
    const g = this.grounded();
    if (g) return g;
    if (!allows(o.rule, specOf(this.car!))) return tr('Your car is not eligible');
    if (o.stake > this.s.money) return tr('You can’t cover the stake');
    return null;
  }

  /** The most racing line you have earned on a pass. */
  lineFor(pass: number): LineMode {
    const n = this.s.known[this.s.region.passes[pass].seed] ?? 0;
    return n >= B.LEARN.on ? 'on' : n >= B.LEARN.corners ? 'corners' : n >= B.LEARN.shape ? 'shape' : 'off';
  }
  private learn(pass: number, rep: Report) {
    const { s } = this, key = s.region.passes[pass].seed, before = this.lineFor(pass);
    s.known[key] = (s.known[key] ?? 0) + 1;
    const now = this.lineFor(pass);
    if (now !== before) {
      rep.learnt = true;
      rep.notes.push(tr(now === 'shape' ? 'You know {place} better: racing line through the corners unlocked.' : now === 'corners' ? 'You know {place} better: braking points unlocked.' : 'You know {place} better: the whole racing line unlocked.', { place: s.region.passes[pass].name }));
    }
  }

  /** What people call you, once they call you anything, and how widely: 1 to 3. */
  fame(): Fame | null {
    const { clean, dirty, drift, fast } = this.s.style, all: [number, Fame['name']][] = [[clean, 'Gentleman'], [dirty * 1.5, 'Menace'], [drift, 'Drifter'], [fast, 'Rocket']];
    const [n, name] = all.sort((a, b) => b[0] - a[0])[0], level = B.NAME_LEVELS.filter((x) => n >= x).length;
    return level ? { name, level } : null;
  }
  /** How strongly you are known for one thing. 0 if it isn't your name. */
  private known(name: Fame['name']) { const f = this.fame(); return f?.name === name ? f.level : 0; }

  /** What someone has against you, after time has done its work. */
  grudge(x: Racer): number {
    const cool = Math.floor((this.s.day - (x.cooled ?? 0)) / B.GRUDGE_COOLS);
    // Hotheads have heard about a Menace before they have met one.
    const heard = !x.pro && this.known('Menace') >= 2 && x.aggression > 0.65 ? 1 : 0;
    return Math.max(heard, (x.grudge ?? 0) - cool);
  }
  /** Friendship, in whole steps. */
  bond(x: Racer): number { return Math.floor((x.bond ?? 0) + 1e-6); }
  private warm(x: Racer, by: number) {
    if (x.pro) return;
    const before = this.bond(x);
    x.bond = Math.min(B.BOND.max, Math.max(0, (x.bond ?? 0) + by));
    return this.bond(x) - before;
  }
  /** Friends fit to race tonight, best first. */
  friends(): Racer[] { return this.s.region.racers.filter((x) => this.bond(x) >= B.BOND.ally && x.outUntil <= this.s.day).sort((a, b) => (b.bond ?? 0) - (a.bond ?? 0)); }

  /** How interested the police are in a pass: 0 not at all, 1 watching it, 2 waiting for you. */
  heat(pass: number): number {
    const h = this.s.heat[this.s.region.passes[pass].seed] ?? 0;
    return h >= B.HEAT.hot ? 2 : h >= B.HEAT.watched ? 1 : 0;
  }
  private stoke(pass: number, by: number) { const k = this.s.region.passes[pass].seed; this.s.heat[k] = Math.min(B.HEAT.max, (this.s.heat[k] ?? 0) + by); }

  private setGrudge(x: Racer, n: number) { x.grudge = Math.min(B.MAX_GRUDGE, Math.max(0, n)); x.cooled = this.s.day; }
  /** Calm people give a Menace plenty of room, until they are cross enough not to. */
  wary(x: Racer): boolean {
    const m = this.known('Menace');
    return m > 0 && !x.pro && x.aggression < B.MENACE.wary[m - 1] && this.grudge(x) < 2;
  }
  /** Calm people who have been hit would rather not do it again. */
  refuses(x: Racer): boolean { return !x.pro && x.aggression < 0.4 && this.grudge(x) >= 2; }

  /** What is on a pass tonight. The same for everyone who drives it. */
  sites(v: Venue): SiteConfig[] {
    const p = this.s.region.passes[v.pass];
    const out = rollSites(new Rng(`${this.s.run}:road:${this.s.day}:${v.pass}:${v.direction}`), p.length, B.ROAD_BUSY(this.r) * (v.time === 'night' ? 0.85 : 1.1), { country: this.country, road: p.road ?? 'tarmac' });
    const heat = this.heat(v.pass);
    if (!heat) return out;
    // Racing the same road night after night draws attention.
    const rng = new Rng(`${this.s.run}:law:${this.s.day}:${v.pass}`), over = ((this.s.heat[p.seed] ?? 0) - B.HEAT.hot) / (B.HEAT.max - B.HEAT.hot);
    return [...out, { id: out.length, kind: 'police', at: rng.range(0.18, 0.42), side: rng.sign() as -1 | 1, variant: rng.next(), ...(heat > 1 && { patrol: B.PATROL.pace(this.r) + B.PATROL.hotter * over }) }];
  }
  /** Sites a spotter run has turned up for this road tonight. Null if you have not been to look. */
  spotted(v: Venue): number[] | null {
    const { spot, day } = this.s;
    return spot && spot.day === day && spot.pass === v.pass && spot.direction === v.direction ? spot.found : null;
  }
  spotterBlocked(): string | null {
    return this.grounded() ?? (this.s.spot?.day === this.s.day ? tr('No time for another tonight') : null);
  }

  /** Tonight's safety touge, some nights. */
  safety(): SafetyRun | null {
    const { s } = this, rng = new Rng(`${s.run}:safety:${s.day}`);
    if (!rng.chance(0.6)) return null;
    const venue: Venue = { pass: rng.int(0, 4), direction: rng.chance(0.6) ? 'downhill' : 'uphill', time: rng.pick(['day', 'dusk'] as const) };
    const line = this.line(venue), surface = this.surface(venue), { length } = s.region.passes[venue.pass];
    const t = estimateTime(line, surface, TYRES[this.localTyre(venue)], carById('hotaru'), { name: '', skill: 0.2, aggression: 0 });
    const kmh = Math.round(((length / t) * 3.6 * 0.94) / 5) * 5, R = B.STAKE(this.r);
    return { ...venue, target: kmh / 3.6, pay: B.MEDALS.map((m) => Math.round((R * m.pay) / 10) * 10), rep: B.MEDALS.map((m) => Math.max(1, Math.round(B.REP_WIN(this.r) * 0.8 * m.rep))) };
  }

  // --- What is on tonight ------------------------------------------------------------

  offers(): Offer[] {
    const { s } = this, rng = new Rng(`${s.run}:offers:${s.day}`), R = B.STAKE(this.r);
    const about = s.region.racers.filter((x) => x.outUntil <= s.day), willing = about.filter((x) => !this.refuses(x)), fit = willing.length >= 5 ? willing : about;
    const draw = B.CROWD * (1 + B.DRIFTER.purse * this.known('Drifter')), fast = 1 + B.ROCKET * this.known('Rocket');
    const mine = this.car ? specOf(this.car) : null;
    const make = (i: number, kind: 'race' | 'meet', n: number, rule: Rule): Offer | null => {
      const pool = shuffle(rng, fit.filter((x) => allows(rule, specOf(x))));
      if (pool.length < n) return null;
      const rivals = pool.slice(0, n), avg = rivals.reduce((a, x) => a + x.reputed, 0) / n;
      // Better company, bigger stakes.
      const lo = 0.08 + 0.13 * Math.min(this.r, 4), level = 0.6 + Math.max(0, avg - lo) * 1.5;
      const stake = kind === 'meet' ? 0 : Math.max(50, Math.round((R * level * fast * rng.range(0.8, 1.35)) / 50) * 50);
      const pot = kind === 'meet' ? R * 0.85 * (1 + 0.2 * n) : stake * (n + 1);
      const split = B.SPLIT[n + 1];
      const prizes = split.map((p, k) => Math.round((pot * p + (k === 0 ? (kind === 'meet' ? 0 : stake * draw) : 0)) / 10) * 10);
      const rep = this.repTable(n, level * (kind === 'meet' ? 0.55 : 1));
      return { id: `${s.day}-${i}`, kind, title: kind === 'meet' ? tr('Car park meet') : n === 1 ? tr('{name} wants a race', { name: rivals[0].name }) : tr('{n}-car run', { n: n + 1 }), rule, rivals: rivals.map((x) => x.id), stake, prizes, rep, ...this.venue(rng) };
    };
    const rules = (): Rule => {
      if (rng.chance(0.45)) return { kind: 'open' };
      const max = (['D', 'C', 'B', 'A', 'S'] as const)[Math.min(4, this.r + rng.int(0, 1))];
      return rng.pick<Rule>([
        { kind: 'drivetrain', is: rng.pick(['FWD', 'RWD', 'AWD'] as const) }, { kind: 'class', max }, { kind: 'class', max },
        { kind: 'body', is: rng.pick(['hatch', 'coupe', 'sedan'] as const) }, { kind: 'before', year: rng.pick([1990, 1995]) }, { kind: 'power', is: 'ICE' },
      ]);
    };
    const out: Offer[] = [];
    // There is always a free, open meet, so nobody is ever completely stuck.
    out.push(make(0, 'meet', rng.int(1, 3), { kind: 'open' }) ?? make(0, 'meet', 1, { kind: 'open' })!);
    for (let i = 1, tries = 0; out.length < 4 && tries < 40; tries++) {
      // One of the paid races always suits what you are driving.
      const rule = i === 1 ? (mine && rng.chance(0.5) ? { kind: 'drivetrain', is: mine.drivetrain } as Rule : { kind: 'open' } as Rule) : rules();
      const o = make(i, 'race', rng.pick([1, 1, 2, 3, 4, 5]), rule);
      if (o) { out.push(o); i++; }
    }
    const special = [this.teamRace(about), this.grudgeMatch(about), this.invitation(about)].filter((x) => x !== null), event = this.event(fit);
    return [...special, ...out, ...(event ? [event] : [])];
  }

  /** Two against two, once you have somebody to bring. */
  private teamRace(about: Racer[]): Offer | null {
    const { s } = this, rng = new Rng(`${s.run}:team:${s.day}`), friends = this.friends().slice(0, 3);
    if (!friends.length || !rng.chance(B.TEAM.chance)) return null;
    // Whoever you bring, the other side is about as good.
    const mine = friends[0].reputed, foes = about.filter((x) => !friends.includes(x) && this.bond(x) < B.BOND.ally && !this.refuses(x)).sort((a, b) => Math.abs(a.reputed - mine) - Math.abs(b.reputed - mine)).slice(0, 5);
    if (foes.length < 2) return null;
    const rivals = shuffle(rng, foes).slice(0, 2), stake = Math.max(50, Math.round((B.STAKE(this.r) * rng.range(0.7, 1.1)) / 50) * 50);
    return {
      id: `${s.day}-team`, kind: 'team', title: tr('Two against two'), rule: { kind: 'open' }, rivals: rivals.map((x) => x.id), friends: friends.map((x) => x.id), ally: friends[0].id, stake, prizes: [Math.round((stake * B.TEAM.prize) / 10) * 10],
      rep: this.repTable(1, 1.25), note: tr('Bring a friend. Finishing places score 5, 3, 2 and 1, and the side with most points wins.'), ...this.venue(rng),
    };
  }

  /** Someone wants another go at you, and will pay for it. */
  private grudgeMatch(about: Racer[]): Offer | null {
    const { s } = this, rng = new Rng(`${s.run}:grudge:${s.day}`);
    const x = about.filter((y) => !this.refuses(y) && this.grudge(y) >= 2).sort((a, b) => this.grudge(b) - this.grudge(a))[0];
    if (!x || !rng.chance(0.65)) return null;
    const g = this.grudge(x), stake = Math.round((B.STAKE(this.r) * (1 + 0.25 * g)) / 50) * 50;
    return {
      id: `${s.day}-grudge`, kind: 'grudge', title: tr('{name} has a score to settle', { name: x.name }), rule: { kind: 'open' }, rivals: [x.id], stake, prizes: [Math.round((stake * (2.4 + 0.3 * g)) / 10) * 10],
      rep: this.repTable(1, 1.3 + 0.2 * g), note: tr('Expect elbows. Beat them without hitting them and it is over.'), ...this.venue(rng),
    };
  }

  /** The better sort of evening, for the better sort of driver. */
  private invitation(about: Racer[]): Offer | null {
    const { s } = this, level = this.known('Gentleman'), rng = new Rng(`${s.run}:invite:${s.day}`);
    if (!level || !rng.chance(B.GENTLEMAN.chance[level - 1])) return null;
    const company = about.filter((x) => this.grudge(x) === 0).sort((a, b) => b.reputed - a.reputed).slice(0, 6), n = rng.int(1, Math.min(3, company.length));
    if (!company.length) return null;
    const rivals = shuffle(rng, company).slice(0, n), purse = B.STAKE(this.r) * B.GENTLEMAN.purse[level - 1] * (1 + 0.15 * (n - 1));
    return {
      id: `${s.day}-invite`, kind: 'invite', title: rng.pick([tr('By invitation only'), tr('A private evening'), tr('The hillclimb club requests your company')]), rule: { kind: 'open' }, rivals: rivals.map((x) => x.id), stake: 0,
      prizes: B.SPLIT[n + 1].map((p) => Math.round((purse * p) / 10) * 10), rep: this.repTable(n, 1.35), note: tr('No stake. Hit another car twice and you go home with nothing.'), ...this.venue(rng),
    };
  }

  /** Drift contests and rally stages, some nights. */
  private event(fit: Racer[]): Offer | null {
    const { s } = this, rng = new Rng(`${s.run}:event:${s.day}`);
    if (!rng.chance(B.EVENT.chance) || fit.length < 4) return null;
    const mode = rng.pick(['drift', 'rally', 'regularity', 'timed', 'timed', 'chase', 'chase', 'battle', 'battle'] as const), duel = mode === 'chase' || mode === 'battle', closed = mode === 'rally' || mode === 'regularity', showy = mode === 'drift' || mode === 'battle', n = duel ? 1 : rng.int(2, mode === 'timed' ? 3 : 4), stake = Math.max(50, Math.round((B.STAKE(this.r) * B.EVENT.stake) / 50) * 50);
    const venue = this.venue(rng), roads = s.region.passes;
    // Rallies go looking for gravel. Drifters go looking for hairpins and rear-wheel drive.
    if (closed && rng.chance(0.7)) { const loose = roads.findIndex((p) => p.road === 'gravel' || p.road === 'mixed'); if (loose >= 0) venue.pass = loose; }
    if (closed) venue.time = rng.pick(['day', 'day', 'dusk', 'night'] as const);
    const pool = shuffle(rng, fit), keen = showy ? [...pool].sort((a, b) => Number(specOf(b).drivetrain === 'RWD') - Number(specOf(a).drivetrain === 'RWD')) : pool, rivals = keen.slice(0, n);
    const pot = stake * (n + 1) + B.STAKE(this.r) * B.EVENT.purse;
    const target = mode === 'regularity' ? regularityTarget(this.line(venue), this.surface(venue), this.localTyre(venue), carById(['hotaru', 'tanuki', 'cigale', 'falke', 'falke'][Math.min(4, this.r)]), this.country.mph) : undefined;
    return {
      id: `${s.day}-event`, kind: 'event', mode, target, title: { drift: tr('Drift contest'), rally: tr('Rally stage'), regularity: tr('Regularity rally'), timed: tr('Timed touge'), chase: tr('Cat and mouse'), battle: tr('Drift battle') }[mode], rule: { kind: 'open' }, rivals: rivals.map((x) => x.id), stake, ...(duel && { chasing: rng.chance(0.5) }),
      prizes: B.SPLIT[n + 1].map((p) => Math.round((pot * p) / 10) * 10), rep: this.repTable(n, 1.1), ...venue,
      note: {
        drift: tr('Most drift points wins, not first across the line. You do have to finish, and driving the wrong way gets you thrown out.'),
        rally: tr('Closed road, one car at a time. Fastest run wins.'),
        regularity: tr('Alone, against the clock: average exactly {speed}. Early is as bad as late, and there are three secret checks before the finish.', { speed: speedText(this.country, target ?? 0) }),
        timed: tr('One car every {n} seconds, traffic and all. Fastest time wins.', { n: INTERVAL }),
        chase: tr('One leads, one follows. The mouse wins by getting {far} ahead, or by crossing the line more than {near} clear. The cat wins by staying closer than that, or by getting past.', { far: `${AWAY} m`, near: `${CAUGHT} m` }),
        battle: tr('Two cars, nose to tail, and drift points decide it. The one behind scores most by staying close, and nothing at all in front.'),
      }[mode],
    };
  }

  private repTable(n: number, k: number): number[] {
    const base = B.REP_WIN(this.r) * k * (1 + 0.22 * (n - 1));
    return Array.from({ length: n + 1 }, (_, i) => (i === 0 ? Math.max(3, Math.round(base)) : i === n ? 1 : Math.max(1, Math.round(base * (1 - i / n) * 0.55))));
  }
  private venue(rng: Rng): Venue {
    return { pass: rng.int(0, 4), direction: rng.chance(0.68) ? 'downhill' : 'uphill', time: rng.pick(['dusk', 'night', 'night', 'night'] as const) };
  }

  proOffer(): Offer {
    const { s } = this, rng = new Rng(`${s.run}:pro:${this.r}`), stake = B.STAKE(this.r) * 2;
    return { id: 'pro', kind: 'pro', title: tr('Challenge {name}', { name: s.region.pro.name }), rule: { kind: 'open' }, rivals: [s.region.pro.id], stake, prizes: [stake * 3], rep: [B.REP_PRO(this.r), 2], pass: rng.int(2, 4), direction: 'downhill', time: 'night' };
  }
  proBlocked(): string | null {
    const { s } = this;
    if (s.proBeaten) return tr('Already beaten');
    if (s.rep < this.repNeeded) return tr('Needs {n} reputation', { n: this.repNeeded });
    if (s.day < s.proAgain) return tr('Come back in {days}', { days: days(s.proAgain - s.day) });
    return this.blocked(this.proOffer());
  }

  /** Tonight's race to bet on, with the bookmaker's odds. */
  match(): Match | null {
    const { s } = this, rng = new Rng(`${s.run}:match:${s.day}`);
    const fit = s.region.racers.filter((x) => x.outUntil <= s.day).sort((a, b) => a.reputed - b.reputed), n = rng.pick([2, 2, 3, 4]);
    if (fit.length < n) return null;
    // People race their equals: draw from a run of similar reputations, or there is nothing to bet on.
    const from = rng.int(0, Math.max(0, fit.length - n - 1));
    const venue = this.venue(rng), racers = shuffle(rng, fit.slice(from, from + n + 1)).slice(0, n);
    const grid = this.grid(n);
    return { ...venue, racers: racers.map((x) => x.id), grid, odds: this.odds(venue, racers, grid) };
  }

  /**
   * Chance of each racer winning if they are as good as `skillOf` says. The two constants were fitted
   * to 200 simulated races: a narrow road makes the front row worth a lot, and pace less than you'd think.
   */
  chances(venue: Venue, racers: Racer[], skillOf: (r: Racer) => number, grid?: number[]): number[] {
    const line = this.line(venue), surface = this.surface(venue), tyre = TYRES[this.localTyre(venue)];
    const t = racers.map((x) => estimateTime(line, surface, tyre, specOf(x), { name: x.name, skill: skillOf(x), aggression: x.aggression }));
    const best = Math.min(...t);
    const w = t.map((x, i) => Math.exp(-(x - best) / (0.04 * best) - 0.6 * (grid?.[i] ?? 0)));
    const sum = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / sum);
  }
  private odds(venue: Venue, racers: Racer[], grid: number[]): number[] {
    return this.chances(venue, racers, (r) => r.reputed, grid).map((p) => Math.max(1.05, Math.round(((1 - B.BET_MARGIN) / p) * 20) / 20));
  }

  /** The spread of skill you would guess for someone: tighter the more you have seen of them. */
  guess(r: Racer): [number, number] {
    const width = r.pro ? 0.06 : [0.5, 0.26, 0.14, 0.08][Math.min(3, r.seen)];
    const mid = r.seen === 0 ? r.reputed : r.reputed + (r.skill - r.reputed) * Math.min(1, 0.5 + r.seen * 0.2);
    return [Math.max(0, mid - width / 2), Math.min(1, mid + width / 2)];
  }

  // --- Going out ---------------------------------------------------------------------

  /** Commit to tonight's activity: stakes are paid now, and there is no backing out. */
  begin(a: Activity): RaceConfig {
    const { s } = this;
    if (a.kind === 'race') {
      const why = a.offer.kind === 'pro' ? this.proBlocked() : this.blocked(a.offer);
      if (why) throw new Error(why);
      s.money -= a.offer.stake;
    } else if (a.kind === 'practice' || a.kind === 'spotter' || a.kind === 'safety') {
      const why = a.kind === 'spotter' ? this.spotterBlocked() : this.grounded();
      if (why) throw new Error(why);
    } else if (a.bet) {
      if (a.bet.amount > s.money || a.bet.amount > B.MAX_BET(this.r)) throw new Error('Bet too big');
      s.money -= a.bet.amount;
    }
    s.pending = a;
    return this.configFor(a);
  }

  configFor(a: Activity): RaceConfig {
    const venue = venueOf(a);
    const pass = this.s.region.passes[venue.pass], conditions = this.conditions(venue.time), local = this.localTyre(venue);
    // Only a race against you brings any of this out.
    const personal = a.kind === 'race', polite = personal && a.offer.kind === 'invite';
    const driver = (r: Racer): EntryConfig => ({ carId: r.carId, spec: specOf(r), paint: r.pro ? undefined : someonesPaint(new Rng(`${this.s.run}:paint:${r.id}`), specOf(r).color), tyre: local, driver: {
      name: r.name, skill: r.skill, aggression: polite ? r.aggression * 0.4 : r.aggression, ...(personal && { grudge: polite ? 0 : this.grudge(r), wary: this.wary(r) }),
    } });
    const entries: EntryConfig[] = [];
    if (a.kind !== 'watch') {
      const c = this.car!;
      entries.push({ carId: c.carId, spec: specOf(c), paint: c.paint, tyre: c.fitted, condition: { damage: c.damage, lamps: c.lamps, wear: c.tyres[c.fitted] ?? 0, handicap: this.s.injury?.severity ?? 0 } });
    }
    if (a.kind === 'race' && a.offer.ally) {
      entries[0].team = 0;
      entries.push({ ...driver(this.racer(a.offer.ally)), team: 0 }, ...a.offer.rivals.map((id) => ({ ...driver(this.racer(id)), team: 1 })));
    } else if (a.kind === 'race') entries.push(...a.offer.rivals.map((id) => driver(this.racer(id))));
    if (a.kind === 'watch') entries.push(...a.match.racers.map((id) => driver(this.racer(id))));
    const grid = this.grid(entries.length, a.kind !== 'watch');
    // Nobody wants to stand about at the top of a mountain: with a gap between cars, you are one of the first away.
    if (a.kind === 'race' && a.offer.mode === 'timed' && grid[0] > 1) { const k = grid.indexOf(1); [grid[0], grid[k]] = [grid[k], grid[0]]; }
    entries.forEach((e, i) => { e.slot = grid[i]; });
    const base: RaceConfig = { seed: pass.seed, length: pass.length, direction: venue.direction, road: pass.road ?? 'tarmac', coast: pass.coast, conditions, entries, sites: this.sites(venue) };
    if (a.kind === 'spotter') base.limit = Math.round(pass.length / 10.5 + 12);
    else if (a.kind === 'safety') {
      base.target = a.run.target;
      // Rush hour, and nobody has parked a digger on the course.
      base.sites = rollSites(new Rng(`${this.s.run}:jam:${this.s.day}`), pass.length, 1.6).filter((x) => x.kind === 'traffic' || x.kind === 'oncoming' || x.kind === 'cyclist' || x.kind === 'police');
    } else if (a.kind !== 'watch') base.known = this.tipped(venue, base.sites!);
    if (a.kind === 'watch') base.crowd = B.CROWD_SIZE(this.r);
    if (a.kind === 'race') base.crowd = Math.min(1, B.CROWD_SIZE(this.r) * (a.offer.kind === 'pro' ? 1.8 : a.offer.kind === 'meet' ? 0.7 : 1) + B.DRIFTER.crowd * this.known('Drifter') + (a.offer.mode === 'drift' || a.offer.mode === 'battle' ? 0.25 : 0));
    if (a.kind === 'race' && a.offer.mode) {
      base.mode = a.offer.mode;
      base.target = a.offer.target;
      if (a.offer.chasing) base.lead = 1;
      // A rally closes the road. What is wrong with the surface stays wrong.
      if (a.offer.mode === 'rally' || a.offer.mode === 'regularity') base.sites = base.sites!.filter((x) => x.kind === 'pothole' || x.kind === 'sand' || x.kind === 'spill');
    }
    return base;
  }

  /** What you know is out there: whatever you went and found, and the police if you have a friend to ring you. */
  private tipped(v: Venue, sites: SiteConfig[]): number[] {
    const found = this.spotted(v) ?? [], warned = this.s.region.racers.some((x) => this.bond(x) >= B.BOND.close);
    return warned ? [...new Set([...found, ...sites.filter((x) => x.kind === 'police').map((x) => x.id)])] : found;
  }

  /** Tonight's draw for starting places. The player is never drawn further back than the middle. */
  grid(n: number, player = false): number[] {
    const g = shuffle(new Rng(`${this.s.run}:grid:${this.s.day}`), Array.from({ length: n }, (_, i) => i));
    const worst = Math.floor(n / 2);
    if (player && g[0] > worst) { const k = g.indexOf(worst); [g[0], g[k]] = [g[k], g[0]]; }
    return g;
  }

  /** Take in the result, pay out, and move to the next day. */
  finish(out: Outcome): Report {
    const { s } = this, a = s.pending;
    if (!a) throw new Error('Nothing was under way');
    const rep: Report = { title: '', tone: 'flat', lines: [], notes: [] };
    if (a.kind === 'watch') this.settleWatch(a, out, rep);
    else {
      if (a.kind === 'race') this.settleRace(a.offer, out, rep);
      else if (a.kind === 'spotter') this.settleSpotter(a.venue, out, rep);
      else if (a.kind === 'safety') this.settleSafety(a.run, out, rep);
      else this.settlePractice(a.venue, out, rep);
      this.settleRoad(out, rep);
      this.settleShow(out, rep);
      this.settleCar(out, rep);
      if (this.car && !out.player!.writtenOff) this.settleLaw(a, out, rep);
      if (!out.player!.wrecked || out.finished[0]) this.learn(venueOf(a).pass, rep);
    }
    s.pending = null;
    // A spotter run leaves the evening free for the race itself.
    if (a.kind === 'spotter') this.checkOver(); else this.nextDay();
    return rep;
  }

  /** Walked away from a race in progress: the stake is gone and so is the evening. */
  forfeit(): Report {
    const { s } = this, a = s.pending!;
    const rep: Report = { title: tr('You drove home'), tone: 'bad', lines: [], notes: [] };
    if (a.kind === 'race') {
      s.rep = Math.max(0, s.rep - 2);
      rep.lines.push([tr('Stake lost'), cash(-a.offer.stake)], [tr('Reputation'), '-2']);
      if (a.offer.kind === 'pro') s.proAgain = s.day + B.PRO_COOLDOWN;
      this.note('Pulled out of a race. People noticed.');
    } else if (a.kind === 'watch' && a.bet) rep.lines.push([tr('Bet lost'), cash(-a.bet.amount)]);
    s.pending = null;
    if (a.kind === 'spotter') s.spot = { day: s.day, pass: a.venue.pass, direction: a.venue.direction, found: [] };
    else this.nextDay();
    return rep;
  }

  private settleRace(o: Offer, out: Outcome, rep: Report) {
    const { s } = this, side = o.ally ? out.team : undefined, place = out.order.indexOf(0), made = out.finished[0], n = o.rivals.length + 1;
    // In a team it is the side that wins, even if you ended up in a ditch.
    const won = side ? side.won : place === 0 && made, pos = side ? (won ? 0 : 1) : place;
    s.stats.races++;
    if (won) s.stats.wins++;
    const rude = o.kind === 'invite' && (out.player?.tally?.bumps ?? 0) >= 2;
    const prize = (made || side) && !rude ? o.prizes[pos] ?? 0 : 0;
    s.money += prize;
    s.stats.best = Math.max(s.stats.best, prize - o.stake);
    const dq = out.player?.dq, gain = rude || dq ? B.REP_WRECK : made ? o.rep[pos] : out.player?.wrecked ? B.REP_WRECK : 0;
    s.rep = Math.max(0, s.rep + gain);
    rep.title = side ? (won ? tr('Your side wins') : tr('Your side loses')) : won ? tr('You win') : o.mode === 'chase' && made ? tr('You lose') : made ? tr('{nth} of {n}', { nth: ordinal(pos + 1), n }) : dq ? tr('Disqualified') : tr('Did not finish');
    if (dq && dq !== 'Pulled over by the police') rep.notes.push(tr('{reason}. The marshals were not amused.', { reason: `@${dq}` }));
    if (side) rep.lines.push([tr('Points'), `${side.mine} : ${side.theirs}`]);
    rep.tone = won ? 'good' : made ? 'flat' : 'bad';
    if (o.stake) rep.lines.push([tr('Stake'), cash(-o.stake)]);
    rep.lines.push([tr('Prize'), prize ? cash(prize) : '$0'], [tr('Reputation'), signed(gain)]);
    if (rude) rep.notes.push(tr('They asked you to leave. One does not do that at an invitation.'));
    if (made && o.mode !== 'chase') this.settleStyle(o, out, rep);
    this.settleTeam(o, out, rep, won);
    this.settleScores(o, out, rep, won);
    this.saw(o.ally ? [o.ally, ...o.rivals] : o.rivals, out, 1);
    if (o.kind === 'pro') {
      if (won) {
        s.proBeaten = true;
        s.rewinds = Math.min(B.MAX_REWINDS, s.rewinds + 2);
        rep.title = tr('{name} is beaten', { name: s.region.pro.name });
        rep.notes.push(this.r >= B.LAST_REGION ? tr('There is nobody left above you.') : tr('Word travels. The next region is open to you.'));
        this.note('Beat {name}. {place} is yours.', { name: s.region.pro.name, place: s.region.name });
        if (this.r === B.LAST_REGION) s.over = { won: true, text: 'Legend of the touge, in {n} days.', vars: { n: s.day } };
      } else {
        s.proAgain = s.day + B.PRO_COOLDOWN;
        rep.notes.push(tr('{name} will give you another go in {days}.', { name: s.region.pro.name, days: days(B.PRO_COOLDOWN) }));
      }
    }
    if (won && o.kind !== 'pro') this.note(o.mode === 'drift' ? 'Won the drift contest on {place}.' : o.mode === 'rally' ? 'Won the rally stage on {place}.' : o.mode ? 'Won the regularity rally on {place}.' : o.kind === 'meet' ? 'Won the meet on {place}.' : 'Won {money} on {place}.', { place: s.region.passes[o.pass].name, money: `$${prize}` });
    this.record(o, out, rep);
  }

  /** Who has something against you now, and who has let it go. */
  private settleScores(o: Offer, out: Outcome, rep: Report, won: boolean) {
    const into = out.player!.tally?.into;
    if (!into) return;
    o.rivals.forEach((id, i) => {
      const k = i + (o.ally ? 2 : 1), x = this.racer(id), hits = into[k] ?? 0, had = this.grudge(x), theirs = !out.finished[k];
      if (x.pro) return;
      this.befriend(x, hits, !had && !hits && out.finished[0] && !theirs ? B.BOND.clean : 0, rep);
      if (hits >= 2 || (hits && theirs)) {
        this.setGrudge(x, had + (theirs ? 2 : 1));
        rep.notes.push(tr(theirs ? 'You put {name} out of the race. That will not be forgotten.' : this.grudge(x) >= B.MAX_GRUDGE ? '{name} is out to get you.' : '{name} will remember that.', { name: x.name }));
      } else if (!hits && had && (o.kind === 'grudge' ? won : true)) {
        this.setGrudge(x, o.kind === 'grudge' ? 0 : had - 1);
        if (o.kind === 'grudge') { rep.notes.push(tr('{name} shakes your hand. It is settled.', { name: x.name })); this.note('Settled things with {name}.', { name: x.name }); }
      }
    });
  }

  /** Good company makes friends. Contact unmakes them. */
  private befriend(x: Racer, hits: number, by: number, rep: Report) {
    const step = hits ? this.warm(x, hits > 1 ? -B.BOND.max : -1) : by ? this.warm(x, by) : 0;
    if (!step) return;
    if (step < 0) rep.notes.push(tr('{name} thought better of you than that.', { name: x.name }));
    else if (this.bond(x) === B.BOND.ally) { rep.notes.push(tr('{name} likes how you drive. They would race on your side.', { name: x.name })); this.note('Made a friend: {name}.', { name: x.name }); }
    else if (this.bond(x) === B.BOND.close) rep.notes.push(tr('{name} is a proper friend now, and will ring you about the police.', { name: x.name }));
  }
  private settleTeam(o: Offer, out: Outcome, rep: Report, won: boolean) {
    if (!o.ally) return;
    const x = this.racer(o.ally), hits = out.player!.tally?.into[1] ?? 0;
    this.befriend(x, hits, won ? B.BOND.teamWin : B.BOND.team, rep);
    if (hits > 1 && !out.finished[1]) this.setGrudge(x, 2);
    if (won) this.note('Won two against two with {name}.', { name: x.name });
  }

  /** Everything the police took notice of. */
  private settleLaw(a: Exclude<Activity, { kind: 'watch' }>, out: Outcome, rep: Report) {
    const { s } = this, t = out.player!.tally, { pass } = venueOf(a), closed = a.kind === 'race' && (a.offer.mode === 'rally' || a.offer.mode === 'regularity');
    const busted = out.player!.dq === 'Pulled over by the police', before = this.heat(pass);
    if (t?.escaped) { const n = B.ESCAPE_REP(this.r); s.rep += n; rep.lines.push([tr('Lost the police'), tr('{n} reputation', { n: signed(n) })]); }
    if (a.kind !== 'safety' && !closed) this.stoke(pass, (a.kind === 'race' ? B.HEAT.race + B.HEAT.rival * (a.offer.rivals.length - 1) : a.kind === 'practice' ? B.HEAT.practice : 0) + (t ? t.tickets * B.HEAT.ticket + t.smashes * B.HEAT.smash : 0));
    if (busted) {
      const fine = Math.min(s.money, B.FINE(this.r) * B.BUSTED.fine), c = this.car!;
      s.money -= fine;
      rep.lines.push([tr('Fine for street racing'), cash(-fine)]);
      // They have made their point. The road goes quiet for a while.
      s.heat[s.region.passes[pass].seed] = 0;
      if (!c.job) c.job = { label: 'Held by the police', days: B.BUSTED.days + 1, done: { kind: 'release' } };
      rep.notes.push(tr('They are keeping the {car} for {days}.', { car: specOf(c).name, days: days(B.BUSTED.days) }));
      this.note('Pulled over on {place}.', { place: s.region.passes[pass].name });
    } else if (this.heat(pass) > before) rep.notes.push(tr(this.heat(pass) > 1 ? 'The police will be waiting on {place} now. Leave it alone for a few days.' : 'The police have started asking about {place}.', { place: s.region.passes[pass].name }));
  }

  /** People talk about how you drove, not only where you came. */
  private settleStyle(o: Offer, out: Outcome, rep: Report) {
    const { s } = this, { tally: t, drift = 0, topSpeed = 0 } = out.player!, bonus = B.STYLE_REP(this.r), { length } = s.region.passes[o.pass];
    if (!t) return;
    const before = this.fame()?.name;
    for (const k of ['clean', 'dirty', 'drift', 'fast'] as const) s.style[k] *= B.NAME_FADE;
    const give = (n: number, why: string) => { s.rep = Math.max(0, s.rep + n); rep.lines.push([why, tr('{n} reputation', { n: signed(n) })]); };
    if (t.bumps + t.smashes + t.scares === 0 && t.scrapes < 1) { s.style.clean++; give(bonus, tr('Clean run')); }
    if (t.bumps >= 3) { s.style.dirty++; give(-bonus, tr('Dirty driving')); }
    if (drift / (length / 1000) > B.SIDEWAYS) { s.style.drift++; give(bonus, tr('Sideways show')); }
    const c = this.car!, par = estimateTime(this.line(o), this.surface(o), TYRES[c.fitted], specOf(c), { name: '', skill: 0.8, aggression: 0.3 });
    if (out.times[0]! < par) { s.style.fast++; give(bonus, tr('Quick for that car, {speed} average', { speed: speedText(this.country, length / out.times[0]!) })); }
    if (topSpeed > 40) give(1, tr('Hit {speed}', { speed: speedText(this.country, topSpeed) }));
    const now = this.fame()?.name;
    if (now && now !== before) { rep.notes.push({ Gentleman: tr('People have started calling you a Gentleman.'), Menace: tr('People have started calling you a Menace.'), Drifter: tr('People have started calling you a Drifter.'), Rocket: tr('People have started calling you a Rocket.') }[now]); this.note('Known as {what} around {place}.', { what: `@${now}`, place: s.region.name }); }
  }

  /** Trouble with everyone else on the road. */
  private settleRoad(out: Outcome, rep: Report) {
    const { s } = this, t = out.player!.tally;
    if (!t) return;
    const bill = (n: number, each: number, what: string) => { if (n) { const c = Math.min(s.money, n * each); s.money -= c; rep.lines.push([what, cash(-c)]); } };
    bill(t.tickets, B.FINE(this.r), t.tickets > 1 ? tr('Speeding fines') : tr('Speeding fine'));
    bill(t.smashes, B.BUMPER(this.r), tr('Damage you caused'));
    if (t.scares) { const n = t.scares * 3; s.rep = Math.max(0, s.rep - n); rep.lines.push([tr('Too close to people or animals'), tr('{n} reputation', { n: -n })]); }
  }

  /** Drift points: the crowd tips, and enough of them earn a rewind. */
  private settleShow(out: Outcome, rep: Report) {
    const { s } = this, d = Math.round(out.player!.drift ?? 0);
    if (d < 100) return;
    const tips = s.pending!.kind === 'race' ? Math.round((d * B.DRIFT_TIP(this.r) * (1 + B.DRIFTER.tips * this.known('Drifter'))) / 5) * 5 : 0;
    s.money += tips;
    rep.lines.push([tr('Drift points'), num(d)]);
    if (tips) rep.lines.push([tr('Tips from the crowd'), cash(tips)]);
    s.drift += d;
    while (s.drift >= B.DRIFT_PER_REWIND) {
      s.drift -= B.DRIFT_PER_REWIND;
      if (s.rewinds < B.MAX_REWINDS) { s.rewinds++; rep.notes.push(tr('That drifting earned you a rewind.')); }
    }
  }

  private settleSpotter(v: Venue, out: Outcome, rep: Report) {
    const { s } = this, all = this.sites(v), found = out.found ?? [];
    s.spot = { day: s.day, pass: v.pass, direction: v.direction, found };
    rep.title = out.player!.wrecked ? tr('The spotter run went badly') : out.late ? tr('You ran out of evening') : tr('Road checked');
    rep.tone = out.player!.wrecked ? 'bad' : found.length ? 'good' : 'flat';
    const names = all.filter((x) => found.includes(x.id)).sort((a, b) => a.at - b.at);
    for (const x of names) rep.lines.push([tr(siteName(x.kind, this.country)), x.kind === 'traffic' || x.kind === 'oncoming' ? tr('about tonight') : tr('{n}% of the way', { n: Math.round(x.at * 100) })]);
    if (!names.length) rep.notes.push(tr('You saw nothing worth marking.'));
    rep.notes.push(out.late ? tr('You never saw the last stretch.') : tr('Marked for tonight. If you went quickly, there may be more you missed.'));
  }

  private settleSafety(o: SafetyRun, out: Outcome, rep: Report) {
    const { s } = this, t = out.player!.tally, p = out.paper ?? { points: 0, most: 1 };
    const lost = t ? t.smashes * 30 + t.scares * 20 + t.tickets * 15 : 0, points = Math.max(0, p.points - lost), share = out.finished[0] ? points / p.most : 0;
    const k = B.MEDALS.findIndex((m) => share >= m.share), medal = B.MEDALS[k];
    rep.title = medal ? { Gold: tr('Gold for road safety'), Silver: tr('Silver for road safety'), Bronze: tr('Bronze for road safety') }[medal.name] : out.finished[0] ? tr('No medal') : tr('Did not finish');
    rep.tone = k === 0 ? 'good' : medal ? 'flat' : 'bad';
    rep.lines.push([tr('Points'), tr('{n} of {all}', { n: points, all: p.most })]);
    if (lost) rep.lines.push([tr('Lost for incidents'), `-${lost}`]);
    if (!medal) return;
    s.money += o.pay[k]; s.rep += o.rep[k];
    rep.lines.push([tr('Prize'), cash(o.pay[k])], [tr('Reputation'), signed(o.rep[k])]);
    if (k === 0) { s.style.clean++; if (s.rewinds < B.MAX_REWINDS) { s.rewinds++; rep.notes.push(tr('A calm head like that is worth a rewind.')); } this.note('Gold at a safety touge. Your mother would be proud.'); }
  }

  private settlePractice(v: Venue, out: Outcome, rep: Report) {
    rep.title = out.finished[0] ? tr('Practice done') : out.player!.wrecked ? tr('Practice went badly') : tr('Practice cut short');
    rep.tone = out.player!.wrecked ? 'bad' : 'flat';
    this.record(v, out, rep);
  }

  private record(v: Venue, out: Outcome, rep: Report) {
    const t = out.times[0];
    if (t === null) return;
    const key = recordKey(this.s.region.passes[v.pass].seed, v.direction), old = this.s.records[key];
    rep.lines.push([tr('Time'), clock(t)]);
    if (old === undefined || t < old) { this.s.records[key] = t; if (old !== undefined) rep.notes.push(tr('New best on this pass, by {n} s.', { n: num(old - t, 1) })); }
  }

  private settleCar(out: Outcome, rep: Report) {
    const { s } = this, c = this.car!, p = out.player!;
    const spec = specOf(c), before = damageOf(c);
    const hurt = injuryFrom(p.hit, spec.cage);
    if (hurt) {
      s.injury = combine(s.injury, hurt);
      rep.lines.push([tr('Injury'), `${tr(hurt.name)}${tr(', ')}${days(s.injury!.days)}`]);
    }
    if (p.writtenOff) {
      const scrap = Math.round((spec.price * 0.04) / 10) * 10;
      s.money += scrap;
      s.cars = s.cars.filter((x) => x !== c);
      s.active = s.cars[0]?.uid ?? 0;
      s.stats.wrecks++;
      rep.lines.push([tr('Car'), tr('Written off')], [tr('Scrap'), cash(scrap)]);
      this.note('Wrote off the {car}.', { car: spec.name });
      return;
    }
    c.damage = { ...p.damage };
    c.lamps = [...p.lamps];
    c.tyres[c.fitted] = p.wear;
    if (damageOf(c) > before + 0.01) rep.lines.push([tr('Repair estimate'), cash(-repairCost(c))]);
    if (p.wrecked) rep.notes.push(damageOf(c) > 0.4 ? tr('It took a winch to get the car back up, but it can be saved.') : tr('They towed the car back up. It looks worse than it is.'));
    if (p.wear > 0.7) rep.notes.push(tr('Those tyres are nearly done.'));
  }

  private settleWatch(a: Extract<Activity, { kind: 'watch' }>, out: Outcome, rep: Report) {
    const { s } = this, winner = out.finished[out.order[0]] ? out.order[0] : -1;
    rep.title = winner < 0 ? tr('Nobody finished') : tr('{name} wins', { name: this.racer(a.match.racers[winner]).name });
    this.saw(a.match.racers, out, 0);
    if (a.bet) {
      const won = a.bet.on === winner, pays = won ? Math.round(a.bet.amount * a.match.odds[a.bet.on]) : winner < 0 ? a.bet.amount : 0;
      s.money += pays;
      s.stats.bets += pays - a.bet.amount;
      rep.tone = won ? 'good' : winner < 0 ? 'flat' : 'bad';
      rep.lines.push([tr('Bet'), cash(-a.bet.amount)], [winner < 0 ? tr('Bet returned') : tr('Payout'), pays ? cash(pays) : '$0']);
      if (won && pays > B.STAKE(this.r) * 2) this.note('Took the bookmaker for {money}.', { money: `$${pays}` });
    }
    rep.notes.push(tr('You know these drivers a little better now.'));
  }

  /** You learn about people by watching them, and they get on with their own lives. */
  private saw(ids: string[], out: Outcome, offset: number) {
    ids.forEach((id, i) => {
      const x = this.racer(id);
      x.seen++; x.starts++;
      if (out.order[0] === i + offset && out.finished[i + offset]) x.wins++;
      if (!out.finished[i + offset] && !x.pro) x.outUntil = this.s.day + 3;
      // The street's opinion drifts toward the truth.
      x.reputed += (x.skill - x.reputed) * 0.15;
    });
  }

  // --- Days --------------------------------------------------------------------------

  /** A quiet day: heals faster than racing would let you. */
  rest() {
    if (this.s.injury) this.s.injury.days--;
    this.nextDay();
  }

  private nextDay(free = false) {
    const { s } = this;
    s.day++;
    if (!free) s.money = Math.max(0, s.money - B.LIVING(this.r));
    if (s.injury && --s.injury.days <= 0) { s.injury = null; }
    for (const k of Object.keys(s.heat)) if ((s.heat[k] -= B.HEAT.cools) <= 0) delete s.heat[k];
    this.others();
    for (const c of s.cars) if (c.job && --c.job.days <= 0) {
      const { done, label } = c.job;
      if (done.kind === 'release') { c.job = null; this.note('Got the {car} back from the police.', { car: specOf(c).name }); continue; }
      if (done.kind === 'repair') { c.damage = { front: 0, rear: 0, left: 0, right: 0 }; c.lamps = [1, 1]; } else c.upgrades[done.id] = done.level;
      c.job = null;
      this.note('{work} finished on the {car}.', { work: `@${label}`, car: specOf(c).name });
    }
    if (s.day >= s.lotUntil) this.restock();
    if (!free) this.checkOver();
  }
  /** Everybody else's day: they race, save up, buy things, and get hurt. */
  private others() {
    const { s } = this, rng = new Rng(`${s.run}:life:${s.day}:${this.r}`), R = Math.min(this.r, B.LAST_REGION), about = s.region.racers.filter((x) => x.outUntil <= s.day);
    s.news = s.news.filter((n) => s.day - n.day < B.NEWS_DAYS);
    const tell = (text: string, vars: Words) => { s.news.unshift({ day: s.day, text, vars }); s.news.length = Math.min(s.news.length, 8); };
    for (let i = 0; i < B.LIFE.races && about.length > 1; i++) {
      const [a, b] = shuffle(rng, about), first = rng.chance(0.5 + (a.skill - b.skill) * 1.2) ? a : b, other = first === a ? b : a;
      for (const x of [a, b]) { x.starts++; x.skill = Math.min(x.skill + B.LIFE.learn * (1 - x.skill), Math.max(x.skill, 0.5 + 0.11 * R)); }
      first.wins++;
      first.savings = (first.savings ?? 0) + B.LIFE.savings(this.r) * rng.range(0.6, 1.4);
      other.savings = (other.savings ?? 0) + B.LIFE.savings(this.r) * 0.25;
      if (!rng.chance(B.LIFE.crash)) continue;
      other.outUntil = s.day + rng.int(3, 8);
      const spec = specOf(other), cheaper = CARS.filter((x) => x.price < spec.price && x.price >= BAND[R][0]);
      if (rng.chance(0.4) && cheaper.length) {
        const next = rng.pick(cheaper.sort((x, y) => y.price - x.price).slice(0, 4));
        other.carId = next.id; other.upgrades = {}; other.savings = 0;
        tell('{name} wrote off the {car}, and will be back in a {next}.', { name: other.name, car: spec.name, next: next.name });
      } else tell('{name} went off the road and is out for {n} days.', { name: other.name, n: other.outUntil - s.day });
    }
    // Somebody has been saving. Not everybody, or the region would run away from you.
    const x = about.filter((y) => (y.changes ?? 0) < B.LIFE.changes).sort((a, b) => (b.savings ?? 0) - (a.savings ?? 0))[0];
    if (!x || !rng.chance(B.LIFE.buys)) return;
    const have = specOf(x), purse = (x.savings ?? 0) + have.price * 0.6, better = CARS.filter((c) => c.price > have.price * 1.15 && c.price <= Math.min(purse, BAND[R][1]) && CLASSES.indexOf(carClass(c)) <= CLASSES.indexOf(carClass(have)) + 1).sort((a, b) => b.price - a.price)[0];
    if (better) {
      x.savings = 0; x.changes = (x.changes ?? 0) + 1; x.carId = better.id; x.upgrades = {};
      tell('{name} has sold the {car} and bought a {next}.', { name: x.name, car: have.name, next: better.name });
      return;
    }
    const u = UPGRADES.filter((y) => ['engine', 'suspension', 'brakes', 'weight', 'diff'].includes(y.id) && (x.upgrades[y.id] ?? 0) < Math.min(y.levels.length, 1 + Math.ceil(R / 2)) && (!y.allowed || y.allowed(have))), pick = u.length ? rng.pick(u) : null;
    if (!pick) return;
    const level = (x.upgrades[pick.id] ?? 0) + 1, cost = upgradeCost(x.carId, pick, level);
    if ((x.savings ?? 0) < cost) return;
    x.savings! -= cost; x.changes = (x.changes ?? 0) + 1; x.upgrades = { ...x.upgrades, [pick.id]: level };
    tell('{name} has been working on the {car}: {what}.', { name: x.name, car: have.name, what: `@${pick.name}` });
  }

  private restock() {
    const { s } = this;
    s.lot = stockLot(new Rng(`${s.run}:lot:${s.day}`), this.r, () => s.nextUid++);
    s.lotUntil = s.day + 3;
  }
  private checkOver() {
    const { s } = this;
    if (s.over || s.cars.length) return;
    if (Math.min(...s.lot.map((l) => l.price)) > s.money) {
      s.over = { won: false, text: 'No car, and {money} won’t buy one. You take the bus home.', vars: { money: `$${s.money}` } };
    }
  }

  // --- Money -------------------------------------------------------------------------

  private pay(cost: number) {
    if (cost > this.s.money) throw new Error(tr('Not enough money'));
    this.s.money -= cost;
  }
  repair(c: OwnedCar) {
    if (c.job || !needsRepair(c)) throw new Error(tr('Nothing to repair'));
    this.pay(repairCost(c));
    c.job = { label: 'Repairs', days: repairDays(c), done: { kind: 'repair' } };
  }
  upgrade(c: OwnedCar, id: UpgradeId) {
    const u = upgradeById(id), level = (c.upgrades[id] ?? 0) + 1;
    if (c.job) throw new Error(tr('Already in the workshop'));
    if (level > u.levels.length || (u.allowed && !u.allowed(specOf(c)))) throw new Error(tr('Not available'));
    this.pay(upgradeCost(c.carId, u, level));
    c.job = { label: `${u.name} work`, days: u.days[level - 1], done: { kind: 'upgrade', id, level } };
  }
  /** Adjust something. Costs nothing but the thinking. */
  tune(c: OwnedCar, id: TuneId, k: number) {
    if (c.job) throw new Error(tr('It is in pieces'));
    const a = TUNING.find((x) => x.id === id)!;
    if (!canTune(c, a)) throw new Error(tr('Not available'));
    const next = { ...c.tune, [id]: Math.max(-TUNE_STEPS, Math.min(TUNE_STEPS, k)) };
    if (!next[id]) delete next[id];
    if (Object.keys(next).length) c.tune = next; else delete c.tune;
  }
  buyTyres(c: OwnedCar, t: TyreId) { this.pay(tyreCost(c.carId, t)); c.tyres[t] = 0; c.fitted = t; }
  fit(c: OwnedCar, t: TyreId) { if (c.tyres[t] === undefined) throw new Error(tr('You don’t own those')); c.fitted = t; }
  buySlot() { this.pay(B.SLOT_COST[this.s.slots - 1]); this.s.slots++; }
  private park(car: OwnedCar, price: number) {
    if (this.s.cars.length >= this.s.slots) throw new Error(tr('No space in the garage'));
    this.pay(price);
    this.s.cars.push(car);
    if (this.s.cars.length === 1) this.s.active = car.uid;
  }
  buyUsed(i: number) { const l = this.s.lot[i]; this.park(l.car, l.price); this.s.lot.splice(i, 1); this.note('Bought a used {car}.', { car: specOf(l.car).name }); }
  buyNew(carId: string) {
    const spec = dealerStock(this.r).find((c) => c.id === carId);
    if (!spec) throw new Error(tr('Not sold here'));
    this.park(newCar(this.s.nextUid++, carId), spec.price);
    this.note('Drove a {car} off the forecourt.', { car: spec.name });
  }
  sell(c: OwnedCar) {
    if (c.job) throw new Error(tr('It is in pieces'));
    this.s.money += valueOf(c);
    this.s.cars = this.s.cars.filter((x) => x !== c);
    if (this.s.active === c.uid) this.s.active = this.s.cars[0]?.uid ?? 0;
    this.checkOver();
  }

  /** On to somewhere harder. The car, the money and the name come with you. */
  moveOn() {
    const { s } = this;
    if (!s.proBeaten || s.over) throw new Error('Not yet');
    const enemy = s.region.racers.filter((x) => this.grudge(x) >= 2).sort((a, b) => this.grudge(b) - this.grudge(a))[0], g = enemy ? this.grudge(enemy) : 0;
    const friend = s.region.racers.filter((x) => x !== enemy && this.bond(x) >= B.BOND.close).sort((a, b) => (b.bond ?? 0) - (a.bond ?? 0))[0];
    // Packing up, driving there, finding a garage: the season turns while you are at it.
    for (const until = nextSeason(s.day); s.day < until;) this.nextDay(true);
    s.region = makeRegion(s.run, this.r + 1, s.region.country);
    if (enemy) {
      // They have been practising, and they have bought something quicker.
      const like = s.region.racers[s.region.racers.length - 3];
      s.region.racers[0] = { ...enemy, id: `${this.r}-foe${s.day}`, carId: like.carId, upgrades: like.upgrades, skill: Math.max(enemy.skill, like.skill), outUntil: 0, followed: true, grudge: g, cooled: s.day };
      this.note('{name} has followed you here.', { name: enemy.name });
    }
    if (friend) {
      const like = s.region.racers[5];
      s.region.racers[1] = { ...friend, id: `${this.r}-friend${s.day}`, carId: like.carId, upgrades: like.upgrades, skill: Math.max(friend.skill, like.skill), outUntil: 0, followed: true, grudge: 0, savings: 0, changes: 0 };
      this.note('{name} came along for the ride.', { name: friend.name });
    }
    s.heat = {}; s.news = [];
    s.proBeaten = false; s.proAgain = 0;
    const backing = B.SPONSOR(this.r);
    s.money += backing;
    this.note('{name} is the one to beat here. A sponsor put up {money}.', { name: s.region.pro.name, money: `$${num(backing)}` });
    this.note('Moved to {place}, in time for {season}.', { place: s.region.name, season: `@${quarterOn(s.day, s.region.country).name}` });
    this.restock();
  }

  // --- Geometry, cached because it takes a moment to work out -------------------------

  private lines = new Map<string, RacingLine>();
  line(v: Venue): RacingLine {
    const p = this.s.region.passes[v.pass], key = `${p.seed}${v.direction}`;
    let l = this.lines.get(key);
    if (!l) this.lines.set(key, (l = new RacingLine(new Track({ seed: p.seed, length: p.length, direction: v.direction, road: p.road ?? 'tarmac', coast: p.coast }))));
    return l;
  }
  private surface(v: Venue) { return new RoadSurface(this.conditions(v.time), this.s.region.passes[v.pass].seed, this.line(v).track); }
  conditions(time: Venue['time'], day = this.s.day) { return conditionsOn(this.s.run, day, time, this.s.region.country); }
  /** What everyone else will be on for a pass tonight. */
  localTyre(v: Pick<Venue, 'pass'>): TyreId { return sensibleTyre(this.conditions('night').weather, this.s.region.passes[v.pass].road); }
}

export const venueOf = (a: Activity): Venue => (a.kind === 'race' ? a.offer : a.kind === 'watch' ? a.match : a.kind === 'safety' ? a.run : a.venue);
export const recordKey = (seed: string, direction: string) => `${seed}:${direction}`;
export const days = (n: number) => tr(n === 1 ? '{n} day' : '{n} days', { n });
export const cash = (n: number) => `${n < 0 ? '-' : '+'}$${num(Math.abs(n))}`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
export const ordinal = (n: number) => tr(n === 1 ? '{n}st' : n === 2 ? '{n}nd' : n === 3 ? '{n}rd' : '{n}th', { n });
