import { CARS, carClass, CLASSES, type CarSpec } from '../sim/cars';
import { t } from '../text';
import type { Conditions, FogKind, TimeOfDay, TyreId, Weather } from '../sim/conditions';
import type { Origin } from '../sim/cars';
import { countryOf, type CountryId, type Quarter, type RoadKind } from '../sim/country';
import { lerp } from '../sim/math';
import { passIdentity } from '../sim/names';
import { Rng } from '../sim/rng';
import type { Direction } from '../sim/track';
import { DAYS_PER_SEASON, LAST_REGION } from './balance';
import type { Upgrades } from './garage';

/** Regions, their permanent passes, the people who race there, and the weather. */

export interface Pass { seed: string; name: string; route: number; length: number; /** Missing in old saves: tarmac. */ road?: RoadKind; coast?: boolean }
export interface Racer {
  id: string;
  name: string;
  skill: number;
  aggression: number;
  carId: string;
  upgrades: Upgrades;
  /** What the street thinks of them, which may be wrong. Odds are set from this. */
  reputed: number;
  /** Times you have seen them drive. */
  seen: number;
  wins: number;
  starts: number;
  /** Day they are back after a crash. */
  outUntil: number;
  pro?: boolean;
  /** 0..3: how much they have against you, and when they last cooled off. */
  grudge?: number;
  cooled?: number;
  /** 0..3: how well you get on. Whole numbers matter: see BOND in balance.ts. */
  bond?: number;
  /** Put by for a better car, and how many times they have changed something since you met. */
  savings?: number;
  changes?: number;
  /** Followed you here from the last region. */
  followed?: boolean;
}
export interface Region { index: number; country?: CountryId; name: string; passes: Pass[]; racers: Racer[]; pro: Racer }

const PROS = [
  { skill: 0.6, carId: 'kitsune', upgrades: { suspension: 1, diff: 1 } },
  { skill: 0.69, carId: 'yamaneko', upgrades: { suspension: 1 } },
  { skill: 0.78, carId: 'tsubame', upgrades: { suspension: 1 } },
  { skill: 0.85, carId: 'ryujin', upgrades: { suspension: 1, brakes: 1 } },
  { skill: 0.96, carId: 'tengu', upgrades: { engine: 2, suspension: 3, brakes: 2, weight: 1 } },
] satisfies { skill: number; carId: string; upgrades: Upgrades }[];
/** Price band of the cars people drive in each region. */
export const BAND: [number, number][] = [[0, 7500], [3000, 15000], [7000, 26000], [14000, 42000], [22000, 1e9]];

export function makeRegion(run: string, index: number, country: CountryId = 'japan'): Region {
  const land = countryOf(country), roads = new Rng(`${run}:roads:${index}`);
  const rng = new Rng(`${run}:region:${index}`), r = Math.min(index, LAST_REGION);
  const lengths = [1300, 1600, 1900, 2300, 3000];
  const used = new Set<string>();
  const passes = lengths.map((length, i) => {
    let seed = '', id = passIdentity('x', country);
    for (let k = 0; k < 20; k++) { seed = `${run}-${index}-${i}-${k}`; id = passIdentity(seed, country); if (!used.has(id.name)) break; }
    used.add(id.name);
    // The first pass anyone shows you is always sealed.
    const x = roads.next(), road: RoadKind = i === 0 ? 'tarmac' : x < land.gravel ? 'gravel' : x < land.gravel + land.mixed ? 'mixed' : 'tarmac';
    return { seed, length, ...id, road };
  });
  // Some run along the sea, most of them if the region is named after it.
  const name = land.regions[index % land.regions.length], shore = new Rng(`${run}:shore:${index}`), share = land.coast.share && /coast|shore|cost|côte|riviera|inlet|rimal|sagar|darya/i.test(name) ? 0.75 : land.coast.share;
  for (const p of passes as Pass[]) {
    if (!shore.chance(share)) continue;
    p.coast = true;
    for (let k = 0; k < 20; k++) { const id = passIdentity(`${p.seed}:${k}`, country, true); if (used.has(id.name)) continue; used.add(id.name); p.name = id.name; break; }
  }
  const names = shuffle(rng, land.people);
  const pool = CARS.filter((c) => c.price >= BAND[r][0] && c.price <= BAND[r][1]);
  // People mostly drive what is sold locally.
  const origin: Origin = land.cars ?? (land.continent === 'Europe' ? 'europe' : land.continent.endsWith('America') ? 'america' : 'japan'), taste = new Rng(`${run}:taste:${index}`);
  const local = pool.filter((c) => (c.origin ?? 'japan') === origin);
  const racers = Array.from({ length: 11 }, (_, i): Racer => {
    // An even spread from back-markers to the ones who could turn pro.
    const skill = Math.min(0.97, lerp(0.08 + 0.13 * r, 0.52 + 0.11 * r, i / 10) + rng.range(-0.04, 0.04));
    const level = Math.floor(r / 2 + rng.next() * 1.3), upgrades: Upgrades = {};
    if (level > 0) { upgrades.engine = Math.min(3, level); upgrades.suspension = Math.min(3, level); if (rng.chance(0.5)) upgrades.brakes = 1; }
    const starts = rng.int(4, 30);
    return {
      id: `${index}-${i}`, name: names[i], skill, aggression: rng.range(0.1, 0.95), carId: (local.length && taste.chance(0.5) ? taste.pick(local) : rng.pick(pool)).id, upgrades,
      reputed: Math.min(1, Math.max(0, skill + rng.range(-0.22, 0.22))), seen: 0, starts, wins: Math.round(starts * lerp(0.05, 0.6, i / 10)), outUntil: 0,
    };
  });
  const p = PROS[r];
  const pro: Racer = { id: `${index}-pro`, aggression: 0.35, reputed: p.skill, seen: 0, starts: 60 + 20 * r, wins: 55 + 19 * r, outUntil: 0, pro: true, name: land.pros[r], ...p };
  return { index, country, name, passes, racers, pro };
}

export function shuffle<T>(rng: Rng, xs: readonly T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = rng.int(0, i); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** The quarter of the year a day falls in. What a quarter is like depends on the country. */
export const quarterOn = (day: number, country?: CountryId): Quarter => countryOf(country).year[Math.floor((day - 1) / DAYS_PER_SEASON) % 4];
/** First day of the season after this one. */
export const nextSeason = (day: number) => (Math.floor((day - 1) / DAYS_PER_SEASON) + 1) * DAYS_PER_SEASON + 1;
export function weatherOn(run: string, day: number, country?: CountryId): Weather {
  const x = new Rng(`${run}:weather:${day}`).next(), { rain, snow, ice } = quarterOn(day, country), dry = 1 - rain - snow - ice;
  return x < dry ? 'dry' : x < dry + rain ? 'rain' : x < dry + rain + snow ? 'snow' : 'ice';
}
/** Some nights fog settles on the mountains, mostly after rain. In a desert it is dust. */
export function fogDay(run: string, day: number, country?: CountryId): FogKind | undefined {
  const rng = new Rng(`${run}:fog:${day}`), weather = weatherOn(run, day, country), { dust } = countryOf(country);
  // Rain washes dust out of the air.
  if (dust && weather === 'rain') return undefined;
  if (!rng.chance(quarterOn(day, country).fog + (weather === 'rain' ? 0.12 : 0))) return undefined;
  // Rain hangs on the tops; still, dry air sinks into the valley. Dust never gets up there at all.
  return rng.chance(0.3) ? 'bank' : dust || rng.chance(weather === 'dry' ? 0.75 : 0.3) ? 'valley' : 'cloud';
}
export const conditionsOn = (run: string, day: number, time: TimeOfDay, country?: CountryId): Conditions => ({ season: quarterOn(day, country).season, weather: weatherOn(run, day, country), time, fog: fogDay(run, day, country), country });
/** What anyone local would fit for the weather and the road. */
export function sensibleTyre(weather: Weather, road: RoadKind = 'tarmac'): TyreId {
  return weather === 'snow' ? 'winter' : weather === 'ice' ? 'ice' : road === 'tarmac' ? 'street' : 'gravel';
}

// --- Entry rules -----------------------------------------------------------------

export type Rule =
  | { kind: 'open' }
  | { kind: 'drivetrain'; is: CarSpec['drivetrain'] }
  | { kind: 'body'; is: 'hatch' | 'coupe' | 'sedan' }
  | { kind: 'class'; max: (typeof CLASSES)[number] }
  | { kind: 'power'; is: CarSpec['power'] }
  | { kind: 'before'; year: number };

export function ruleLabel(r: Rule): string {
  switch (r.kind) {
    case 'open': return t('Open to all');
    case 'drivetrain': return t('{drive} only', { drive: r.is });
    case 'body': return { hatch: t('Hatchbacks only'), coupe: t('Coupes only'), sedan: t('Saloons only') }[r.is];
    case 'class': return r.max === 'D' ? t('Class D only') : t('Class {c} and below', { c: r.max });
    case 'power': return r.is === 'EV' ? t('Electric only') : t('No electrics');
    case 'before': return t('Built before {year}', { year: r.year });
  }
}
export function allows(r: Rule, spec: CarSpec): boolean {
  switch (r.kind) {
    case 'open': return true;
    case 'drivetrain': return spec.drivetrain === r.is;
    case 'body': return r.is === 'coupe' ? spec.body === 'coupe' || spec.body === 'mid' : spec.body === r.is;
    case 'class': return CLASSES.indexOf(carClass(spec)) <= CLASSES.indexOf(r.max);
    case 'power': return spec.power === r.is;
    case 'before': return spec.year < r.year;
  }
}

export interface Venue { pass: number; direction: Direction; time: TimeOfDay }
