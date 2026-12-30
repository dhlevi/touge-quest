import type { Blocker } from './hazards';
import { peakPower, type CarSpec } from './cars';
import type { RoadSurface, TyreCompound } from './conditions';
import { blindSpeed, fogOn, type FogBank } from './fog';
import { clamp, G, lerp, smoothstep, wrapAngle } from './math';
import { Rng } from './rng';
import type { Track } from './track';
import { neutral, type Controls, type Vehicle } from './vehicle';

const STEP = 4;

/** The low-curvature path through the pass, and how fast a given grip level can follow it. */
export class RacingLine {
  readonly offset: Float64Array;
  readonly curvature: Float64Array;
  private readonly n: number;

  constructor(readonly track: Track) {
    const n = (this.n = Math.floor(track.length / STEP) + 1);
    const e = (this.offset = new Float64Array(n));
    const base = Array.from({ length: n }, (_, i) => track.point(i * STEP));
    const nx = base.map((p) => -Math.sin(p.heading)), nz = base.map((p) => Math.cos(p.heading));
    const lim = base.map((_, i) => track.halfWidth[Math.min(track.n - 1, i * 2)] - 1.15);
    const px = new Float64Array(n), pz = new Float64Array(n);
    const place = (i: number) => { px[i] = base[i].x + nx[i] * e[i]; pz[i] = base[i].z + nz[i] * e[i]; };
    for (let i = 0; i < n; i++) place(i);
    // Gradient descent on squared curvature, clamped to the road.
    for (let it = 0; it < 1800; it++) {
      for (let i = 2; i < n - 2; i++) {
        const gx = px[i - 2] - 4 * px[i - 1] + 6 * px[i] - 4 * px[i + 1] + px[i + 2];
        const gz = pz[i - 2] - 4 * pz[i - 1] + 6 * pz[i] - 4 * pz[i + 1] + pz[i + 2];
        e[i] = clamp(e[i] - 0.16 * (gx * nx[i] + gz * nz[i]), -lim[i], lim[i]);
        place(i);
      }
    }
    this.curvature = new Float64Array(n);
    for (let i = 1; i < n - 1; i++) {
      const ax = px[i] - px[i - 1], az = pz[i] - pz[i - 1], bx = px[i + 1] - px[i], bz = pz[i + 1] - pz[i];
      const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
      this.curvature[i] = wrapAngle(Math.atan2(bz, bx) - Math.atan2(az, ax)) / ((la + lb) / 2);
    }
  }

  /** Read a per-point array of this line at any distance along the road. */
  sample(values: Float64Array, s: number) {
    const f = clamp(s / STEP, 0, this.n - 1.001), i = Math.floor(f);
    return lerp(values[i], values[i + 1], f - i);
  }

  offsetAt(s: number) { return this.sample(this.offset, s); }

  /**
   * Speed limit at each point of the line set by standing water, for a driver who lifts at
   * `margin` times the speed the tyres let go. On a straight you can get away with more.
   */
  waterLimit(surface: RoadSurface, tyre: TyreCompound, wear: number, margin: number): Float64Array | undefined {
    if (surface.conditions.weather !== 'rain') return undefined;
    return Float64Array.from(this.offset, (d, i) => {
      const depth = Math.max(surface.water(i * STEP, d - 0.75), surface.water(i * STEP, d + 0.75));
      return surface.aquaplaneSpeed(tyre, depth, wear) * margin * lerp(1.35, 1, smoothstep(1 / 220, 1 / 90, Math.abs(this.curvature[i])));
    });
  }

  /** How grip at each point compares with the average. Undefined when it is all the same. */
  gripAlong(surface: RoadSurface, tyre: TyreCompound): Float64Array | undefined {
    if (!this.track.loose) return undefined;
    const mean = surface.meanMu(tyre);
    return Float64Array.from(this.offset, (_, i) => (surface.muAt(tyre, i * STEP) / mean) * (1 - 0.08 * surface.loose(i * STEP)));
  }

  /** @param grip multiplies `mean` along the line, where the surface changes. */
  speedProfile(mean: number, brakeShare: number, limit?: Float64Array, grip?: Float64Array): Float64Array {
    const v = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      // Worst curvature nearby, so the plan is ready slightly early.
      const k = Math.max(Math.abs(this.curvature[Math.max(0, i - 1)]), Math.abs(this.curvature[i]), Math.abs(this.curvature[Math.min(this.n - 1, i + 1)]));
      const mu = mean * (grip ? grip[i] : 1);
      v[i] = Math.min(70, Math.sqrt((mu * G) / Math.max(k, 1e-4)), limit ? limit[i] : Infinity);
    }
    for (let i = this.n - 2; i >= 0; i--) {
      const grade = this.track.grade[Math.min(this.track.n - 1, i * 2)];
      const mu = mean * (grip ? grip[i] : 1), lat = (v[i] * v[i] * Math.abs(this.curvature[i])) / (mu * G);
      const spare = Math.sqrt(Math.max(0.08, 1 - Math.min(1, lat) ** 2));
      const decel = Math.max(0.6, G * (mu * brakeShare * spare + grade));
      v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * decel * STEP));
    }
    return v;
  }
}

export interface DriverProfile {
  name: string;
  /** 0 = first night on the pass, 1 = local legend. */
  skill: number;
  /** 0 = tidy, 1 = will dive for any gap. */
  aggression: number;
  /** 0..3: how badly they want to get back at the player. */
  grudge?: number;
  /** Scared of the player: gives way rather than fight. */
  wary?: boolean;
}

/** How fast this driver means to take every point of the pass in this car. */
export function drivingPlan(line: RacingLine, surface: RoadSurface, tyre: TyreCompound, spec: CarSpec, profile: DriverProfile): Float64Array {
  const mu = surface.meanMu(tyre) * spec.gripScale;
  // Everyone tiptoes on snow and ice; hotheads less so.
  const commit = (lerp(0.55, 0.87, profile.skill) + 0.11 * profile.aggression) * lerp(0.76, 1, clamp(mu * 1.3, 0, 1));
  // Experience is knowing which shiny bits are deep.
  const water = line.waterLimit(surface, tyre, 0, lerp(1.55, 1.08, profile.skill));
  const fog = fogOn(line.track, surface.conditions);
  const limit = fog ? Float64Array.from(line.offset, (_, i) => {
    const v = blindSpeed(fog.sight(line.track.point(i * STEP).y), mu, profile.skill * 0.85 + profile.aggression * 0.15);
    return water ? Math.min(v, water[i]) : v;
  }) : water;
  return line.speedProfile(mu * commit, lerp(0.55, 0.8, profile.skill), limit, line.gripAlong(surface, tyre));
}

/** Expected time over the pass without driving it: the plan, limited by what the engine can do. */
export function estimateTime(line: RacingLine, surface: RoadSurface, tyre: TyreCompound, spec: CarSpec, profile: DriverProfile): number {
  const plan = drivingPlan(line, surface, tyre, spec, profile), { track } = line;
  const watts = peakPower(spec) * 735.5 * 0.72, mu = surface.meanMu(tyre) * spec.gripScale;
  const traction = mu * G * (spec.drivetrain === 'AWD' ? 0.9 : spec.drivetrain === 'RWD' ? 0.55 : 0.48);
  let v = 3, t = 0;
  for (let s = track.startS; s < track.finishS; s += STEP) {
    const i = Math.floor(s / STEP), grade = track.grade[Math.min(track.n - 1, i * 2)];
    const a = Math.min(traction, watts / (spec.mass * Math.max(v, 4))) - (0.6 * spec.cdA * v * v) / spec.mass - G * grade - 0.15;
    v = Math.min(plan[i], Math.sqrt(Math.max(4, v * v + 2 * a * STEP)));
    t += STEP / v;
  }
  return t;
}

/** Drives with exactly the same controls the player has. */
export class AiDriver {
  readonly controls: Controls = neutral();
  private plan: Float64Array;
  private rng: Rng;
  private wobble = 0;
  private wobbleTarget = 0;
  private wobbleTimer = 0;
  private misjudge = 1;
  private lane: number | null = null;
  /** Driving for points: hang the back out wherever the road bends. */
  showing = false;
  /** Never faster than this, when keeping to a schedule. */
  cap = Infinity;
  /** Racing in teams: which of the others are on this driver's side. */
  mates: boolean[] | null = null;
  private flick = 0;
  private readonly dark: number;
  private readonly fog: FogBank | null;

  constructor(
    readonly profile: DriverProfile, readonly line: RacingLine, surface: RoadSurface,
    tyre: TyreCompound, spec: CarSpec, seed: string,
  ) {
    this.rng = new Rng(`${seed}:${profile.name}`);
    this.dark = { day: 0, dusk: 0.35, night: 1 }[surface.conditions.time];
    this.fog = fogOn(line.track, surface.conditions);
    this.plan = drivingPlan(line, surface, tyre, spec, profile);
  }

  /** Speed the driver intends to be doing at `s`. */
  planAt(s: number) { return this.line.sample(this.plan, s); }

  update(dt: number, car: Vehicle, others: readonly Vehicle[], finished: boolean, racing = true, blockers: readonly Blocker[] = []): Controls {
    const c = this.controls, { track } = this.line, { skill, aggression } = this.profile;
    const speed = car.speed, s = car.proj.s;

    // Human error: a slow wander off line, and the odd corner misread.
    this.wobbleTimer -= dt;
    if (this.wobbleTimer <= 0) {
      this.wobbleTimer = this.rng.range(1.2, 3.5);
      this.wobbleTarget = this.rng.range(-1, 1) * lerp(0.9, 0.12, skill);
      this.misjudge = 1 + this.rng.range(-0.05, 0.09) * (1 - skill)
        + (this.rng.chance(0.2 * (1.04 - skill) * (0.3 + aggression)) ? this.rng.range(0.2, 0.75) : 0);
    }
    this.wobble += (this.wobbleTarget - this.wobble) * dt * 0.8;

    // Look for someone in the way.
    let block = 0, laneWant: number | null = null;
    for (const o of others) {
      if (o === car || o.tumble) continue;
      const gap = o.proj.s - s;
      const lateral = Math.abs(o.proj.d - car.proj.d);
      if (gap > 0 && gap < 5 + speed * 0.8) {
        const closing = speed - o.speed;
        const room = track.halfWidth[o.proj.i];
        if (closing > -1) laneWant = o.proj.d > 0 ? -room * 0.55 : room * 0.55;
        if (lateral < 1.9 && gap < 6 + Math.max(0, closing) * lerp(1.3, 0.7, aggression)) block = Math.max(block, clamp(0.25 + closing * 0.18, 0, 1));
      } else if (Math.abs(gap) <= 5) {
        // Side by side: hold your lane.
        laneWant = car.proj.d > o.proj.d ? 1.7 : -1.7;
      }
    }
    const mood = this.towardPlayer(car, others[0], s, speed) ?? (this.mates && this.forTeam(car, others, s, speed));
    if (mood?.lane !== undefined) laneWant = mood.lane;
    if (mood?.push) block *= 0.45;
    if (laneWant === null) { if (this.lane !== null && Math.abs(this.lane) < 0.1) this.lane = null; else if (this.lane !== null) this.lane *= 1 - dt * 0.8; }
    else this.lane = this.lane === null ? laneWant : this.lane + (laneWant - this.lane) * dt * 2;

    const way = finished ? null : this.wayRound(car, blockers);

    const ld = 4.5 + speed * 0.42;
    const hw = track.halfWidth[Math.min(track.n - 1, Math.round((s + ld) / 2))];
    let d = this.line.offsetAt(s + ld);
    if (this.lane !== null) d = lerp(d, this.lane, 0.75);
    if (way?.lane !== undefined) d = way.lane;
    d = clamp(d + this.wobble * (way ? 0.3 : 1), -hw + 0.95, hw - 0.95);
    const p = track.point(s + ld, d);
    const dx = p.x - car.x, dz = p.z - car.z;
    const eta = wrapAngle(Math.atan2(dz, dx) - car.yaw);
    const wantAngle = Math.atan2(2 * car.spec.wheelbase * Math.sin(eta), Math.hypot(dx, dz));
    // Pure pursuit gives the curvature; add the slip the front tyres need to deliver it.
    const kappa = (2 * Math.sin(eta)) / Math.hypot(dx, dz);
    const latG = (kappa * speed * speed) / (G * Math.max(0.1, car.wheels[0].mu));
    const slip = car.peakSlipAngle(car.wheels[0].mu) * clamp(latG, -1, 1) * 0.55;
    const sm = car.steerModel();
    const grip = smoothstep(4, 12, speed);
    const steer = lerp((wantAngle - sm.self) / sm.range, (wantAngle * 0.12 + slip) / sm.range + 0.9 * (kappa * speed - car.yawRate) * 0.35, grip);
    c.steer = clamp(steer, -1, 1);

    let target = this.planAt(s + speed * 0.12) * this.misjudge;
    // Off line means a tighter arc than planned.
    target *= 1 - 0.12 * clamp((Math.abs(car.proj.d - this.line.offsetAt(s)) - 1) / 3, 0, 1);
    // Nobody drives flat out into the dark.
    if (this.dark > 0) target *= 1 - this.dark * 0.13 * (2 - car.lampOutput(0) - car.lampOutput(1));
    if (mood?.pace) target *= mood.pace;
    if (way) target = Math.min(target, way.speed);
    target = Math.min(target, this.cap);
    if (finished) target = 0;
    const err = target - speed;
    const sliding = Math.max(0, Math.abs(car.driftAngle) - 0.12);
    const drivenSlip = Math.max(...car.wheels.map((w, i) => ((i < 2 ? car.spec.drivetrain !== 'RWD' : car.spec.drivetrain !== 'FWD') ? w.slip : 0)));
    let throttle = clamp(0.25 + err * 0.5, 0, 1);
    throttle *= 1 - lerp(0.35, 0.8, skill) * smoothstep(0.9, 2, drivenSlip);
    throttle *= clamp(1 - sliding * 2.5, 0.12, 1);
    c.throttle = block > 0 ? Math.min(throttle, 0.2) : throttle;
    c.brake = Math.max(clamp((-err - 0.4) * 0.35, 0, 1), block);
    if (c.brake > 0.05) c.throttle = 0;
    if (speed < 1.5) c.brake = finished ? 0 : c.brake;
    // Trail off the brakes when the car is already rotating.
    c.brake *= clamp(1 - sliding * 2, 0.2, 1);
    c.nitrous = racing && !finished && c.throttle > 0.9 && err > 5 && Math.abs(car.steerAngle) < 0.08;
    if (this.showing && racing && !finished) this.slide(dt, car, eta, target);
    if (finished && speed < 1.5) { c.throttle = 0; c.brake = 0; c.handbrake = true; }

    // Going nowhere, or spun and pointing the wrong way: back up and try again.
    const backwards = Math.abs(wrapAngle(car.yaw - car.proj.heading)) > 0.9;
    this.stuck = !finished && racing && speed < (backwards ? 3 : 1) ? this.stuck + dt : 0;
    if (this.stuck > (backwards ? 0.7 : 2) && this.unstick <= 0) { this.unstick = this.rng.range(1.6, 2.8); this.stuck = 0; }
    if (this.unstick > 0) {
      this.unstick -= dt;
      // Brake doubles as reverse throttle once stopped.
      c.throttle = 0; c.brake = 0.5;
      c.steer = -Math.sign(eta);
    }
    return c;
  }
  /** Throw the car at a corner and hold it there. Better drivers hold more angle for longer. */
  private slide(dt: number, car: Vehicle, eta: number, target: number) {
    const c = this.controls, { skill } = this.profile, s = car.proj.s, v = car.speed, { track } = this.line;
    const at = (x: number) => track.curvature[Math.min(track.n - 1, Math.max(0, Math.round((s + x) / 2)))];
    const near = at(4 + v * 0.35), bend = Math.abs(near) > Math.abs(at(0)) ? near : at(0);
    this.flick = Math.max(0, this.flick - dt);
    if (Math.abs(bend) < 1 / 75 || v < 7.5 || Math.abs(car.proj.d) > track.halfWidth[car.proj.i] - 0.7) { this.flick = 0; c.handbrake = false; return; }
    const dir = Math.sign(bend), angle = -car.driftAngle * dir, want = lerp(0.24, 0.42, skill);
    if (angle < 0.14 && this.flick <= 0 && Math.sign(eta) === dir) this.flick = car.spec.drivetrain === 'RWD' ? 0.35 : 0.5;
    c.handbrake = this.flick > 0 && angle < want * 0.8;
    // Steering holds the angle; where the car is heading holds the road.
    const heading = eta - car.driftAngle;
    c.steer = clamp(dir * (want - angle) * 1.5 + heading * 2.6, -1, 1);
    c.brake = v > target * (0.85 + 0.12) ? 0.35 : 0;
    c.throttle = c.handbrake || c.brake ? 0 : clamp(0.55 + (target * 0.85 - v) * 0.2, car.spec.drivetrain === 'FWD' ? 0 : 0.2, 1);
  }

  /** Let a team mate through, and get in the way of anyone chasing one. */
  private forTeam(car: Vehicle, others: readonly Vehicle[], s: number, speed: number): { lane?: number; pace?: number; push?: boolean } | null {
    let helping = false, foe: Vehicle | null = null;
    for (let i = 0; i < others.length; i++) {
      const o = others[i], gap = o.proj.s - s;
      if (o === car || o.tumble) continue;
      if (this.mates![i]) {
        if (gap < 0 && gap > -12 && o.speed > speed - 2) return { lane: (Math.sign(car.proj.d - o.proj.d) || 1) * 2.4, pace: 0.93 };
        if (gap > 0) helping = true;
      } else if (gap < -4 && gap > -13 && (!foe || gap > foe.proj.s - s)) foe = o;
    }
    return helping && foe ? { lane: foe.proj.d, pace: 0.96 } : null;
  }

  /** Old scores. The player is always the first entry. */
  private towardPlayer(car: Vehicle, them: Vehicle | undefined, s: number, speed: number): { lane?: number; pace?: number; push?: boolean } | null {
    const { grudge = 0, wary } = this.profile;
    if ((!grudge && !wary) || !them || them === car || them.tumble) return null;
    const gap = them.proj.s - s, side = Math.sign(car.proj.d - them.proj.d) || 1;
    if (wary) {
      // Move over and let them by. Not worth the bodywork.
      if (gap < 0 && gap > -16 && them.speed > speed - 3) return { lane: side * 2.6, pace: 0.86 };
      return Math.abs(gap) < 5 ? { lane: side * 2.8, pace: 0.9 } : null;
    }
    // Ahead: sit in their way.
    if (gap < -4 && gap > -7 - grudge * 5) return { lane: them.proj.d, pace: 1 - 0.02 * grudge };
    // Alongside: lean, in bursts, and only where there is room to get away with it.
    if (Math.abs(gap) <= 4) return grudge > 1 && this.wobble * side < 0.15 && Math.abs(them.proj.d) < 2.4 ? { lane: them.proj.d, push: true } : null;
    // Behind: right on the bumper.
    return gap > 0 && gap < 14 ? { push: true, pace: 1 + 0.02 * grudge } : null;
  }

  /** Obstacles this driver has recognised so far. Locals know most of them already. */
  private spotted = new Map<number, boolean>();

  /** Pick a side to pass on and a speed to do it at, or slow to follow. */
  private wayRound(car: Vehicle, blockers: readonly Blocker[]): { lane?: number; speed: number } | null {
    const { track } = this.line, s = car.proj.s, speed = car.speed, { skill } = this.profile;
    const need = car.spec.width / 2 + lerp(0.5, 0.28, skill);
    let best: { lane?: number; speed: number } | null = null;
    for (const b of blockers) {
      if (!this.spotted.has(b.site)) this.spotted.set(b.site, this.rng.chance(0.35 + 0.5 * skill));
      const known = this.spotted.get(b.site)!, closing = Math.max(1, speed - b.v);
      const murk = this.fog ? lerp(1, 0.75, this.fog.thick(car.y)) : 1;
      const look = murk * (known ? 34 + closing * 3.2 : lerp(24, 34, 1 - this.dark * 0.5) + closing * lerp(1.3, 1.9, skill));
      const gap = b.s0 - s - car.spec.length / 2;
      if (b.s1 < s - car.spec.length / 2 - 0.5 || gap > look) continue;
      // Everything blocking the same stretch counts together.
      const i = Math.min(track.n - 1, Math.max(0, Math.round(b.s0 / 2))), edge = track.halfWidth[i] + 0.7;
      let open: [number, number][] = [[-edge, edge]];
      for (const o of blockers) {
        if (o.s1 < b.s0 - 5 || o.s0 > b.s1 + 5) continue;
        open = open.flatMap(([l, r]): [number, number][] => [[l, Math.min(r, o.d0)], [Math.max(l, o.d1), r]]).filter(([l, r]) => r - l > 0.2);
      }
      const ways = open.map(([l, r]) => ({ l: l + need, r: r - need, room: r - l - need * 2 })).filter((w) => w.room > 0);
      if (!ways.length) {
        // No way through: tuck in behind and wait.
        const v = Math.sqrt(Math.max(0, b.v) ** 2 + 2 * 5 * Math.max(0, gap - 4));
        if (!best || v < best.speed) best = { speed: v };
        continue;
      }
      const ideal = this.line.offsetAt(b.s0), here = car.proj.d;
      const w = ways.sort((x, y) => cost(x) - cost(y))[0];
      function cost(x: { l: number; r: number; room: number }) { return Math.abs(clamp(here, x.l, x.r) - here) - Math.min(1.5, x.room) * 1.2; }
      const lane = clamp(clamp(ideal, w.l, w.r), here - 6, here + 6);
      const shift = Math.abs(lane - here);
      // Tight gaps and late swerves both want less speed.
      const pass = lerp(11, 21, smoothstep(0, 1.6, w.room)) * lerp(0.85, 1.1, skill);
      const v = Math.sqrt(pass * pass + 2 * 4.5 * Math.max(0, gap - 3 - shift * speed * 0.18));
      if (!best || v < best.speed) best = { lane, speed: v };
    }
    return best;
  }

  private stuck = 0;
  private unstick = 0;
}

