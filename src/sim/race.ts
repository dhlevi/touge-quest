import { carById, type CarSpec } from './cars';
import { RoadSurface, TYRES, type Conditions, type TyreId } from './conditions';
import { AiDriver, RacingLine, type DriverProfile } from './driver';
import { CROWD_BONUS, placeCrowd, type Stand } from './crowd';
import { ANIMAL_NAME, countryOf, speedText, type Country, type RoadKind } from './country';
import { fogOn, type FogBank } from './fog';
import { contact, clarity, LiveRoad, LOOK_TIME, sightRange, TRAP_SPEED, type SiteConfig, type Solid } from './hazards';
import { clamp } from './math';
import { Track, type Direction } from './track';
import { neutral, Vehicle, type Controls, type Damage } from './vehicle';

/** Fixed simulation step. Never pass a variable frame time into the sim. */
export const SIM_DT = 1 / 120;
const COUNTDOWN = 3;
/** Seconds added for being put back on the road. */
export const RECOVERY_PENALTY = 5;

export interface EntryConfig {
  carId: string;
  tyre: TyreId;
  /** Omit for a human. */
  driver?: DriverProfile;
  /** A modified car. Defaults to the showroom one. */
  spec?: CarSpec;
  /** What the car and driver bring with them from last time. */
  condition?: { damage: Damage; lamps: [number, number]; wear: number; handicap: number };
  /** Starting position, 0 at the front. Defaults to the order of entry. */
  slot?: number;
}
export interface RaceConfig {
  seed: string;
  length: number;
  direction: Direction;
  /** What the pass is surfaced with. Left out: perfectly smooth tarmac. */
  road?: RoadKind;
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
  /** Safety touge: average speed to hold, m/s. */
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
}
/** Something worth telling the player about. */
export interface Notice { time: number; text: string; tone: 'good' | 'bad' | 'flat' }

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

  constructor(readonly config: RaceConfig) {
    this.track = new Track(config);
    this.surface = new RoadSurface(config.conditions, config.seed, this.track);
    this.country = countryOf(config.conditions.country);
    this.road = new LiveRoad(this.track, this.surface, config.sites ?? []);
    this.fog = fogOn(this.track, config.conditions);
    this.stands = placeCrowd(this.track, config.crowd ?? 0);
    this.line = new RacingLine(this.track);
    for (const id of config.known ?? []) this.looked[id] = LOOK_TIME;
    if (config.target) this.paper = { sector: 0, since: 0, points: 0, most: Math.floor((this.track.finishS - this.track.startS) / SECTOR) * 10, last: null };
    this.entries = config.entries.map((e, i) => {
      const spec = e.spec ?? carById(e.carId), slot = e.slot ?? i;
      const car = new Vehicle(spec, e.tyre, this.track, this.surface);
      const lanes = config.entries.length;
      const lateral = lanes === 1 ? 0 : (slot % 2 === 0 ? -1.75 : 1.75);
      car.placeAt(this.track.startS - 3 - Math.floor(slot / 2) * 8, lateral);
      if (e.condition) {
        car.damage = { ...e.condition.damage };
        car.lamps = [...e.condition.lamps];
        car.handicap = e.condition.handicap;
        for (const w of car.wheels) w.wear = e.condition.wear;
      }
      const ai = e.driver ? new AiDriver(e.driver, this.line, this.surface, TYRES[e.tyre], spec, `${config.seed}:${i}`) : null;
      return { car, ai, name: e.driver?.name ?? 'You', controls: neutral(), finishTime: null, out: false, driftScore: 0, driftChain: 0, driftHold: 0, topSpeed: 0, penalty: 0, best: car.proj.s, stalled: 0, tally: { bumps: 0, scrapes: 0, smashes: 0, scares: 0, tickets: 0, into: {} } };
    });
  }

  step() {
    const dt = SIM_DT;
    this.time += dt;
    this.surface.advance(dt);
    if (this.phase === 'countdown' && this.time >= 0) this.phase = 'racing';
    const cars = this.entries.map((e) => e.car), blockers = this.road.sites.length ? this.road.blockers() : [];
    for (const e of this.entries) {
      if (e.ai) Object.assign(e.controls, e.ai.update(dt, e.car, cars, e.finishTime !== null, this.phase === 'racing', blockers));
      let c = e.controls;
      if (this.phase === 'countdown') c = { ...neutral(), throttle: e.controls.throttle, handbrake: true, clutch: 1 };
      else if (e.car.totalDamage >= 1) c = { ...neutral(), brake: e.car.u > 1 ? 0.4 : 0, handbrake: e.car.u <= 1, clutch: 1 };
      else if (e.finishTime !== null && !e.ai) c = { ...e.controls, throttle: 0, brake: e.car.u > 1 ? 0.6 : 0, handbrake: e.car.u <= 1, clutch: 1 };
      e.car.step(dt, c);
      if (this.phase === 'countdown' && !e.car.tumble) { e.car.vx = e.car.vz = e.car.yawRate = 0; }
    }
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
      // Cars that have finished are pulling over: nobody should be wrecked by a parked winner.
      if (this.entries[i].finishTime === null && this.entries[j].finishTime === null) {
        const culprit = collide(this.entries[i], this.entries[j]);
        if (culprit) {
          const [by, of] = culprit === this.entries[i] ? [i, j] : [j, i];
          culprit.tally.bumps++;
          culprit.tally.into[of] = (culprit.tally.into[of] ?? 0) + 1;
          if (by === 0 && !culprit.ai && culprit.tally.into[of] === 2 && this.entries[of].ai) this.say(`${this.entries[of].name} won’t forget that`, 'bad');
        }
      }
    }
    if (this.phase === 'countdown') return;
    if (this.road.sites.length) this.live(dt);
    if (!this.entries[0].ai) this.watchRoad(dt);
    if (this.paper) this.mark(this.paper);
    for (const e of this.entries) this.score(e, dt);
    if (this.config.limit && this.time > this.config.limit && !this.entries[0].ai && this.entries[0].finishTime === null && !this.entries[0].out) {
      this.entries[0].out = true;
      this.late = true;
    }
    if (this.entries.every((e) => e.finishTime !== null || (e.out && (!e.car.tumble || e.car.tumble.atRest)))) this.phase = 'over';
  }

  private say(text: string, tone: Notice['tone']) { this.notices.push({ time: this.time, text, tone }); }

  /** Traffic, debris and people. */
  private live(dt: number) {
    const racing = this.entries.filter((e) => !e.car.tumble && e.finishTime === null);
    this.road.step(dt, this.entries.filter((e) => !e.car.tumble).map((e) => asSolid(e.car)));
    for (const site of this.road.sites) for (const b of site.bodies) {
      if (b.gone) continue;
      const person = b.kind === 'cyclist' || b.kind === 'hiker' || b.kind === 'animal';
      for (const e of racing) {
        const v = e.car, dist2 = (v.x - b.x) ** 2 + (v.z - b.z) ** 2, mine = e === this.entries[0] && !e.ai;
        if (person) {
          // They jump clear, every time. It is your name that takes the damage.
          const key = `${this.entries.indexOf(e)}:${site.id}`;
          if (b.dive > 0.15 && dist2 < 160 && !this.scared.has(key)) { this.scared.set(key, 1); e.tally.scares++; if (mine) this.say(b.kind === 'animal' ? `${ANIMAL_NAME[this.country.animal]} bolted` : b.kind === 'cyclist' ? 'The cyclist had to jump' : 'The hikers had to jump', 'bad'); }
          continue;
        }
        if (b.kind === 'police' && dist2 < 26 * 26 && v.speed > TRAP_SPEED) {
          const key = `${this.entries.indexOf(e)}:${site.id}`;
          if (!this.scared.has(key)) { this.scared.set(key, 1); site.alert = true; e.tally.tickets++; if (mine) this.say(`Speed trap: ${speedText(this.country, v.speed)}`, 'bad'); }
        }
        if (dist2 > 60) continue;
        const o = asSolid(v), hit = contact(o, b);
        v.x = o.x; v.z = o.z;
        if (!hit) continue;
        const fresh = !b.loose;
        b.loose = b.kind !== 'digger';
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
    e.topSpeed = Math.max(e.topSpeed, car.speed);
    const angle = Math.abs(car.driftAngle), sp = car.speed;
    if (car.impacts.some((i) => i.speed > 2 && (i.kind === 'wall' || i.kind === 'rail' || i.kind === 'break'))) e.tally.scrapes++;
    if (car.impacts.some((i) => i.speed > 2)) { e.driftChain = 0; e.driftHold = 0; }
    else if (angle > 0.2 && angle < 1.9 && sp > 7) {
      e.driftHold += dt;
      e.driftChain += clamp(angle, 0, 1.1) * sp * dt * (1 + Math.min(e.driftHold, 6) * 0.35) * 6 * (this.watched(car.proj.s) ? CROWD_BONUS : 1);
    } else if (e.driftChain > 0) {
      // A short grace period lets you link one corner to the next.
      e.driftHold -= dt * 3;
      if (e.driftHold <= -1.5) { e.driftScore += e.driftChain; e.driftChain = 0; e.driftHold = 0; }
      else if (e.driftHold > 0) e.driftHold = Math.min(e.driftHold, 6);
    }
    if (car.proj.s >= this.track.finishS) {
      e.finishTime = this.time + e.penalty;
      e.driftScore += e.driftChain;
      e.driftChain = 0;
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
      if (a.finishTime !== null && b.finishTime !== null) return a.finishTime - b.finishTime;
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
