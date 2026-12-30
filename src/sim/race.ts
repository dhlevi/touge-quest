import { carById, type CarSpec } from './cars';
import { RoadSurface, TYRES, type Conditions, type TyreId } from './conditions';
import { AiDriver, estimateTime, RacingLine, type DriverProfile } from './driver';
import { CROWD_BONUS, placeCrowd, type Stand } from './crowd';
import { ANIMAL_NAME, countryOf, speedText, type Country, type RoadKind } from './country';
import { fogOn, type FogBank } from './fog';
import { contact, clarity, LiveRoad, LOOK_TIME, sightRange, TRAP_SPEED, type SiteConfig, type Solid } from './hazards';
import { clamp } from './math';
import { Rng } from './rng';
import type { Paint } from './paint';
import { Track, type Direction } from './track';
import { neutral, Vehicle, type Controls, type Damage } from './vehicle';

/** Fixed simulation step. Never pass a variable frame time into the sim. */
export const SIM_DT = 1 / 120;
const COUNTDOWN = 3;
/** Seconds added for being put back on the road. */
export const RECOVERY_PENALTY = 5;

/**
 * What wins. race: first across the line. drift: most points, and you have to finish.
 * rally: everyone drives the pass alone, fastest time. regularity: alone, closest to a target average speed.
 * timed: one after another on the same road, fastest time. chase: cat and mouse, one tries to lose the other.
 * battle: two cars drifting nose to tail, most points.
 */
export type RaceMode = 'race' | 'drift' | 'rally' | 'regularity' | 'timed' | 'chase' | 'battle';
/** Timed touge: seconds between one car setting off and the next. */
export const INTERVAL = 5;
/** Cat and mouse, metres: a gap this big and the mouse has got away; this small at the finish and the cat has it. */
export const AWAY = 100, CAUGHT = 30;
/** Points for finishing places when racing in teams. */
export const TEAM_POINTS = [5, 3, 2, 1];
/** Metres at which the police give up. */
const POLICE_LOSE = 150;
/** Seconds of driving the wrong way before you are thrown out. */
export const WRONG_WAY_LIMIT = 4;

export interface EntryConfig {
  carId: string;
  tyre: TyreId;
  /** Omit for a human. */
  driver?: DriverProfile;
  /** A modified car. Defaults to the showroom one. */
  spec?: CarSpec;
  /** What the car and driver bring with them from last time. */
  condition?: { damage: Damage; lamps: [number, number]; wear: number; handicap: number };
  paint?: Paint;
  /** Starting position, 0 at the front. Defaults to the order of entry. */
  slot?: number;
  /** Side, when racing in teams. */
  team?: number;
}
export interface RaceConfig {
  seed: string;
  length: number;
  direction: Direction;
  /** What the pass is surfaced with. Left out: perfectly smooth tarmac. */
  road?: RoadKind;
  /** Runs along a shore. */
  coast?: boolean;
  conditions: Conditions;
  entries: EntryConfig[];
  /** What else is on the road tonight. */
  sites?: SiteConfig[];
  /** Sites the player already knows about, from a spotter run. */
  known?: number[];
  /** Seconds before the evening runs out. */
  limit?: number;
  /** How big a draw tonight is, 0..1. */
  crowd?: number;
  mode?: RaceMode;
  /** Cat and mouse and drift battles: which entry goes first. */
  lead?: number;
  /** Average speed to hold, m/s, in a safety touge or a regularity rally. */
  target?: number;
}

/** How somebody drove, for reputation. */
export interface Tally {
  /** Times you drove into another racer, hitting the scenery, and hitting things on the road. */
  bumps: number; scrapes: number; smashes: number;
  /** People who had to jump, and speed traps tripped. */
  scares: number; tickets: number;
  /** Who you drove into, by entry index, and how often. */
  into: Record<number, number>;
  /** Police cars left behind. */
  escaped?: number;
}
/** Something worth telling the player about. */
export interface Notice { time: number; /** English, with {gaps} to fill from `vars`. Translated where it is shown: see text.ts. */ text: string; tone: 'good' | 'bad' | 'flat'; vars?: Record<string, string | number> }

/** Safety touge scoring, one stretch of road at a time. */
export interface Paper { sector: number; since: number; points: number; most: number; last: number | null }
export const SECTOR = 100;

export interface Entry {
  tally: Tally;
  car: Vehicle;
  ai: AiDriver | null;
  name: string;
  controls: Controls;
  finishTime: number | null;
  /** Out of the race: over the edge, or too bent to continue. */
  out: boolean;
  driftScore: number;
  /** Points in the slide currently being held; banked on a clean exit, lost on contact. */
  driftChain: number;
  driftHold: number;
  topSpeed: number;
  penalty: number;
  /** Furthest point reached, and how long since it last improved. */
  best: number;
  stalled: number;
  /** Seconds spent going the wrong way, and why they were thrown out, if they were. */
  wrong: number;
  dq: string | null;
  /** Time at each check: splits in a rally, secret checks in a regularity. */
  checks: number[];
  /** When they set off, on the race clock. 0 unless cars go one at a time. */
  startsAt: number;
  team?: number;
  paint?: Paint;
}

export type Phase = 'countdown' | 'racing' | 'over';

/**
 * A whole race with no rendering. The game steps it in real time; the betting
 * and scouting systems can step it as fast as the CPU allows.
 */
export class Race {
  readonly track: Track;
  readonly surface: RoadSurface;
  readonly line: RacingLine;
  readonly entries: Entry[];
  readonly road: LiveRoad;
  readonly fog: FogBank | null;
  readonly country: Country;
  /** Corners with people watching. */
  readonly stands: Stand[];
  /** Seconds of clear looking the player has had at each site. */
  looked: Record<number, number> = {};
  notices: Notice[] = [];
  paper: Paper | null = null;
  /** Seconds since the start signal; negative during the countdown. */
  time = -COUNTDOWN;
  phase: Phase = 'countdown';
  /** The evening ran out before the player reached the end. */
  late = false;
  readonly mode: RaceMode;
  /** Nobody else on the road: rivals are running the same stage, but not in your world. */
  readonly solo: boolean;
  /** Where times are taken along the pass, the last being the finish. */
  readonly checkpoints: number[];
  /** Cat and mouse: who won, once it is settled, and how long the cat has been in front. */
  verdict: number | null = null;
  private passed = 0;
  /** How close the police are to pulling the player over, 0..1. */
  bust = 0;
  /** How fast a patrol car can take the road. Only worked out when there is one. */
  private readonly patrolPace: Float64Array | null;

  constructor(readonly config: RaceConfig) {
    this.mode = config.mode ?? 'race';
    this.solo = this.mode === 'rally' || this.mode === 'regularity';
    this.track = new Track(config);
    this.surface = new RoadSurface(config.conditions, config.seed, this.track);
    this.country = countryOf(config.conditions.country);
    this.road = new LiveRoad(this.track, this.surface, config.sites ?? []);
    this.fog = fogOn(this.track, config.conditions);
    this.stands = placeCrowd(this.track, config.crowd ?? 0);
    this.line = new RacingLine(this.track);
    for (const id of config.known ?? []) this.looked[id] = LOOK_TIME;
    const patrol = (config.sites ?? []).find((x) => x.patrol);
    this.patrolPace = patrol ? this.line.speedProfile(this.surface.meanMu(TYRES[config.conditions.weather === 'snow' ? 'winter' : config.conditions.weather === 'ice' ? 'ice' : 'street']) * patrol.patrol!, 0.6) : null;
    const { startS, finishS } = this.track, secret = new Rng(`${config.seed}:checks:${config.target ?? 0}`);
    this.checkpoints = !this.solo && this.mode !== 'timed' ? [] : (this.mode !== 'regularity' ? [0.2, 0.4, 0.6, 0.8] : [0.22, 0.45, 0.7].map((x) => x + secret.range(-0.08, 0.12))).concat(1).map((x) => startS + (finishS - startS) * x);
    if (config.target && !this.solo) this.paper = { sector: 0, since: 0, points: 0, most: Math.floor((this.track.finishS - this.track.startS) / SECTOR) * 10, last: null };
    this.entries = config.entries.map((e, i) => {
      const spec = e.spec ?? carById(e.carId), slot = e.slot ?? i;
      const car = new Vehicle(spec, e.tyre, this.track, this.surface);
      const lanes = this.solo ? 1 : config.entries.length;
      const duel = this.mode === 'chase' || this.mode === 'battle', lateral = lanes === 1 || duel ? 0 : (slot % 2 === 0 ? -1.75 : 1.75);
      car.placeAt(this.track.startS - 3 - (this.solo ? 0 : duel ? (i === this.lead ? 0 : this.mode === 'chase' ? 12 : 9) : Math.floor(slot / 2) * 8), lateral);
      if (e.condition) {
        car.damage = { ...e.condition.damage };
        car.lamps = [...e.condition.lamps];
        car.handicap = e.condition.handicap;
        for (const w of car.wheels) w.wear = e.condition.wear;
      }
      const ai = e.driver ? new AiDriver(e.driver, this.line, this.surface, TYRES[e.tyre], spec, `${config.seed}:${i}`) : null;
      if (ai) { ai.showing = this.showy; if (e.team !== undefined) ai.mates = config.entries.map((x, k) => k !== i && x.team === e.team); }
      return { car, ai, wrong: 0, dq: null, checks: [], startsAt: this.mode === 'timed' ? slot * INTERVAL : 0, team: e.team, paint: e.paint, name: e.driver?.name ?? 'You', controls: neutral(), finishTime: null, out: false, driftScore: 0, driftChain: 0, driftHold: 0, topSpeed: 0, penalty: 0, best: car.proj.s, stalled: 0, tally: { bumps: 0, scrapes: 0, smashes: 0, scares: 0, tickets: 0, into: {} } };
    });
  }

  step() {
    const dt = SIM_DT;
    this.time += dt;
    this.surface.advance(dt);
    if (this.phase === 'countdown' && this.time >= 0) this.phase = 'racing';
    const cars = this.entries.map((e) => e.car), blockers = this.road.sites.length ? this.road.blockers() : [];
    for (const e of this.entries) {
      const wait = this.phase === 'countdown' || this.time < e.startsAt;
      if (e.ai && this.mode === 'regularity') e.ai.cap = this.schedule(e);
      if (e.ai && this.mode === 'battle') e.ai.cap = this.tail(e);
      if (e.ai) Object.assign(e.controls, e.ai.update(dt, e.car, this.solo ? [e.car] : cars, e.finishTime !== null, !wait, blockers));
      if (wait && this.phase !== 'countdown') this.queue(e, dt);
      let c = e.controls;
      if (wait) c = { ...neutral(), throttle: e.controls.throttle, handbrake: true, clutch: 1 };
      else if (e.car.totalDamage >= 1) c = { ...neutral(), brake: e.car.u > 1 ? 0.4 : 0, handbrake: e.car.u <= 1, clutch: 1 };
      else if ((e.finishTime !== null || e.dq) && !e.ai) c = { ...e.controls, throttle: 0, brake: e.car.u > 1 ? 0.6 : 0, handbrake: e.car.u <= 1, clutch: 1 };
      e.car.step(dt, c);
      if (wait && !e.car.tumble) { e.car.vx = e.car.vz = e.car.yawRate = 0; }
    }
    if (!this.solo) for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
      // Cars that have finished are pulling over: nobody should be wrecked by a parked winner.
      if (this.entries[i].finishTime === null && this.entries[j].finishTime === null) {
        const culprit = collide(this.entries[i], this.entries[j]);
        if (culprit) {
          const [by, of] = culprit === this.entries[i] ? [i, j] : [j, i];
          culprit.tally.bumps++;
          culprit.tally.into[of] = (culprit.tally.into[of] ?? 0) + 1;
          if (by === 0 && !culprit.ai && culprit.tally.into[of] === 2 && this.entries[of].ai) this.say('{name} won’t forget that', 'bad', { name: this.entries[of].name });
        }
      }
    }
    if (this.phase === 'countdown') return;
    if (this.road.sites.length) this.live(dt);
    if (!this.entries[0].ai) this.watchRoad(dt);
    if (this.paper) this.mark(this.paper);
    for (const e of this.entries) if (this.time >= e.startsAt) this.score(e, dt);
    if (this.mode === 'chase') this.judge(dt);
    if (this.config.limit && this.time > this.config.limit && !this.entries[0].ai && this.entries[0].finishTime === null && !this.entries[0].out) {
      this.entries[0].out = true;
      this.late = true;
    }
    if (this.entries.every((e) => e.finishTime !== null || (e.out && (!e.car.tumble || e.car.tumble.atRest)))) this.phase = 'over';
  }

  /** Entry that goes first in a two-car contest. */
  get lead() { return this.config.lead ?? 0; }
  /** Won on drift points. */
  get showy() { return this.mode === 'drift' || this.mode === 'battle'; }
  /** Time on someone's own clock. */
  clock(e: Entry) { return this.time - e.startsAt; }

  /** Timed touge: roll up to the line as the cars in front leave. */
  private queue(e: Entry, dt: number) {
    const { car } = e, line = this.track.startS - 3;
    if (car.proj.s < line - 0.05 && this.time > e.startsAt - 2 * INTERVAL + 1.2) car.placeAt(Math.min(line, car.proj.s + 3 * dt), car.proj.d);
  }

  /** Drift battle: the one behind stays behind, close enough to count. */
  private tail(e: Entry): number {
    const front = this.entries[this.lead];
    if (e === front || front.finishTime !== null || front.out) return Infinity;
    const gap = front.car.proj.s - e.car.proj.s;
    return gap < 8 ? Math.max(4, front.car.speed * 0.88) : gap < 15 ? front.car.speed + 1 : Infinity;
  }
  /** Drift battle: what a slide is worth, by where you are when you do it. */
  worth(e: Entry): number {
    if (this.mode !== 'battle') return 1;
    const front = this.entries[this.lead];
    if (e === front) return 1.1;
    if (front.finishTime !== null || front.out) return 1;
    const gap = front.car.proj.s - e.car.proj.s;
    // In front is not where a chaser belongs.
    return gap < -2 ? 0 : gap < 25 ? 1.7 - 0.7 * clamp((gap - 7) / 18, 0, 1) : gap < 50 ? 1 : 0.6;
  }

  /** Cat and mouse: metres from the one in front to the one behind. Negative once the cat is past. */
  get breathing() { return this.entries[this.lead].car.proj.s - this.entries[1 - this.lead].car.proj.s; }
  private judge(dt: number) {
    if (this.verdict !== null) return;
    const mouse = this.entries[this.lead], cat = this.entries[1 - this.lead], gap = this.breathing;
    this.passed = gap < -7 ? this.passed + dt : 0;
    let won: Entry | null = null, why = '';
    if (mouse.out && cat.out) return;
    if (mouse.out) won = cat; else if (cat.out) won = mouse;
    else if (gap > AWAY) { won = mouse; why = 'Got clean away'; }
    else if (this.passed > 1.2) { won = cat; why = 'Overtaken'; }
    else if (mouse.car.proj.s >= this.track.finishS) { won = gap <= CAUGHT ? cat : mouse; why = won === cat ? 'Never shook them off' : 'Held the gap to the line'; }
    if (!won) return;
    this.verdict = this.entries.indexOf(won);
    for (const e of [mouse, cat]) if (!e.out) e.finishTime = this.time;
    if (why) this.say(why, won.ai ? 'bad' : 'good');
  }

  /** Points for each side so far, first the player's. Null when nobody has a side. */
  teams(): { mine: number; theirs: number; won: boolean } | null {
    const side = this.entries[0].team;
    if (side === undefined) return null;
    const order = this.standings().filter((e) => this.phase !== 'over' || e.finishTime !== null), sum = (f: (e: Entry) => boolean) => order.reduce((n, e, i) => n + (f(e) ? TEAM_POINTS[i] ?? 0 : 0), 0);
    const mine = sum((e) => e.team === side), theirs = sum((e) => e.team !== side);
    // Level on points: first home decides.
    return { mine, theirs, won: mine > theirs || (mine === theirs && order[0]?.team === side) };
  }

  /** The patrol car after the player, if there is one. */
  get police() { return this.road.sites.flatMap((x) => x.bodies).find((b) => b.chase) ?? null; }
  private pursue(dt: number) {
    const b = this.police;
    if (!b) { this.bust = Math.max(0, this.bust - dt / 6); return; }
    const e = this.entries[0], { car } = e, gap = car.proj.s - b.s, others = this.entries.filter((x) => x !== e && !x.car.tumble).map((x) => x.car.proj);
    this.road.chase(b, dt, { s: car.proj.s, speed: car.speed }, others, this.line.sample(this.patrolPace!, b.s + 3), this.line.offsetAt(b.s + 6));
    if (e.car.tumble || e.out) { b.chase = false; return; }
    if (gap > POLICE_LOSE || e.finishTime !== null) { this.away(e); return; }
    const near = Math.abs(gap) < 13;
    this.bust = clamp(this.bust + (near ? dt / (car.speed < 7 ? 1.3 : 5) : -dt / 7), 0, 1);
    if (this.bust < 1) return;
    b.chase = false;
    e.out = true; e.dq = 'Pulled over by the police';
    this.say('Pulled over by the police', 'bad');
  }

  /** Got away from the police, by distance or by finishing. */
  private away(e: Entry) {
    const b = this.police;
    if (!b) return;
    b.chase = false;
    e.tally.escaped = (e.tally.escaped ?? 0) + 1;
    this.say('You lost the police', 'good');
  }

  private say(text: string, tone: Notice['tone'], vars?: Notice['vars']) { this.notices.push({ time: this.time, text, tone, ...(vars && { vars }) }); }

  /** Traffic, debris and people. */
  private live(dt: number) {
    const racing = this.entries.filter((e) => !e.car.tumble && e.finishTime === null);
    this.road.step(dt, this.entries.filter((e) => !e.car.tumble).map((e) => asSolid(e.car)));
    if (this.patrolPace) this.pursue(dt);
    for (const site of this.road.sites) for (const b of site.bodies) {
      if (b.gone) continue;
      const person = b.kind === 'cyclist' || b.kind === 'hiker' || b.kind === 'animal';
      for (const e of racing) {
        const v = e.car, dist2 = (v.x - b.x) ** 2 + (v.z - b.z) ** 2, mine = e === this.entries[0] && !e.ai;
        if (person) {
          // They jump clear, every time. It is your name that takes the damage.
          const key = `${this.entries.indexOf(e)}:${site.id}`;
          if (b.dive > 0.15 && dist2 < 160 && !this.scared.has(key)) { this.scared.set(key, 1); e.tally.scares++; if (mine) this.say(b.kind === 'animal' ? '{animal} bolted' : b.kind === 'cyclist' ? 'The cyclist had to jump' : 'The hikers had to jump', 'bad', { animal: `@${ANIMAL_NAME[this.country.animal]}` }); }
          continue;
        }
        if (b.kind === 'police' && !b.loose && dist2 < 26 * 26 && v.speed > TRAP_SPEED) {
          const key = `${this.entries.indexOf(e)}:${site.id}`;
          if (!this.scared.has(key)) { this.scared.set(key, 1); site.alert = true; e.tally.tickets++;
            if (mine && site.config.patrol) { b.chase = true; this.say('The police are after you', 'bad'); }
            else if (mine) this.say('Speed trap: {speed}', 'bad', { speed: speedText(this.country, v.speed) }); }
        }
        if (dist2 > 60) continue;
        const o = asSolid(v), hit = contact(o, b);
        v.x = o.x; v.z = o.z;
        if (!hit) continue;
        const fresh = !b.loose;
        b.loose = b.kind !== 'digger';
        b.chase = false;
        if (b.kind === 'cone' || b.kind === 'board') { v.vx = o.vx; v.vz = o.vz; v.impacts.push({ x: hit.x, y: v.y + 0.3, z: hit.z, speed: Math.min(1.1, hit.speed), bx: 1, by: 0, kind: 'car' }); if (fresh) e.tally.scrapes += 0.25; continue; }
        apply(v, o, hit, hit.dva);
        if (fresh && hit.speed > 1.5) { e.tally.smashes++; if (mine && b.cruise) this.say('You hit somebody’s car', 'bad'); }
      }
    }
  }
  private scared = new Map<string, number>();

  /** Notice things on the road, if going slowly enough to. */
  private watchRoad(dt: number) {
    const e = this.entries[0], { car } = e;
    if (e.out || e.finishTime !== null || !this.road.sites.length) return;
    const lamps = (car.lampOutput(0) + car.lampOutput(1)) / 2, { time } = this.config.conditions, range = Math.min(sightRange(lamps, time), this.fog?.sight(car.y) ?? Infinity);
    this.clear = clarity(car.speed, lamps, time) * (1 - 0.3 * (this.fog?.thick(car.y) ?? 0));
    for (const site of this.road.sites) {
      const gap = site.s - car.proj.s, had = this.looked[site.id] ?? 0;
      if (had >= LOOK_TIME || gap > range || gap < -6 || site.bodies.length > 0 && site.bodies.every((b) => b.gone)) continue;
      this.looked[site.id] = had + dt * this.clear;
    }
  }
  /** How well the player can see right now, 0..1. */
  clear = 1;
  knows(id: number) { return (this.looked[id] ?? 0) >= LOOK_TIME; }

  /** Score each 100 m of a safety touge by how close its average was to the target. */
  private mark(p: Paper) {
    const e = this.entries[0], s = e.car.proj.s - this.track.startS;
    if (e.out || s < (p.sector + 1) * SECTOR) return;
    const v = SECTOR / Math.max(0.1, this.time - p.since), off = Math.abs(v / this.config.target! - 1);
    p.last = off < 0.06 ? 10 : off < 0.13 ? 6 : off < 0.22 ? 2 : 0;
    p.points += p.last;
    p.sector++;
    p.since = this.time;
  }

  /** Put a stranded car back on the centreline, for a price. */
  recover(e: Entry) {
    if (this.phase !== 'racing' || e.out || e.finishTime !== null || e.car.wrecked) return;
    e.car.placeAt(e.car.proj.s, 0);
    e.penalty += RECOVERY_PENALTY;
    e.driftChain = 0;
    e.stalled = 0;
  }

  private score(e: Entry, dt: number) {
    const { car } = e;
    if (car.proj.s > e.best + 1) { e.best = car.proj.s; e.stalled = 0; } else e.stalled += dt;
    if (e.ai && e.stalled > 9) this.recover(e);
    if (car.wrecked) e.out = e.finishTime === null;
    if (e.out || e.finishTime !== null) return;
    if (this.mode !== 'race') this.officials(e, dt);
    if (e.out) return;
    e.topSpeed = Math.max(e.topSpeed, car.speed);
    const angle = Math.abs(car.driftAngle), sp = car.speed;
    if (car.impacts.some((i) => i.speed > 2 && (i.kind === 'wall' || i.kind === 'rail' || i.kind === 'break'))) e.tally.scrapes++;
    if (car.impacts.some((i) => i.speed > 2)) { e.driftChain = 0; e.driftHold = 0; }
    // Only for road not already covered, or you could sit in one hairpin all night doing circles.
    else if (angle > 0.2 && angle < 1.9 && sp > 7 && car.proj.s > e.best - 3) {
      e.driftHold += dt;
      e.driftChain += clamp(angle, 0, 1.1) * sp * dt * (1 + Math.min(e.driftHold, 6) * 0.35) * 6 * (this.watched(car.proj.s) ? CROWD_BONUS : 1) * this.worth(e);
    } else if (e.driftChain > 0) {
      // A short grace period lets you link one corner to the next.
      e.driftHold -= dt * 3;
      if (e.driftHold <= -1.5) { e.driftScore += e.driftChain; e.driftChain = 0; e.driftHold = 0; }
      else if (e.driftHold > 0) e.driftHold = Math.min(e.driftHold, 6);
    }
    if (car.proj.s >= this.track.finishS && this.mode !== 'chase') {
      e.finishTime = this.clock(e) + e.penalty;
      if (e === this.entries[0]) this.away(e);
      e.driftScore += e.driftChain;
      e.driftChain = 0;
    }
  }

  /** Checks, and people going the wrong way. */
  private officials(e: Entry, dt: number) {
    const { car } = e, along = car.vx * Math.cos(car.proj.heading) + car.vz * Math.sin(car.proj.heading), mine = !e.ai;
    if (along < -2 && mine) {
      const before = e.wrong;
      e.wrong += dt;
      if (before < 1 && e.wrong >= 1) this.say('Wrong way. Turn around or you are out', 'bad');
      if (e.wrong > WRONG_WAY_LIMIT) { e.out = true; e.dq = 'Drove the wrong way'; this.say('Disqualified', 'bad'); return; }
    } else if (along > 2) e.wrong = Math.max(0, e.wrong - dt * 0.4);
    const next = this.checkpoints[e.checks.length];
    if (next === undefined || car.proj.s < next) return;
    e.checks.push(this.clock(e) + e.penalty);
    if (!mine || (this.mode !== 'rally' && this.mode !== 'timed') || e.checks.length === this.checkpoints.length) return;
    const k = e.checks.length - 1, there = this.entries.filter((x) => x !== e && x.checks.length > k).map((x) => x.checks[k]), ahead = there.length ? e.checks[k] - Math.min(...there) : 0;
    this.say(ahead > 0 ? 'Split {n}: {gap} s down' : 'Split {n}: fastest so far', ahead > 0 ? 'bad' : 'good', { n: k + 1, gap: ahead.toFixed(1) });
  }

  /** What an average of exactly the target would show on the clock at a point. */
  due(s: number) { return Math.max(0, s - this.track.startS) / this.config.target!; }
  /** Regularity: average seconds early or late at the checks passed so far. */
  off(e: Entry): number {
    if (!e.checks.length) return 0;
    return this.misses(e).reduce((a, t) => a + Math.abs(t), 0) / e.checks.length;
  }
  /** Average speed over the whole timed section, m/s, or null for anyone who didn't finish. */
  average(e: Entry): number | null { return e.finishTime === null ? null : (this.track.finishS - this.track.startS) / e.finishTime; }
  /** Regularity: seconds late (or early, negative) at each check passed. */
  misses(e: Entry): number[] { return e.checks.map((t, i) => t - this.due(this.checkpoints[i])); }
  /** Regularity: how fast a rival thinks they should be going. The good ones have a better clock and correct sooner. */
  private schedule(e: Entry): number {
    const { skill, name } = e.ai!.profile, rng = new Rng(`${name}:${this.config.seed}`), slow = 1 + (rng.chance(0.5) ? 1 : -1) * rng.range(0.012, 0.05) * (1.35 - skill);
    const late = this.time - this.due(e.car.proj.s) * slow;
    return this.config.target! * clamp(1 + late * (0.05 + 0.1 * skill), 0.55, 1.7);
  }

  /** How someone did, in whatever counts here. */
  rating(e: Entry): number {
    switch (this.mode) {
      case 'drift': case 'battle': return -(e.driftScore + e.driftChain);
      case 'chase': return this.verdict === null ? 0 : this.entries[this.verdict] === e ? 0 : 1;
      case 'regularity': return this.off(e);
      default: return e.finishTime ?? 0;
    }
  }

  /** Is there a crowd here? */
  watched(s: number) { return this.stands.some((t) => s > t.s0 && s < t.s1); }

  /** 0..1 along the timed section. */
  progress(e: Entry) {
    return clamp((e.car.proj.s - this.track.startS) / (this.track.finishS - this.track.startS), 0, 1);
  }

  /** Entries in finishing order; retirements last, furthest first. */
  standings(): Entry[] {
    return [...this.entries].sort((a, b) => {
      // Points and accuracy are compared all the way down; the others go by who is in front.
      if (this.showy && !a.out && !b.out) return this.rating(a) - this.rating(b);
      if (a.finishTime !== null && b.finishTime !== null) return this.rating(a) - this.rating(b);
      if (a.finishTime !== null) return -1;
      if (b.finishTime !== null) return 1;
      if (a.out !== b.out) return a.out ? 1 : -1;
      return b.car.proj.s - a.car.proj.s;
    });
  }
}

/** Run a race to the end as fast as possible, e.g. to settle bets on a race nobody watched. */
export function simulate(config: RaceConfig, maxTime = 600): Race {
  const race = new Race(config);
  while (race.phase !== 'over' && race.time < maxTime) race.step();
  return race;
}

const asSolid = (v: Vehicle): Solid => ({ x: v.x, z: v.z, yaw: v.yaw, vx: v.vx, vz: v.vz, yawRate: v.yawRate, length: v.spec.length, width: v.spec.width, mass: v.spec.mass, inertia: v.inertia });

/** Push a vehicle by whatever happened to its stand-in, and hurt it accordingly. */
function apply(v: Vehicle, o: Solid, hit: { x: number; z: number; speed: number }, dv: number) {
  v.x = o.x; v.z = o.z; v.vx = o.vx; v.vz = o.vz; v.yawRate = o.yawRate;
  const rx = hit.x - v.x, rz = hit.z - v.z;
  const lx = rx * Math.cos(v.yaw) + rz * Math.sin(v.yaw), ly = -rx * Math.sin(v.yaw) + rz * Math.cos(v.yaw);
  v.hurt(dv * 0.8, lx, ly);
  v.impacts.push({ x: hit.x, y: v.y + 0.5, z: hit.z, speed: hit.speed, bx: lx, by: ly, kind: 'car' });
}

/** Contact between two racers. Returns whoever drove into the other, if it was a real hit. */
function collide(a: Entry, b: Entry): Entry | null {
  if (a.car.tumble || b.car.tumble) return null;
  if ((a.car.x - b.car.x) ** 2 + (a.car.z - b.car.z) ** 2 > 42) return null;
  const p = asSolid(a.car), q = asSolid(b.car);
  // How hard each was moving toward the other: the one closing the gap is to blame.
  const dx = q.x - p.x, dz = q.z - p.z, blame = p.vx * dx + p.vz * dz + q.vx * dx + q.vz * dz, hit = contact(p, q);
  a.car.x = p.x; a.car.z = p.z; b.car.x = q.x; b.car.z = q.z;
  if (!hit) return null;
  apply(a.car, p, hit, hit.dva);
  apply(b.car, q, hit, hit.dvb);
  return hit.speed > 1.5 ? (blame > 0 ? a : b) : null;
}

/** A regularity average that takes some driving in this car on this road, but not heroics. Rounded for the road book. */
export function regularityTarget(line: RacingLine, surface: RoadSurface, tyre: TyreId, spec: CarSpec, mph = false): number {
  const { track } = line, t = estimateTime(line, surface, TYRES[tyre], spec, { name: '', skill: 0.3, aggression: 0 }), k = (mph ? 2.23694 : 3.6);
  return Math.max(15, Math.round(((track.finishS - track.startS) / t) * 0.93 * k)) / k;
}
