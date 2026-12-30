import { describe, expect, it } from 'vitest';
import { Career, outcomeOf, type Offer, type Outcome } from '../src/career/career';
import { newCar, specOf, TUNING } from '../src/career/garage';
import { RoadSurface, TYRES } from '../src/sim/conditions';
import { AiDriver } from '../src/sim/driver';
import { AWAY, CAUGHT, INTERVAL, Race, SIM_DT, simulate, type EntryConfig, type RaceConfig } from '../src/sim/race';
import { Recording, Rewinder } from '../src/sim/replay';
import { brakeTest, flatPad, launchTest, skidpad } from './helpers';

const ai = (name: string, skill: number, o: Partial<EntryConfig> = {}): EntryConfig => ({ carId: 'kitsune', tyre: 'street', driver: { name, skill, aggression: 0.3 }, ...o });
const me: EntryConfig = { carId: 'kitsune', tyre: 'street' };
const cfg = (o: Partial<RaceConfig>): RaceConfig => ({ seed: 'akina', length: 1500, direction: 'downhill', conditions: { weather: 'dry', time: 'day', season: 'summer' }, entries: [], ...o });
const go = (race: Race) => { while (race.phase === 'countdown') race.step(); };

describe('timed touge', () => {
  it('sends cars off one at a time and times each from its own start', () => {
    const race = new Race(cfg({ mode: 'timed', entries: [0, 1, 2, 3].map((i) => ai(`D${i}`, 0.5)) }));
    while (race.time < INTERVAL - 0.1) race.step();
    expect(race.entries[0].car.speed).toBeGreaterThan(8);
    expect(race.entries[1].car.speed).toBe(0);
    while (race.time < INTERVAL * 3 - 0.1) race.step();
    // The back row has rolled up to the line.
    expect(race.entries[3].car.proj.s).toBeCloseTo(race.track.startS - 3, 0);
    while (race.phase !== 'over') race.step();
    const t = race.entries.filter((e) => e.finishTime !== null).map((e) => e.finishTime!);
    expect(Math.max(...t) - Math.min(...t)).toBeLessThan(INTERVAL * 2.5);
  }, 30000);
});

describe('cat and mouse', () => {
  const at = (gap: number, s = 600) => { const race = new Race(cfg({ mode: 'chase', entries: [me, ai('Cat', 0.5)] })); go(race); race.entries[0].car.placeAt(s, 0); race.entries[1].car.placeAt(s - gap, 0); race.step(); return race; };
  it('is won by getting clean away', () => {
    expect(at(AWAY - 10).verdict).toBeNull();
    const race = at(AWAY + 5);
    expect(race.verdict).toBe(0);
    expect(race.standings()[0]).toBe(race.entries[0]);
    expect(race.phase).toBe('over');
  });
  it('is decided by the gap at the line otherwise', () => {
    const end = new Race(cfg({ mode: 'chase', entries: [me, ai('Cat', 0.5)] })).track.finishS + 1;
    expect(at(CAUGHT + 10, end).verdict).toBe(0);
    expect(at(CAUGHT - 10, end).verdict).toBe(1);
  });
  it('is lost by being overtaken, and works with the player behind', () => {
    const race = new Race(cfg({ mode: 'chase', lead: 1, entries: [me, ai('Mouse', 0.5)] }));
    expect(race.entries[1].car.proj.s).toBeGreaterThan(race.entries[0].car.proj.s);
    go(race);
    for (let i = 0; i < 200; i++) { race.entries[1].car.placeAt(400, -2); race.entries[0].car.placeAt(415, 2); race.step(); }
    expect(race.verdict).toBe(0);
  });
  it('gives neither end much of an advantage', () => {
    let mouse = 0; const n = 12;
    for (let i = 0; i < n; i++) if (simulate(cfg({ seed: `c${i}`, length: 1900, mode: 'chase', entries: [ai('A', 0.5), ai('B', 0.5)] })).verdict === 0) mouse++;
    expect(mouse).toBeGreaterThan(1); expect(mouse).toBeLessThan(n - 1);
  }, 60000);
});

describe('drift battles', () => {
  it('pay the one behind for staying close, and nothing for going in front', () => {
    const race = new Race(cfg({ mode: 'battle', entries: [ai('Lead', 0.5), me] })), [a, b] = race.entries;
    const worth = (gap: number) => { a.car.placeAt(500, 0); b.car.placeAt(500 - gap, 0); return race.worth(b); };
    expect(worth(6)).toBeGreaterThan(worth(20)); expect(worth(20)).toBeGreaterThan(worth(70)); expect(worth(-10)).toBe(0);
  });
  it('go to points', () => {
    const race = new Race(cfg({ mode: 'battle', entries: [ai('A', 0.5), ai('B', 0.5)] })), [a, b] = race.entries;
    a.finishTime = 60; a.driftScore = 100; b.finishTime = 61; b.driftScore = 200;
    expect(race.standings()[0]).toBe(b);
  });
});

describe('teams', () => {
  it('score places, and first home settles a draw', () => {
    const race = new Race(cfg({ entries: [me, ai('Mate', 0.5), ai('X', 0.5), ai('Y', 0.5)].map((e, i) => ({ ...e, team: i < 2 ? 0 : 1 })) })), set = (t: (number | null)[]) => { race.phase = 'over'; race.entries.forEach((e, i) => { e.finishTime = t[i]; e.out = t[i] === null; }); return race.teams()!; };
    expect(set([1, 4, 2, 3])).toEqual({ mine: 6, theirs: 5, won: true });
    expect(set([3, 4, 1, 2]).won).toBe(false);
    // A win counts even if the friend never arrived.
    expect(set([1, null, 2, 3])).toEqual({ mine: 5, theirs: 5, won: true });
    expect(new Race(cfg({ entries: [me, ai('A', 0.5)] })).teams()).toBeNull();
  });
});

describe('the police', () => {
  const chase = (patrol: number | undefined, skill: number, until: (r: Race) => boolean, seed = 'c1') => {
    const race = new Race(cfg({ seed, length: 1900, entries: [me], sites: [{ id: 0, kind: 'police', at: 0.2, side: 1, variant: 0.5, patrol }] })), e = race.entries[0], tape = new Rewinder(race), rec = new Recording(race.config, e.car.assists);
    const d = new AiDriver({ name: 'p', skill, aggression: 0.4 }, race.line, race.surface, TYRES.street, e.car.spec, 'x');
    while (race.phase !== 'over' && race.time < 300 && !until(race)) { Object.assign(e.controls, d.update(SIM_DT, e.car, [e.car], e.finishTime !== null, race.phase === 'racing')); tape.tick(rec.steps); rec.push(e.controls, false); race.step(); }
    return { race, tape, rec };
  };
  it('only give chase where they have been waiting for you', () => {
    expect(chase(undefined, 0.6, () => false).race.entries[0].tally).toMatchObject({ tickets: 1 });
    expect(chase(undefined, 0.6, (r) => !!r.police).race.police).toBeNull();
    expect(chase(0.9, 0.6, (r) => !!r.police).race.police).toBeTruthy();
  }, 30000);
  it('pull over someone who stops, and can be rewound', () => {
    const { race, tape } = chase(0.9, 0.6, (r) => !!r.police), e = race.entries[0];
    let step = Math.round(race.time * 120) + 360;
    for (let i = 0; i < 120 * 20 && !e.out; i++) { Object.assign(e.controls, { throttle: 0, brake: e.car.u > 1 ? 1 : 0, steer: 0, handbrake: true }); tape.tick(step++); race.step(); }
    expect(e.dq).toBe('Pulled over by the police');
    expect(tape.back(4)).not.toBeNull();
    expect(e.out).toBe(false); expect(e.dq).toBeNull(); expect(race.bust).toBeLessThan(1);
  }, 30000);
  it('replay exactly', () => {
    const { race, rec } = chase(0.88, 0.4, (r) => r.time > 45), again = rec.race();
    for (let i = 0; i < rec.steps; i++) { rec.read(i, again.entries[0].controls); again.step(); }
    expect(again.entries[0].car.x).toBe(race.entries[0].car.x);
    expect(again.bust).toBe(race.bust);
    expect(again.road.sites[0].s).toBe(race.road.sites[0].s);
  }, 30000);
});

describe('car setup', () => {
  const pad = flatPad(4000), dry = new RoadSurface({ weather: 'dry', time: 'day', season: 'summer' }, 'pad', pad), wet = new RoadSurface({ weather: 'rain', time: 'day', season: 'summer' }, 'pad', pad);
  const parts = { gears: 1, brakes: 1, suspension: 2, chassis: 1, aero: 2 }, car = (id: string, k: number) => specOf({ carId: 'cigale', upgrades: parts, tune: { [id]: k } });
  it('gives something up at each end', () => {
    expect(skidpad(car('camber', 2), pad, dry).g).toBeGreaterThan(skidpad(car('camber', -2), pad, dry).g);
    expect(brakeTest(car('camber', 2), pad, dry)).toBeGreaterThan(brakeTest(car('camber', -2), pad, dry));
    expect(skidpad(car('wing', 2), pad, dry).g).toBeGreaterThan(skidpad(car('wing', -2), pad, dry).g);
    expect(launchTest(car('wing', 2), pad, dry).t160).toBeGreaterThan(launchTest(car('wing', -2), pad, dry).t160);
    expect(brakeTest(car('springs', 2), pad, dry)).toBeLessThan(brakeTest(car('springs', -2), pad, dry));
    expect(brakeTest(car('springs', 2), pad, wet)).toBeGreaterThan(brakeTest(car('springs', -2), pad, wet));
    expect(car('gearing', -2).finalDrive).toBeGreaterThan(car('gearing', 2).finalDrive);
  });
  it('needs the right part, costs nothing and survives a save', () => {
    const c = Career.start('tune', 0), own = c.car!, before = c.s.money;
    expect(() => c.tune(own, 'gearing', 1)).toThrow();
    own.upgrades.gears = 1;
    c.tune(own, 'gearing', 9);
    expect(own.tune).toEqual({ gearing: 2 });
    expect(c.s.money).toBe(before);
    const back = new Career(JSON.parse(JSON.stringify(c.s)));
    expect(specOf(back.car!).finalDrive).toBeLessThan(specOf(newCar(9, own.carId)).finalDrive);
    c.tune(own, 'gearing', 0);
    expect(own.tune).toBeUndefined();
    expect(TUNING.length).toBe(6);
  });
});

/** A made-up result with everybody home, the player at `place`. */
const result = (n: number, place: number, into: Record<number, number> = {}, o: Partial<Outcome> = {}, p: Partial<NonNullable<Outcome['player']>> = {}): Outcome => {
  const order = Array.from({ length: n - 1 }, (_, i) => i + 1); order.splice(place - 1, 0, 0);
  return { order, finished: order.map(() => true), times: order.map(() => 80), player: { damage: { front: 0, rear: 0, left: 0, right: 0 }, lamps: [1, 1], wear: 0.1, hit: 0, wrecked: false, writtenOff: false, tally: { bumps: 0, scrapes: 0, smashes: 0, scares: 0, tickets: 0, into }, ...p }, ...o };
};
const race = (c: Career, o: Offer, out: Outcome) => { c.s.money = 9000; c.begin({ kind: 'race', offer: o }); return c.finish(out); };
const on = (c: Career, pass: number): Offer => ({ ...c.offers().find((o) => o.kind === 'meet')!, pass });

describe('heat', () => {
  it('builds on a pass raced night after night, and fades when left alone', () => {
    const c = Career.start('heat', 0), levels: number[] = [];
    for (let i = 0; i < 6; i++) { const o = on(c, 1); race(c, o, result(o.rivals.length + 1, 1)); levels.push(c.heat(1)); }
    expect(levels[0]).toBe(0); expect(levels.at(-1)).toBe(2);
    expect(c.heat(0)).toBe(0);
    const law = c.sites({ pass: 1, direction: 'downhill', time: 'night' }).filter((x) => x.patrol);
    expect(law).toHaveLength(1);
    for (let i = 0; i < 12; i++) c.rest();
    expect(c.heat(1)).toBe(0);
    expect(c.sites({ pass: 1, direction: 'downhill', time: 'night' }).some((x) => x.patrol)).toBe(false);
  });
  it('costs money and the car for a few days if they catch you', () => {
    const c = Career.start('bust', 0), o = on(c, 2);
    c.s.heat[c.s.region.passes[2].seed] = 5;
    const out = result(o.rivals.length + 1, o.rivals.length + 1, {}, {}, { dq: 'Pulled over by the police' });
    out.finished[0] = false;
    const rep = race(c, o, out);
    expect(rep.lines.some(([k, v]) => k === 'Fine for street racing' && v.startsWith('-'))).toBe(true);
    expect(c.grounded()).toMatch(/2 days/);
    expect(c.heat(2)).toBe(0);
    c.rest(); c.rest();
    expect(c.grounded()).toBeNull();
    expect(c.car!.upgrades).toEqual({});
  });
});

describe('friends', () => {
  it('are made by racing cleanly, and lost by hitting them', () => {
    const c = Career.start('pals', 0), o = on(c, 0), x = c.racer(o.rivals[0]);
    for (let i = 0; i < 3; i++) race(c, { ...o, pass: i }, result(o.rivals.length + 1, 1));
    expect(c.bond(x)).toBe(1);
    race(c, o, result(o.rivals.length + 1, 1, { 1: 2 }));
    expect(c.bond(x)).toBe(0);
    expect(c.grudge(x)).toBe(1);
  });
  it('race on your side, and share the result', () => {
    const c = Career.start('two', 0), pal = c.s.region.racers[6];
    pal.bond = 1.5;
    let o: Offer | undefined;
    for (let i = 0; i < 20 && !o; i++) { o = c.offers().find((y) => y.kind === 'team'); if (!o) c.rest(); }
    expect(o!.friends).toContain(pal.id);
    const config = c.configFor({ kind: 'race', offer: o! });
    expect(config.entries.map((e) => e.team)).toEqual([0, 0, 1, 1]);
    const sim = new Race(config);
    expect(outcomeOf(sim, true).team).toBeDefined();
    const before = pal.bond!, rep = race(c, o!, result(4, 3, {}, { team: { mine: 7, theirs: 4, won: true } }));
    expect(rep.title).toBe('Your side wins');
    expect(c.s.stats.wins).toBe(1);
    expect(pal.bond!).toBeGreaterThan(before);
  });
  it('warn you about the police, and follow you to the next region', () => {
    const c = Career.start('move', 0), pal = c.s.region.racers[6];
    pal.bond = 2.2;
    c.s.heat[c.s.region.passes[0].seed] = 5;
    const o = on(c, 0), config = c.configFor({ kind: 'race', offer: o }), law = config.sites!.filter((x) => x.kind === 'police').map((x) => x.id);
    expect(law.length).toBeGreaterThan(0);
    for (const id of law) expect(config.known).toContain(id);
    c.s.proBeaten = true;
    c.moveOn();
    const here = c.s.region.racers.find((x) => x.name === pal.name)!;
    expect(here.followed).toBe(true);
    expect(c.bond(here)).toBe(2);
    expect(new Set(c.s.region.racers.map((x) => x.id)).size).toBe(c.s.region.racers.length);
  });
});

describe('everybody else', () => {
  it('race, buy cars and get hurt, without running away from you', () => {
    const c = Career.start('life', 0), was = structuredClone(c.s.region.racers), said = new Set<string>();
    for (let i = 0; i < 60; i++) { c.s.money = 2000; c.rest(); c.s.news.forEach((n) => said.add(n.text)); }
    const now = c.s.region.racers, mean = (xs: typeof now) => xs.reduce((a, x) => a + x.skill, 0) / xs.length;
    expect(now.some((x, i) => x.carId !== was[i].carId)).toBe(true);
    expect(now.some((x) => x.outUntil > 0)).toBe(true);
    expect(mean(now)).toBeGreaterThanOrEqual(mean(was)); expect(mean(now) - mean(was)).toBeLessThan(0.05);
    expect(said.size).toBeGreaterThan(1);
    expect(c.s.news.length).toBeLessThanOrEqual(8);
  });
  it('is the same after reloading', () => {
    const a = Career.start('same', 0), b = new Career(JSON.parse(JSON.stringify(a.s)));
    for (let i = 0; i < 20; i++) { a.rest(); b.rest(); }
    expect(b.s).toEqual(a.s);
  });
});

it('opens saves from before any of this', () => {
  const s = JSON.parse(JSON.stringify(Career.start('old', 0).s));
  delete s.heat; delete s.news;
  const c = new Career(s);
  for (let i = 0; i < 5; i++) { expect(c.offers().length).toBeGreaterThan(2); c.rest(); }
  expect(c.heat(0)).toBe(0);
});
