import { describe, expect, it } from 'vitest';
import { CARS } from '../src/sim/cars';
import type { TyreId, Weather } from '../src/sim/conditions';
import { cornerWeight, SpeedGuide } from '../src/sim/guide';
import { Race, SIM_DT, type RaceConfig } from '../src/sim/race';

const config = (carId: string, weather: Weather = 'dry', tyre: TyreId = 'street', seed = 'akagi'): RaceConfig => ({
  seed, length: 1300, direction: 'downhill', conditions: { weather, time: 'night', season: weather === 'dry' ? 'summer' : 'winter' },
  entries: [{ carId, tyre, driver: { name: 'G', skill: 1, aggression: 0 } }],
});

describe('racing line guide', () => {
  const cases = CARS.flatMap((c) => ([['dry', 'street'], ['rain', 'street'], ['snow', 'winter']] as [Weather, TyreId][]).map(([w, t]) => [c.id, w, t] as const));
  it.each(cases)('%s in %s: a driver who obeys it gets down without a scratch', (car, weather, tyre) => {
    for (const seed of ['akagi', 'tengu', 'mikan']) {
      const race = new Race(config(car, weather, tyre, seed)), e = race.entries[0];
      const guide = new SpeedGuide(race.line, e.car);
      e.ai!.planAt = (s) => guide.speedAt(s);
      while (race.phase !== 'over' && race.time < 300) { guide.update(SIM_DT); race.step(); }
      expect(e.finishTime).not.toBeNull();
      expect(e.penalty).toBe(0);
      expect(e.car.totalDamage).toBeLessThan(0.01);
    }
  });

  it('asks for braking earlier the faster you go', () => {
    const race = new Race(config('raijin')), guide = new SpeedGuide(race.line, race.entries[0].car);
    const hairpin = race.track.corners.find((c) => c.kind === 'hairpin')!;
    const brakeAt = (v: number) => { let s = hairpin.apex; while (s > 0 && guide.excess(s, v) >= 0.5) s--; return s; };
    expect(brakeAt(28)).toBeLessThan(brakeAt(20) - 5);
    expect(guide.excess(hairpin.apex, 5)).toBe(0);
    expect(guide.excess(hairpin.apex, 30)).toBe(1);
  });

  it('in corners-only mode covers every real corner and leaves gaps between', () => {
    for (const seed of ['akagi', 'tengu', 'mikan']) {
      const { track } = new Race(config('raijin', 'dry', 'street', seed));
      for (const c of track.corners) if (c.kind !== 'fast') for (const s of [c.start, c.apex, c.end]) expect(cornerWeight(track, s)).toBeCloseTo(1);
      let hidden = 0, n = 0;
      for (let s = track.startS; s < track.finishS; s += 2) { n++; if (cornerWeight(track, s) < 0.05) hidden++; }
      expect(hidden / n).toBeGreaterThan(0.1);
    }
  });

  it('slows down for overheated brakes and tyres', () => {
    const race = new Race(config('raijin')), { car } = race.entries[0], cool = new SpeedGuide(race.line, car);
    const s = race.track.corners.find((c) => c.kind === 'hairpin')!;
    const before = [cool.speedAt(s.apex), cool.speedAt(s.start - 25)];
    for (const w of car.wheels) { w.temp = 160; w.brakeTemp = 750; }
    const hot = new SpeedGuide(race.line, car);
    expect(hot.speedAt(s.apex)).toBeLessThan(before[0]);
    expect(hot.speedAt(s.start - 25)).toBeLessThan(before[1]);
  });
});
