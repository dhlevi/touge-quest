import { describe, expect, it } from 'vitest';
import { fogDay, quarterOn } from '../src/career/world';
import { carById } from '../src/sim/cars';
import { RoadSurface, TYRES, type FogKind } from '../src/sim/conditions';
import { estimateTime, RacingLine } from '../src/sim/driver';
import { FogBank } from '../src/sim/fog';
import { Race, simulate, type RaceConfig } from '../src/sim/race';
import { Track } from '../src/sim/track';

const KINDS: FogKind[] = ['valley', 'bank', 'cloud'];
const config = (fog?: FogKind, skill = 0.6, o: Partial<RaceConfig> = {}): RaceConfig => ({
  seed: 'momiji', length: 1500, direction: 'downhill', conditions: { weather: 'dry', time: 'day', season: 'autumn', fog },
  entries: [{ carId: 'suzume', tyre: 'street', driver: { name: 'A', skill, aggression: 0.3 } }], ...o,
});

const estimate = (seed: string, skill: number, fog?: FogKind) => {
  const { conditions } = config(fog), track = new Track({ seed, length: 1500, direction: 'downhill' });
  return estimateTime(new RacingLine(track), new RoadSurface(conditions, seed), TYRES.street, carById('suzume'), { name: '', skill, aggression: 0.3 });
};

describe('fog', () => {
  it('lies at a height, so you drive in or out of it', () => {
    for (const seed of ['momiji', 'akagi', 'tofu']) for (const direction of ['downhill', 'uphill'] as const) {
      const t = new Track({ seed, length: 1500, direction }), first = t.y[0], last = t.y[t.n - 1], [top, foot] = first > last ? [first, last] : [last, first];
      const at = (k: FogKind) => { const f = new FogBank(t, k, 'day'); return [f.thick(foot), f.thick((top + foot) / 2), f.thick(top)]; };
      const [v, b, c] = KINDS.map(at);
      expect(v[0]).toBeGreaterThan(0.95); expect(v[2]).toBeLessThan(0.05);
      expect(b[1]).toBeGreaterThan(0.8); expect(b[0]).toBeLessThan(0.05); expect(b[2]).toBeLessThan(0.05);
      expect(c[2]).toBeGreaterThan(0.95); expect(c[0]).toBeLessThan(0.05);
      for (const k of KINDS) expect(new FogBank(t, k, 'day').stretches(t).length).toBeGreaterThan(0);
    }
  });

  it('cuts how far you can see, and only inside', () => {
    const t = new Track({ seed: 'akagi', length: 1500, direction: 'downhill' }), f = new FogBank(t, 'valley', 'night');
    expect(f.sight(f.bottom + f.edge * 3 > f.top ? f.top - f.edge : f.top - f.edge * 2)).toBeLessThan(30);
    expect(f.sight(f.top + f.edge * 2)).toBeCloseTo(200);
  });

  it('slows drivers down, the timid more than the locals', () => {
    // Time over several passes, so that one odd mistake doesn't decide it.
    const total = (skill: number, fog?: FogKind) => ['momiji', 'akagi', 'tofu', 'kuro', 'hane'].reduce((n, seed) => n + estimate(seed, skill, fog), 0);
    const lost = (skill: number) => total(skill, 'cloud') / total(skill) - 1;
    const novice = lost(0.15), local = lost(0.95);
    expect(novice).toBeGreaterThan(0.04);
    expect(novice).toBeLessThan(0.3);
    expect(novice).toBeGreaterThan(local);
  }, 30000);

  it('changes nothing on a clear night, and replays exactly', () => {
    const t = (f?: FogKind) => simulate(config(f)).entries[0].finishTime;
    expect(t('bank')).toBe(t('bank'));
    const { fog: _, ...plain } = config().conditions;
    expect(simulate({ ...config(), conditions: plain }).entries[0].finishTime).toBe(t());
  }, 30000);

  it('makes things on the road harder to spot', () => {
    const found = (fog?: FogKind) => {
      const race = new Race(config(fog, 0.6, { entries: [{ carId: 'suzume', tyre: 'street' }], sites: [{ id: 0, kind: 'rocks', at: 0.8, side: 1, variant: 0.4 }] })), { car } = race.entries[0];
      while (race.phase === 'countdown') race.step();
      const s = race.road.sites[0].s;
      car.placeAt(s - 45, 0);
      for (let i = 0; i < 300; i++) race.step();
      return race.knows(0);
    };
    expect(found()).toBe(true);
    expect(found('valley')).toBe(false);
  });

  it('comes some nights of a career, more in autumn than in summer', () => {
    const n = { spring: [0, 0], summer: [0, 0], autumn: [0, 0], winter: [0, 0] };
    for (let r = 0; r < 60; r++) for (let d = 1; d <= 28; d++) { const c = n[quarterOn(d).season]; c[1]++; if (fogDay(`r${r}`, d)) c[0]++; }
    const rate = (k: keyof typeof n) => n[k][0] / n[k][1];
    expect(rate('autumn')).toBeGreaterThan(rate('summer') + 0.1);
    for (const k of Object.keys(n) as (keyof typeof n)[]) { expect(rate(k)).toBeGreaterThan(0.05); expect(rate(k)).toBeLessThan(0.5); }
  });
});
