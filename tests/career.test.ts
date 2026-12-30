import { describe, expect, it } from 'vitest';
import * as B from '../src/career/balance';
import { Career, outcomeOf, type Activity, type Outcome } from '../src/career/career';
import { damageOf, newCar, repairCost, specOf, UPGRADES } from '../src/career/garage';
import { combine, injuryFrom } from '../src/career/injury';
import { allows, makeRegion, weatherOn } from '../src/career/world';
import { CARS, performanceIndex } from '../src/sim/cars';
import { Race, simulate } from '../src/sim/race';

const start = (run = 'test') => Career.start(run, 0);
/** A made-up result: the player's place, and how they fared. */
const result = (n: number, place: number, o: Partial<NonNullable<Outcome['player']>> = {}): Outcome => {
  const others = Array.from({ length: n - 1 }, (_, i) => i + 1), order = [...others];
  order.splice(place - 1, 0, 0);
  const player = { damage: { front: 0, rear: 0, left: 0, right: 0 }, lamps: [1, 1] as [number, number], wear: 0.1, hit: 0, wrecked: false, writtenOff: false, ...o };
  const finished = order.map((_, i) => !(i === 0 && player.wrecked));
  return { order, finished, times: finished.map((f) => (f ? 80 : null)), player };
};
const paid = (c: Career) => c.offers().find((o) => o.stake > 0 && !c.blocked(o))!;

describe('a region', () => {
  it('has five permanent passes that are the same every time', () => {
    const a = makeRegion('r', 0), b = makeRegion('r', 0);
    expect(a.passes).toEqual(b.passes);
    expect(new Set(a.passes.map((p) => p.name)).size).toBe(5);
    expect(makeRegion('r', 1).passes[0].seed).not.toBe(a.passes[0].seed);
  });
  it('gets harder and quicker as you go', () => {
    const level = (i: number) => { const r = makeRegion('r', i); return { skill: r.racers.reduce((a, x) => a + x.skill, 0) / 11, pi: r.racers.reduce((a, x) => a + performanceIndex(specOf(x)), 0) / 11 }; };
    for (let i = 1; i <= B.LAST_REGION; i++) { expect(level(i).skill).toBeGreaterThan(level(i - 1).skill); expect(level(i).pi).toBeGreaterThan(level(i - 1).pi); }
  });
});

describe('a day', () => {
  it('always offers a free open meet and a paid race the car can enter', () => {
    for (let k = 0; k < 6; k++) {
      const c = start(`d${k}`);
      for (let d = 0; d < 12; d++) {
        const offers = c.offers();
        expect(offers[0].stake).toBe(0);
        expect(c.blocked(offers[0])).toBeNull();
        expect(offers.some((o) => o.stake > 0 && allows(o.rule, specOf(c.car!)))).toBe(true);
        for (const o of offers) {
          expect(o.rivals.length).toBeGreaterThanOrEqual(1);
          expect(o.rivals.length).toBeLessThanOrEqual(5);
          for (const id of o.rivals) expect(allows(o.rule, specOf(c.racer(id)))).toBe(true);
        }
        c.rest();
      }
    }
  });
  it('does not change if you look twice or reload', () => {
    const c = start();
    const again = new Career(JSON.parse(JSON.stringify(c.s)));
    expect(again.offers()).toEqual(c.offers());
    expect(again.match()).toEqual(c.match());
  });
  it('brings snow only in winter', () => {
    for (let d = 1; d < 80; d++) if (['snow', 'ice'].includes(weatherOn('w', d))) expect(Math.floor((d - 1) / 7) % 4).toBe(3);
  });
});

describe('racing for money', () => {
  it('takes the stake up front and pays the winner', () => {
    const c = start(), o = paid(c), before = c.s.money;
    c.begin({ kind: 'race', offer: o });
    expect(c.s.money).toBe(before - o.stake);
    const rep = c.finish(result(o.rivals.length + 1, 1));
    expect(c.s.money).toBe(before - o.stake + o.prizes[0] - B.LIVING(0));
    expect(c.s.rep).toBe(o.rep[0]);
    expect(c.s.day).toBe(2);
    expect(rep.tone).toBe('good');
  });
  it('makes walking away cost the stake', () => {
    const c = start(), o = paid(c), before = c.s.money;
    c.begin({ kind: 'race', offer: o });
    // The window is closed and the game reopened.
    const reopened = new Career(JSON.parse(JSON.stringify(c.s)));
    expect(reopened.s.pending).not.toBeNull();
    reopened.forfeit();
    expect(reopened.s.money).toBe(before - o.stake - B.LIVING(0));
    expect(reopened.s.pending).toBeNull();
  });
  it('carries damage, wear and injuries home', () => {
    const c = start(), o = paid(c);
    c.begin({ kind: 'race', offer: o });
    c.finish(result(o.rivals.length + 1, 2, { damage: { front: 0.4, rear: 0, left: 0.1, right: 0 }, lamps: [0, 1], wear: 0.3, hit: 10 }));
    expect(damageOf(c.car!)).toBeGreaterThan(0.2);
    expect(c.car!.lamps[0]).toBe(0);
    expect(c.s.injury!.name).toBe('Bruised ribs');
    const cfg = c.configFor({ kind: 'practice', venue: { pass: 0, direction: 'downhill', time: 'night' } });
    const v = new Race(cfg).entries[0].car;
    expect(v.damage.front).toBeCloseTo(0.4);
    expect(v.wheels[0].wear).toBeCloseTo(0.3);
    expect(v.handicap).toBeGreaterThan(0);
  });
  it('ends the run when you wreck your only car and cannot buy another', () => {
    const broke = start(), rich = start();
    for (const [c, money] of [[broke, 0], [rich, 5000]] as const) {
      const o = c.offers()[0];
      c.s.money = money;
      c.begin({ kind: 'race', offer: o });
      c.finish(result(o.rivals.length + 1, 1, { wrecked: true, writtenOff: true, hit: 15 }));
      expect(c.s.cars).toHaveLength(0);
    }
    expect(broke.s.over?.won).toBe(false);
    expect(rich.s.over).toBeNull();
  });
});

describe('leaving the road', () => {
  it('ends the race, but keeps a car that can be mended', () => {
    const c = start('off'), o = c.offers().find((x) => x.stake === 0)!, uid = c.car!.uid;
    c.begin({ kind: 'race', offer: o });
    const rep = c.finish(result(o.rivals.length + 1, 1, { wrecked: true, hit: 3, damage: { front: 0.1, rear: 0, left: 0.2, right: 0 }, lamps: [0, 1] }));
    expect(rep.title).toBe('Did not finish');
    expect(c.car!.uid).toBe(uid);
    expect(c.car!.damage.left).toBeCloseTo(0.2);
    expect(c.car!.lamps[0]).toBe(0);
    expect(c.s.stats.wrecks).toBe(0);
    expect(c.s.injury).toBeNull();
  });
});

describe('the pro', () => {
  it('needs reputation, and beating them opens the next region', () => {
    const c = start();
    expect(c.proBlocked()).toMatch(/reputation/);
    c.s.rep = 500; c.s.money = 5000;
    expect(c.proBlocked()).toBeNull();
    c.begin({ kind: 'race', offer: c.proOffer() });
    c.finish(result(2, 2));
    expect(c.proBlocked()).toMatch(/Come back/);
    while (c.proBlocked()) c.rest();
    c.begin({ kind: 'race', offer: c.proOffer() });
    c.finish(result(2, 1));
    expect(c.s.proBeaten).toBe(true);
    c.moveOn();
    expect(c.r).toBe(1);
    expect(c.s.proBeaten).toBe(false);
  });
});

describe('betting', () => {
  const watch = (c: Career, on: number, amount: number): Activity => ({ kind: 'watch', match: c.match()!, bet: { on, amount } });
  it('pays the odds on a winner and nothing on a loser', () => {
    for (const hit of [true, false]) {
      const c = start(), m = c.match()!, before = c.s.money;
      c.begin(watch(c, hit ? 0 : 1, 200));
      const n = m.racers.length;
      c.finish({ order: Array.from({ length: n }, (_, i) => i), finished: Array(n).fill(true), times: Array(n).fill(80), player: null });
      expect(c.s.money).toBe(before - 200 + (hit ? Math.round(200 * m.odds[0]) : 0) - B.LIVING(0));
      expect(c.racer(m.racers[0]).seen).toBe(1);
    }
  });
  it('gives the bookmaker an edge', () => {
    for (let k = 0; k < 5; k++) { const m = start(`b${k}`).match()!; expect(m.odds.reduce((a, o) => a + 1 / o, 0)).toBeGreaterThan(1.03); }
  });
});

describe('the garage', () => {
  it('puts a car out of action while it is worked on', () => {
    const c = start();
    c.s.money = 20000;
    c.upgrade(c.car!, 'engine');
    expect(c.grounded()).toMatch(/workshop/);
    c.rest();
    expect(c.grounded()).toBeNull();
    expect(c.car!.upgrades.engine).toBe(1);
  });
  it('limits cars to the slots you own', () => {
    const c = start();
    c.s.money = 50000;
    expect(() => c.buyNew('tanuki')).toThrow(/space/);
    c.buySlot();
    c.buyNew('tanuki');
    expect(c.s.cars).toHaveLength(2);
  });
  it('makes every upgrade an improvement on every car it fits', () => {
    for (const car of CARS) for (const u of UPGRADES) {
      // Does nothing until you adjust it.
      if (u.id === 'gears') continue;
      if (u.allowed && !u.allowed(car)) continue;
      u.levels.forEach((_, i) => {
        const base = specOf({ carId: car.id, upgrades: {} }), s = specOf({ carId: car.id, upgrades: { [u.id]: i + 1 } });
        const better = performanceIndex(s) > performanceIndex(base) || s.rollPerG < base.rollPerG || (s.brakeMass ?? 1) > (base.brakeMass ?? 1) || s.lsdRear > base.lsdRear || s.lsdFront > base.lsdFront || (s.nitrous ?? 0) > 0 || s.downforce > base.downforce;
        expect(better, `${u.id} ${i + 1} on ${car.id}`).toBe(true);
      });
    }
  });
  it('charges more the worse the damage', () => {
    const a = newCar(1, 'raijin'), b = newCar(2, 'raijin');
    a.damage.front = 0.1; b.damage.front = 0.6;
    expect(repairCost(b)).toBeGreaterThan(repairCost(a) * 3);
  });
});

describe('injuries', () => {
  it('get worse with the hit, less with a cage, and stack', () => {
    expect(injuryFrom(3)).toBeNull();
    expect(injuryFrom(20)!.severity).toBeGreaterThan(injuryFrom(7)!.severity);
    expect(injuryFrom(14, 0.5)!.severity).toBeLessThan(injuryFrom(14)!.severity);
    expect(combine(injuryFrom(10), injuryFrom(10))!.days).toBeGreaterThan(injuryFrom(10)!.days);
  });
});

describe('six cars at once', () => {
  it('can be raced to a finish and fed back into the career', () => {
    const c = start('six'), o = c.offers()[0];
    const ids = c.s.region.racers.slice(0, 5).map((x) => x.id);
    c.begin({ kind: 'race', offer: { ...o, rivals: ids, prizes: [900, 400, 200, 100], rep: [15, 8, 5, 3, 2, 1], pass: 0 } });
    const cfg = c.configFor(c.s.pending!);
    // Let a computer drive the player's car.
    cfg.entries[0].driver = { name: 'Stand-in', skill: 0.8, aggression: 0.3 };
    const race = simulate(cfg, 400);
    expect(new Set(cfg.entries.map((e) => e.slot)).size).toBe(6);
    expect(race.entries.filter((e) => e.finishTime !== null).length).toBeGreaterThanOrEqual(4);
    c.finish(outcomeOf(race, true));
    expect(c.s.day).toBe(2);
  });
});

describe('knowing the road', () => {
  const solo = (o: Partial<Outcome> = {}, p: Partial<NonNullable<Outcome['player']>> = {}): Outcome => ({ ...result(1, 1, p), ...o });
  const tally = { bumps: 0, scrapes: 0, smashes: 0, scares: 0, tickets: 0, into: {} as Record<number, number> };

  it('unlocks the racing line pass by pass, with experience', () => {
    const c = start(), venue = { pass: 1, direction: 'downhill' as const, time: 'dusk' as const }, seen = [c.lineFor(1)];
    for (let i = 0; i < 6; i++) { c.begin({ kind: 'practice', venue }); c.finish(solo()); seen.push(c.lineFor(1)); }
    expect(seen).toEqual(['off', 'shape', 'shape', 'corners', 'corners', 'corners', 'on']);
    expect(c.lineFor(2)).toBe('off');
  });

  it('spends no day on a spotter run, but allows only one, and marks the race map', () => {
    const c = start('spot'), o = c.offers()[0], day = c.s.day;
    const cfg = c.begin({ kind: 'spotter', venue: o });
    expect(cfg.limit).toBeGreaterThan(60);
    const ids = cfg.sites!.map((s) => s.id).slice(0, 2);
    c.finish(solo({ found: ids }));
    expect(c.s.day).toBe(day);
    expect(c.spotterBlocked()).toMatch(/No time/);
    const race = c.configFor({ kind: 'race', offer: o });
    expect(race.known).toEqual(ids);
    expect(race.sites).toEqual(cfg.sites);
    c.rest();
    expect(c.spotted(o)).toBeNull();
    expect(c.spotterBlocked()).toBeNull();
  });

  it('pays for clean driving and charges for the other kind', () => {
    const drive = (t: Partial<typeof tally>) => {
      const c = start('style'), o = c.offers()[0];
      c.begin({ kind: 'race', offer: o });
      const rep = c.finish({ ...result(o.rivals.length + 1, 1, { tally: { ...tally, ...t }, drift: 0, topSpeed: 25 }), times: Array(o.rivals.length + 1).fill(500) });
      return { rep: c.s.rep, money: c.s.money, lines: rep.lines.map((l) => l[0]) };
    };
    const clean = drive({}), dirty = drive({ bumps: 4 }), rude = drive({ scares: 1 }), caught = drive({ tickets: 1 });
    expect(clean.lines).toContain('Clean run');
    expect(dirty.rep).toBeLessThan(clean.rep);
    expect(rude.rep).toBeLessThan(clean.rep);
    expect(caught.money).toBe(clean.money - B.FINE(0));
  });

  it('turns drift points into tips and rewinds', () => {
    const c = start('drift'), o = c.offers()[0], had = c.s.rewinds;
    c.begin({ kind: 'race', offer: o });
    c.finish(result(o.rivals.length + 1, 2, { tally, drift: B.DRIFT_PER_REWIND + 100, topSpeed: 25 }));
    expect(c.s.rewinds).toBe(had + 1);
    expect(c.s.drift).toBe(100);
  });

  it('gives medals for a safety touge', () => {
    const c = start('safe');
    let run = c.safety();
    while (!run) { c.rest(); run = c.safety(); }
    expect(run.target * 3.6).toBeGreaterThan(25);
    expect(run.target * 3.6).toBeLessThan(75);
    const before = c.s.money;
    const cfg = c.begin({ kind: 'safety', run });
    expect(cfg.sites!.length).toBeGreaterThan(2);
    c.finish(solo({ paper: { points: 90, most: 100 } }, { tally, drift: 0, topSpeed: 15 }));
    expect(c.s.money).toBe(before + run.pay[0] - B.LIVING(0));
  });

  it('opens saves from before all this', () => {
    const old = JSON.parse(JSON.stringify(start().s));
    for (const k of ['known', 'rewinds', 'drift', 'spot', 'style']) delete old[k];
    const c = new Career(old);
    expect(c.s.rewinds).toBe(B.START_REWINDS);
    expect(c.lineFor(0)).toBe('off');
  });
});

describe('a name for yourself', () => {
  const tally = (o: object = {}) => ({ bumps: 0, scrapes: 0, smashes: 0, scares: 0, tickets: 0, into: {}, ...o });
  const known = (run: string, style: Partial<Career['s']['style']>) => { const c = start(run); Object.assign(c.s.style, style); return c; };
  /** Fraction of nights something is true. */
  const nights = (c: Career, f: () => boolean, n = 40) => { let k = 0; for (let i = 0; i < n; i++) { if (f()) k++; c.rest(); } return k / n; };

  it('comes from how you drive, and fades', () => {
    const c = start('fame'), names: (string | undefined)[] = [];
    for (let i = 0; i < 5; i++) { const o = c.offers().find((x) => x.stake === 0)!; c.begin({ kind: 'race', offer: o }); c.finish({ ...result(o.rivals.length + 1, 2, { tally: tally(), drift: 0, topSpeed: 20 }), times: Array(o.rivals.length + 1).fill(500) }); names.push(c.fame()?.name); }
    expect(names[0]).toBeUndefined();
    expect(names.at(-1)).toBe('Gentleman');
    expect(c.s.style.clean).toBeLessThan(5);
  });

  it('brings a Drifter bigger crowds, purses and tips', () => {
    const plain = known('d', {}), drifter = known('d', { drift: 9 });
    const a = plain.offers().find((o) => o.stake)!, b = drifter.offers().find((o) => o.stake)!;
    expect(b.stake).toBe(a.stake);
    expect(b.prizes[0]).toBeGreaterThan(a.prizes[0]);
    expect(drifter.configFor({ kind: 'race', offer: b }).crowd!).toBeGreaterThan(plain.configFor({ kind: 'race', offer: a }).crowd! + 0.4);
  });

  it('brings a Gentleman invitations, which end if he forgets his manners', () => {
    const nobody = known('g', {});
    expect(nights(nobody, () => nobody.offers().some((o) => o.kind === 'invite'))).toBe(0);
    const c = known('g', { clean: 9 });
    const seen = nights(c, () => c.offers().some((o) => o.kind === 'invite'));
    expect(seen).toBeGreaterThan(0.6);
    for (const rude of [false, true]) {
      const g = known('g2', { clean: 9 });
      while (!g.offers().some((o) => o.kind === 'invite')) g.rest();
      const o = g.offers().find((x) => x.kind === 'invite')!, before = g.s.money;
      expect(o.stake).toBe(0);
      g.begin({ kind: 'race', offer: o });
      g.finish(result(o.rivals.length + 1, 1, { tally: tally(rude ? { bumps: 2, into: { 1: 2 } } : {}), drift: 0, topSpeed: 20 }));
      expect(g.s.money).toBe(before + (rude ? 0 : o.prizes[0]) - B.LIVING(0));
    }
  });

  it('gives a Menace room from the calm and trouble from the rest', () => {
    const c = known('m', { dirty: 7 }), calm = c.s.region.racers.reduce((a, b) => (a.aggression < b.aggression ? a : b)), hot = c.s.region.racers.reduce((a, b) => (a.aggression > b.aggression ? a : b));
    expect(c.fame()).toEqual({ name: 'Menace', level: 3 });
    expect(c.wary(calm)).toBe(true);
    expect(c.wary(hot)).toBe(false);
    expect(c.grudge(hot)).toBeGreaterThan(0);
  });

  it('keeps grudges, offers a way to settle them, and lets time cool them', () => {
    const c = start('grudge'), x = c.s.region.racers.reduce((a, b) => (a.aggression > b.aggression ? a : b));
    const race = (into: Record<number, number>) => { const o = { ...c.offers().find((q) => q.kind === 'meet')!, rivals: [x.id], prizes: [100], rep: [5, 1] }; c.begin({ kind: 'race', offer: o }); return c.finish(result(2, 1, { tally: tally({ bumps: 3, into }), drift: 0, topSpeed: 20 })); };
    race({ 1: 3 });
    expect(c.grudge(x)).toBe(1);
    race({ 1: 3 });
    expect(c.grudge(x)).toBe(2);
    let match = null;
    for (let i = 0; i < 5 && !match; i++) { match = c.offers().find((o) => o.kind === 'grudge') ?? null; if (!match) c.rest(); }
    expect(match!.rivals).toEqual([x.id]);
    expect(c.configFor({ kind: 'race', offer: match! }).entries[1].driver!.grudge).toBe(2);
    c.s.money = 5000;
    c.begin({ kind: 'race', offer: match! });
    c.finish(result(2, 1, { tally: tally(), drift: 0, topSpeed: 20 }));
    expect(c.grudge(x)).toBe(0);
    race({ 1: 3 });
    for (let i = 0; i < B.GRUDGE_COOLS; i++) c.rest();
    expect(c.grudge(x)).toBe(0);
  });

  it('sends your worst enemy after you to the next region', () => {
    const c = start('foe'), x = c.s.region.racers[4];
    x.grudge = 3; x.cooled = c.s.day; c.s.proBeaten = true;
    c.moveOn();
    const foe = c.s.region.racers.find((r) => r.followed)!;
    expect(foe.name).toBe(x.name);
    expect(foe.skill).toBeGreaterThanOrEqual(x.skill);
    expect(c.grudge(foe)).toBe(3);
    expect(c.racer(foe.id)).toBe(foe);
  });
});
