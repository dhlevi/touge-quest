import type { RacingLine } from './driver';
import { clamp01, lerp, smoothstep } from './math';
import type { Track } from './track';
import { Vehicle } from './vehicle';

/** How much racing line to show. shape: corners, without the speed colours. corners: with them. on: the whole road. */
export type LineMode = 'off' | 'shape' | 'corners' | 'on';

/** Seconds between re-plans. Grip and brakes change slowly, so this need not be every step. */
const REPLAN = 0.4;
/** Share of the theoretical grip a good human can use. */
const COMMIT = 0.92;

/** The line fades in over this distance before turn-in, and out again after the exit. Metres. */
const LEAD_IN = 14;
const LEAD_OUT = 8;

/**
 * How much of the line to show at `s` in corners-only mode: 1 through a corner, 0 between them.
 * Fast sweepers are left out, because there is rarely a decision to make in them.
 */
export function cornerWeight(track: Track, s: number): number {
  let w = 0;
  for (const c of track.corners) {
    if (c.kind === 'fast' || s < c.start - LEAD_IN || s > c.end + LEAD_OUT) continue;
    w = Math.max(w, smoothstep(c.start - LEAD_IN, c.start, s) * (1 - smoothstep(c.end, c.end + LEAD_OUT, s)));
  }
  return w;
}

/**
 * Works out how fast this car, on these tyres and brakes right now, could be
 * going at every point of the racing line and still make what comes next.
 */
export class SpeedGuide {
  private plan!: Float64Array;
  private due = 0;
  private grip?: Float64Array;

  constructor(private readonly line: RacingLine, private readonly car: Vehicle) {
    this.replan();
  }

  update(dt: number) {
    this.due -= dt;
    if (this.due <= 0) this.replan();
  }

  private replan() {
    this.due = REPLAN;
    const { wheels, tyre, spec, surface } = this.car;
    // The weaker axle decides how fast the corner can be taken.
    const grip = (a: number, b: number) => (this.wheelGrip(a) + this.wheelGrip(b)) / 2;
    const base = surface.meanMu(tyre) * spec.gripScale;
    const mu = base * Math.min(grip(0, 1), grip(2, 3)) * COMMIT * lerp(0.76, 1, clamp01(base * 1.3));
    // Hot brakes mean braking earlier. Same fade curve as the vehicle model.
    const fade = Vehicle.brakeFade(Math.max(wheels[0].brakeTemp, wheels[1].brakeTemp));
    const water = this.line.waterLimit(surface, tyre, Math.max(...wheels.map((w) => w.wear)), 1.08);
    this.plan = this.line.speedProfile(mu, 0.74 * fade, water, this.grip ??= this.line.gripAlong(surface, tyre));
  }

  private wheelGrip(i: number) {
    const w = this.car.wheels[i];
    return Vehicle.tempGrip(this.car.tyre, w.temp) * (1 - 0.3 * w.wear);
  }

  /** Fastest sensible speed at `s`, m/s, allowing for braking still to come. */
  speedAt(s: number) { return this.line.sample(this.plan, s); }

  /**
   * How much too fast `speed` would be at `s`: 0 is fine, 0.5 is right on the limit,
   * 1 is well over. The first point ahead that reaches 0.5 is where to start braking.
   */
  excess(s: number, speed: number) {
    const ratio = speed / this.speedAt(s);
    return ratio < 1 ? 0.5 * clamp01((ratio - 0.9) / 0.1) : 0.5 + 0.5 * clamp01((ratio - 1) / 0.12);
  }
}
