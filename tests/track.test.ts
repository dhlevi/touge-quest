import { describe, expect, it } from 'vitest';
import { DS, Track } from '../src/sim/track';

const seeds = Array.from({ length: 12 }, (_, i) => `seed-${i}`);

describe('pass generation', () => {
  it('replays exactly from a seed', () => {
    const a = new Track({ seed: 'x', length: 1500, direction: 'downhill' }), b = new Track({ seed: 'x', length: 1500, direction: 'downhill' });
    expect([...a.x]).toEqual([...b.x]);
    expect([...a.y]).toEqual([...b.y]);
    expect(a.barriers).toEqual(b.barriers);
  });

  it.each(seeds)('%s is a drivable mountain road', (seed) => {
    const t = new Track({ seed, length: 2200, direction: 'downhill' });
    expect(t.finishS - t.startS).toBeCloseTo(2200, -1);
    // Tight enough to be interesting, never tighter than steering lock.
    expect(Math.max(...t.curvature.map(Math.abs))).toBeLessThan(1 / 12);
    expect(t.corners.length).toBeGreaterThan(10);
    expect(Math.max(...t.grade.map(Math.abs))).toBeLessThan(0.16);
    expect(t.y[0] - t.y[t.n - 1]).toBeGreaterThan(80);
    // No two parts of the road overlap, barriers included.
    let closest = Infinity;
    for (let i = 0; i < t.n; i += 3) for (let j = 0; j < i - 80 / DS; j += 3) closest = Math.min(closest, Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]));
    expect(closest).toBeGreaterThan(14);
  });

  it('climbs when run uphill', () => {
    const t = new Track({ seed: 'x', length: 1500, direction: 'uphill' });
    expect(t.y[t.n - 1] - t.y[0]).toBeGreaterThan(50);
  });

  it('projects points back to where they came from', () => {
    const t = new Track({ seed: 'x', length: 1500, direction: 'downhill' });
    for (const [s, d] of [[120, 2], [600, -3], [1111, 0.5]]) {
      const p = t.point(s, d), q = t.locate(p.x, p.z);
      expect(q.s).toBeCloseTo(s, 0);
      expect(q.d).toBeCloseTo(d, 1);
    }
  });
});
