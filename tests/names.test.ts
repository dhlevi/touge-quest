import { describe, expect, it } from 'vitest';
import { CROWD_BONUS } from '../src/sim/crowd';
import type { DriverProfile } from '../src/sim/driver';
import { Race, simulate, type RaceConfig } from '../src/sim/race';

const config = (them: Partial<DriverProfile> = {}, o: Partial<RaceConfig> = {}, seed = 'momiji'): RaceConfig => ({
  seed, length: 1500, direction: 'downhill', conditions: { weather: 'dry', time: 'day', season: 'summer' },
  entries: [{ carId: 'suzume', tyre: 'street', driver: { name: 'P', skill: 0.6, aggression: 0.2 } }, { carId: 'suzume', tyre: 'street', driver: { name: 'R', skill: 0.6, aggression: 0.5, ...them } }], ...o,
});

describe('contact', () => {
  it('blames whoever drove into the other', () => {
    for (const rammer of [0, 1]) {
      const race = new Race(config()), hit = race.entries[rammer], other = race.entries[1 - rammer];
      while (race.phase !== 'racing') race.step();
      other.car.placeAt(200, 0); hit.car.placeAt(193, 0);
      hit.car.vx = Math.cos(hit.car.yaw) * 15; hit.car.vz = Math.sin(hit.car.yaw) * 15;
      for (let i = 0; i < 60 && !hit.tally.bumps; i++) race.step();
      expect(hit.tally.bumps).toBe(1);
      expect(hit.tally.into).toEqual({ [1 - rammer]: 1 });
      expect(other.tally.bumps).toBe(0);
    }
  });
});

describe('old scores on the road', () => {
  const seeds = ['momiji', 'kuro', 'sato', 'hane', 'tani', 'mizu'];
  const total = (them: Partial<DriverProfile>, f: (r: Race) => number) => seeds.reduce((n, s) => n + f(simulate(config(them, {}, s))), 0);
  it('someone with a grudge hits you more than they would have', () => {
    const hits = (r: Race) => r.entries[1].tally.into[0] ?? 0, calm = total({}, hits), cross = total({ grudge: 3 }, hits);
    expect(cross).toBeGreaterThan(calm + 2);
  }, 30000);
  it('someone wary lets you by', () => {
    const lead = (them: Partial<DriverProfile>) => seeds.filter((s) => {
      const race = new Race(config(them, {}, s));
      while (race.phase !== 'racing') race.step();
      race.entries[1].car.placeAt(150, 0); race.entries[0].car.placeAt(138, 0);
      for (let i = 0; i < 120 * 25; i++) race.step();
      return race.entries[0].car.proj.s > race.entries[1].car.proj.s;
    }).length;
    const a = lead({}), b = lead({ wary: true });
    expect(b).toBeGreaterThan(a + 2);
  }, 30000);
  it('stays deterministic', () => {
    const t = () => simulate(config({ grudge: 3 }, { crowd: 0.8 })).entries.map((e) => [e.finishTime, e.driftScore, e.tally.bumps]);
    expect(t()).toEqual(t());
  }, 30000);
});

describe('crowds', () => {
  it('grow with the draw, stand off the road, and change nothing but the score', () => {
    const people = (crowd: number) => new Race(config({}, { crowd })).stands.reduce((n, s) => n + s.people, 0);
    expect(people(0)).toBe(0);
    expect(people(1)).toBeGreaterThan(people(0.2) * 2);
    const a = simulate(config()), b = simulate(config({}, { crowd: 1 }));
    expect(b.entries.map((e) => e.finishTime)).toEqual(a.entries.map((e) => e.finishTime));
    expect(b.entries[0].driftScore).toBeGreaterThanOrEqual(a.entries[0].driftScore);
    expect(b.entries[0].driftScore).toBeLessThanOrEqual(a.entries[0].driftScore * CROWD_BONUS + 1);
  });
});
