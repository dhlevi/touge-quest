import { clamp, clamp01, lerp, smoothstep, wrapAngle } from './math';
import type { RoadKind } from './country';
import { hashString, makeNoise2, Rng } from './rng';

/**
 * A touge: a point-to-point road wandering across a mountainside.
 *
 * World axes: x and z are the ground plane, y is up. The pass always makes its
 * overall progress along +x; `fallSign` says whether the mountain falls or
 * rises that way. Heading 0 points along +x and positive headings turn right.
 * Lateral offset `d` is positive to the right of the direction of travel.
 */

export const DS = 2;
export const SHOULDER = 1.3;
const RUN_UP = 50;
const RUN_OFF = 170;
/** Height of the sea beside a coast road, and how deep it gets. */
export const SEA_LEVEL = 0;
const SEABED = -6;

export type Barrier = 'none' | 'rail' | 'wall';
export type Direction = 'downhill' | 'uphill';

export interface TrackOptions { seed: string; length: number; direction: Direction; /** Left out: perfectly smooth tarmac. */ road?: RoadKind; /** Runs along a shore instead of down a mountain. */ coast?: boolean }
/** A crest or a dip across the whole road. */
export interface Bump { s: number; length: number; /** Metres, up or down. */ height: number }

export interface Projection {
  /** Nearest sample index: feed it back as the next hint. */
  i: number;
  s: number;
  d: number;
  heading: number;
  y: number;
  grade: number;
  halfWidth: number;
  /** Lateral distance at which the barrier stands. */
  edge: number;
}

export interface Corner {
  /** Arc length of entry, apex and exit. */
  start: number;
  apex: number;
  end: number;
  /** +1 right, -1 left. */
  dir: 1 | -1;
  minRadius: number;
  angle: number;
  kind: 'hairpin' | 'tight' | 'medium' | 'fast';
}

interface Pt { x: number; z: number; h: number; k: number }

export interface Terrain {
  x0: number; z0: number; cell: number; nx: number; nz: number;
  h: Float32Array;
  /** Distance to the road centreline, for scattering trees. */
  dist: Float32Array;
}

export class Track {
  readonly seed: string;
  readonly direction: Direction;
  readonly n: number;
  readonly length: number;
  readonly startS = RUN_UP;
  readonly finishS: number;
  /** -1 when the mountain falls along +x, +1 when it rises. */
  readonly fallSign: number;
  x: Float64Array; z: Float64Array; y: Float64Array;
  heading: Float64Array; curvature: Float64Array; grade: Float64Array;
  halfWidth: Float64Array;
  /** Barrier per sample: index 0 left, 1 right. */
  barriers: [Barrier[], Barrier[]];
  corners: Corner[] = [];
  readonly road: RoadKind;
  /** 0 sealed .. 1 gravel, per sample. Null when it is all sealed. */
  loose: Float64Array | null = null;
  looseShare = 0;
  bumps: Bump[] = [];
  /** Which way the sea lies along z, or 0 inland. */
  readonly sea: -1 | 0 | 1;
  terrain!: Terrain;

  constructor(opts: TrackOptions) {
    this.seed = opts.seed;
    this.direction = opts.direction;
    this.road = opts.road ?? 'tarmac';
    this.fallSign = opts.direction === 'downhill' ? -1 : 1;
    const rng = new Rng(`${opts.seed}:${opts.direction}:road`);
    this.sea = opts.coast ? new Rng(`${opts.seed}:sea`).sign() : 0;
    const pts = layoutRoad(rng, opts.length + RUN_UP + RUN_OFF, this.sea);
    const n = (this.n = pts.length);
    this.length = (n - 1) * DS;
    this.finishS = this.length - RUN_OFF;
    this.x = Float64Array.from(pts, (p) => p.x);
    this.z = Float64Array.from(pts, (p) => p.z);
    this.heading = Float64Array.from(pts, (p) => p.h);
    this.curvature = Float64Array.from(pts, (p) => p.k);
    this.y = new Float64Array(n);
    this.grade = new Float64Array(n);
    this.halfWidth = new Float64Array(n);
    this.barriers = [new Array<Barrier>(n).fill('none'), new Array<Barrier>(n).fill('none')];
    this.buildElevation(rng);
    if (opts.road) this.buildSurface(new Rng(`${opts.seed}:${opts.direction}:surface`));
    this.buildWidth(rng);
    this.findCorners();
    this.buildBarriers(rng);
    this.buildTerrain();
  }

  private buildElevation(rng: Rng) {
    const { n, y, x } = this;
    if (this.sea) {
      // A corniche: up over the headlands, down to the coves, and never far above the water.
      const climb = this.fallSign * Math.min(20, 0.016 * this.length), a = rng.range(2.6, 3.8), b = rng.range(0.9, 1.5), p = rng.range(0, 6), q = rng.range(0, 6);
      for (let i = 0; i < n; i++) y[i] = (climb * i) / (n - 1) + a * Math.sin((i * DS) / 88 + p) + b * Math.sin((i * DS) / 37 + q);
      const low = Math.min(...y), lift = SEA_LEVEL + rng.range(5, 8);
      for (let i = 0; i < n; i++) y[i] += lift - low;
      this.regrade();
      return;
    }
    const avgGrade = rng.range(0.055, 0.075);
    const progress = Math.max(x[n - 1] - x[0], 1);
    const slope = (avgGrade * this.length) / progress;
    // Following the mountain exactly would put all the drop in the hairpins, so
    // blend it with a constant grade, the way a real road is surveyed.
    let plane = Float64Array.from(x, (v) => slope * (v - x[0]));
    for (let pass = 0; pass < 2; pass++) plane = boxBlur(plane, Math.round(60 / DS));
    const p1 = rng.range(0, 6), p2 = rng.range(0, 6);
    for (let i = 0; i < n; i++) {
      const s = i * DS;
      const roll = 0.7 * Math.sin(s / 31 + p1) + 1.1 * Math.sin(s / 67 + p2);
      y[i] = this.fallSign * (0.55 * plane[i] + 0.45 * avgGrade * s) + roll;
    }
    const top = Math.min(...y);
    for (let i = 0; i < n; i++) y[i] -= top;
    this.regrade();
  }

  /** Where it is gravel, and where it was laid badly. Uses its own dice so the road itself stays put. */
  private buildSurface(rng: Rng) {
    const { n, y } = this;
    if (this.road !== 'tarmac') {
      let l = new Float64Array(n);
      if (this.road === 'gravel') l.fill(1);
      else for (let i = rng.int(40, 130); i < n - 60;) {
        const len = rng.int(70, 210);
        for (let j = i; j < Math.min(n, i + len); j++) l[j] = 1;
        i += len + rng.int(90, 260);
      }
      l = boxBlur(l, 1);
      this.loose = l;
      this.looseShare = l.reduce((a, b) => a + b, 0) / n;
    }
    // Loose roads are never graded as often as they should be.
    const last = this.finishS - 20;
    for (let s = this.startS + rng.range(60, 200); s < last;) {
      const rough = this.loose?.[Math.round(s / DS)] ? 1 : 0, length = rng.range(18, 26), height = rng.range(0.24, 0.42) * (rough ? 1.15 : 1) * (rng.chance(0.55) ? 1 : -1);
      this.bumps.push({ s, length, height });
      for (let i = Math.floor((s - length / 2) / DS); i <= (s + length / 2) / DS; i++) if (i > 0 && i < n) y[i] += height * Math.max(0, Math.cos(((i * DS - s) / length) * Math.PI)) ** 2;
      s += rough ? rng.range(70, 240) : rng.range(260, 760);
    }
    this.regrade();
  }

  private regrade() {
    for (let i = 0; i < this.n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(this.n - 1, i + 1);
      this.grade[i] = (this.y[b] - this.y[a]) / ((b - a) * DS);
    }
  }

  private buildWidth(rng: Rng) {
    const noise = makeNoise2(Math.floor(rng.next() * 1e9));
    let w = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      w[i] = lerp(3.8, 4.7, noise(i / 60, 3)) + 1.3 * smoothstep(1 / 40, 1 / 16, Math.abs(this.curvature[i]));
    }
    w = boxBlur(w, 7);
    this.halfWidth.set(w);
  }

  private findCorners() {
    const T = 1 / 160;
    const k = this.curvature;
    let i = 0;
    while (i < this.n) {
      if (Math.abs(k[i]) < T) { i++; continue; }
      const sgn = Math.sign(k[i]);
      let j = i, apex = i, angle = 0;
      while (j < this.n && Math.sign(k[j]) === sgn && Math.abs(k[j]) >= T) {
        if (Math.abs(k[j]) > Math.abs(k[apex])) apex = j;
        angle += k[j] * DS;
        j++;
      }
      // Constant-radius arcs have a flat curvature peak, so call the middle the apex.
      const mid = Math.abs(k[(i + j) >> 1]) > 0.97 * Math.abs(k[apex]) ? (i + j) >> 1 : apex;
      const minRadius = 1 / Math.abs(k[apex]);
      const deg = (Math.abs(angle) * 180) / Math.PI;
      if (deg > 12) {
        const kind = minRadius < 24 && deg > 100 ? 'hairpin' : minRadius < 36 ? 'tight' : minRadius < 70 ? 'medium' : 'fast';
        this.corners.push({ start: i * DS, apex: mid * DS, end: j * DS, dir: sgn > 0 ? 1 : -1, minRadius, angle: deg, kind });
      }
      i = j;
    }
  }

  private buildBarriers(rng: Rng) {
    const { n, heading } = this;
    // Which side falls away? Right-hand vector is (-sin h, cos h), and the mountain falls along x.
    const fall = boxBlur(Float64Array.from(heading, (h) => (this.sea ? Math.cos(h) * this.sea : -Math.sin(h) * -this.fallSign)), 6);
    for (let i = 0; i < n; i++) {
      this.barriers[1][i] = fall[i] < -0.3 ? 'wall' : 'rail';
      this.barriers[0][i] = fall[i] > 0.3 ? 'wall' : 'rail';
    }
    // By the sea the cutting opens out wherever the hillside eases off.
    if (this.sea) for (const side of this.barriers) for (let i = rng.int(20, 60); i < n;) {
      const len = rng.int(15, 45);
      for (let j = i; j < Math.min(n, i + len); j++) if (side[j] === 'wall') side[j] = 'rail';
      i += len + rng.int(30, 90);
    }
    // Budget cuts: some of the guardrail was never built.
    for (const side of this.barriers) {
      let i = Math.round(80 / DS);
      while (i < n - 100) {
        const len = rng.int(8, 22);
        // Nobody fences off a logging road.
        if (rng.chance(this.loose && this.loose[Math.min(n - 1, i)] > 0.5 ? 0.3 : 0.14)) for (let j = i; j < i + len; j++) if (side[j] === 'rail') side[j] = 'none';
        i += len + rng.int(10, 40);
      }
    }
  }

  private buildTerrain() {
    const { n, x, z, y } = this;
    const cell = 4, margin = 110;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]);
      z0 = Math.min(z0, z[i]); z1 = Math.max(z1, z[i]);
    }
    x0 -= margin; z0 -= margin; x1 += margin; z1 += margin;
    const nx = Math.ceil((x1 - x0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1;
    const h = new Float32Array(nx * nz), dist = new Float32Array(nx * nz);
    const noise = makeNoise2(hashString(this.seed + ':terrain'));
    const STEP = 4;
    // How far inland the road gets at each x. Seaward of that the land falls away, so a road
    // that ducks inland round a hairpin leaves a cove or a ravine between its two legs.
    let inland = new Float64Array(nx);
    if (this.sea) {
      inland.fill(NaN);
      for (let i = 0; i < n; i++) { const k = clamp(Math.round((x[i] - x0) / cell), 0, nx - 1), v = z[i] * this.sea; if (!(inland[k] <= v)) inland[k] = v; }
      for (let k = 1; k < nx; k++) if (Number.isNaN(inland[k])) inland[k] = inland[k - 1];
      for (let k = nx - 2; k >= 0; k--) if (Number.isNaN(inland[k])) inland[k] = inland[k + 1];
      inland = boxBlur(inland, 1);
    }
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const px = x0 + ix * cell, pz = z0 + iz * cell;
        let sw = 0, sh = 0, best = Infinity, bi = 0;
        for (let i = 0; i < n; i += STEP) {
          const dx = px - x[i], dz = pz - z[i];
          const d2 = dx * dx + dz * dz;
          if (d2 < best) { best = d2; bi = i; }
          const w = 1 / ((d2 + 9) * (d2 + 9));
          // Offset along the fall line, saturating so far slopes don't run away.
          const e = dx / (1 + Math.abs(dx) / 45);
          sw += w;
          sh += w * (y[i] + (this.sea ? 0 : this.fallSign * 0.95 * e));
        }
        const p = this.projectNear(px, pz, bi, STEP + 1);
        const out = Math.abs(p.d) - p.edge;
        const rough = (noise(px / 38, pz / 38) - 0.5) * 16 + (noise(px / 11, pz / 11) - 0.5) * 4;
        let natural = sh / sw + rough * smoothstep(4, 40, out);
        if (this.sea) {
          const off = pz * this.sea - inland[ix];
          natural += off > 0 ? -1.15 * Math.min(off, 1.6 * Math.max(0, out)) : 0.8 * (-off / (1 - off / 70));
          if (natural < SEA_LEVEL) natural = SEABED * (1 - Math.exp((natural - SEA_LEVEL) / 7));
        }
        const k = iz * nx + ix;
        // Past either end of the road the projection is clamped, so use true distance there.
        const trueD = Math.sqrt(best);
        const t = smoothstep(1.5, 9, Math.max(out, trueD - p.edge - 5));
        h[k] = lerp(p.y - 0.6, natural, t);
        dist[k] = Math.max(Math.abs(p.d), trueD - 5);
      }
    }
    this.terrain = { x0, z0, cell, nx, nz, h, dist };
  }

  /** Bilinear terrain height, ignoring the road. */
  terrainHeight(px: number, pz: number): number {
    const t = this.terrain;
    const fx = clamp((px - t.x0) / t.cell, 0, t.nx - 1.001), fz = clamp((pz - t.z0) / t.cell, 0, t.nz - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const u = fx - ix, v = fz - iz, k = iz * t.nx + ix;
    return lerp(lerp(t.h[k], t.h[k + 1], u), lerp(t.h[k + t.nx], t.h[k + t.nx + 1], u), v);
  }

  /** Whether there is water here rather than land. */
  inSea(px: number, pz: number): boolean { return this.sea !== 0 && this.terrainHeight(px, pz) < SEA_LEVEL; }

  /** Height of whatever you would land on. */
  groundHeight(px: number, pz: number, hint: number): number {
    const p = this.project(px, pz, hint);
    return Math.abs(p.d) <= p.edge ? p.y : this.terrainHeight(px, pz);
  }

  /** Full search. Use `project` with a hint in hot loops. */
  locate(px: number, pz: number): Projection {
    let best = Infinity, bi = 0;
    for (let i = 0; i < this.n; i++) {
      const d = (px - this.x[i]) ** 2 + (pz - this.z[i]) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return this.projectNear(px, pz, bi, 1);
  }

  project(px: number, pz: number, hint: number): Projection {
    return this.projectNear(px, pz, hint, 12);
  }

  private projectNear(px: number, pz: number, hint: number, win: number): Projection {
    const { x, z, n } = this;
    const lo = Math.max(0, hint - win), hi = Math.min(n - 1, hint + win);
    let best = Infinity, i = clamp(hint, 0, n - 1);
    for (let j = lo; j <= hi; j++) {
      const d = (px - x[j]) ** 2 + (pz - z[j]) ** 2;
      if (d < best) { best = d; i = j; }
    }
    const h0 = this.heading[i];
    const along = (px - x[i]) * Math.cos(h0) + (pz - z[i]) * Math.sin(h0);
    const s = clamp(i * DS + along, 0, (n - 1) * DS);
    return this.at(s, px, pz, i);
  }

  private at(s: number, px: number, pz: number, i: number): Projection {
    const f = s / DS, a = Math.min(Math.floor(f), this.n - 2), t = f - a, b = a + 1;
    const heading = lerp(this.heading[a], this.heading[b], t);
    const cx = lerp(this.x[a], this.x[b], t), cz = lerp(this.z[a], this.z[b], t);
    const halfWidth = lerp(this.halfWidth[a], this.halfWidth[b], t);
    return {
      i, s, heading, halfWidth, edge: halfWidth + SHOULDER,
      d: -(px - cx) * Math.sin(heading) + (pz - cz) * Math.cos(heading),
      y: lerp(this.y[a], this.y[b], t),
      grade: lerp(this.grade[a], this.grade[b], t),
    };
  }

  /** World position of (s, d). */
  point(s: number, d = 0): { x: number; y: number; z: number; heading: number } {
    const f = clamp(s / DS, 0, this.n - 1.001), a = Math.floor(f), t = f - a, b = a + 1;
    const heading = lerp(this.heading[a], this.heading[b], t);
    return {
      heading,
      x: lerp(this.x[a], this.x[b], t) - Math.sin(heading) * d,
      z: lerp(this.z[a], this.z[b], t) + Math.cos(heading) * d,
      y: lerp(this.y[a], this.y[b], t),
    };
  }

  /** The next corner whose exit is still ahead of `s`. */
  nextCorner(s: number): Corner | undefined {
    return this.corners.find((c) => c.apex > s && c.apex < this.finishS);
  }
}

function boxBlur(src: Float64Array, r: number): Float64Array<ArrayBuffer> {
  const n = src.length, out = new Float64Array(n);
  const at = (i: number) => src[clamp(i, 0, n - 1)];
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += at(i);
  for (let i = 0; i < n; i++) {
    out[i] = sum / (2 * r + 1);
    sum += at(i + r + 1) - at(i - r);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Road layout: append hand-shaped sections, rejecting any that crowd the road already laid.

const RAD = Math.PI / 180;
/** Minimum gap between two different parts of the road. */
const CLEARANCE = 23;

/** Turn to an absolute heading at a radius, easing curvature in and out like a clothoid. */
function turnTo(pts: Pt[], target: number, radius: number) {
  const h0 = pts[pts.length - 1].h;
  const delta = target - h0;
  const ang = Math.abs(delta);
  if (ang < 1e-3) return;
  const ramp = Math.min(ang * radius, clamp(radius * 0.7, 10, 34));
  const total = ang * radius + ramp;
  const steps = Math.max(3, Math.round(total / DS));
  const ks: number[] = [];
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const u = ((i + 0.5) / steps) * total;
    const k = clamp01(u / ramp) * clamp01((total - u) / ramp);
    ks.push(k);
    sum += k * DS;
  }
  for (const k of ks) step(pts, (k * delta) / sum);
}

function step(pts: Pt[], k: number) {
  const p = pts[pts.length - 1];
  const h = p.h + k * DS;
  const hm = p.h + (k * DS) / 2;
  pts.push({ x: p.x + Math.cos(hm) * DS, z: p.z + Math.sin(hm) * DS, h, k });
}

function straight(pts: Pt[], len: number) {
  for (let i = 0; i < len / DS; i++) step(pts, 0);
}

type Section = (pts: Pt[], rng: Rng) => void;

const SECTIONS: { weight: number; build: Section }[] = [
  { // Switchbacks: the soul of a touge.
    weight: 3,
    build: (pts, rng) => {
      let side = pts[pts.length - 1].h > 0 ? 1 : pts[pts.length - 1].h < 0 ? -1 : rng.sign();
      turnTo(pts, side * rng.range(62, 84) * RAD, rng.range(24, 42));
      const n = rng.int(2, 4);
      for (let i = 0; i < n; i++) {
        straight(pts, rng.range(20, 85));
        if (rng.chance(0.35)) { // a kink in the traverse
          const h = pts[pts.length - 1].h;
          turnTo(pts, h - side * rng.range(15, 32) * RAD, rng.range(40, 75));
          turnTo(pts, h, rng.range(40, 75));
        }
        side = -side;
        turnTo(pts, side * rng.range(66, 90) * RAD, rng.range(13.5, 19));
      }
      straight(pts, rng.range(14, 40));
      turnTo(pts, side * rng.range(5, 35) * RAD, rng.range(28, 55));
    },
  },
  { // Esses: flick-flick-flick.
    weight: 2.4,
    build: (pts, rng) => {
      let side = rng.sign();
      const n = rng.int(3, 6), r = rng.range(26, 50);
      for (let i = 0; i < n; i++) {
        turnTo(pts, side * rng.range(24, 58) * RAD, r * rng.range(0.85, 1.25));
        if (rng.chance(0.4)) straight(pts, rng.range(6, 24));
        side = -side;
      }
    },
  },
  { // Fast sweepers.
    weight: 1.6,
    build: (pts, rng) => {
      const n = rng.int(1, 2);
      let side = rng.sign();
      for (let i = 0; i < n; i++) {
        turnTo(pts, side * rng.range(30, 62) * RAD, rng.range(75, 135));
        side = -side;
      }
    },
  },
  { // Decreasing-radius trap.
    weight: 1,
    build: (pts, rng) => {
      const side = rng.sign();
      turnTo(pts, side * rng.range(25, 40) * RAD, rng.range(60, 85));
      turnTo(pts, side * rng.range(72, 88) * RAD, rng.range(19, 27));
      straight(pts, rng.range(10, 30));
      turnTo(pts, side * rng.range(-10, 25) * RAD, rng.range(26, 40));
    },
  },
  { // A breather, and a braking zone.
    weight: 1,
    build: (pts, rng) => {
      turnTo(pts, rng.range(-25, 25) * RAD, rng.range(45, 90));
      straight(pts, rng.range(70, 150));
    },
  },
];

/** What a coast road is made of. `sea` is the sign of the headings that point at the water. */
const shore = (sea: number): typeof SECTIONS => [
  { // Into a ravine, round the bridge at the back of it, and out again.
    weight: 2.6,
    build: (pts, rng) => {
      const leg = rng.range(12, 55), steep = rng.range(58, 80) * RAD;
      turnTo(pts, -sea * steep, rng.range(24, 44));
      straight(pts, leg);
      turnTo(pts, sea * steep, rng.range(13.5, 21));
      straight(pts, leg * rng.range(0.7, 1.1));
      turnTo(pts, sea * rng.range(-10, 20) * RAD, rng.range(26, 48));
    },
  },
  { // Out round a headland.
    weight: 2.2,
    build: (pts, rng) => {
      turnTo(pts, sea * rng.range(28, 58) * RAD, rng.range(36, 75));
      straight(pts, rng.range(0, 30));
      turnTo(pts, -sea * rng.range(28, 58) * RAD, rng.range(30, 80));
      straight(pts, rng.range(0, 25));
      turnTo(pts, sea * rng.range(-15, 15) * RAD, rng.range(40, 80));
    },
  },
  { ...SECTIONS[1], weight: 2 }, { ...SECTIONS[2], weight: 1.4 }, { ...SECTIONS[4], weight: 1 },
];

function crowded(pts: Pt[], from: number): boolean {
  const skip = Math.ceil(75 / DS);
  for (let i = from; i < pts.length; i += 2) {
    for (let j = 0; j < i - skip; j += 2) {
      const dx = pts[i].x - pts[j].x, dz = pts[i].z - pts[j].z;
      if (dx * dx + dz * dz < CLEARANCE * CLEARANCE) return true;
    }
  }
  return false;
}

function layoutRoad(rng: Rng, total: number, sea = 0): Pt[] {
  const sections = sea ? shore(sea) : SECTIONS;
  const count = Math.round(total / DS) + 1;
  let pts: Pt[] = [{ x: 0, z: 0, h: 0, k: 0 }];
  straight(pts, RUN_UP + 40);
  const weightSum = sections.reduce((a, s) => a + s.weight, 0);
  let last = -1;
  while (pts.length < count) {
    let placed = false;
    for (let attempt = 0; attempt < 24 && !placed; attempt++) {
      let w = rng.next() * weightSum, idx = 0;
      while (w > sections[idx].weight) w -= sections[idx++].weight;
      if (idx === last && idx > 1) continue;
      const next = pts.slice();
      sections[idx].build(next, rng);
      if (crowded(next, pts.length)) continue;
      pts = next;
      last = idx;
      placed = true;
    }
    if (!placed) { // Boxed in: head straight down the valley, which is always clear eventually.
      turnTo(pts, 0, 30);
      straight(pts, 60);
    }
  }
  // Ease the last stretch straight so the finish and run-off are safe to stop in.
  const cut = pts.slice(0, count - Math.round((RUN_OFF - 40) / DS));
  turnTo(cut, wrapAngle(cut[cut.length - 1].h) * 0.4, 45);
  while (cut.length < count) step(cut, 0);
  return cut.slice(0, count);
}
