import { CARS, carById, type CarSpec } from '../sim/cars';
import type { TyreId } from '../sim/conditions';
import { clamp01, lerp } from '../sim/math';
import type { Paint } from '../sim/paint';
import type { Damage } from '../sim/vehicle';
import { DEALER_LIMIT } from './balance';
import type { Rng } from '../sim/rng';

export type UpgradeId = 'engine' | 'exhaust' | 'brakes' | 'suspension' | 'chassis' | 'weight' | 'diff' | 'nitrous' | 'gears' | 'aero';

export interface Upgrade {
  id: UpgradeId;
  name: string;
  /** What each level does, for the garage. */
  levels: string[];
  /** Price per level as a share of the car's list price, with a floor. */
  share: number[];
  floor: number[];
  days: number[];
  apply(s: CarSpec, level: number): void;
  allowed?(s: CarSpec): boolean;
}

const torque = (s: CarSpec, k: number) => { s.torqueCurve = s.torqueCurve.map(([r, t]) => [r, t * k]); };
const at = (level: number, xs: number[]) => xs[level - 1];
const ice = (s: CarSpec) => s.power === 'ICE';

export const UPGRADES: Upgrade[] = [
  { id: 'engine', name: 'Engine', levels: ['Remap: 8% more torque', 'Bigger turbo or cams: 18% more', 'Full rebuild: 30% more'], share: [0.08, 0.18, 0.34], floor: [350, 900, 2000], days: [1, 2, 4],
    apply: (s, l) => torque(s, at(l, [1.08, 1.18, 1.3])) },
  { id: 'exhaust', name: 'Exhaust', levels: ['Sports system: 3% more torque', 'Straight through: 6% more, {weight} lighter'], share: [0.04, 0.08], floor: [180, 400], days: [1, 1], allowed: ice,
    apply: (s, l) => { torque(s, at(l, [1.03, 1.06])); s.mass -= at(l, [5, 15]); } },
  { id: 'brakes', name: 'Brakes', levels: ['Pads and fluid: resist fade longer', 'Big discs: stop harder, stay cool'], share: [0.05, 0.12], floor: [200, 600], days: [1, 1],
    apply: (s, l) => { s.brakeMass = (s.brakeMass ?? 1) * at(l, [1.3, 1.75]); s.brakeTorque *= at(l, [1.03, 1.08]); } },
  { id: 'suspension', name: 'Suspension', levels: ['Lowering springs: less roll', 'Coilovers: flatter, more grip', 'Race dampers: flattest, most grip'], share: [0.05, 0.12, 0.22], floor: [250, 700, 1500], days: [1, 2, 2],
    apply: (s, l) => { s.rollPerG *= at(l, [0.82, 0.66, 0.54]); s.cgHeight -= at(l, [0.012, 0.025, 0.035]); s.gripScale += at(l, [0.008, 0.02, 0.035]); } },
  { id: 'chassis', name: 'Cage and sway bars', levels: ['Sway bars: sharper balance', 'Roll cage: far fewer injuries, stiffer shell'], share: [0.04, 0.12], floor: [200, 800], days: [1, 3],
    apply: (s, l) => { s.rollPerG *= at(l, [0.9, 0.85]); s.rollFront += (0.5 - s.rollFront) * at(l, [0.3, 0.45]); if (l > 1) { s.cage = 0.5; s.mass += 25; s.gripScale += 0.01; } } },
  { id: 'weight', name: 'Weight reduction', levels: ['Bin the back seats: 4% lighter', 'Carbon and thin glass: 9% lighter'], share: [0.05, 0.16], floor: [150, 900], days: [1, 3],
    apply: (s, l) => { s.mass *= at(l, [0.96, 0.91]); } },
  { id: 'diff', name: 'Differential', levels: ['Limited slip: puts power down'], share: [0.08], floor: [450], days: [2],
    apply: (s) => { if (s.lsdFront > 0) s.lsdFront = Math.max(s.lsdFront, 0.6); if (s.lsdRear > 0) s.lsdRear = Math.max(s.lsdRear, 0.75); } },
  { id: 'nitrous', name: 'Nitrous', levels: ['One bottle: 4 seconds a race', 'Two bottles: 8 seconds'], share: [0.06, 0.1], floor: [500, 900], days: [1, 1], allowed: ice,
    apply: (s, l) => { s.nitrous = at(l, [4, 8]); } },
  { id: 'gears', name: 'Gearing', levels: ['Final drive kit: set the gearing yourself'], share: [0.04], floor: [300], days: [1], apply: () => {} },
  { id: 'aero', name: 'Aero', levels: ['Lip and splitter: a little grip at speed', 'Big wing: real downforce, some drag'], share: [0.04, 0.09], floor: [250, 800], days: [1, 1],
    apply: (s, l) => { s.downforce += at(l, [0.35, 0.95]); s.cdA += at(l, [0.015, 0.06]); } },
];

/** What can be adjusted on a car once the right part is fitted. Free, and there is no best setting: each end gives something up. */
export type TuneId = 'gearing' | 'brakes' | 'springs' | 'balance' | 'camber' | 'wing';
export type Tune = Partial<Record<TuneId, number>>;
/** Steps either side of the middle. */
export const TUNE_STEPS = 2;
export interface Adjustment {
  id: TuneId;
  name: string;
  /** What you get at each end. */
  low: string;
  high: string;
  needs: { id: UpgradeId; level: number };
  /** `k` runs from -1 to 1. */
  apply(s: CarSpec, k: number): void;
}
export const TUNING: Adjustment[] = [
  { id: 'gearing', name: 'Gearing|setup', low: 'Short: quicker out of corners', high: 'Tall: fewer gear changes, more top speed', needs: { id: 'gears', level: 1 }, apply: (s, k) => { s.finalDrive *= 1 - 0.14 * k; } },
  { id: 'brakes', name: 'Brake balance', low: 'Rear: turns in under braking', high: 'Front: stops straight', needs: { id: 'brakes', level: 1 }, apply: (s, k) => { s.brakeBias += 0.09 * k; } },
  { id: 'springs', name: 'Springs', low: 'Soft: grip on wet or loose roads', high: 'Stiff: sharp on smooth tarmac', needs: { id: 'suspension', level: 1 }, apply: (s, k) => { s.stiff = k; s.rollPerG *= 1 - 0.3 * k; } },
  { id: 'balance', name: 'Handling balance', low: 'Tail happy', high: 'Safe and steady', needs: { id: 'chassis', level: 1 }, apply: (s, k) => { s.rollFront += 0.1 * k; } },
  { id: 'camber', name: 'Camber', low: 'Upright: brakes and pulls away better', high: 'Leaned in: more grip in corners, more wear', needs: { id: 'suspension', level: 2 }, apply: (s, k) => { s.camber = k; } },
  { id: 'wing', name: 'Wing angle', low: 'Flat: less drag', high: 'Steep: more grip at speed', needs: { id: 'aero', level: 2 }, apply: (s, k) => { s.downforce += 0.45 * k; s.cdA += 0.045 * k; } },
];
export const canTune = (car: Pick<OwnedCar, 'upgrades'>, a: Adjustment) => (car.upgrades[a.needs.id] ?? 0) >= a.needs.level;
export const upgradeById = (id: UpgradeId) => UPGRADES.find((u) => u.id === id)!;
export type Upgrades = Partial<Record<UpgradeId, number>>;

export interface Job { label: string; days: number; done: { kind: 'repair' } | /** Held by somebody, and handed back as it was. */ { kind: 'release' } | { kind: 'upgrade'; id: UpgradeId; level: number } }

export interface OwnedCar {
  uid: number;
  carId: string;
  upgrades: Upgrades;
  damage: Damage;
  lamps: [number, number];
  /** Tyre sets owned, with wear 0..1 each. */
  tyres: Partial<Record<TyreId, number>>;
  fitted: TyreId;
  /** Left out: as it left the factory. */
  paint?: Paint;
  /** Left out, or at 0: the middle. */
  tune?: Tune;
  job: Job | null;
}

export function newCar(uid: number, carId: string): OwnedCar {
  return { uid, carId, upgrades: {}, damage: { front: 0, rear: 0, left: 0, right: 0 }, lamps: [1, 1], tyres: { street: 0 }, fitted: 'street', job: null };
}

const cache = new Map<string, CarSpec>();
export function specOf(car: Pick<OwnedCar, 'carId' | 'upgrades' | 'tune'>): CarSpec {
  const key = car.carId + JSON.stringify(car.upgrades) + JSON.stringify(car.tune ?? 0);
  let s = cache.get(key);
  if (!s) {
    s = structuredClone(carById(car.carId));
    for (const u of UPGRADES) { const l = car.upgrades[u.id]; if (l) u.apply(s, l); }
    for (const a of TUNING) { const k = car.tune?.[a.id]; if (k && canTune(car, a)) a.apply(s, k / TUNE_STEPS); }
    cache.set(key, s);
  }
  return s;
}

const round = (v: number) => Math.round(v / 10) * 10;
export const upgradeCost = (carId: string, u: Upgrade, level: number) => round(Math.max(u.floor[level - 1], carById(carId).price * u.share[level - 1]));

export function damageOf(car: OwnedCar): number {
  const d = car.damage;
  return clamp01(Math.max(d.front, d.rear, d.left, d.right) * 0.75 + (d.front + d.rear + d.left + d.right) * 0.12);
}
const brokenLamps = (car: OwnedCar) => car.lamps.filter((l) => l < 0.6).length;
export const needsRepair = (car: OwnedCar) => damageOf(car) > 0.01 || car.lamps.some((l) => l < 0.99);
export function repairCost(car: OwnedCar): number {
  const { price } = carById(car.carId);
  return round(price * 0.8 * Math.pow(damageOf(car), 1.12) + brokenLamps(car) * (40 + price * 0.006) + (needsRepair(car) ? 20 : 0));
}
export const repairDays = (car: OwnedCar) => Math.max(1, Math.ceil(damageOf(car) / 0.34));

export const TYRE_SHARE: Record<TyreId, number> = { street: 0.02, semislick: 0.045, gravel: 0.03, winter: 0.03, ice: 0.035 };
export const tyreCost = (carId: string, t: TyreId) => round(90 + carById(carId).price * TYRE_SHARE[t] + (t === 'semislick' ? 120 : 0));

/** What a buyer would give for it today. */
export function valueOf(car: OwnedCar): number {
  const base = carById(car.carId).price;
  const parts = UPGRADES.reduce((a, u) => a + (car.upgrades[u.id] ? upgradeCost(car.carId, u, car.upgrades[u.id]!) : 0), 0);
  return round((base * 0.62 + parts * 0.35) * (1 - 0.75 * damageOf(car)));
}

export interface Listing { car: OwnedCar; price: number; note: string }

/** A used lot: three cars, always including one that almost anybody can afford. */
export function stockLot(rng: Rng, region: number, uid: () => number): Listing[] {
  const affordable = CARS.filter((c) => c.price <= DEALER_LIMIT(region) * 1.25);
  const beaters = CARS.filter((c) => c.price < 3000);
  return [0, 1, 2].map((i) => {
    const spec = i === 0 ? rng.pick(beaters) : rng.pick(affordable);
    const car = newCar(uid(), spec.id);
    const rough = i === 0 ? rng.range(0.1, 0.3) : Math.pow(rng.next(), 1.6) * 0.45;
    car.damage = { front: rough * rng.next(), rear: rough * rng.next(), left: rough * rng.next(), right: rough * rng.next() };
    if (rough > 0.2 && rng.chance(0.5)) car.lamps[rng.int(0, 1)] = 0;
    car.tyres.street = rng.range(0.1, 0.6);
    if (i > 0) for (const u of UPGRADES) if (rng.chance(0.16) && (!u.allowed || u.allowed(spec))) car.upgrades[u.id] = 1;
    const mods = Object.keys(car.upgrades).length;
    return {
      car, price: i === 0 ? round(Math.min(950, valueOf(car) * 0.8)) : round(valueOf(car) * lerp(1.12, 1.35, rng.next())),
      note: rough > 0.25 ? 'Been in the wars' : mods > 1 ? 'Somebody loved this' : mods ? 'Lightly modified' : rough < 0.06 ? 'Honest and tidy' : 'A few scrapes',
    };
  });
}
export const dealerStock = (region: number) => CARS.filter((c) => c.price <= DEALER_LIMIT(region)).sort((a, b) => a.price - b.price);
