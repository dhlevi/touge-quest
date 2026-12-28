import { describe, expect, it } from 'vitest';
import * as B from '../src/career/balance';
import { Career } from '../src/career/career';
import { fogDay, makeRegion, nextSeason, quarterOn, sensibleTyre, weatherOn } from '../src/career/world';
import { carById } from '../src/sim/cars';
import { RoadSurface, TYRES } from '../src/sim/conditions';
import { COUNTRIES, speedText, type Country, type CountryId } from '../src/sim/country';
import { LiveRoad, rollSites, type SiteConfig } from '../src/sim/hazards';
import { Race, simulate, type RaceConfig } from '../src/sim/race';
import { Rng } from '../src/sim/rng';
import { Track } from '../src/sim/track';
import { neutral, Vehicle } from '../src/sim/vehicle';

const all = Object.values(COUNTRIES) as Country[];
const base = (o: Partial<RaceConfig> = {}): RaceConfig => ({
  seed: 'momiji', length: 1500, direction: 'downhill', conditions: { weather: 'dry', time: 'day', season: 'summer' },
  entries: [{ carId: 'suzume', tyre: 'street', driver: { name: 'A', skill: 0.7, aggression: 0.3 } }], ...o,
});

describe('countries', () => {
  it.each(all.map((c) => [c.id, c] as [CountryId, Country]))('%s has everything it needs', (id, c) => {
    expect(c.id).toBe(id);
    expect(c.year).toHaveLength(4);
    for (const x of c.year) expect(x.rain + x.snow + x.ice).toBeLessThan(1);
    expect(new Set(c.year.map((x) => x.name)).size).toBe(4);
    for (const p of [...c.regions, ...c.words, ...c.people, ...c.pros, ...(c.coast.share ? c.coast.words : []), c.blurb]) expect(p).toMatch(/^\S(.*\S)?$/);
    expect(new Set(c.words).size).toBe(c.words.length);
    expect(new Set(c.people).size).toBe(c.people.length);
    expect(c.people.length).toBeGreaterThan(20);
    expect(new Set(c.regions).size).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < 5; i++) {
      const r = makeRegion('t', i, id);
      expect(new Set(r.passes.map((p) => p.name)).size).toBe(5);
      expect(r.passes[0].road).toBe('tarmac');
      expect(r.pro.name).toBe(c.pros[i]);
      expect(new Set(r.racers.map((x) => x.name)).size).toBe(11);
    }
  });

  it('have their own weather', () => {
    const days = (f: (d: number) => boolean) => { let n = 0; for (let d = 1; d <= 560; d++) if (f(d)) n++; return n / 560; };
    const wet = (id: CountryId) => days((d) => weatherOn('w', d, id) === 'rain'), white = (id: CountryId) => days((d) => ['snow', 'ice'].includes(weatherOn('w', d, id)));
    expect(white('egypt')).toBe(0); expect(white('saudi')).toBe(0); expect(white('brazil')).toBe(0);
    expect(wet('egypt')).toBeLessThan(0.05);
    expect(wet('england')).toBeGreaterThan(wet('italy'));
    expect(white('canada')).toBeGreaterThan(white('japan'));
    for (let d = 1; d < 200; d++) expect(fogDay('w', d, 'egypt')).not.toBe('cloud');
    for (const id of ['nigeria', 'indonesia', 'kenya', 'tunisia'] as CountryId[]) expect(white(id)).toBe(0);
    for (const id of ['sweden', 'russia', 'southkorea', 'turkey', 'morocco'] as CountryId[]) expect(white(id)).toBeGreaterThan(0.08);
    // Rain settles the dust.
    for (let d = 1; d < 400; d++) if (weatherOn('w', d, 'nigeria') === 'rain') expect(fogDay('w', d, 'nigeria')).toBeUndefined();
  });

  it('drive on their own side', () => {
    const lane = (country: CountryId) => {
      const track = new Track({ seed: 'x', length: 1300, direction: 'downhill' }), surface = new RoadSurface({ weather: 'dry', time: 'day', season: 'summer', country }, 'x', track);
      const site = (id: number, kind: SiteConfig['kind']): SiteConfig => ({ id, kind, at: 0.3 + id * 0.3, side: 1, variant: 0.2 });
      return new LiveRoad(track, surface, [site(0, 'traffic'), site(1, 'oncoming')]).sites.map((s) => Math.sign(s.bodies[0].d));
    };
    expect(lane('japan')).toEqual([-1, 1]);
    expect(lane('india')).toEqual([-1, 1]);
    expect(lane('canada')).toEqual([1, -1]);
    for (const id of ['australia', 'newzealand', 'indonesia', 'kenya'] as CountryId[]) expect(lane(id)).toEqual([-1, 1]);
    for (const id of ['china', 'southkorea', 'nigeria', 'morocco', 'tunisia', 'sweden', 'russia', 'turkey'] as CountryId[]) expect(lane(id)).toEqual([1, -1]);
    expect(speedText(COUNTRIES.england, 26.82)).toBe('60 mph');
    expect(speedText(COUNTRIES.france, 27.78)).toBe('100 km/h');
  });

  it('put their own trouble on the road', () => {
    const count = (id: CountryId, kind: string) => { let n = 0; for (let i = 0; i < 60; i++) n += rollSites(new Rng(`${i}`), 2000, 0.4, { country: COUNTRIES[id], road: 'tarmac' }).filter((s) => s.kind === kind).length; return n; };
    expect(count('india', 'pothole')).toBeGreaterThan(count('japan', 'pothole') * 3);
    expect(count('saudi', 'sand')).toBeGreaterThan(60);
    expect(count('england', 'sand')).toBe(0);
    // What was already there keeps its place and number.
    const old = rollSites(new Rng('n'), 2000, 0.4);
    expect(rollSites(new Rng('n'), 2000, 0.4, { country: COUNTRIES.india, road: 'gravel' }).slice(0, old.length)).toEqual(old);
  });
});

describe('loose and rough roads', () => {
  it('keep the shape of the road, whatever it is surfaced with', () => {
    const plain = new Track({ seed: 'q', length: 1500, direction: 'downhill' }), gravel = new Track({ seed: 'q', length: 1500, direction: 'downhill', road: 'gravel' }), mixed = new Track({ seed: 'q', length: 1500, direction: 'downhill', road: 'mixed' });
    expect(gravel.x).toEqual(plain.x);
    expect(plain.looseShare).toBe(0);
    expect(gravel.looseShare).toBeGreaterThan(0.99);
    expect(mixed.looseShare).toBeGreaterThan(0.1); expect(mixed.looseShare).toBeLessThan(0.8);
    expect(plain.bumps).toHaveLength(0);
    expect(gravel.bumps.length).toBeGreaterThan(3);
  });

  it('reward the right tyre', () => {
    const time = (tyre: 'street' | 'gravel', road: 'tarmac' | 'gravel') => ['a', 'b', 'c'].reduce((n, seed) => n + (simulate(base({ seed, road, entries: [{ carId: 'tanuki', tyre, driver: { name: 'A', skill: 0.5, aggression: 0.2 } }] })).entries[0].finishTime ?? 300), 0);
    expect(time('gravel', 'gravel')).toBeLessThan(time('street', 'gravel') * 0.95);
    expect(time('street', 'tarmac')).toBeLessThan(time('gravel', 'tarmac'));
    expect(sensibleTyre('dry', 'gravel')).toBe('gravel');
    expect(sensibleTyre('snow', 'gravel')).toBe('winter');
    expect(TYRES.gravel.loose).toBeGreaterThan(TYRES.street.loose);
  }, 30000);

  it('go light over a crest and heavy in a dip', () => {
    const track = new Track({ seed: 'q', length: 2500, direction: 'downhill', road: 'gravel' }), surface = new RoadSurface({ weather: 'dry', time: 'day', season: 'summer' }, 'q', track);
    const load = (s: number, v: number) => {
      const car = new Vehicle(carById('suzume'), 'street', track, surface);
      car.placeAt(s, 0); car.vx = Math.cos(car.yaw) * v; car.vz = Math.sin(car.yaw) * v;
      car.step(1 / 120, neutral());
      return car.wheels.reduce((a, w) => a + w.load, 0);
    };
    const crest = track.bumps.find((b) => b.height > 0)!, dip = track.bumps.find((b) => b.height < 0)!;
    expect(load(crest.s, 28)).toBeLessThan(load(crest.s, 5) * 0.8);
    expect(load(dip.s, 28)).toBeGreaterThan(load(dip.s, 5) * 1.15);
  });

  it('hurt when a wheel finds a pothole at speed, and only then', () => {
    const through = (v: number) => {
      const race = new Race(base({ road: 'tarmac', entries: [{ carId: 'suzume', tyre: 'street' }], sites: [{ id: 0, kind: 'pothole', at: 0.2, side: 1, variant: 0.5 }] })), { car } = race.entries[0], hole = race.surface.holes[0];
      while (race.phase === 'countdown') race.step();
      car.placeAt(hole.s - 6, hole.d - car.spec.track / 2);
      car.vx = Math.cos(car.yaw) * v; car.vz = Math.sin(car.yaw) * v;
      let hits = 0;
      for (let i = 0; i < 70; i++) { race.step(); hits += car.impacts.filter((x) => x.kind === 'hole').length; }
      return { hits, damage: car.totalDamage };
    };
    expect(through(24).hits).toBeGreaterThan(0);
    expect(through(24).damage).toBeGreaterThan(0.003);
    expect(through(24).damage).toBeLessThan(0.15);
    expect(through(4).damage).toBe(0);
  });

  it('replay the same', () => {
    const run = () => simulate(base({ road: 'mixed', conditions: { weather: 'rain', time: 'dusk', season: 'summer', country: 'india' }, sites: rollSites(new Rng('r'), 1500, 0.8, { country: COUNTRIES.india, road: 'mixed' }) })).entries[0];
    expect(run().finishTime).toBe(run().finishTime);
    expect(run().car.x).toBe(run().car.x);
  }, 30000);
});

describe('moving on', () => {
  it('takes you to the next season, in the same country, with some backing', () => {
    const c = Career.start('move', 0, 'canada');
    c.s.day = 17; c.s.proBeaten = true; c.s.money = 1000; c.s.injury = { name: 'Stiff neck', days: 2, severity: 0.1 };
    const before = quarterOn(17, 'canada').name;
    c.moveOn();
    expect(c.s.day).toBe(nextSeason(17));
    expect(c.s.day).toBe(22);
    expect(quarterOn(c.s.day, 'canada').name).not.toBe(before);
    expect(c.s.region.country).toBe('canada');
    expect(c.s.injury).toBeNull();
    // The trip itself costs nothing.
    expect(c.s.money).toBe(1000 + B.SPONSOR(1));
  });

  it('opens saves from before there were countries', () => {
    const c = Career.start('old', 0), s = JSON.parse(JSON.stringify(c.s));
    delete s.region.country; for (const p of s.region.passes) delete p.road;
    const d = new Career(s);
    expect(d.country.id).toBe('japan');
    const o = d.offers()[0];
    expect(() => new Race(d.configFor({ kind: 'race', offer: o }))).not.toThrow();
  });
});
