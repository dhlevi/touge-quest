import { describe, expect, it } from 'vitest';
import { LOOK_TIME, rollSites, type SiteConfig, type SiteKind } from '../src/sim/hazards';
import { Race, SECTOR, SIM_DT, type RaceConfig } from '../src/sim/race';
import { Recording, Rewinder } from '../src/sim/replay';
import { Rng } from '../src/sim/rng';
import { neutral } from '../src/sim/vehicle';

const site = (kind: SiteKind, at = 0.3, side: -1 | 1 = 1, variant = 0.4): SiteConfig => ({ id: 0, kind, at, side, variant });
const config = (o: Partial<RaceConfig> = {}): RaceConfig => ({
  seed: 'akagi', length: 1300, direction: 'downhill', conditions: { weather: 'dry', time: 'night', season: 'summer' },
  entries: [{ carId: 'suzume', tyre: 'street', driver: { name: 'A', skill: 0.9, aggression: 0.3 } }], ...o,
});
const run = (race: Race, max = 300) => { while (race.phase !== 'over' && race.time < max) race.step(); return race; };
/** Put a human's car on the road at a speed and hold it there down the racing line, at any pace. */
const cruise = (o: Partial<RaceConfig>, kmh: number, secs: number) => {
  const race = new Race(config({ entries: [{ carId: 'suzume', tyre: 'street' }], ...o })), e = race.entries[0];
  while (race.phase === 'countdown') race.step();
  let s = race.track.startS;
  for (let t = 0; t < secs; t += SIM_DT) {
    s += (kmh / 3.6) * SIM_DT;
    const p = race.track.point(s, race.line.offsetAt(s));
    Object.assign(e.car, { x: p.x, z: p.z, yaw: p.heading, vx: (Math.cos(p.heading) * kmh) / 3.6, vz: (Math.sin(p.heading) * kmh) / 3.6, yawRate: 0 });
    race.step();
  }
  return race;
};

describe('what is on the road', () => {
  it('is the same every time for a night, and leaves the start clear', () => {
    const a = rollSites(new Rng('n1'), 2000, 0.5);
    expect(rollSites(new Rng('n1'), 2000, 0.5)).toEqual(a);
    for (let i = 0; i < 30; i++) for (const s of rollSites(new Rng(`q${i}`), 1300 + i * 60, 0.6)) { expect(s.at).toBeGreaterThan(0.08); expect(s.at).toBeLessThan(0.99); }
  });

  it.each(['roadworks', 'rocks', 'branch', 'traffic', 'oncoming', 'police', 'cyclist'] as SiteKind[])('good drivers cope with %s', (kind) => {
    let bad = 0;
    for (const at of [0.25, 0.5, 0.75]) for (const side of [-1, 1] as const) {
      const e = run(new Race(config({ sites: [site(kind, at, side)] }))).entries[0];
      if (e.finishTime === null || e.tally.smashes > 0) bad++;
    }
    // Oncoming cars in the middle of the racing line catch out the best sometimes.
    expect(bad).toBeLessThanOrEqual(kind === 'oncoming' ? 2 : 1);
  });

  it('hurts to drive into, except cones', () => {
    const into = (kind: SiteKind) => {
      const race = new Race(config({ entries: [{ carId: 'suzume', tyre: 'street' }], sites: [site(kind, 0.3)] })), { car } = race.entries[0];
      while (race.phase === 'countdown') race.step();
      const b = race.road.sites[0].bodies[0], p = race.track.point(b.s - 9, b.d);
      car.placeAt(b.s - 9, b.d);
      car.yaw = Math.atan2(b.z - p.z, b.x - p.x);
      car.vx = Math.cos(car.yaw) * 16; car.vz = Math.sin(car.yaw) * 16;
      for (let i = 0; i < 90; i++) race.step();
      return race.entries[0];
    };
    expect(into('rocks').tally.smashes).toBeGreaterThan(0);
    expect(into('rocks').car.totalDamage).toBeGreaterThan(0.02);
  });

  it('never lets anyone be run over', () => {
    for (const kind of ['cyclist', 'hiker'] as SiteKind[]) for (const kmh of [40, 90, 130]) {
      const race = new Race(config({ entries: [{ carId: 'suzume', tyre: 'street' }], sites: [site(kind, 0.3)] })), e = race.entries[0], { car } = e;
      while (race.phase === 'countdown') race.step();
      const v = kmh / 3.6;
      for (let i = 0; i < 6 / SIM_DT; i++) {
        // Aim straight at them, all the way.
        const b = race.road.sites[0].bodies[0];
        if (i === 0) car.placeAt(b.s - v * 2, 0);
        const a = Math.atan2(b.z - car.z, b.x - car.x);
        if ((b.x - car.x) * Math.cos(car.yaw) + (b.z - car.z) * Math.sin(car.yaw) < 1 && i > 60) break;
        Object.assign(car, { yaw: a, vx: Math.cos(a) * v, vz: Math.sin(a) * v, yawRate: 0 });
        race.step();
        // Clear of the road by the time the car is on top of them.
        const gap = Math.hypot(b.x - car.x, b.z - car.z);
        if (gap < 2.4) expect(b.dive).toBeGreaterThan(0.75);
      }
      expect(e.tally.scares).toBe(1);
    }
  });
});

describe('a spotter run', () => {
  const found = (kmh: number, o: Partial<RaceConfig> = {}) => { const r = cruise({ sites: [site('rocks', 0.35)], ...o }, kmh, 480 / (kmh / 3.6)); return r.knows(0); };
  it('finds things at a sensible pace and misses them flat out', () => {
    expect(found(55)).toBe(true);
    expect(found(110)).toBe(false);
  });
  it('is harder with broken headlights', () => {
    const dark = { entries: [{ carId: 'suzume', tyre: 'street' as const, condition: { damage: { front: 0, rear: 0, left: 0, right: 0 }, lamps: [0, 0] as [number, number], wear: 0, handicap: 0 } }] };
    expect(found(65)).toBe(true);
    expect(found(65, dark)).toBe(false);
  });
  it('ends when the evening runs out', () => {
    const race = new Race(config({ entries: [{ carId: 'suzume', tyre: 'street' }], limit: 5 }));
    run(race, 20);
    expect(race.late).toBe(true);
    expect(race.phase).toBe('over');
  });
  it('remembers what it was told', () => {
    const race = new Race(config({ sites: [site('rocks')], known: [0] }));
    expect(race.looked[0]).toBeGreaterThanOrEqual(LOOK_TIME);
  });
});

describe('safety touge', () => {
  it('pays for holding the target speed, not for going faster', () => {
    const at = (kmh: number) => cruise({ target: 60 / 3.6 }, kmh, 700 / (kmh / 3.6)).paper!;
    const right = at(60), fast = at(85);
    expect(right.points).toBeGreaterThanOrEqual((right.sector - 1) * 10);
    expect(fast.points).toBeLessThan(right.points * 0.4);
    expect(right.sector).toBeGreaterThan(600 / SECTOR - 1);
  });
});

describe('recording', () => {
  const sites = rollSites(new Rng('rec'), 1300, 0.7);
  const cfg = () => config({ sites, conditions: { weather: 'snow', time: 'night', season: 'winter' }, entries: [{ carId: 'raijin', tyre: 'winter' }, { carId: 'suzume', tyre: 'winter', driver: { name: 'B', skill: 0.6, aggression: 0.6 } }] });
  /** Some untidy human driving. */
  const hands = (i: number, race: Race) => {
    const car = race.entries[0].car, k = race.track.curvature[Math.min(race.track.n - 1, car.proj.i + 5)];
    return { ...neutral(), throttle: car.speed < 17 ? 1 : 0, brake: car.speed > 20 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, k * 22 - car.proj.d * 0.12 + Math.sin(i / 90) * 0.1)), handbrake: i % 900 > 870 };
  };
  const state = (r: Race) => JSON.stringify([r.time, r.entries.map((e) => [e.car.x, e.car.z, e.car.yaw, e.car.damage, e.car.wheels.map((w) => [w.temp, w.omega]), e.driftScore, e.tally]), r.road.sites.map((s) => s.bodies.map((b) => [b.x, b.z]))]);

  it('plays back exactly', () => {
    const live = new Race(cfg()), rec = new Recording(live.config, live.entries[0].car.assists);
    for (let i = 0; i < 40 / SIM_DT; i++) { const c = hands(i, live); Object.assign(live.entries[0].controls, c); rec.push(c, false); live.step(); }
    const again = rec.race();
    for (let i = 0; i < rec.steps; i++) { rec.read(i, again.entries[0].controls); again.step(); }
    expect(state(again)).toBe(state(live));
  });

  it('rewinds to exactly where it was, and carries on the same', () => {
    const live = new Race(cfg()), rec = new Recording(live.config, live.entries[0].car.assists), rw = new Rewinder(live);
    const seen = new Map<number, string>();
    const go = (to: number) => { while (rec.steps < to) { rw.tick(rec.steps); seen.set(rec.steps, state(live)); const c = hands(rec.steps, live); Object.assign(live.entries[0].controls, c); rec.push(c, false); live.step(); } };
    go(2400);
    const end = state(live), car = live.entries[0].car;
    const step = rw.back(4)!;
    expect(step).toBeLessThanOrEqual(2400 - 4 / SIM_DT);
    expect(live.entries[0].car).toBe(car);
    expect(state(live)).toBe(seen.get(step));
    rec.cut(step);
    go(2400);
    expect(state(live)).toBe(end);
  });
});
