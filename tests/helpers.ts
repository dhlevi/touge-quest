import type { CarSpec } from '../src/sim/cars';
import type { RoadSurface } from '../src/sim/conditions';
import { G } from '../src/sim/math';
import { Track, DS } from '../src/sim/track';
import { neutral, Vehicle } from '../src/sim/vehicle';

/** A dead-straight, dead-flat, very wide piece of road for controlled tests. */
export function flatPad(length = 3000): Track {
  const t = new Track({ seed: 'pad', length: 600, direction: 'downhill' });
  const n = Math.round(length / DS) + 1;
  Object.assign(t, {
    n, length: (n - 1) * DS, finishS: length,
    x: Float64Array.from({ length: n }, (_, i) => i * DS), z: new Float64Array(n), y: new Float64Array(n),
    heading: new Float64Array(n), curvature: new Float64Array(n), grade: new Float64Array(n),
    halfWidth: new Float64Array(n).fill(500), corners: [],
    barriers: [new Array(n).fill('none'), new Array(n).fill('none')],
  });
  return t;
}
const DT = 1 / 120;
const make = (c: CarSpec, pad: Track, surf: RoadSurface) => {
  const v = new Vehicle(c, 'street', pad, surf);
  v.placeAt(1000, 0);
  for (const w of v.wheels) w.temp = 75;
  return v;
};

export function launchTest(c: CarSpec, pad: Track, surf: RoadSurface) {
  const v = make(c, pad, surf), out = { t60: Infinity, t100: Infinity, t160: Infinity, drift: 0 };
  for (let t = 0; t < 40; t += DT) {
    v.step(DT, { ...neutral(), throttle: 1 });
    if (v.u > 16.67 && out.t60 === Infinity) out.t60 = t;
    if (v.u > 27.78 && out.t100 === Infinity) out.t100 = t;
    if (v.u > 44.44) { out.t160 = t; break; }
  }
  out.drift = v.proj.d;
  return out;
}

export function brakeTest(c: CarSpec, pad: Track, surf: RoadSurface) {
  const v = make(c, pad, surf);
  v.vx = 27.78;
  for (const w of v.wheels) w.omega = v.vx / c.wheelRadius;
  v.gear = 3;
  const x0 = v.x;
  for (let t = 0; t < 30 && v.u > 0.3; t += DT) v.step(DT, { ...neutral(), brake: 1 });
  return v.x - x0;
}

/** Ramp the steering at a held 60 km/h and see what grip is available and which end lets go. */
export function skidpad(c: CarSpec, pad: Track, surf: RoadSurface) {
  const v = make(c, pad, surf);
  const target = 17;
  v.vx = target;
  for (const w of v.wheels) w.omega = v.vx / c.wheelRadius;
  let best = 0, front = 0, rear = 0;
  for (let t = 0; t < 9; t += DT) {
    v.step(DT, { ...neutral(), steer: Math.min(1, t / 7), throttle: Math.max(0, Math.min(1, (target - v.u) * 0.8 + 0.2)) });
    const g = Math.abs(v.yawRate * v.u) / G;
    if (g > best) { best = g; front = Math.max(v.wheels[0].slip, v.wheels[1].slip); rear = Math.max(v.wheels[2].slip, v.wheels[3].slip); }
  }
  return { g: best, front, rear, balance: `front ${front.toFixed(2)} rear ${rear.toFixed(2)} endAngle ${(v.driftAngle * 57.3).toFixed(0)}°` };
}

/** Handbrake flick at 60 km/h, then power with a dab of steering, the way a keyboard player would. Angles in degrees. */
export function driftTest(c: CarSpec, pad: Track, surf: RoadSurface): number[] {
  const v = make(c, pad, surf), out: number[] = [];
  v.vx = 17; v.gear = 2;
  for (const w of v.wheels) w.omega = v.vx / c.wheelRadius;
  for (let i = 0; i < 6 / DT; i++) {
    const t = i * DT;
    const flick = t < 0.7;
    v.step(DT, { ...neutral(), steer: flick ? 1 : 0.45, handbrake: t > 0.25 && flick, throttle: flick ? 0 : 1 });
    if (i % 60 === 0) out.push(Math.round(-v.driftAngle * 57.3));
  }
  return out;
}
