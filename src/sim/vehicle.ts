import { engineTorque, type CarSpec } from './cars';
import { RoadSurface, TYRES, type TyreCompound, type TyreId } from './conditions';
import { approach, clamp, clamp01, G, lerp, quatAxis, quatMul, quatRotate, smoothstep, wrapAngle, type Vec3 } from './math';
import { DS, type Projection, type Track } from './track';
import { TumbleBody } from './tumble';

/**
 * Four-wheel vehicle model on the road's surface.
 *
 * Planar rigid body (x, z, yaw) plus sprung roll and pitch, with per-wheel
 * load, combined-slip tyres, tyre and brake heat, tyre wear and a real
 * drivetrain. Body frame: u forward, v to the driver's right, yaw rate r
 * positive turning right. Wheel order: FL, FR, RL, RR.
 */

export interface Controls {
  /** -1 left .. 1 right */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  /** Edge-triggered manual shift request: +1, -1 or 0. */
  shift: number;
  /** Clutch pedal, 0 up .. 1 down. Only used by the clutch gearbox. */
  clutch: number;
  nitrous: boolean;
}
export const neutral = (): Controls => ({ steer: 0, throttle: 0, brake: 0, handbrake: false, shift: 0, clutch: 0, nitrous: false });

/** auto: shifts itself. manual: you shift, the clutch is handled. clutch: you do both, and can stall. */
export type Gearbox = 'auto' | 'manual' | 'clutch';

export interface Assists {
  abs: boolean;
  gearbox: Gearbox;
  /** 0..1. Slows the spin and pulls the car back from silly angles, so a keyboard can hold a drift. */
  drift: number;
}

export interface Wheel {
  /** Position from the centre of mass: forward, right. */
  px: number;
  py: number;
  omega: number;
  spin: number;
  load: number;
  /** Combined slip; 1 is the grip peak, above it the tyre slides. */
  slip: number;
  slipSpeed: number;
  fx: number;
  fy: number;
  temp: number;
  wear: number;
  brakeTemp: number;
  mu: number;
  /** What the tyre is in: standing water 0..1, snow depth in metres, and how far it is hydroplaning 0..1. */
  water: number;
  snow: number;
  aquaplane: number;
  /** How far it has dropped into a pothole, 0..1. */
  hole: number;
}

export interface Impact {
  x: number; y: number; z: number;
  /** Closing speed, m/s. */
  speed: number;
  /** Direction of the hit in the body frame, for denting. */
  bx: number; by: number;
  kind: 'wall' | 'rail' | 'car' | 'ground' | 'break' | 'hole';
}

export interface Damage { front: number; rear: number; left: number; right: number }

/** Magic-formula shape chosen so force peaks at exactly slip = 1. */
const TYRE_C = 1.38;
const TYRE_B = Math.tan(Math.PI / (2 * TYRE_C));
const tyreCurve = (rho: number) => Math.sin(TYRE_C * Math.atan(TYRE_B * rho));

/** Headlights sit this fraction of the car's width either side of centre. */
export const LAMP_OFFSET = 0.31;

const SUBSTEPS = 4;
const WHEEL_INERTIA = 1.1;
const ENGINE_INERTIA = 0.11;
const IDLE = 900;
/** Disc temperature, °C, where brakes begin to fade. */
export const FADE_START = 380;
/** Damage at which a car that has rolled down the mountain is only good for scrap: by then the shell is twisted. */
export const BEYOND_REPAIR = 0.8;
/** Below this speed slip is measured against a constant, which keeps standstill stable. */
const SLIP_VMIN = 3;

export class Vehicle {
  x = 0; z = 0; y = 0;
  yaw = 0;
  vx = 0; vz = 0;
  yawRate = 0;
  /** Radians. Roll > 0 leans left (turning right); pitch > 0 squats. */
  roll = 0; pitch = 0;
  steerAngle = 0;
  rpm = IDLE;
  /** -1 reverse, 0 neutral (clutch gearbox only), 1 and up forward. */
  gear = 1;
  /** Clutch gearbox state: pedal position, whether the engine has died, and seconds left of a crunched shift. */
  clutchPedal = 0;
  stalled = false;
  grind = 0;
  /** Seconds of nitrous left, and whether it is flowing. */
  nitrous: number;
  boosting = false;
  /** 0..1: an injured driver is slower with their hands and feet. */
  handicap = 0;
  shiftTimer = 0;
  throttleApplied = 0;
  brakeApplied = 0;
  wheels: Wheel[];
  damage: Damage = { front: 0, rear: 0, left: 0, right: 0 };
  /** Headlight health, left then right: 1 is perfect, below 0.6 it is cracked, 0 is dead. */
  lamps: [number, number] = [1, 1];
  tumble: TumbleBody | null = null;
  /** Biggest single hit, m/s of velocity change. */
  maxHit = 0;
  impacts: Impact[] = [];
  proj!: Projection;
  /** Acceleration felt by the driver, body frame, m/s². */
  ax = 0; ay = 0;
  assists: Assists = { abs: true, gearbox: 'auto', drift: 1 };
  readonly tyre: TyreCompound;
  private readonly inertiaYaw: number;
  private rollRate = 0;
  private pitchRate = 0;
  private alignPull: number;
  private starter = 0;
  private clutchLocked = false;
  /** Holds the clutch down for the driver at a standing start, until they take over. */
  private clutchHeld = true;

  constructor(readonly spec: CarSpec, tyre: TyreId, readonly track: Track, readonly surface: RoadSurface) {
    this.tyre = TYRES[tyre];
    this.nitrous = spec.nitrous ?? 0;
    const a = spec.wheelbase * (1 - spec.weightFront), b = spec.wheelbase * spec.weightFront, t = spec.track / 2;
    // Mid-engine cars carry their mass close to the middle, so they rotate faster.
    this.inertiaYaw = spec.mass * a * b * (spec.engine === 'mid' ? 0.92 : 1.12);
    // Tyres arrive warmed a little from the drive up.
    const temp = lerp(surface.ambient, this.tyre.optimalTemp, 0.45);
    const wheel = (px: number, py: number): Wheel => ({
      px, py, omega: 0, spin: 0, load: 0, slip: 0, slipSpeed: 0, fx: 0, fy: 0,
      temp, wear: 0, brakeTemp: surface.ambient + 40, mu: 1, water: 0, snow: 0, aquaplane: 0, hole: 0,
    });
    this.wheels = [wheel(a, -t), wheel(a, t), wheel(-b, -t), wheel(-b, t)];
    this.alignPull = 0;
  }

  placeAt(s: number, d: number) {
    const p = this.track.point(s, d);
    this.x = p.x; this.z = p.z; this.y = p.y; this.yaw = p.heading;
    this.vx = this.vz = this.yawRate = this.roll = this.pitch = this.rollRate = this.pitchRate = 0;
    this.gear = 1; this.steerAngle = 0; this.tumble = null;
    this.clutchHeld = true; this.clutchLocked = this.stalled = false; this.clutchPedal = 1; this.rpm = IDLE;
    for (const w of this.wheels) w.omega = 0;
    this.proj = this.track.project(p.x, p.z, Math.round(s / DS));
  }

  get u() { return this.vx * Math.cos(this.yaw) + this.vz * Math.sin(this.yaw); }
  get v() { return -this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw); }
  get speed() { return this.tumble ? Math.hypot(...this.tumble.vel) : Math.hypot(this.vx, this.vz); }
  /** Body slip angle: 0 going straight, grows as the car slides. */
  get driftAngle() {
    return this.speed < 3 ? 0 : wrapAngle(Math.atan2(this.vz, this.vx) - this.yaw);
  }
  /** Out of the race: off the mountain, or too broken to drive on. */
  get wrecked() { return this.tumble !== null || this.totalDamage >= 1; }
  /** Not worth repairing. Leaving the road doesn't do that by itself; what it hits on the way down might, and the sea always does. */
  get beyondRepair() { return !!this.tumble?.sunk || this.totalDamage >= (this.tumble ? BEYOND_REPAIR : 1); }
  get totalDamage() {
    const d = this.damage;
    return clamp01(Math.max(d.front, d.rear, d.left, d.right) * 0.75 + (d.front + d.rear + d.left + d.right) * 0.12);
  }

  /** Grip multiplier from tyre temperature. Cold is a mild penalty, overheated falls off a cliff. */
  static tempGrip(tyre: TyreCompound, temp: number): number {
    const e = temp - tyre.optimalTemp;
    return e < 0 ? 1 - 0.14 * (1 - Math.exp(-((e / 50) ** 2))) : 1 - 0.34 * (1 - Math.exp(-((e / 55) ** 2)));
  }

  /** Share of brake force left at a disc temperature. Fine on the road, not on a long descent. */
  static brakeFade(temp: number) { return 1 - 0.65 * smoothstep(FADE_START, 740, temp); }

  /** Slip angle at the grip peak. Loose surfaces want bigger angles. */
  peakSlipAngle(mu: number) { return lerp(0.24, 0.135, clamp01(mu)); }

  /**
   * Front wheels want to follow the direction of travel, so releasing the wheel
   * countersteers by itself. The steering input is an offset from that.
   */
  steerModel(): { self: number; range: number } {
    const u = this.u, f = this.wheels[0];
    const lock = (this.spec.steerLock * Math.PI) / 180;
    const follow = Math.atan2(this.v + this.yawRate * f.px, Math.max(Math.abs(u), 0.5));
    const k = 0.88 * smoothstep(3, 9, u);
    const mu = (this.wheels[0].mu + this.wheels[1].mu) / 2;
    // Full steering asks for the most grip, not the most angle: beyond the peak the front only ploughs.
    // What `self` leaves out has to be made up here, or slow corners would never reach the peak.
    const best = this.peakSlipAngle(mu) * 1.2 + (1 - k) * Math.abs(follow);
    return { self: k * follow, range: lerp(lock, Math.min(lock, best), smoothstep(2.5, 8, Math.abs(u))) };
  }

  step(dt: number, c: Controls) {
    this.impacts.length = 0;
    if (this.tumble) {
      this.stepTumble(dt);
      return;
    }
    this.proj = this.track.project(this.x, this.z, this.proj.i);
    this.gearbox(dt, c);
    const h = dt / SUBSTEPS;
    for (let i = 0; i < SUBSTEPS; i++) this.substep(h, c);
    this.heat(dt);
    this.proj = this.track.project(this.x, this.z, this.proj.i);
    this.y = this.proj.y;
    this.barriers();
    // Fully past where the barrier stands: nothing underneath but mountain.
    if (!this.tumble && Math.abs(this.proj.d) > this.proj.edge + 0.5) this.launch(0);
  }

  // --- Drivetrain ----------------------------------------------------------

  private gearbox(dt: number, c: Controls) {
    const { spec } = this;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.grind = Math.max(0, this.grind - dt);
    if (this.usesClutch) { this.clutchShift(c); return; }
    // Holding the brake at a standstill selects reverse; throttle selects first again.
    if (this.gear > 0 && c.brake > 0.1 && c.throttle < 0.05 && this.u < 0.6 && !c.handbrake) this.gear = -1;
    else if (this.gear < 0 && (c.throttle > 0.05 || c.brake < 0.05) && this.u > -1.2) this.gear = 1;
    if (this.gear < 1 || this.shiftTimer > 0) return;

    let want = 0;
    if (this.assists.gearbox === 'auto') {
      const roadRpm = (g: number) => (Math.abs(this.u) / spec.wheelRadius) * spec.gears[g - 1] * spec.finalDrive * 9.549;
      const sliding = Math.abs(this.driftAngle) > 0.2;
      // Shift on road speed, not wheel speed, so wheelspin holds the gear instead of killing a drift.
      if (this.gear < spec.gears.length && roadRpm(this.gear) > spec.redline * 0.955 && !sliding) want = 1;
      else if (this.gear < spec.gears.length && this.rpm > spec.redline * 0.99 && roadRpm(this.gear) > spec.redline * 0.72) want = 1;
      else if (this.gear > 1 && roadRpm(this.gear - 1) < spec.redline * (c.brake > 0.1 ? 0.8 : 0.66)) want = -1;
    } else want = c.shift;
    const next = clamp(this.gear + want, 1, spec.gears.length);
    if (next !== this.gear) { this.gear = next; this.shiftTimer = want > 0 ? spec.shiftTime : spec.shiftTime * 0.7; }
  }

  /** Electric cars have no clutch to press. */
  private get usesClutch() { return this.assists.gearbox === 'clutch' && this.spec.power === 'ICE'; }

  private clutchShift(c: Controls) {
    if (c.shift === 0) return;
    if (this.clutchPedal < 0.6) { this.grind = 0.35; return; }
    const next = clamp(this.gear + c.shift, -1, this.spec.gears.length);
    // Reverse only goes in when nearly stopped.
    if (next < 0 && this.u > 2) { this.grind = 0.35; return; }
    if (next > 0 && this.u < -3) { this.grind = 0.35; return; }
    this.gear = next;
  }

  /** Clutch gearbox: engine and wheels are separate until the plates bite. Returns torque into the gearbox. */
  private clutchDrive(dt: number, c: Controls, wheelRpm: number, power: number): number {
    const { spec } = this;
    if (this.clutchHeld && (c.clutch > 0.5 || this.rpm > 2500)) this.clutchHeld = false;
    const want = this.clutchHeld ? 1 : c.clutch;
    this.clutchPedal = approach(this.clutchPedal, want, dt * (want > this.clutchPedal ? 14 : 6));
    const bite = this.gear === 0 ? 0 : clamp01((0.75 - this.clutchPedal) / 0.5);

    if (this.stalled) {
      this.starter = this.clutchPedal > 0.6 && this.throttleApplied > 0.1 ? this.starter + dt : 0;
      this.rpm = approach(this.rpm, bite > 0.5 ? Math.abs(wheelRpm) : 0, dt * 6000);
      if (this.starter > 0.55) { this.stalled = false; this.starter = 0; this.rpm = IDLE; }
      return -Math.sign(wheelRpm) * bite * Math.min(45, Math.abs(wheelRpm) * 0.2);
    }
    const throttle = this.throttleApplied;
    const drag = 12 + this.rpm * 0.0057;
    const idle = 70 * clamp01(1 - this.rpm / (IDLE * 1.15));
    const engine = engineTorque(spec, this.rpm) * throttle * power * (1 - smoothstep(spec.redline, spec.redline + 150, this.rpm)) - drag * (1 - throttle) + idle;

    const slip = this.rpm - wheelRpm;
    this.clutchLocked = bite > 0.95 && (this.clutchLocked || Math.abs(slip) < 150);
    if (this.clutchLocked) {
      this.rpm = Math.max(0, wheelRpm);
      if (this.rpm < 420) { this.stalled = true; this.clutchLocked = false; }
      return engine;
    }
    // Slipping plates pass a fixed torque, whatever the engine is making: dump the clutch at
    // high revs and the flywheel's energy arrives at the tyres all at once.
    const grip = bite * 1.55 * Math.max(...spec.torqueCurve.map((p) => p[1])) * clamp(slip / 190, -1, 1);
    this.rpm = clamp(this.rpm + ((engine - grip) / ENGINE_INERTIA) * 9.549 * dt, 0, spec.redline + 400);
    if (this.rpm < 380) this.stalled = true;
    return grip;
  }

  private get ratio() {
    const { gears, finalDrive } = this.spec;
    if (this.gear === 0) return 0;
    return this.gear > 0 ? gears[this.gear - 1] * finalDrive : -gears[0] * finalDrive;
  }

  private substep(dt: number, c: Controls) {
    const { spec, wheels, track, surface, proj } = this;
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const u = this.vx * cos + this.vz * sin, v = -this.vx * sin + this.vz * cos;
    const manualClutch = this.usesClutch, ev = spec.power === 'EV';
    // Without a clutch pedal, brake and throttle swap jobs in reverse.
    const reversing = this.gear < 0 && !manualClutch;
    const throttle = reversing ? c.brake : c.throttle;
    const brake = reversing ? c.throttle : c.brake;
    this.throttleApplied = approach(this.throttleApplied, throttle, dt * 9);
    this.brakeApplied = approach(this.brakeApplied, brake * (1 - 0.35 * this.handicap), dt * 11 * (1 - 0.5 * this.handicap));

    // Steering. Bent suspension pulls to one side.
    const lock = (spec.steerLock * Math.PI) / 180;
    const sm = this.steerModel();
    const want = clamp(sm.self + c.steer * sm.range + this.alignPull, -lock, lock);
    this.steerAngle = approach(this.steerAngle, want, dt * 7 * (1 - 0.62 * this.handicap));

    // Load per wheel: static, aero, crest/dip, and what the springs are passing across.
    const speed2 = u * u + v * v;
    const i = proj.i, n = track.n;
    const crest = (track.grade[Math.min(i + 3, n - 1)] - track.grade[Math.max(i - 3, 0)]) / (6 * DS);
    // Over a sharp crest there is next to nothing on the tyres.
    const heave = clamp(1 + (speed2 * crest) / G, 0.3, 1.6);
    const weight = spec.mass * G * heave + spec.downforce * speed2;
    const rollK = (spec.mass * G * spec.cgHeight) / ((spec.rollPerG * Math.PI) / 180);
    const rollI = spec.mass * 0.32, pitchI = spec.mass * 1.1;
    const rollC = 2 * 0.42 * Math.sqrt(rollK * rollI);
    const pitchK = rollK * 2.6, pitchC = 2 * 0.5 * Math.sqrt(pitchK * pitchI);
    const acrossF = ((rollK * this.roll + rollC * this.rollRate) * spec.rollFront) / spec.track;
    const acrossR = ((rollK * this.roll + rollC * this.rollRate) * (1 - spec.rollFront)) / spec.track;
    const aft = (pitchK * this.pitch + pitchC * this.pitchRate) / (2 * spec.wheelbase);
    const wf = (weight * spec.weightFront) / 2, wr = (weight * (1 - spec.weightFront)) / 2;
    wheels[0].load = Math.max(0, wf - aft + acrossF);
    wheels[1].load = Math.max(0, wf - aft - acrossF);
    wheels[2].load = Math.max(0, wr + aft + acrossR);
    wheels[3].load = Math.max(0, wr + aft - acrossR);

    // Engine and clutch.
    const ratio = this.ratio;
    const drivenF = spec.drivetrain !== 'RWD', drivenR = spec.drivetrain !== 'FWD';
    const omF = (wheels[0].omega + wheels[1].omega) / 2, omR = (wheels[2].omega + wheels[3].omega) / 2;
    const omD = drivenF && drivenR ? lerp(omF, omR, spec.rearShare) : drivenF ? omF : omR;
    const wheelRpm = omD * ratio * 9.549;
    let clutchOut = this.shiftTimer > 0 || (c.handbrake && drivenR);
    this.boosting = c.nitrous && this.nitrous > 0 && throttle > 0.5 && !this.stalled;
    if (this.boosting) this.nitrous = Math.max(0, this.nitrous - dt);
    const power = (1 - 0.55 * smoothstep(0.25, 1, this.damage.front)) * (this.boosting ? 1.4 : 1);
    let drive = 0;
    if (manualClutch) {
      drive = this.clutchDrive(dt, c, wheelRpm, power) * 0.88 * ratio;
      clutchOut = !this.clutchLocked;
    } else if (clutchOut) {
      this.rpm = approach(this.rpm, this.shiftTimer > 0 ? Math.max(wheelRpm, IDLE) : lerp(IDLE, spec.redline, this.throttleApplied), dt * 14000);
    } else {
      const launch = ev ? 0 : lerp(IDLE, spec.redline * 0.55, this.throttleApplied);
      const target = Math.max(wheelRpm, launch);
      this.rpm = approach(this.rpm, target, dt * 40000);
      const limiter = 1 - smoothstep(spec.redline, spec.redline + 150, wheelRpm);
      const pull = engineTorque(spec, this.rpm) * this.throttleApplied * power * limiter;
      const coast = ev ? (1 - this.throttleApplied) * 24 * clamp01(wheelRpm / 1500) : wheelRpm > IDLE * 1.2 ? (1 - this.throttleApplied) * (12 + (0.045 * wheelRpm) / 9.549 * 1.2) : 0;
      drive = (pull * 0.88 - coast) * ratio;
    }
    const rearDrive = drivenF && drivenR ? spec.rearShare : drivenR ? 1 : 0;
    const drivenCount = drivenF && drivenR ? 4 : 2;
    const engineI = clutchOut ? 0 : (ENGINE_INERTIA * ratio * ratio) / drivenCount;
    const torque = [0, 0, 0, 0];
    torque[0] = torque[1] = (drive * (1 - rearDrive)) / 2;
    torque[2] = torque[3] = (drive * rearDrive) / 2;
    const couple = (a: number, b: number, lsd: number) => {
      if (lsd <= 0) return;
      const cap = lsd * (60 + 0.7 * Math.abs(torque[a] + torque[b]));
      const t = clamp((wheels[a].omega - wheels[b].omega) * 160, -cap, cap) / 2;
      torque[a] -= t; torque[b] += t;
    };
    // Driven front wheels that spin up mid-corner stop steering, and a key has no half throttle.
    if (drivenF && !c.handbrake) for (const k of [0, 1]) if (torque[k] > 0) torque[k] *= 1 - 0.75 * clamp01(Math.abs(c.steer) * 1.5) * smoothstep(1, 2, wheels[k].slip);
    couple(0, 1, spec.lsdFront);
    couple(2, 3, spec.lsdRear);
    if (drivenF && drivenR && !c.handbrake) {
      const cap = 80 + 0.35 * Math.abs(drive);
      const t = clamp((omF - omR) * 220, -cap, cap) / 4;
      torque[0] -= t; torque[1] -= t; torque[2] += t; torque[3] += t;
    }

    // Tyres.
    let sumX = 0, sumY = 0, sumM = 0;
    const rel = this.yaw - proj.heading, cr = Math.cos(rel), sr = Math.sin(rel);
    const R = spec.wheelRadius;
    const rough = surface.conditions.weather === 'dry' ? 0 : 0.6, lean = spec.camber ?? 0;
    for (let k = 0; k < 4; k++) {
      const w = wheels[k];
      const front = k < 2;
      const st = front ? this.steerAngle : 0, cs = Math.cos(st), ss = Math.sin(st);
      const hx = u - this.yawRate * w.py, hy = v + this.yawRate * w.px;
      const wx = hx * cs + hy * ss, wy = -hx * ss + hy * cs;

      const wd = proj.d + w.px * sr + w.py * cr, ws = proj.s + w.px * cr - w.py * sr;
      w.water = surface.water(ws, wd);
      const loose = surface.loose(ws), hole = surface.holes.length ? surface.hole(ws, wd) : 0;
      if (hole > 0.3 && w.hole <= 0.3 && Math.abs(wx) > 6) this.pothole(k, Math.abs(wx));
      w.hole = hole;
      w.snow = surface.snowDepth(ws, wd, proj.halfWidth);
      const lift = surface.aquaplaneSpeed(this.tyre, w.water, w.wear);
      w.aquaplane = smoothstep(lift, lift + 9, Math.abs(wx));
      const base = surface.mu(this.tyre, ws, wd, proj.halfWidth) * spec.gripScale
        * (spec.stiff ? 1 + spec.stiff * (0.018 - 0.06 * Math.max(loose, rough)) : 1) * (1 - 0.85 * w.aquaplane) * (1 - 0.22 * smoothstep(0.06, 0.25, w.snow));
      const nominal = (spec.mass * G) / 4;
      const loadSens = clamp(1 - 0.12 * (w.load / nominal - 1), 0.72, 1.12);
      const mu = base * loadSens * Vehicle.tempGrip(this.tyre, w.temp) * (1 - 0.3 * w.wear);
      w.mu = mu;

      const D = Math.max(Math.abs(wx), SLIP_VMIN);
      const kp = lerp(0.2, 0.1, clamp01(base)), ap = this.peakSlipAngle(base);
      const slipX = w.omega * R - wx, slipY = -wy;
      const nx = slipX / D / kp, ny = slipY / D / ap;
      const rho = Math.hypot(nx, ny);
      const f = mu * w.load * tyreCurve(rho);
      let fx = 0, fy = 0;
      if (rho > 1e-6) {
        // Below the peak each axis has its own stiffness; well past it, friction simply opposes the slide.
        const s = Math.hypot(slipX, slipY) || 1;
        const t = smoothstep(1, 4, rho);
        const ex = lerp(nx / rho, slipX / s, t), ey = lerp(ny / rho, slipY / s, t);
        const el = Math.hypot(ex, ey) || 1;
        fx = ((f * ex) / el) * (1 - 0.05 * lean); fy = ((f * ey) / el) * (1 + 0.035 * lean);
      }

      // Wheel spin, implicit in the tyre force so it stays stable at any speed.
      const I = WHEEL_INERTIA + ((front ? drivenF : drivenR) ? engineI : 0);
      const stiff = (mu * w.load * TYRE_B * TYRE_C) / (kp * D);
      const Ieff = I + dt * R * R * stiff;
      w.omega += (dt * (torque[k] - fx * R)) / Ieff;
      const fade = Vehicle.brakeFade(w.brakeTemp);
      let tb = (this.brakeApplied * spec.brakeTorque * (front ? spec.brakeBias : 1 - spec.brakeBias) * fade) / 2;
      // Anti-lock that leaves the tyre something to turn with.
      const turning = 1 - 0.55 * smoothstep(0.25, 1, Math.abs(ny));
      if (this.assists.abs && wx > 2.5 && slipX / D < -kp * (front ? 1.15 : 0.8) * turning) tb *= 0.14;
      if (c.handbrake && !front) tb += 2600;
      const dw = (dt * tb) / Ieff;
      const heatIn = Math.min(tb, Math.abs(w.omega) / dt * Ieff) * Math.abs(w.omega);
      w.brakeTemp += (heatIn * dt) / (640 * (spec.brakeMass ?? 1));
      w.omega = Math.abs(w.omega) <= dw ? 0 : w.omega - Math.sign(w.omega) * dw;

      // Rolling drag, much worse on the shoulder.
      const offRoad = Math.abs(wd) > proj.halfWidth + 0.2;
      // Ploughing through snow or water costs speed, and drags the car toward the deeper side.
      const plough = (45 * w.snow + 1.5 * w.water) * wx * Math.abs(wx);
      const drag = w.load * ((offRoad ? 0.07 : 0.013 + 0.017 * loose) + 0.36 * w.snow + 0.3 * hole) * clamp(wx, -1, 1) + clamp(plough, -0.35 * w.load, 0.35 * w.load);
      if (w.snow > 0) surface.pack(ws, wd, dt * Math.abs(wx) * 0.45);
      const bx = (fx - drag) * cs - fy * ss, by = (fx - drag) * ss + fy * cs;
      sumX += bx; sumY += by; sumM += w.px * by - w.py * bx;

      w.slip = rho; w.slipSpeed = rho > 0.6 ? Math.hypot(slipX, slipY) : 0;
      w.fx = fx; w.fy = fy;
      w.spin += w.omega * dt;
      const work = Math.abs(fx * slipX) + Math.abs(fy * slipY);
      w.temp += (work * dt) / 1050;
      const hot = 1 + 2 * smoothstep(this.tyre.optimalTemp + 15, this.tyre.optimalTemp + 70, w.temp);
      w.wear = clamp01(w.wear + work * dt * hot * this.tyre.wearRate * (1 + 0.3 * lean) * 1.1e-7);
    }

    this.ax = sumX / spec.mass; this.ay = sumY / spec.mass;
    // Aero, and gravity pulling down the grade.
    const speed = Math.sqrt(speed2);
    const aero = 0.6 * spec.cdA * speed;
    const pull = -G * proj.grade;
    const fxw = sumX * cos - sumY * sin - aero * this.vx, fzw = sumX * sin + sumY * cos - aero * this.vz;
    this.vx += dt * (fxw / spec.mass + pull * Math.cos(proj.heading));
    this.vz += dt * (fzw / spec.mass + pull * Math.sin(proj.heading));
    this.yawRate += (dt * sumM) / this.inertiaYaw;
    if (this.assists.drift > 0 && speed > 4 && u > -2) {
      const beta = Math.atan2(v, u), slide = smoothstep(0.12, 0.5, Math.abs(beta));
      const opening = Math.sign(beta) * (this.ay / speed - this.yawRate) > 0 ? 1 : 0.35;
      const excess = Math.sign(beta) * Math.max(0, Math.abs(beta) - 0.62);
      this.yawRate += dt * this.assists.drift * slide * (4.2 * opening * (this.ay / speed - this.yawRate) + 9 * excess);
    }
    this.x += this.vx * dt; this.z += this.vz * dt;
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);

    // Sprung body.
    this.rollRate += (dt * (sumY * spec.cgHeight - rollK * this.roll - rollC * this.rollRate)) / rollI;
    this.roll += this.rollRate * dt;
    this.pitchRate += (dt * (sumX * spec.cgHeight - pitchK * this.pitch - pitchC * this.pitchRate)) / pitchI;
    this.pitch += this.pitchRate * dt;
  }

  /** A wheel drops in and slams out again. */
  private pothole(k: number, v: number) {
    const hit = smoothstep(6, 30, v), { spec, damage } = this, front = k < 2, right = k % 2 === 1;
    damage[front ? 'front' : 'rear'] = clamp01(damage[front ? 'front' : 'rear'] + 0.022 * hit);
    this.yawRate += (right ? 1 : -1) * (front ? 0.14 : 0.07) * hit;
    this.wheels[k].wear = clamp01(this.wheels[k].wear + 0.012 * hit);
    this.impacts.push({ x: this.x, y: this.y + 0.2, z: this.z, speed: 0.6 + 1.3 * hit, bx: (front ? 1 : -1) * spec.wheelbase / 2, by: (right ? 1 : -1) * spec.track / 2, kind: 'hole' });
  }

  private heat(dt: number) {
    const amb = this.surface.ambient, wet = this.surface.conditions.weather === 'dry' ? 1 : 1.7;
    const sp = this.speed, moving = smoothstep(1, 10, sp);
    for (const w of this.wheels) {
      // Air flow cools a tyre, wet road cools it faster, and a puddle or deep snow quenches it.
      const soak = (0.3 * w.water + 1.2 * w.snow) * moving;
      w.temp += (amb + 12 * moving - w.temp) * dt * ((0.02 + 0.0016 * sp) * wet + soak);
      w.brakeTemp += (amb - w.brakeTemp) * dt * ((0.014 + 0.0021 * sp) * (1 + 0.3 * (wet - 1)) + 0.12 * w.water * moving);
    }
  }

  // --- Hitting things --------------------------------------------------------

  /** Apply an impulse at an offset from the centre of mass (world axes, ground plane). */
  applyImpulse(rx: number, rz: number, jx: number, jz: number) {
    this.vx += jx / this.spec.mass;
    this.vz += jz / this.spec.mass;
    this.yawRate += (rx * jz - rz * jx) / this.inertiaYaw;
  }

  get inertia() { return this.inertiaYaw; }

  hurt(dv: number, bx: number, by: number) {
    this.maxHit = Math.max(this.maxHit, dv);
    this.hurtLamps(dv, bx, by);
    const amt = Math.pow(Math.max(0, dv - 1.2) / 17, 1.25);
    if (amt <= 0) return;
    const l = Math.abs(bx) / this.spec.length, w = Math.abs(by) / this.spec.width, sum = l + w || 1;
    const d = this.damage;
    if (bx > 0) d.front = clamp01(d.front + (amt * l) / sum); else d.rear = clamp01(d.rear + (amt * l) / sum);
    if (by > 0) d.right = clamp01(d.right + (amt * w) / sum); else d.left = clamp01(d.left + (amt * w) / sum);
    this.alignPull = 0.05 * (d.right - d.left);
  }

  /** Glass is weaker than bodywork: a hit that barely dents the wing can still take out the lamp beside it. */
  private hurtLamps(dv: number, bx: number, by: number) {
    const { length, width } = this.spec;
    for (const k of [0, 1]) {
      const side = k ? 1 : -1;
      const dist = Math.hypot(bx - length / 2, by - side * width * LAMP_OFFSET);
      const force = (dv - 1.6) * clamp01(1.25 - dist / 1.1);
      if (force > 0) this.lamps[k] = clamp01(this.lamps[k] - force / 4.5);
    }
  }

  /** Light output of one lamp, 0..1. Cracked lamps are dim. */
  lampOutput(k: number) {
    const h = this.lamps[k];
    return h <= 0.02 ? 0 : h < 0.6 ? 0.45 : 1;
  }

  private barriers() {
    const { track, spec, proj } = this;
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    for (const fx of [1, -1]) for (const fy of [1, -1]) {
      const bx = (fx * spec.length) / 2, by = (fy * spec.width) / 2;
      const rx = bx * cos - by * sin, rz = bx * sin + by * cos;
      const p = track.project(this.x + rx, this.z + rz, proj.i);
      const over = Math.abs(p.d) - p.edge;
      if (over <= 0) continue;
      const side = p.d > 0 ? 1 : 0;
      const kind = track.barriers[side][p.i];
      if (kind === 'none') continue;
      // Normal points back toward the road.
      const sg = -Math.sign(p.d);
      const nx = -Math.sin(p.heading) * sg, nz = Math.cos(p.heading) * sg;
      const wx = this.vx - this.yawRate * rz, wz = this.vz + this.yawRate * rx;
      const vn = wx * nx + wz * nz;
      if (over > 1.2) continue; // already through a gap
      this.x += nx * over; this.z += nz * over;
      if (vn >= 0) continue;
      const rn = rx * nz - rz * nx;
      let j = -((1 + (kind === 'rail' ? 0.18 : 0.1)) * vn) / (1 / spec.mass + (rn * rn) / this.inertiaYaw);
      const breaks = kind === 'rail' && 0.5 * spec.mass * vn * vn > 62000;
      if (breaks) {
        j *= 0.3;
        for (let k = Math.max(0, p.i - 3); k <= Math.min(track.n - 1, p.i + 3); k++) track.barriers[side][k] = 'none';
      }
      this.applyImpulse(rx, rz, nx * j, nz * j);
      const tx = -nz, tz = nx, vt = wx * tx + wz * tz, rt = rx * tz - rz * tx;
      const jt = clamp(-vt / (1 / spec.mass + (rt * rt) / this.inertiaYaw), -1, 1) * Math.min(Math.abs(vt / (1 / spec.mass + (rt * rt) / this.inertiaYaw)), (kind === 'rail' ? 0.18 : 0.32) * j);
      this.applyImpulse(rx, rz, tx * jt, tz * jt);
      const dv = j / spec.mass;
      this.hurt(dv, bx, by);
      this.impacts.push({ x: this.x + rx, y: p.y + 0.5, z: this.z + rz, speed: -vn, bx, by, kind: breaks ? 'break' : kind });
      // Hit a rock face hard enough and physics stops being polite.
      if (dv > 13) { this.launch(dv * 0.28); return; }
    }
  }

  /** Hand the car over to the 3D tumbling body. */
  launch(up: number) {
    const { spec, proj } = this;
    const climb = proj.grade * (this.vx * Math.cos(proj.heading) + this.vz * Math.sin(proj.heading));
    const q = quatMul(quatAxis(0, 1, 0, -this.yaw), quatMul(quatAxis(1, 0, 0, -this.roll), quatAxis(0, 0, 1, this.pitch)));
    // Over the edge the car trips and rolls outward; bounced off a wall it rolls back across the road.
    const out = Math.sign(proj.d) * (up > 0 ? -1 : 1);
    const ox = -Math.sin(proj.heading) * out, oz = Math.cos(proj.heading) * out;
    const trip = 1.8 + clamp(this.speed * 0.12, 0, 3.5);
    const w: Vec3 = [oz * trip, -this.yawRate, -ox * trip];
    this.tumble = new TumbleBody([this.x, this.proj.y + 0.52, this.z], q, [this.vx, climb + up, this.vz], w, spec.mass, spec, proj.i);
  }

  private stepTumble(dt: number) {
    const t = this.tumble!;
    t.step(dt, this.track);
    [this.x, , this.z] = t.pos;
    this.y = t.pos[1] - 0.5;
    this.vx = t.vel[0]; this.vz = t.vel[2];
    const f = quatRotate(t.q, [1, 0, 0]);
    this.yaw = Math.atan2(f[2], f[0]);
    for (const h of t.hits) {
      const rx = h.x - this.x, rz = h.z - this.z;
      const bx = rx * f[0] + rz * f[2], by = -rx * f[2] + rz * f[0];
      this.hurt(h.dv, bx, by);
      this.impacts.push({ x: h.x, y: h.y, z: h.z, speed: h.dv, bx, by, kind: 'ground' });
    }
    for (const w of this.wheels) { w.spin += w.omega * dt; w.omega *= 0.995; w.slipSpeed = 0; }
    this.rpm = approach(this.rpm, t.time > 1.5 ? 0 : this.spec.redline, dt * 6000);
  }
}
