import { describe, expect, it } from 'vitest';
import { makeRegion } from '../src/career/world';
import { COUNTRIES, type CountryId } from '../src/sim/country';
import { Race, simulate, type RaceConfig } from '../src/sim/race';
import { Recording, Rewinder } from '../src/sim/replay';
import { DS, SEA_LEVEL, Track } from '../src/sim/track';
import { neutral } from '../src/sim/vehicle';

const seeds = Array.from({ length: 8 }, (_, i) => `shore-${i}`);
const coast = (seed: string, direction: 'downhill' | 'uphill' = 'downhill') => new Track({ seed, length: 2200, direction, coast: true });
const config = (seed: string, extra: Partial<RaceConfig> = {}): RaceConfig => ({
  seed, length: 1300, direction: 'downhill', coast: true, conditions: { weather: 'dry', time: 'day', season: 'summer', country: 'italy' },
  entries: [{ carId: 'vipera', tyre: 'street', driver: { name: 'A', skill: 0.6, aggression: 0.4 } }, { carId: 'suzume', tyre: 'street', driver: { name: 'B', skill: 0.3, aggression: 0.4 } }], ...extra,
});

describe('coast roads', () => {
  it.each(seeds)('%s runs beside the sea without going in it', (seed) => {
    for (const direction of ['downhill', 'uphill'] as const) {
      const t = coast(seed, direction);
      let wet = 0, inland = 0;
      for (let i = 0; i < t.n; i++) {
        const side = t.sea * (Math.cos(t.heading[i]) < 0 ? -1 : 1), out = t.point(i * DS, side * (t.halfWidth[i] + 28)), back = t.point(i * DS, -side * (t.halfWidth[i] + 28));
        wet += +t.inSea(out.x, out.z); inland += +t.inSea(back.x, back.z);
      }
      expect(wet / t.n).toBeGreaterThan(0.75);
      expect(inland / t.n).toBeLessThan(0.05);
      expect(Math.min(...t.y)).toBeGreaterThan(SEA_LEVEL + 4);
      expect(Math.max(...t.y)).toBeLessThan(45);
      expect(Math.max(...t.grade.map(Math.abs))).toBeLessThan(0.12);
      expect(Math.max(...t.curvature.map(Math.abs))).toBeLessThan(1 / 12);
      expect(t.corners.length).toBeGreaterThan(10);
      expect(direction === 'downhill' ? t.y[0] - t.y[t.n - 1] : t.y[t.n - 1] - t.y[0]).toBeGreaterThan(0);
      let closest = Infinity;
      for (let i = 0; i < t.n; i += 3) for (let j = 0; j < i - 80 / DS; j += 3) closest = Math.min(closest, Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]));
      expect(closest).toBeGreaterThan(14);
    }
  });

  it('leaves mountain roads exactly as they were', () => {
    const a = new Track({ seed: 'x', length: 1500, direction: 'downhill' }), b = new Track({ seed: 'x', length: 1500, direction: 'downhill', coast: false });
    expect([...a.x, ...a.y]).toEqual([...b.x, ...b.y]);
    expect(a.sea).toBe(0);
    expect(a.inSea(a.x[50] + 40, a.z[50])).toBe(false);
  });

  it('can be driven', () => {
    let home = 0;
    for (const seed of seeds.slice(0, 5)) home += simulate(config(seed), 300).entries.filter((e) => e.finishTime !== null).length;
    expect(home).toBeGreaterThanOrEqual(8);
  });

  it('swallows a car that goes over the edge, without always writing it off', () => {
    let sunk = 0, lost = 0;
    for (const seed of seeds) {
      const race = new Race(config(seed, { entries: [{ carId: 'suzume', tyre: 'street' }] })), { track } = race, { car } = race.entries[0];
      while (race.time < 0) race.step();
      const i = track.n >> 1, side = track.sea * (Math.cos(track.heading[i]) < 0 ? -1 : 1), way = track.heading[i] + (side * Math.PI) / 2;
      car.placeAt(i * DS, 0);
      for (const b of track.barriers) b.fill('none');
      car.yaw = way; car.vx = Math.cos(way) * 17; car.vz = Math.sin(way) * 17;
      for (let k = 0; k < 120 * 16; k++) race.step();
      expect(car.tumble).not.toBeNull();
      if (!car.tumble!.sunk) continue;
      sunk++; lost += +car.beyondRepair;
      expect(car.tumble!.atRest).toBe(true);
      expect(car.y).toBeLessThan(SEA_LEVEL);
      expect(car.y).toBeGreaterThan(-9);
    }
    expect(sunk).toBeGreaterThan(4);
    expect(lost).toBeLessThan(sunk);
  });
});

describe('coast passes in the career', () => {
  const share = (id: CountryId) => {
    let n = 0, all = 0;
    for (let r = 0; r < 8; r++) for (let k = 0; k < 12; k++) for (const p of makeRegion(`run${k}`, r, id).passes) { all++; n += +!!p.coast; }
    return n / all;
  };
  it('turn up most in Italy and France, and never where there is no coast', () => {
    expect(share('italy')).toBeGreaterThan(0.35);
    expect(share('france')).toBeGreaterThan(0.3);
    expect(share('germany')).toBe(0);
    expect(share('japan')).toBeLessThan(share('italy'));
  });
  it('have names of their own', () => {
    for (const id of Object.keys(COUNTRIES) as CountryId[]) for (let r = 0; r < 8; r++) {
      const { passes } = makeRegion('names', r, id);
      expect(new Set(passes.map((p) => p.name)).size).toBe(passes.length);
      for (const p of passes) expect(p.name).not.toMatch(/undefined|^\s|\s$/);
    }
  });
});

describe('winding a replay', () => {
  it('lands on the same moment however it got there', () => {
    const cfg = config('shore-1', { entries: [{ carId: 'suzume', tyre: 'street' }, { carId: 'vipera', tyre: 'street', driver: { name: 'B', skill: 0.6, aggression: 0.6 } }] });
    const rec = new Recording(cfg, new Race(cfg).entries[0].car.assists);
    for (let i = 0; i < 4000; i++) rec.push({ ...neutral(), throttle: 0.8, steer: 0.35 * Math.sin(i / 90) }, i === 2500);
    const race = rec.race(), tape = new Rewinder(race, 240, Infinity), me = race.entries[0];
    let step = 0;
    const play = (to: number) => { while (step < to) { tape.tick(step); if (rec.read(step++, me.controls)) race.recover(me); race.step(); } };
    const seen = () => JSON.stringify(race.entries.map((e) => [e.car.x, e.car.z, e.car.yaw, e.car.damage, e.driftScore]));
    play(1300); const early = seen();
    play(3900); const late = seen();
    step = tape.jump(1300)!; expect(step).toBe(1200);
    play(1300); expect(seen()).toBe(early);
    step = tape.jump(3900)!; expect(step).toBe(3840);
    play(3900); expect(seen()).toBe(late);
    step = tape.jump(0)!; expect(step).toBe(0);
    play(3900); expect(seen()).toBe(late);
  });
});
