import { describe, expect, it } from 'vitest';
import type { TyreId, Weather } from '../src/sim/conditions';
import { Race, simulate, type RaceConfig } from '../src/sim/race';

const config = (o: Partial<RaceConfig> & { weather?: Weather; tyre?: TyreId; skills?: number[] } = {}): RaceConfig => ({
  seed: 'momiji', length: 1000, direction: 'downhill',
  conditions: { weather: o.weather ?? 'dry', time: 'night', season: 'autumn' },
  entries: (o.skills ?? [0.9]).map((skill, i) => ({ carId: 'suzume', tyre: o.tyre ?? 'street', driver: { name: `D${i}`, skill, aggression: 0.3 } })),
  ...o,
});

describe('racing', () => {
  it('is deterministic, so a bet can be settled by replaying the seed', () => {
    const a = simulate(config({ skills: [0.4, 0.8] })), b = simulate(config({ skills: [0.4, 0.8] }));
    expect(a.entries.map((e) => e.finishTime)).toEqual(b.entries.map((e) => e.finishTime));
    expect(a.entries[0].car.x).toBe(b.entries[0].car.x);
  });

  it.each([['dry', 'street'], ['rain', 'street'], ['snow', 'winter'], ['ice', 'winter']] as [Weather, TyreId][])('a good driver gets down in %s on %s tyres', (weather, tyre) => {
    const race = simulate(config({ weather, tyre }));
    expect(race.entries[0].finishTime).not.toBeNull();
  });

  it('makes a driver with no headlights slower at night, but not by day', () => {
    const run = (time: 'day' | 'night', lamps: [number, number]) => {
      const race = new Race({ ...config(), conditions: { weather: 'dry', time, season: 'summer' } });
      race.entries[0].car.lamps = lamps;
      while (race.phase !== 'over' && race.time < 300) race.step();
      return race.entries[0].finishTime!;
    };
    expect(run('night', [0, 0])).toBeGreaterThan(run('night', [1, 1]) + 2);
    expect(run('day', [0, 0])).toBe(run('day', [1, 1]));
  });

  it('rewards skill', () => {
    const slow = simulate(config({ skills: [0.1] })).entries[0], fast = simulate(config({ skills: [1] })).entries[0];
    expect(fast.finishTime!).toBeLessThan(slow.finishTime ?? Infinity);
  });
});
