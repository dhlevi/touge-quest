import { describe, expect, it } from 'vitest';
import { Career, outcomeOf } from '../src/career/career';
import { CARS, type Origin } from '../src/sim/cars';
import { LIVERIES, someonesPaint } from '../src/sim/paint';
import { Race, SIM_DT, simulate, WRONG_WAY_LIMIT, type EntryConfig, type RaceConfig, type RaceMode } from '../src/sim/race';
import { Rewinder } from '../src/sim/replay';
import { Rng } from '../src/sim/rng';

const ai = (name: string, skill: number, carId = 'kitsune'): EntryConfig => ({ carId, tyre: 'street', driver: { name, skill, aggression: 0.3 } });
const config = (mode: RaceMode, entries: EntryConfig[], o: Partial<RaceConfig> = {}): RaceConfig => ({ seed: 'akina', length: 1500, direction: 'downhill', mode, conditions: { weather: 'dry', time: 'day', season: 'summer' }, entries, ...o });
const me: EntryConfig = { carId: 'kitsune', tyre: 'street' };
const go = (race: Race) => { while (race.phase === 'countdown') race.step(); };

describe('drift contests', () => {
  it('go to the most points, not the first home', () => {
    const race = new Race(config('drift', [ai('First', 0.5), ai('Sideways', 0.5)])), [a, b] = race.entries;
    a.finishTime = 60; a.driftScore = 500; b.finishTime = 75; b.driftScore = 2000;
    expect(race.standings()[0]).toBe(b);
    b.finishTime = null; b.out = true;
    expect(race.standings()[0]).toBe(a);
  });
  it('have rivals who can actually drift, and better ones score more', () => {
    const points = (skill: number, mode: RaceMode) => ['akina', 'usui', 'haru'].reduce((n, seed) => n + simulate(config(mode, [ai('A', skill)], { seed })).entries[0].driftScore, 0) / 3;
    expect(points(0.9, 'drift')).toBeGreaterThan(points(0.15, 'drift') * 1.2);
    expect(points(0.15, 'drift')).toBeGreaterThan(300);
    expect(points(0.5, 'race')).toBeLessThan(200);
  }, 30000);
  /** Facing back up the road, foot down. */
  const backwards = (mode: RaceMode, seconds: number) => {
    const race = new Race(config(mode, [me])), { car } = race.entries[0];
    go(race);
    car.placeAt(500, 0);
    for (let t = 0; t < seconds; t += SIM_DT) { car.yaw = car.proj.heading + Math.PI; car.vx = Math.cos(car.yaw) * 10; car.vz = Math.sin(car.yaw) * 10; car.proj.d = 0; race.step(); }
    return race;
  };
  it('throw out anyone who drives the wrong way for long, but not for a spin', () => {
    const out = backwards('drift', WRONG_WAY_LIMIT + 1);
    expect(out.entries[0].dq).toBeTruthy();
    expect(out.entries[0].out).toBe(true);
    expect(backwards('drift', 2).entries[0].out).toBe(false);
    expect(backwards('race', WRONG_WAY_LIMIT + 1).entries[0].dq).toBeNull();
  });
  it('give no points for the same piece of road twice', () => {
    const slide = (ground: 'new' | 'old') => {
      const race = new Race(config('drift', [me])), e = race.entries[0], { car } = e;
      go(race);
      car.placeAt(300, 0);
      if (ground === 'old') e.best = 600;
      for (let i = 0; i < 60; i++) { const h = car.proj.heading; car.yaw = h + 0.6; car.vx = Math.cos(h) * 14; car.vz = Math.sin(h) * 14; race.step(); }
      return e.driftChain + e.driftScore;
    };
    expect(slide('new')).toBeGreaterThan(20);
    expect(slide('old')).toBe(0);
  });
});

describe('rally stages', () => {
  it('are driven alone: rivals start together and never touch', () => {
    const race = simulate(config('rally', [ai('A', 0.3), ai('B', 0.6), ai('C', 0.9)])), times = race.entries.map((e) => e.finishTime!);
    const alone = simulate(config('rally', [ai('A', 0.3)])).entries[0].finishTime!;
    expect(race.entries.every((e) => e.tally.bumps === 0)).toBe(true);
    expect(times[0]).toBeCloseTo(alone, 1);
    expect(race.standings()[0].name).toBe('C');
    expect(race.entries[0].checks).toHaveLength(5);
    expect(race.entries[0].checks.at(-1)).toBeCloseTo(times[0], 1);
  }, 30000);
});

describe('regularity', () => {
  it('reports what everybody averaged', () => {
    const race = simulate(config('regularity', [ai('A', 0.2), ai('B', 0.9)], { target: 48 / 3.6 }));
    for (const e of race.entries) {
      expect(race.average(e)! * e.finishTime!).toBeCloseTo(race.track.finishS - race.track.startS, 5);
      expect(Math.abs(race.average(e)! * 3.6 - 48)).toBeLessThan(6);
      const m = race.misses(e);
      expect(m.length).toBe(4);
      expect(m.reduce((a, x) => a + Math.abs(x), 0) / 4).toBeCloseTo(race.off(e), 9);
      // Late at the finish means slower than the target, and the other way round.
      expect(Math.sign(m[3])).toBe(Math.sign(48 / 3.6 - race.average(e)!));
    }
  });
  it('goes to whoever is closest to the average at every check, early or late', () => {
    const race = new Race(config('regularity', [ai('Fast', 0.5), ai('Exact', 0.5)], { target: 15 })), [fast, exact] = race.entries;
    race.checkpoints.forEach((s) => { fast.checks.push(race.due(s) - 4); exact.checks.push(race.due(s) + 0.5); });
    fast.finishTime = 90; exact.finishTime = 100;
    expect(race.standings()[0]).toBe(exact);
    expect(race.off(fast)).toBeCloseTo(4); expect(race.off(exact)).toBeCloseTo(0.5);
  });
  it('rivals keep to the schedule within a couple of seconds', () => {
    const race = simulate(config('regularity', [ai('A', 0.2), ai('B', 0.9)], { target: 48 / 3.6 }));
    for (const e of race.entries) { expect(e.finishTime).not.toBeNull(); expect(race.off(e)).toBeLessThan(4); }
  }, 30000);
  it('survives a rewind', () => {
    const race = new Race(config('regularity', [me, ai('B', 0.7)], { target: 14 })), rewinder = new Rewinder(race);
    for (let i = 0; i < 120 * 40; i++) { rewinder.tick(i); race.step(); }
    const before = race.entries[1].checks.length;
    expect(before).toBeGreaterThan(0);
    rewinder.back(10);
    while (race.time < 37) race.step();
    expect(race.entries[1].checks.length).toBe(before);
  }, 30000);
});

describe('events in a career', () => {
  const nights = (f: (c: Career) => void) => { const c = Career.start('events', 0, 'canada'); for (let i = 0; i < 120; i++) { f(c); c.s.money = 3000; c.rest(); } };
  it('turn up on some nights, in every form', () => {
    const seen = new Set<string>(); let n = 0;
    nights((c) => { const o = c.offers().filter((x) => x.kind === 'event'); expect(o.length).toBeLessThan(2); if (o[0]) { n++; seen.add(o[0].mode!); if (o[0].mode === 'regularity') expect(o[0].target).toBeGreaterThan(6); } });
    expect([...seen].sort()).toEqual(['battle', 'chase', 'drift', 'rally', 'regularity', 'timed']);
    expect(n).toBeGreaterThan(25); expect(n).toBeLessThan(80);
  });
  it('close the road for a rally, and punish a disqualification', () => {
    let done = 0;
    nights((c) => {
      const o = c.offers().find((x) => x.kind === 'event');
      if (!o || (o.mode !== 'rally' && o.mode !== 'regularity') || done) return;
      done++;
      const cfg = c.configFor({ kind: 'race', offer: o });
      expect(cfg.mode).toBe(o.mode);
      expect(cfg.sites!.every((x) => ['pothole', 'sand', 'spill'].includes(x.kind))).toBe(true);
      const race = new Race(cfg);
      race.entries[0].out = true; race.entries[0].dq = 'Drove the wrong way';
      race.entries.slice(1).forEach((e, i) => { e.finishTime = 90 + i; });
      c.s.money = 5000; c.s.rep = 20;
      c.begin({ kind: 'race', offer: o });
      const rep = c.finish(outcomeOf(race, true));
      expect(rep.title).toBe('Disqualified');
      expect(c.s.rep).toBeLessThan(20);
      expect(c.car).toBeTruthy();
    });
    expect(done).toBe(1);
  });
});

describe('cars and paint', () => {
  it('come from three continents with names that can be told apart', () => {
    const from = (o: Origin) => CARS.filter((c) => (c.origin ?? 'japan') === o).length;
    expect(from('europe')).toBeGreaterThanOrEqual(10);
    expect(from('america')).toBeGreaterThanOrEqual(3);
    expect(CARS.filter((c) => c.power === 'EV').length).toBeGreaterThanOrEqual(5);
    expect(new Set(CARS.map((c) => c.name.split(' ')[0])).size).toBe(CARS.length);
    expect(new Set(CARS.map((c) => c.id)).size).toBe(CARS.length);
  });
  it('travels with the car, and rivals keep theirs', () => {
    const c = Career.start('paint', 0);
    c.car!.paint = { color: 0x123456, livery: 'twin', accent: 0xffffff };
    const o = c.offers()[0], a = c.configFor({ kind: 'race', offer: o }), b = c.configFor({ kind: 'race', offer: o });
    expect(new Race(a).entries[0].paint?.livery).toBe('twin');
    expect(a.entries[1].paint).toEqual(b.entries[1].paint);
    for (let i = 0; i < 50; i++) expect(LIVERIES).toHaveProperty(someonesPaint(new Rng(`${i}`), 0xff0000).livery);
  });
});
