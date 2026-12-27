import { clamp, clamp01, G, smoothstep } from './math';
import type { Rng } from './rng';
import type { RoadSurface } from './conditions';
import { DS, type Track } from './track';

/**
 * Things on the road that are not racing: traffic, roadworks, debris, police and people.
 *
 * A Site is one thing a driver would point at ("roadworks past the second hairpin").
 * It owns the Bodies you can actually hit. Sites are plain data in the race config,
 * so the same night on the same pass always has the same ones.
 */
export type SiteKind = 'traffic' | 'oncoming' | 'roadworks' | 'rocks' | 'branch' | 'spill' | 'police' | 'cyclist' | 'hiker';

export interface SiteConfig {
  id: number;
  kind: SiteKind;
  /** Position as a fraction of the timed section, 0 start .. 1 finish. */
  at: number;
  /** -1 left lane, 1 right. */
  side: -1 | 1;
  /** Picks between variants, and jitters details. 0..1. */
  variant: number;
}

export const SITE_NAME: Record<SiteKind, string> = {
  traffic: 'Slow traffic', oncoming: 'Oncoming traffic', roadworks: 'Roadworks', rocks: 'Rockfall', branch: 'Fallen branch',
  spill: 'Oil on the road', police: 'Speed trap', cyclist: 'Cyclist', hiker: 'Hikers',
};

/** Decide what is out tonight. `busy` 0..1 scales how much. */
export function rollSites(rng: Rng, length: number, busy: number): SiteConfig[] {
  const out: SiteConfig[] = [];
  const add = (kind: SiteKind, at: number) => out.push({ id: out.length, kind, at, side: rng.sign() as -1 | 1, variant: rng.next() });
  // Fixed things are spread along the road, with room to recover between them.
  const n = Math.round((length / 1000) * (0.7 + 1.5 * busy) + rng.next() * 0.8);
  const gap = 0.84 / Math.max(1, n);
  const kinds: SiteKind[] = ['roadworks', 'rocks', 'branch', 'spill', 'police', 'cyclist', 'hiker'];
  for (let i = 0; i < n; i++) add(rng.pick(kinds.filter((k) => out.filter((o) => o.kind === k).length < 1 + Number(length > 2000))) ?? 'rocks', 0.1 + gap * (i + rng.range(0.2, 0.8)));
  const cars = Math.round((length / 1000) * 1.7 * busy + rng.next() * 0.7);
  for (let i = 0; i < cars; i++) add(rng.chance(0.5) ? 'traffic' : 'oncoming', rng.range(0.12, 0.95));
  return out;
}

export type BodyKind = 'kei' | 'saloon' | 'lorry' | 'cone' | 'board' | 'digger' | 'rock' | 'branch' | 'police' | 'cyclist' | 'hiker';
const SIZE: Record<BodyKind, { length: number; width: number; mass: number }> = {
  kei: { length: 3.4, width: 1.48, mass: 780 }, saloon: { length: 4.5, width: 1.7, mass: 1300 }, lorry: { length: 6.2, width: 2.1, mass: 4200 },
  cone: { length: 0.45, width: 0.45, mass: 5 }, board: { length: 0.4, width: 1.6, mass: 35 }, digger: { length: 4.6, width: 2.2, mass: 9000 },
  rock: { length: 1, width: 1, mass: 330 }, branch: { length: 0.8, width: 2.6, mass: 70 }, police: { length: 4.6, width: 1.75, mass: 1450 },
  cyclist: { length: 1.7, width: 0.5, mass: 80 }, hiker: { length: 0.5, width: 0.5, mass: 75 },
};

/** Anything with mass that can be shoved about on the road. Vehicles are adapted to this for contact. */
export interface Solid {
  x: number; z: number; yaw: number; vx: number; vz: number; yawRate: number;
  length: number; width: number; mass: number; inertia: number;
}

export interface Body extends Solid {
  kind: BodyKind;
  site: Site;
  s: number; d: number; i: number; y: number;
  /** Intended speed along the road, signed, and the lane it keeps to. */
  cruise: number;
  lane: number;
  speed: number;
  /** Knocked about: no longer under anyone's control. */
  loose: boolean;
  /** People only: 0 going about their day .. 1 fully dived clear. */
  dive: number;
  /** Off the end of the road. */
  gone: boolean;
}

export interface Site {
  config: SiteConfig;
  id: number;
  kind: SiteKind;
  /** Where it is now, for maps and signs. Traffic moves. */
  s: number;
  bodies: Body[];
  /** Stretch of lane that is closed, for drivers planning a way round. */
  closed: { s0: number; s1: number; d0: number; d1: number } | null;
  /** Police only: lights on. */
  alert: boolean;
}

/** A box of road a driver should keep out of. `v` is its speed along the road. */
export interface Blocker { s0: number; s1: number; d0: number; d1: number; v: number; site: number }

/** Speed, m/s, that wakes up a police car. */
export const TRAP_SPEED = 19.5;

export class LiveRoad {
  readonly sites: Site[];
  constructor(private track: Track, surface: RoadSurface, configs: readonly SiteConfig[]) {
    this.sites = configs.map((c) => this.build(c, surface));
  }

  private build(c: SiteConfig, surface: RoadSurface): Site {
    const { track } = this, span = track.finishS - track.startS;
    const s = track.startS + c.at * span, hw = track.halfWidth[clamp(Math.round(s / DS), 0, track.n - 1)];
    const site: Site = { config: c, id: c.id, kind: c.kind, s, bodies: [], closed: null, alert: false };
    const put = (kind: BodyKind, at: number, d: number, cruise = 0, turn = 0): Body => {
      const p = track.point(at, d), { length, width, mass } = SIZE[kind];
      const b: Body = {
        kind, site, s: at, d, i: Math.round(at / DS), x: p.x, y: p.y, z: p.z, yaw: p.heading + (cruise < 0 ? Math.PI : 0) + turn, vx: 0, vz: 0, yawRate: 0,
        length, width, mass, inertia: (mass * (length * length + width * width)) / 12, cruise, lane: d, speed: cruise, loose: false, dive: 0, gone: false,
      };
      site.bodies.push(b);
      return b;
    };
    const { side, variant } = c;
    switch (c.kind) {
      case 'traffic': case 'oncoming': {
        // Japan drives on the left.
        const dir = c.kind === 'traffic' ? 1 : -1, kind = variant < 0.45 ? 'kei' : variant < 0.8 ? 'saloon' : 'lorry';
        put(kind, s, -dir * hw * 0.5, dir * (kind === 'lorry' ? 7.5 : 9 + 4 * ((variant * 7) % 1)));
        break;
      }
      case 'roadworks': {
        const len = 16 + variant * 14, inner = side * 0.35;
        for (let k = 0; k <= 4; k++) put('cone', s - 9 + k * 2, side * (hw - ((hw - 0.35) * k) / 4));
        for (let k = 1; k * 3.4 < len; k++) put('cone', s - 1 + k * 3.4, inner);
        put('board', s + 1.5, side * hw * 0.55);
        put('digger', s + len * 0.55, side * (hw * 0.62), 0, variant < 0.5 ? 0 : Math.PI);
        site.closed = { s0: s - 9, s1: s + len, d0: Math.min(inner, side * (hw + 1.3)), d1: Math.max(inner, side * (hw + 1.3)) };
        break;
      }
      case 'rocks': {
        const n = 2 + Math.floor(variant * 3);
        for (let k = 0; k < n; k++) { const r = put('rock', s + k * 1.6 - n, side * (hw - 0.4 - k * 0.95), 0, k * 1.3); r.length = r.width = 0.7 + ((variant * 13 + k * 0.37) % 1) * 0.6; r.mass *= r.length ** 3; r.inertia = (r.mass * r.length ** 2) / 6; }
        break;
      }
      case 'branch': put('branch', s, side * (hw - 1.4), 0, 0.3 * side); break;
      case 'spill': surface.spills.push({ s, d: side * hw * 0.4, ls: 7 + variant * 5, ld: 1.5 }); break;
      case 'police': put('police', s, side * (hw + 0.55), 0, side > 0 ? 0.12 : -0.12); break;
      case 'cyclist': put('cyclist', s, -(hw - 0.45), 5.2); break;
      case 'hiker': for (let k = 0; k < 2 + Math.floor(variant * 2); k++) put('hiker', s + k * 1.3, side * (hw + 0.35 + 0.25 * (k % 2)), side * 1.3); break;
    }
    return site;
  }

  /** Move everything along. `racers` are what drivers and people react to. */
  step(dt: number, racers: readonly Solid[]) {
    for (const site of this.sites) for (const b of site.bodies) {
      if (b.gone) continue;
      if (b.loose) this.slide(b, dt); else if (b.kind === 'cyclist' || b.kind === 'hiker') this.person(b, dt, racers); else if (b.cruise) this.drive(b, dt, racers);
      if (b.cruise) site.s = b.s;
    }
  }

  private place(b: Body) {
    const p = this.track.point(b.s, b.d);
    b.vx = Math.cos(p.heading) * b.speed; b.vz = Math.sin(p.heading) * b.speed;
    b.x = p.x; b.z = p.z; b.y = p.y; b.i = Math.round(b.s / DS);
    b.yaw = p.heading + (b.cruise < 0 ? Math.PI : 0);
    if (b.s < 6 || b.s > this.track.length - 6) b.gone = true;
  }

  /** Ordinary drivers: keep left, take corners gently, stop for whatever is in the way. */
  private drive(b: Body, dt: number, racers: readonly Solid[]) {
    const { track } = this, dir = Math.sign(b.cruise);
    const k = Math.abs(track.curvature[clamp(Math.round((b.s + dir * 12) / DS), 0, track.n - 1)]);
    let want = Math.min(Math.abs(b.cruise), Math.sqrt(2.6 / Math.max(k, 0.004)));
    const fx = Math.cos(b.yaw), fz = Math.sin(b.yaw);
    const blocked = (o: Solid) => {
      const rx = o.x - b.x, rz = o.z - b.z, ahead = rx * fx + rz * fz, across = Math.abs(-rx * fz + rz * fx);
      const gap = ahead - (o.length + b.length) / 2;
      if (ahead > 0 && across < (o.width + b.width) / 2 + 0.35 && gap < 22) want = Math.min(want, Math.max(0, (gap - 3) * 0.7));
    };
    racers.forEach(blocked);
    for (const o of this.sites) for (const x of o.bodies) if (x !== b && !x.gone && x.dive < 0.5) blocked(x);
    // Wait behind roadworks for the other lane to clear, more or less: just crawl through.
    for (const o of this.sites) if (o.closed && b.d > o.closed.d0 && b.d < o.closed.d1) {
      const to = dir > 0 ? o.closed.s0 - b.s : b.s - o.closed.s1;
      if (to > -40 && to < 26) { b.lane = o.closed.d0 < 0 && o.closed.d1 < 1 ? o.closed.d1 + 1.7 : o.closed.d0 - 1.7; want = Math.min(want, 4); }
    }
    const v = Math.abs(b.speed);
    b.speed = dir * (v + clamp(want - v, -6 * dt, 1.8 * dt));
    b.s += b.speed * dt;
    b.d += clamp(b.lane - b.d, -1.6 * dt, 1.6 * dt);
    this.place(b);
  }

  /** People see you coming and get out of the way. Always in time. */
  private person(b: Body, dt: number, racers: readonly Solid[]) {
    let near = Infinity;
    for (const o of racers) {
      const rx = b.x - o.x, rz = b.z - o.z, v = Math.hypot(o.vx, o.vz);
      if (v < 4) continue;
      const ahead = (rx * o.vx + rz * o.vz) / v, across = Math.abs(rx * o.vz - rz * o.vx) / v;
      // The faster you go by, the more room they want.
      if (ahead > -2 && across < 1.35 + v * 0.05) near = Math.min(near, (ahead - o.length) / v);
    }
    if (near < 1 || b.dive > 0) b.dive = Math.min(1, b.dive + dt * (near < 0.35 ? 9 : 3.2));
    const edge = this.track.halfWidth[clamp(b.i, 0, this.track.n - 1)] + 2.4, out = Math.sign(b.lane) * edge;
    b.speed = b.cruise * (1 - b.dive);
    b.s += b.speed * dt;
    b.d = b.lane + (out - b.lane) * smoothstep(0, 1, b.dive);
    this.place(b);
  }

  private slide(b: Body, dt: number) {
    const v = Math.hypot(b.vx, b.vz), drop = 0.62 * G * dt;
    if (v <= drop) { b.vx = b.vz = 0; } else { b.vx *= 1 - drop / v; b.vz *= 1 - drop / v; }
    b.yawRate *= Math.exp(-dt * 2.2);
    b.x += b.vx * dt; b.z += b.vz * dt; b.yaw += b.yawRate * dt;
    const p = this.track.project(b.x, b.z, b.i);
    b.i = p.i; b.s = p.s; b.d = p.d; b.y = p.y;
    if (Math.abs(p.d) > p.edge - 0.2) {
      const q = this.track.point(p.s, Math.sign(p.d) * (p.edge - 0.2));
      b.x = q.x; b.z = q.z; b.vx *= 0.8; b.vz *= 0.8;
    }
    b.speed = Math.hypot(b.vx, b.vz);
  }

  /** Everything a driver might need to steer round. People are left out: they move for you. */
  blockers(): Blocker[] {
    const out: Blocker[] = [];
    for (const site of this.sites) {
      if (site.closed) out.push({ ...site.closed, v: 0, site: site.id });
      if (site.kind === 'roadworks') continue;
      for (const b of site.bodies) {
        if (b.gone || b.dive > 0.6) continue;
        const l = b.length / 2 + 0.4, w = b.width / 2 + (b.kind === 'cyclist' ? 0.95 : 0.1);
        // The trap is on the shoulder: nothing to steer round.
        if (b.kind === 'police' || b.kind === 'hiker') continue;
        out.push({ s0: b.s - l, s1: b.s + l, d0: b.d - w, d1: b.d + w, v: b.loose ? 0 : b.speed, site: site.id });
      }
    }
    return out;
  }
}

/** How well a driver can take things in: 1 at a sensible pace in good light, 0 when flat out in the dark. */
export function clarity(speed: number, lamps: number, time: 'day' | 'dusk' | 'night'): number {
  const light = time === 'day' ? 1 : time === 'dusk' ? 0.8 + 0.2 * lamps : 0.35 + 0.65 * lamps;
  return clamp01(1.55 - speed / 23) * light;
}
/** How far down the road a site can be made out, metres. */
export const sightRange = (lamps: number, time: 'day' | 'dusk' | 'night') => (time === 'day' ? 62 : time === 'dusk' ? 40 + 16 * lamps : 14 + 34 * lamps);
/** Seconds of clear looking needed to be sure what something is. */
export const LOOK_TIME = 1;

/** Contact between two things on the road, each treated as three discs. Returns the hit, or null. */
export function contact(a: Solid, b: Solid): { x: number; z: number; speed: number; dva: number; dvb: number } | null {
  const reach = (a.length + b.length) / 2 + 1;
  if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > reach * reach) return null;
  const discs = (v: Solid) => {
    const long = v.length >= v.width, r = Math.min(v.length, v.width) / 2, off = Math.max(v.length, v.width) / 2 - r;
    const ax = long ? Math.cos(v.yaw) : -Math.sin(v.yaw), az = long ? Math.sin(v.yaw) : Math.cos(v.yaw);
    // Enough discs that nothing slips between them.
    const n = Math.max(1, Math.ceil(off / Math.max(r, 0.3)));
    return Array.from({ length: off < 0.05 ? 1 : 2 * n + 1 }, (_, i) => { const o = off < 0.05 ? 0 : ((i - n) / n) * off; return { r, x: v.x + ax * o, z: v.z + az * o }; });
  };
  let best = 0, hit: { x: number; z: number; nx: number; nz: number } | null = null;
  const db = discs(b);
  for (const p of discs(a)) for (const q of db) {
    const dx = q.x - p.x, dz = q.z - p.z, dist = Math.hypot(dx, dz) || 1e-3, pen = p.r + q.r - dist;
    if (pen > best) { best = pen; hit = { nx: dx / dist, nz: dz / dist, x: p.x + (dx / dist) * p.r, z: p.z + (dz / dist) * p.r }; }
  }
  if (!hit) return null;
  const { nx, nz, x, z } = hit, ma = a.mass, mb = b.mass;
  a.x -= (nx * best * mb) / (ma + mb); a.z -= (nz * best * mb) / (ma + mb);
  b.x += (nx * best * ma) / (ma + mb); b.z += (nz * best * ma) / (ma + mb);
  const ax = x - a.x, az = z - a.z, bx = x - b.x, bz = z - b.z;
  const vn = (b.vx - b.yawRate * bz - (a.vx - a.yawRate * az)) * nx + (b.vz + b.yawRate * bx - (a.vz + a.yawRate * ax)) * nz;
  if (vn >= 0) return null;
  const ra = ax * nz - az * nx, rb = bx * nz - bz * nx;
  const j = (-1.25 * vn) / (1 / ma + 1 / mb + (ra * ra) / a.inertia + (rb * rb) / b.inertia);
  a.vx -= (nx * j) / ma; a.vz -= (nz * j) / ma; a.yawRate -= (ra * j) / a.inertia;
  b.vx += (nx * j) / mb; b.vz += (nz * j) / mb; b.yawRate += (rb * j) / b.inertia;
  return { x, z, speed: -vn, dva: j / ma, dvb: j / mb };
}
