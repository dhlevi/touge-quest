import type { Conditions, FogKind, TimeOfDay } from './conditions';
import { clamp01, lerp, smoothstep } from './math';
import { Rng } from './rng';
import type { Track } from './track';

/** Bottom and top of each kind, as fractions of the pass from its lowest point to its highest. */
const LAYERS: Record<FogKind, [number, number]> = { valley: [-1, 0.42], bank: [0.32, 0.68], cloud: [0.58, 2] };
/** Metres you can see on a clear road, as far as this is concerned. */
const CLEAR = 200;
const LIGHT: Record<TimeOfDay, number> = { day: 1.15, dusk: 1, night: 0.88 };

/** Fog lying at a height on the mountain. You drive down into it, or climb out. */
export class FogBank {
  /** Heights in metres where it is half thick, and how far it takes to get from clear to full. */
  readonly bottom: number;
  readonly top: number;
  readonly edge: number;
  /** How far you can see in the middle of it, metres. */
  readonly deep: number;

  constructor(track: Track, readonly kind: FogKind, time: TimeOfDay) {
    let lo = Infinity, hi = -Infinity;
    for (const y of track.y) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
    // Each pass has its own habits.
    const rng = new Rng(`${track.seed}:fog:${kind}`), h = hi - lo, [a, b] = LAYERS[kind], shift = rng.range(-0.06, 0.06);
    this.bottom = lo + h * (a + shift);
    this.top = lo + h * (b + shift);
    this.edge = Math.max(2, h * 0.09);
    this.deep = rng.range(20, 29) * LIGHT[time];
  }

  /** 0 clear .. 1 the thick of it, at a height. */
  thick(y: number): number {
    return smoothstep(this.bottom - this.edge, this.bottom + this.edge, y) * smoothstep(this.top + this.edge, this.top - this.edge, y);
  }
  /** Metres you can see at a height. */
  sight(y: number): number { return this.deep / Math.max(this.deep / CLEAR, this.thick(y)); }

  /** Stretches of road in fog, as pairs of sample indexes. */
  stretches(track: Track): [number, number][] {
    const out: [number, number][] = [];
    let from = -1;
    for (let i = 0; i <= track.n; i++) {
      const inside = i < track.n && this.thick(track.y[i]) > 0.5;
      if (inside && from < 0) from = i;
      if (!inside && from >= 0) { out.push([from, i - 1]); from = -1; }
    }
    return out;
  }
}

export const fogOn = (track: Track, c: Conditions): FogBank | null => (c.fog ? new FogBank(track, c.fog, c.time) : null);

/** Fastest a driver will go when they can only see this far. Locals half know what is coming. */
export function blindSpeed(sight: number, mu: number, skill: number): number {
  return Math.max(9, Math.sqrt(2 * 9.81 * mu * 0.8 * sight) * lerp(0.68, 1.05, clamp01(skill)));
}
