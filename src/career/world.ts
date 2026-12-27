import { CARS, carClass, CLASSES, type CarSpec } from '../sim/cars';
import type { Conditions, FogKind, Season, TimeOfDay, TyreId, Weather } from '../sim/conditions';
import { lerp } from '../sim/math';
import { passIdentity } from '../sim/names';
import { Rng } from '../sim/rng';
import type { Direction } from '../sim/track';
import { DAYS_PER_SEASON, LAST_REGION } from './balance';
import type { Upgrades } from './garage';

/** Regions, their permanent passes, the people who race there, and the weather. */

export interface Pass { seed: string; name: string; route: number; length: number }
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
  /** Followed you here from the last region. */
  followed?: boolean;
}
export interface Region { index: number; name: string; passes: Pass[]; racers: Racer[]; pro: Racer }

const REGION_NAMES = ['Kurokawa Hills', 'Amagiri Coast', 'Hakurei Range', 'Tenjin Highlands', 'Ryuzan Massif', 'Okuyama', 'Seto Ridge', 'Kaminari Plateau'];
const NAMES = ['Aoi', 'Daichi', 'Emi', 'Fumio', 'Genta', 'Hana', 'Isamu', 'Jun', 'Kaede', 'Kenta', 'Mako', 'Masa', 'Nao', 'Noriko', 'Osamu', 'Ren', 'Riku', 'Rin', 'Saki', 'Shun', 'Sora', 'Taichi', 'Takumi-chan', 'Tetsu', 'Umeko', 'Wataru', 'Yoko', 'Yuji', 'Yuna', 'Zenji', 'Big Hiro', 'Little Hiro', 'Dentist Mori', 'Tofu Kid', 'Auntie Sato', 'Professor', 'The Postman', 'Number Nine', 'Ghost', 'Lucky', 'Nurse Ito', 'Gravel', 'Two-Tone', 'Sensei Abe', 'Radio', 'The Twins', 'Noodle', 'Fuse', 'Badger', 'Midori'];
const PROS = [
  { name: 'Reiko of the Bridge', skill: 0.6, carId: 'kitsune', upgrades: { suspension: 1, diff: 1 } },
  { name: 'Captain Hoshino', skill: 0.69, carId: 'raijin', upgrades: { suspension: 1 } },
  { name: 'The Swallow', skill: 0.78, carId: 'tsubame', upgrades: { engine: 1, suspension: 2, brakes: 1 } },
  { name: 'Dr Kurosawa', skill: 0.87, carId: 'ryujin', upgrades: { engine: 1, suspension: 2, brakes: 2 } },
  { name: 'Old Man Goto', skill: 0.96, carId: 'tengu', upgrades: { engine: 2, suspension: 3, brakes: 2, weight: 1 } },
] satisfies { name: string; skill: number; carId: string; upgrades: Upgrades }[];
/** Price band of the cars people drive in each region. */
const BAND: [number, number][] = [[0, 7500], [3000, 15000], [7000, 26000], [14000, 42000], [22000, 1e9]];

export function makeRegion(run: string, index: number): Region {
  const rng = new Rng(`${run}:region:${index}`), r = Math.min(index, LAST_REGION);
  const lengths = [1300, 1600, 1900, 2300, 3000];
  const used = new Set<string>();
  const passes = lengths.map((length, i) => {
    let seed = '', id = passIdentity('x');
    for (let k = 0; k < 20; k++) { seed = `${run}-${index}-${i}-${k}`; id = passIdentity(seed); if (!used.has(id.name)) break; }
    used.add(id.name);
    return { seed, length, ...id };
  });
  const names = shuffle(rng, NAMES);
  const pool = CARS.filter((c) => c.price >= BAND[r][0] && c.price <= BAND[r][1]);
  const racers = Array.from({ length: 11 }, (_, i): Racer => {
    // An even spread from back-markers to the ones who could turn pro.
    const skill = Math.min(0.97, lerp(0.08 + 0.13 * r, 0.52 + 0.11 * r, i / 10) + rng.range(-0.04, 0.04));
    const level = Math.floor(r / 2 + rng.next() * 1.3), upgrades: Upgrades = {};
    if (level > 0) { upgrades.engine = Math.min(3, level); upgrades.suspension = Math.min(3, level); if (rng.chance(0.5)) upgrades.brakes = 1; }
    const starts = rng.int(4, 30);
    return {
      id: `${index}-${i}`, name: names[i], skill, aggression: rng.range(0.1, 0.95), carId: rng.pick(pool).id, upgrades,
      reputed: Math.min(1, Math.max(0, skill + rng.range(-0.22, 0.22))), seen: 0, starts, wins: Math.round(starts * lerp(0.05, 0.6, i / 10)), outUntil: 0,
    };
  });
  const p = PROS[r];
  const pro: Racer = { id: `${index}-pro`, aggression: 0.35, reputed: p.skill, seen: 0, starts: 60 + 20 * r, wins: 55 + 19 * r, outUntil: 0, pro: true, ...p };
  return { index, name: REGION_NAMES[index % REGION_NAMES.length], passes, racers, pro };
}

export function shuffle<T>(rng: Rng, xs: readonly T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = rng.int(0, i); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];
export const seasonOn = (day: number): Season => SEASONS[Math.floor((day - 1) / DAYS_PER_SEASON) % 4];
export function weatherOn(run: string, day: number): Weather {
  const x = new Rng(`${run}:weather:${day}`).next();
  switch (seasonOn(day)) {
    case 'spring': return x < 0.62 ? 'dry' : 'rain';
    case 'summer': return x < 0.76 ? 'dry' : 'rain';
    case 'autumn': return x < 0.62 ? 'dry' : 'rain';
    case 'winter': return x < 0.36 ? 'dry' : x < 0.76 ? 'snow' : 'ice';
  }
}
/** Some nights fog settles on the mountains. Mostly after rain, and hardly ever in summer. */
export function fogDay(run: string, day: number): FogKind | undefined {
  const rng = new Rng(`${run}:fog:${day}`), weather = weatherOn(run, day);
  const odds = { spring: 0.24, summer: 0.12, autumn: 0.32, winter: 0.18 }[seasonOn(day)] + (weather === 'rain' ? 0.12 : 0);
  if (!rng.chance(odds)) return undefined;
  // Rain hangs on the tops; still, dry air sinks into the valley.
  return rng.chance(0.3) ? 'bank' : rng.chance(weather === 'dry' ? 0.75 : 0.3) ? 'valley' : 'cloud';
}
export const conditionsOn = (run: string, day: number, time: TimeOfDay): Conditions => ({ season: seasonOn(day), weather: weatherOn(run, day), time, fog: fogDay(run, day) });
/** What anyone local would fit for the weather. */
export const SENSIBLE_TYRES: Record<Weather, TyreId> = { dry: 'street', rain: 'street', snow: 'winter', ice: 'ice' };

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
    case 'open': return 'Open to all';
    case 'drivetrain': return `${r.is} only`;
    case 'body': return { hatch: 'Hatchbacks only', coupe: 'Coupes only', sedan: 'Saloons only' }[r.is];
    case 'class': return r.max === 'D' ? 'Class D only' : `Class ${r.max} and below`;
    case 'power': return r.is === 'EV' ? 'Electric only' : 'No electrics';
    case 'before': return `Built before ${r.year}`;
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
