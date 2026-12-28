import { clamp01, lerp, smoothstep } from './math';
import { countryOf, type CountryId } from './country';
import { hashString, makeNoise2 } from './rng';
import type { Track } from './track';

export type Weather = 'dry' | 'rain' | 'snow' | 'ice';
export type TimeOfDay = 'day' | 'dusk' | 'night';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type TyreId = 'street' | 'semislick' | 'gravel' | 'winter' | 'ice';

/** Where fog lies: filling the valley, a band half way up, or cloud sitting on the top. */
export type FogKind = 'valley' | 'bank' | 'cloud';

export interface Conditions { weather: Weather; time: TimeOfDay; season: Season; fog?: FogKind; country?: CountryId }

export interface TyreCompound {
  id: TyreId;
  name: string;
  /** Peak friction on each surface with the tyre at its happy temperature. */
  mu: Record<Weather, number>;
  /** Peak friction on dry gravel. */
  loose: number;
  /** Temperature of best grip, °C. */
  optimalTemp: number;
  /** Relative wear rate. */
  wearRate: number;
  /** How well the tread clears standing water. Lower hydroplanes at a lower speed. */
  drainage: number;
}

export const TYRES: Record<TyreId, TyreCompound> = {
  street:    { id: 'street',    name: 'Street',     mu: { dry: 0.98, rain: 0.74, snow: 0.30, ice: 0.13 }, loose: 0.60, optimalTemp: 75, wearRate: 1.0, drainage: 1.0 },
  semislick: { id: 'semislick', name: 'Semi-slick', mu: { dry: 1.14, rain: 0.62, snow: 0.20, ice: 0.09 }, loose: 0.48, optimalTemp: 92, wearRate: 1.9, drainage: 0.78 },
  gravel:    { id: 'gravel',    name: 'Gravel',     mu: { dry: 0.87, rain: 0.70, snow: 0.44, ice: 0.18 }, loose: 0.84, optimalTemp: 60, wearRate: 1.3, drainage: 1.12 },
  winter:    { id: 'winter',    name: 'Snow',   mu: { dry: 0.86, rain: 0.70, snow: 0.87, ice: 0.25 }, loose: 0.68, optimalTemp: 40, wearRate: 1.9, drainage: 1.08 },
  ice:       { id: 'ice',       name: 'Ice',   mu: { dry: 0.60, rain: 0.50, snow: 0.67, ice: 0.85 }, loose: 0.56, optimalTemp: 40, wearRate: 2.0, drainage: 1.0 },
};

const SEASON_TEMP: Record<Season, number> = { spring: 14, summer: 27, autumn: 11, winter: 1 };
const TIME_TEMP: Record<TimeOfDay, number> = { day: 0, dusk: -4, night: -8 };

export function ambientTemp(c: Conditions): number {
  const t = SEASON_TEMP[c.season] + TIME_TEMP[c.time] + countryOf(c.country).warm;
  if (c.weather === 'snow' || c.weather === 'ice') return Math.min(t, -3);
  return c.weather === 'rain' ? Math.max(t - 3, 2) : t;
}

/** Shape of the puddles: two sizes of noise, [metres along, metres across, offset, weight], and the levels where water starts and is deepest. Also read by the shader that draws them. */
export const PUDDLE = { broad: [15, 3.4, 50, 0.78], ragged: [3.5, 1.3, 90, 0.22], from: 0.58, full: 0.8 } as const;

const cell = (s: number, d: number) => Math.floor(s) * 64 + Math.floor(d * 2) + 32;

/** What is on the road at a point. `patch` is 0..1 for the standing hazard: puddle, packed ice or black ice. */
export class RoadSurface {
  readonly ambient: number;
  /** Seconds of weather so far. Snow keeps falling during a race. */
  private age = 0;
  /** How trodden the snow is, 0..1, in cells of 1 m by half a metre. Filled in as cars drive over it. */
  private packed = new Map<number, number>();
  /** Oil or sand: ellipses of lost grip. */
  readonly spills: { s: number; d: number; ls: number; ld: number; sand?: boolean }[] = [];
  /** Potholes: centre and radius. */
  readonly holes: { s: number; d: number; r: number }[] = [];
  private noise;
  /** Seed of the noise everything here is made from. */
  readonly grain: number;
  constructor(readonly conditions: Conditions, seed: string, private readonly track?: Track) {
    this.noise = makeNoise2((this.grain = hashString(seed + ':surface') | 0));
    this.ambient = ambientTemp(conditions);
  }

  patch(s: number, d: number): number {
    if (this.conditions.weather === 'dry') return 0;
    const n = 0.7 * this.noise(s / 17, d / 3.6 + 50) + 0.3 * this.noise(s / 5, d / 1.8 + 90);
    return smoothstep(0.6, 0.7, n);
  }

  advance(dt: number) { this.age += dt; }
  capture() { return { age: this.age, packed: new Map(this.packed) }; }
  restore(c: { age: number; packed: Map<number, number> }) { this.age = c.age; this.packed = new Map(c.packed); }

  /** 0 sealed .. 1 gravel. */
  loose(s: number): number {
    const l = this.track?.loose;
    return l ? l[Math.min(l.length - 1, Math.max(0, Math.round(s / 2)))] : 0;
  }

  /** How far into a pothole a wheel has dropped, 0..1. */
  hole(s: number, d: number): number {
    for (const h of this.holes) { const r = Math.hypot(s - h.s, d - h.d) / h.r; if (r < 1) return smoothstep(1, 0.5, r); }
    return 0;
  }

  /** 0 clean road .. 1 the middle of a spill. */
  slick(s: number, d: number): number {
    let k = 0;
    for (const p of this.spills) { const r = Math.hypot((s - p.s) / p.ls, (d - p.d) / p.ld); if (r < 1) k = Math.max(k, smoothstep(1, 0.6, r) * (p.sand ? 0.55 : 1)); }
    return k;
  }

  /** Standing water at a point: 0 is just wet, 1 is a deep puddle. */
  water(s: number, d: number): number {
    if (this.conditions.weather !== 'rain') return 0;
    // Broad pools, stretched along the road, with ragged edges.
    const { broad: a, ragged: b, from, full } = PUDDLE;
    return smoothstep(from, full, a[3] * this.noise(s / a[0], d / a[1] + a[2]) + b[3] * this.noise(s / b[0], d / b[1] + b[2]));
  }

  /** Depth of snow as it lay at the start, metres: ploughed thin in the ruts, drifted in places, banked at the edges. */
  snowLie(s: number, d: number, halfWidth: number): number {
    if (this.conditions.weather !== 'snow') return 0;
    const a = Math.abs(d);
    const n = 0.75 * this.noise(s / 19, d / 4.2 + 20) + 0.25 * this.noise(s / 4, d / 1.6 + 70);
    const rut = 1 - smoothstep(0.2, 0.65, Math.min(Math.abs(a - 1.1), Math.abs(a - 2.7)));
    const drift = 0.2 * smoothstep(0.56, 0.8, n);
    const bank = 0.2 * smoothstep(halfWidth - 1, halfWidth + 0.7, a);
    return (0.035 + 0.05 * n) * (1 - 0.7 * rut) + drift + bank;
  }

  /** Depth of snow now, metres: more has fallen, and cars have pressed tracks into it. */
  snowDepth(s: number, d: number, halfWidth: number): number {
    if (this.conditions.weather !== 'snow') return 0;
    return (this.snowLie(s, d, halfWidth) + this.age * 0.0002) * (1 - 0.7 * (this.packed.get(cell(s, d)) ?? 0));
  }

  /** A wheel rolls over the snow. The next car through has it easier. */
  pack(s: number, d: number, amount: number) {
    const k = cell(s, d);
    this.packed.set(k, Math.min(1, (this.packed.get(k) ?? 0) + amount));
  }

  /** Speed, m/s, at which a tyre starts to ride up on water this deep. Out of reach on a road that is only wet. */
  aquaplaneSpeed(tyre: TyreCompound, water: number, wear: number): number {
    return water < 0.05 ? 999 : lerp(31, 14.5, water) * tyre.drainage * (1 - 0.3 * wear);
  }

  /** Friction coefficient for a compound at (s, d), before temperature, wear and load effects. */
  mu(tyre: TyreCompound, s: number, d: number, halfWidth: number): number {
    const m = tyre.mu;
    const p = this.patch(s, d);
    let mu: number;
    switch (this.conditions.weather) {
      case 'dry': mu = m.dry; break;
      case 'rain': mu = m.rain * (1 - 0.2 * this.water(s, d)); break;
      case 'snow': mu = lerp(m.snow, m.ice, 0.5 * p); break;
      // Black ice: mostly cold, damp tarmac, with nasty patches.
      case 'ice': mu = lerp(m.rain * 0.85, m.ice, p); break;
    }
    const loose = this.loose(s);
    if (loose > 0) mu = lerp(mu, this.looseMu(tyre) * (1 - (this.conditions.weather === 'ice' ? 0.3 * p : 0)), loose);
    // Gravel, leaves and muck on the shoulder.
    const off = clamp01((Math.abs(d) - halfWidth) / 0.4);
    return mu * (1 - 0.35 * off) * (this.spills.length ? 1 - 0.68 * this.slick(s, d) : 1);
  }

  /** Grip on gravel. Rain binds it a little and then turns it to mud; snow covers it. */
  private looseMu(tyre: TyreCompound): number {
    switch (this.conditions.weather) {
      case 'dry': return tyre.loose;
      case 'rain': return tyre.loose * 0.9;
      case 'snow': return tyre.mu.snow * 0.96;
      case 'ice': return tyre.loose * 0.72;
    }
  }

  /** Grip to expect at a point of the road, for planning. */
  muAt(tyre: TyreCompound, s: number): number { return lerp(this.sealedMu(tyre), this.looseMu(tyre), this.loose(s)); }

  /** Average grip over the road, for AI planning. */
  meanMu(tyre: TyreCompound): number { return lerp(this.sealedMu(tyre), this.looseMu(tyre), this.track?.looseShare ?? 0); }
  private sealedMu(tyre: TyreCompound): number {
    const m = tyre.mu;
    switch (this.conditions.weather) {
      case 'dry': return m.dry;
      case 'rain': return m.rain * 0.93;
      case 'snow': return lerp(m.snow, m.ice, 0.12);
      case 'ice': return lerp(m.rain * 0.85, m.ice, 0.5);
    }
  }
}
