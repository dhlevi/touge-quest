import { clamp, cross, dot3, G, quatConj, quatIntegrate, quatRotate, type Quat, type Vec3 } from './math';
import { SEA_LEVEL, type Track } from './track';

/**
 * Once a car leaves the road it stops being a vehicle and becomes a tin box
 * falling down a mountain: a 3D rigid body whose corners bounce off the terrain.
 */
export class TumbleBody {
  time = 0;
  restTime = 0;
  atRest = false;
  rolls = 0;
  /** Biggest velocity change in one hit, m/s. Drives injuries. */
  maxHit = 0;
  /** Contacts this step, for sparks and noise. */
  hits: { x: number; y: number; z: number; dv: number }[] = [];
  /** Went into the sea. */
  sunk = false;
  private inertia: Vec3;
  private corners: Vec3[] = [];
  private wasUpright = true;

  constructor(
    public pos: Vec3,
    public q: Quat,
    public vel: Vec3,
    public angVel: Vec3,
    private mass: number,
    size: { length: number; width: number; height: number },
    public hint: number,
  ) {
    const { length: l, width: w, height: h } = size;
    // Local axes: x forward, y up, z right.
    this.inertia = [(mass * (w * w + h * h)) / 12, (mass * (l * l + w * w)) / 12, (mass * (l * l + h * h)) / 12];
    for (const x of [-l / 2, l / 2]) for (const z of [-w / 2, w / 2]) {
      this.corners.push([x, -0.5, z]);
      this.corners.push([x * 0.55, h - 0.5, z * 0.8]);
    }
  }

  private invInertia(v: Vec3): Vec3 {
    const l = quatRotate(quatConj(this.q), v);
    return quatRotate(this.q, [l[0] / this.inertia[0], l[1] / this.inertia[1], l[2] / this.inertia[2]]);
  }

  step(dt: number, track: Track) {
    this.hits.length = 0;
    if (this.atRest) return;
    this.time += dt;
    const { vel, angVel, pos } = this;
    const wet = track.sea !== 0 && pos[1] < SEA_LEVEL && track.inSea(pos[0], pos[2]);
    vel[1] -= G * (wet ? 0.35 : 1) * dt;
    this.hint = track.project(pos[0], pos[2], this.hint).i;

    if (wet) {
      if (!this.sunk) {
        this.sunk = true;
        // Water is hard, but not as hard as rock.
        const dv = 0.45 * Math.hypot(vel[0] * 0.4, vel[1], vel[2] * 0.4);
        const nose = quatRotate(this.q, [1.5, 0, 0.3]);
        this.hits.push({ x: pos[0] + nose[0], y: SEA_LEVEL, z: pos[2] + nose[2], dv });
        this.maxHit = Math.max(this.maxHit, dv);
      }
      const slow = Math.exp(-dt * 2.6);
      for (let i = 0; i < 3; i++) { vel[i] *= slow; angVel[i] *= slow; }
    }

    let deepest = 0, touching = 0;
    for (const c of this.corners) {
      const r = quatRotate(this.q, c);
      const px = pos[0] + r[0], py = pos[1] + r[1], pz = pos[2] + r[2];
      const gy = track.groundHeight(px, pz, this.hint);
      const depth = gy - py;
      if (depth <= 0) continue;
      touching++;
      const e = 0.7;
      // Terrain slope from finite differences, capped so the lip of the road acts like a kerb, not a trampoline.
      const sx = clamp((track.groundHeight(px + e, pz, this.hint) - track.groundHeight(px - e, pz, this.hint)) / (2 * e), -1.6, 1.6);
      const sz = clamp((track.groundHeight(px, pz + e, this.hint) - track.groundHeight(px, pz - e, this.hint)) / (2 * e), -1.6, 1.6);
      const inv = 1 / Math.hypot(sx, 1, sz);
      const n: Vec3 = [-sx * inv, inv, -sz * inv];
      deepest = Math.max(deepest, Math.min(depth * inv, 0.5));

      const wr = cross(angVel, r);
      const v: Vec3 = [vel[0] + wr[0], vel[1] + wr[1], vel[2] + wr[2]];
      const vn = dot3(v, n);
      if (vn >= 0) continue;
      const kn = 1 / this.mass + dot3(cross(this.invInertia(cross(r, n)), r), n);
      const jn = (-(1 + (vn < -2 ? 0.38 : 0)) * vn) / kn;
      this.impulse(r, n, jn);
      const t: Vec3 = [v[0] - vn * n[0], v[1] - vn * n[1], v[2] - vn * n[2]];
      const vt = Math.hypot(t[0], t[1], t[2]);
      if (vt > 1e-4) {
        t[0] /= vt; t[1] /= vt; t[2] /= vt;
        const kt = 1 / this.mass + dot3(cross(this.invInertia(cross(r, t)), r), t);
        this.impulse(r, t, -Math.min(vt / kt, 0.8 * jn));
      }
      const dv = jn / this.mass;
      if (dv > 1.2) this.hits.push({ x: px, y: py, z: pz, dv });
      this.maxHit = Math.max(this.maxHit, dv);
    }
    pos[1] += deepest * 0.4;
    const damp = Math.exp(-dt * (touching ? 0.45 : 0.03));
    for (let i = 0; i < 3; i++) {
      angVel[i] = clamp(angVel[i] * damp, -14, 14);
      if (touching) vel[i] *= Math.exp(-dt * 0.25);
      pos[i] += vel[i] * dt;
    }
    this.q = quatIntegrate(this.q, angVel, dt);

    const up = quatRotate(this.q, [0, 1, 0])[1];
    if (this.wasUpright && up < -0.3) { this.wasUpright = false; this.rolls += 0.5; }
    else if (!this.wasUpright && up > 0.3) { this.wasUpright = true; this.rolls += 0.5; }

    const energy = Math.hypot(vel[0], vel[1], vel[2]) + 0.6 * Math.hypot(angVel[0], angVel[1], angVel[2]);
    this.restTime = energy < 1 && touching ? this.restTime + dt : 0;
    if (this.restTime > 0.7 || this.time > 14) this.atRest = true;
  }

  private impulse(r: Vec3, dir: Vec3, j: number) {
    const J: Vec3 = [dir[0] * j, dir[1] * j, dir[2] * j];
    for (let i = 0; i < 3; i++) this.vel[i] += J[i] / this.mass;
    const dw = this.invInertia(cross(r, J));
    for (let i = 0; i < 3; i++) this.angVel[i] += dw[i];
  }
}
