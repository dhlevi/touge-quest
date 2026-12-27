import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RoadSurface } from '../sim/conditions';
import { clamp, lerp, smoothstep } from '../sim/math';
import { makeNoise2, Rng } from '../sim/rng';
import { DS, type Track } from '../sim/track';
import type { Palette } from './palette';

const COLS = 10;
/** Snow is drawn a little deeper than it is, to read from above. */
export const SNOW_LIFT = 1.4;
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/** Everything static about a pass: road, markings, barriers, mountain, trees, lamps. */
export class World {
  readonly group = new THREE.Group();
  /** Street lamp heads, lit by a small pool of real lights near the camera. */
  readonly lamps: THREE.Vector3[] = [];
  private rails: [THREE.InstancedMesh, THREE.InstancedMesh];
  private posts: [THREE.InstancedMesh, THREE.InstancedMesh];
  private intact: Float32Array[];

  constructor(readonly track: Track, surface: RoadSurface, private pal: Palette) {
    this.group.add(this.road(surface), this.shoulders(), this.markings(), this.terrain());
    const w = surface.conditions.weather;
    if (w === 'rain') this.group.add(this.puddles(surface));
    if (w === 'snow') this.group.add(this.snow(surface));
    this.rails = [this.railSide(0), this.railSide(1)];
    this.posts = [this.postSide(0), this.postSide(1)];
    this.intact = [...this.rails, ...this.posts].map((m) => (m.instanceMatrix.array as Float32Array).slice());
    this.group.add(...this.rails, ...this.posts, this.walls(), this.trees(), this.chevrons(), this.delineators(), this.wear(), this.lampPosts(), this.gate(track.startS, 0xffffff), this.gate(track.finishS, 0xf5b700));
  }

  dispose() {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) { m.map?.dispose(); m.dispose(); }
        if (o instanceof THREE.InstancedMesh) o.dispose();
      }
    });
  }

  /** Hide the guardrail around a breach. Returns where the pieces should fly from. */
  breakRail(x: number, z: number): THREE.Vector3[] {
    const { track } = this;
    const p = track.locate(x, z), side = p.d > 0 ? 1 : 0, out: THREE.Vector3[] = [];
    for (let i = Math.max(0, p.i - 6); i <= Math.min(track.n - 1, p.i + 6); i++) {
      if (track.barriers[side][i] !== 'none') continue;
      const m = new THREE.Matrix4();
      this.rails[side].getMatrixAt(i, m);
      if (m.determinant() === 0) continue;
      out.push(new THREE.Vector3().setFromMatrixPosition(m));
      this.rails[side].setMatrixAt(i, hidden);
      this.posts[side].setMatrixAt(i, hidden);
    }
    this.rails[side].instanceMatrix.needsUpdate = this.posts[side].instanceMatrix.needsUpdate = true;
    return out;
  }

  /** Put back any guardrail the race has un-broken. */
  mendRails() {
    [...this.rails, ...this.posts].forEach((m, k) => {
      const barrier = this.track.barriers[k % 2];
      (m.instanceMatrix.array as Float32Array).set(this.intact[k]);
      for (let i = 0; i < this.track.n; i++) if (barrier[i] !== 'rail') m.setMatrixAt(i, hidden);
      m.instanceMatrix.needsUpdate = true;
    });
  }

  // --- Road ------------------------------------------------------------------

  private road(surface: RoadSurface) {
    const { track, pal } = this;
    const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
    const base = new THREE.Color(pal.asphalt), patch = new THREE.Color(pal.patch), red = new THREE.Color(0x7d3b30), c = new THREE.Color();
    const rut = new THREE.Color(0x8b949a);
    const snow = surface.conditions.weather === 'snow', wetRoad = surface.conditions.weather === 'rain';
    const noise = makeNoise2(77);
    // Red anti-skid surfacing in the braking zone and first half of tight corners.
    const redness = new Float32Array(track.n);
    for (const k of track.corners) if (k.kind === 'hairpin') {
      for (let s = k.start - 26; s < k.apex; s += DS) redness[clamp(Math.round(s / DS), 0, track.n - 1)] = 1;
    }
    for (let i = 0; i < track.n; i++) {
      const s = i * DS, hw = track.halfWidth[i];
      for (let j = 0; j <= COLS; j++) {
        const d = lerp(-hw, hw, j / COLS), p = track.point(s, d);
        pos.push(p.x, p.y, p.z);
        uv.push(d / 5, s / 5);
        c.copy(base);
        if (!snow) c.lerp(red, redness[i] * 0.55);
        else {
          const lane = Math.min(Math.abs(Math.abs(d) - 1.1), Math.abs(Math.abs(d) - 2.7));
          c.lerp(rut, 0.75 * (1 - smoothstep(0.15, 0.6, lane)));
        }
        c.multiplyScalar(0.9 + 0.2 * noise(s / 9, d / 2));
        if (!wetRoad) c.lerp(patch, surface.patch(s, d) * 0.9);
        col.push(c.r, c.g, c.b);
        if (i < track.n - 1 && j < COLS) {
          const a = i * (COLS + 1) + j, b = a + COLS + 1;
          idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    const g = geometry(pos, idx, col, uv);
    const wet = surface.conditions.weather === 'rain';
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true, map: grain(), side: THREE.DoubleSide,
      roughness: wet ? 0.32 : surface.conditions.weather === 'ice' ? 0.5 : 0.92, metalness: wet ? 0.15 : 0,
    });
    return shadowed(new THREE.Mesh(g, m), false);
  }

  private ribbon(d0: (i: number) => number, d1: (i: number) => number, lift: number, on: (i: number) => boolean, pos: number[], idx: number[]) {
    const { track } = this;
    for (let i = 0; i < track.n - 1; i++) {
      if (!on(i)) continue;
      const k = pos.length / 3;
      for (const j of [i, i + 1]) for (const d of [d0(j), d1(j)]) {
        const p = track.point(j * DS, d);
        pos.push(p.x, p.y + lift, p.z);
      }
      idx.push(k, k + 2, k + 1, k + 2, k + 3, k + 1);
    }
  }

  private markings() {
    const { track, pal } = this;
    const hw = track.halfWidth, group = new THREE.Group();
    const mk = (color: number, build: (pos: number[], idx: number[]) => void) => {
      const pos: number[] = [], idx: number[] = [];
      build(pos, idx);
      const m = new THREE.MeshStandardMaterial({
        color, roughness: 0.7, side: THREE.DoubleSide, transparent: true, opacity: pal.snowCover > 0.9 ? 0.28 : 0.9,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geometry(pos, idx), m);
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    // Japanese passes run a solid orange no-overtaking line.
    mk(0xf0a020, (p, i) => this.ribbon(() => -0.08, () => 0.08, 0.02, () => true, p, i));
    mk(0xe9ebe6, (p, i) => {
      this.ribbon((k) => -hw[k] + 0.25, (k) => -hw[k] + 0.4, 0.02, () => true, p, i);
      this.ribbon((k) => hw[k] - 0.4, (k) => hw[k] - 0.25, 0.02, () => true, p, i);
      for (const s of [track.startS, track.finishS]) {
        const n = Math.round(s / DS);
        this.ribbon((k) => -hw[k] + 0.4, (k) => hw[k] - 0.4, 0.025, (k) => k === n && true, p, i);
      }
    });
    return group;
  }

  private shoulders() {
    const { track, pal } = this;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const noise = makeNoise2(31);
    const c = new THREE.Color(), gravel = new THREE.Color(pal.shoulder), green = new THREE.Color(pal.grass[0]), white = new THREE.Color(0xeef3f6);
    for (const sg of [-1, 1]) {
      const start = pos.length / 3;
      for (let i = 0; i < track.n; i++) {
        const edge = track.halfWidth[i] + 1.3;
        for (const [d, y] of [[track.halfWidth[i], 0], [edge, 0.02], [edge + 0.7, -0.25], [edge + 1.3, -4]] as const) {
          const p = track.point(i * DS, d * sg);
          pos.push(p.x, p.y + y, p.z);
          c.copy(gravel).lerp(green, clamp((d - track.halfWidth[i]) * 0.7 + noise(i / 3, d) - 0.5, 0, 0.9));
          c.lerp(white, pal.snowCover * (0.5 + 0.5 * noise(i / 4, 9)));
          col.push(c.r, c.g, c.b);
        }
        if (i < track.n - 1) for (let j = 0; j < 3; j++) {
          const a = start + i * 4 + j, b = a + 4;
          idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    return shadowed(new THREE.Mesh(geometry(pos, idx, col), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide })), false);
  }

  /** A fine grid laid over the road, for things that vary across it. `at` returns lift and opacity. */
  private overlay(reach: number, material: THREE.Material, color: (depth: number) => THREE.Color, at: (s: number, d: number, hw: number) => { depth: number; lift: number; alpha: number }) {
    const { track } = this, STEP = 0.8, N = 26, pos: number[] = [], col: number[] = [], idx: number[] = [];
    const rows = Math.floor((track.length - 4) / STEP);
    let prev: number[] | null = null;
    for (let i = 0; i < rows; i++) {
      const s = 2 + i * STEP, hw = track.halfWidth[Math.min(track.n - 1, Math.round(s / DS))];
      const cells = Array.from({ length: N + 1 }, (_, j) => { const d = lerp(-hw - reach, hw + reach, j / N); return { d, ...at(s, d, hw) }; });
      const row = cells.map(({ d, depth, lift, alpha }) => {
        const p = track.point(s, d), c = color(depth);
        pos.push(p.x, p.y + lift, p.z);
        col.push(c.r, c.g, c.b, alpha);
        return pos.length / 3 - 1;
      });
      if (prev) for (let j = 0; j < N; j++) {
        const [a, b, c, d] = [prev[j], prev[j + 1], row[j], row[j + 1]];
        // Leave out squares with nothing in them.
        if (col[a * 4 + 3] + col[b * 4 + 3] + col[c * 4 + 3] + col[d * 4 + 3] > 0.01) idx.push(a, b, c, c, b, d);
      }
      prev = row;
    }
    const g = geometry(pos, idx);
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    const mesh = shadowed(new THREE.Mesh(g, material), false);
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Standing water: dark at the rim, holding the colour of the sky where it is deep. */
  private puddles(surface: RoadSurface) {
    const sky = new THREE.Color(this.pal.sky).lerp(new THREE.Color(0x9fb6c8), 0.35).multiplyScalar(this.pal.dark > 0.9 ? 1.5 : 0.8), rim = new THREE.Color(0x0d1319), c = new THREE.Color();
    return this.overlay(0.6, new THREE.MeshStandardMaterial({
      vertexColors: true, transparent: true, depthWrite: false, roughness: 0.08, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }), (w) => c.copy(rim).lerp(sky, smoothstep(0.25, 0.9, w)), (s, d) => {
      const depth = surface.water(s, d);
      return { depth, lift: 0.02, alpha: smoothstep(0.02, 0.3, depth) * 0.86 };
    });
  }

  /** Lying snow, raised to its real depth, so drifts and banks can be seen coming. */
  private snow(surface: RoadSurface) {
    const thin = new THREE.Color(0x9fb3c4), deep = new THREE.Color(0xffffff), c = new THREE.Color();
    return this.overlay(1.25, new THREE.MeshStandardMaterial({
      vertexColors: true, transparent: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }), (h) => c.copy(thin).lerp(deep, smoothstep(0.04, 0.2, h)), (s, d, hw) => {
      const depth = surface.snowLie(s, d, hw);
      return { depth, lift: 0.015 + depth * SNOW_LIFT, alpha: smoothstep(0.02, 0.09, depth) };
    });
  }

  // --- Barriers ----------------------------------------------------------------

  private place(i: number, side: 0 | 1, extra: number, y: number, sx: number, sy: number, sz: number) {
    const d = (this.track.halfWidth[i] + 1.3 + extra) * (side ? 1 : -1);
    const p = this.track.point(i * DS, d), q = this.track.point(Math.min(i + 1, this.track.n - 1) * DS, d);
    const len = Math.max(0.3, Math.hypot(q.x - p.x, q.z - p.z));
    const m = new THREE.Matrix4(), rot = new THREE.Euler(0, -Math.atan2(q.z - p.z, q.x - p.x), Math.atan2(q.y - p.y, len), 'YZX');
    m.compose(new THREE.Vector3((p.x + q.x) / 2, (p.y + q.y) / 2 + y, (p.z + q.z) / 2), new THREE.Quaternion().setFromEuler(rot), new THREE.Vector3(len * sx, sy, sz));
    return m;
  }

  private railSide(side: 0 | 1) {
    const { track } = this;
    const beam = mergeGeometries([
      new THREE.BoxGeometry(1.03, 0.13, 0.09).translate(0, 0.09, 0),
      new THREE.BoxGeometry(1.03, 0.13, 0.09).translate(0, -0.09, 0),
      new THREE.BoxGeometry(1.03, 0.1, 0.03),
    ]);
    const mesh = new THREE.InstancedMesh(beam, new THREE.MeshStandardMaterial({ color: 0xdfe3e2, roughness: 0.45, metalness: 0.35 }), track.n);
    for (let i = 0; i < track.n; i++) mesh.setMatrixAt(i, track.barriers[side][i] === 'rail' ? this.place(i, side, 0.05, 0.62, 1, 1, 1) : hidden);
    return finish(mesh);
  }

  private postSide(side: 0 | 1) {
    const { track } = this;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 1, 0.12), new THREE.MeshStandardMaterial({ color: 0x9aa09f, roughness: 0.6 }), track.n);
    for (let i = 0; i < track.n; i++) {
      const m = this.place(i, side, 0.18, 0.3, 1, 1, 1);
      if (track.barriers[side][i] !== 'rail' || i % 2) m.copy(hidden);
      else { const v = new THREE.Vector3().setFromMatrixPosition(m); m.makeTranslation(v.x, v.y, v.z); }
      mesh.setMatrixAt(i, m);
    }
    return finish(mesh);
  }

  private walls() {
    const { track, pal } = this;
    const rng = new Rng(track.seed + ':walls');
    const list: [number, 0 | 1][] = [];
    for (const side of [0, 1] as const) for (let i = 0; i < track.n; i++) if (track.barriers[side][i] === 'wall') list.push([i, side]);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.06, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), Math.max(1, list.length));
    const c = new THREE.Color(), a = new THREE.Color(0x8b8a84), b = new THREE.Color(0x6e6f68), white = new THREE.Color(0xf0f4f6);
    list.forEach(([i, side], k) => {
      const h = 1.35 + 0.35 * Math.sin(i / 9) + rng.range(-0.05, 0.05);
      mesh.setMatrixAt(k, this.place(i, side, 0.4, h / 2 - 0.2, 1, h, 0.7));
      mesh.setColorAt(k, c.copy(a).lerp(b, rng.next()).lerp(white, pal.snowCover * 0.7));
    });
    return finish(mesh);
  }

  /** Reflector posts at an even spacing along both edges: the eye reads speed from how fast they tick by. */
  private delineators() {
    const { track, pal } = this, group = new THREE.Group();
    const spots: { i: number; sg: number }[] = [];
    for (let i = 10; i < track.n - 4; i += 5) for (const sg of [-1, 1]) spots.push({ i, sg });
    const post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.55, 0.13), new THREE.MeshStandardMaterial({ color: 0xf4f4ee, roughness: 0.5 }), spots.length);
    const eye = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.17, 0.2), new THREE.MeshStandardMaterial({ color: 0xff8a1c, emissive: 0xff7a10, emissiveIntensity: 0.25 + pal.dark * 1.6, roughness: 0.3 }), spots.length);
    spots.forEach(({ i, sg }, k) => {
      const side = sg > 0 ? 1 : 0, wall = track.barriers[side][i] === 'wall';
      const p = track.point(i * DS, (track.halfWidth[i] + 1.3 + (wall ? 0.4 : 0.05)) * sg), base = wall ? 1.35 + 0.35 * Math.sin(i / 9) - 0.2 : 0.55;
      post.setMatrixAt(k, new THREE.Matrix4().makeTranslation(p.x, p.y + base + 0.27, p.z));
      eye.setMatrixAt(k, new THREE.Matrix4().makeTranslation(p.x, p.y + base + 0.6, p.z));
    });
    group.add(finish(post), finish(eye));
    return group;
  }

  /** Repairs, seams and slow-down bars: texture that crosses the direction of travel, so it streams past. */
  private wear() {
    const { track, pal } = this, group = new THREE.Group(), rng = new Rng(track.seed + ':wear');
    const layer = (color: number, opacity: number, build: (quad: (s0: number, s1: number, d0: number, d1: number) => void) => void) => {
      const pos: number[] = [], idx: number[] = [];
      build((s0, s1, d0, d1) => {
        const steps = Math.max(1, Math.ceil((s1 - s0) / DS));
        for (let j = 0; j < steps; j++) {
          const k = pos.length / 3;
          for (const s of [lerp(s0, s1, j / steps), lerp(s0, s1, (j + 1) / steps)]) for (const d of [d0, d1]) {
            const p = track.point(s, d);
            pos.push(p.x, p.y + 0.012, p.z);
          }
          idx.push(k, k + 2, k + 1, k + 2, k + 3, k + 1);
        }
      });
      const mesh = new THREE.Mesh(geometry(pos, idx), new THREE.MeshStandardMaterial({
        color, opacity: opacity * (1 - 0.65 * Math.min(1, pal.snowCover)), transparent: true, depthWrite: false, roughness: 0.95,
        side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }));
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    const hwAt = (s: number) => track.halfWidth[clamp(Math.round(s / DS), 0, track.n - 1)] - 0.45;
    layer(0x17191b, 0.5, (quad) => { // darker repair patches
      for (let s = 20; s < track.length - 20; s += rng.range(9, 34)) {
        const hw = hwAt(s), lane = rng.sign(), w = rng.range(0.9, hw - 0.3), d = lane * rng.range(0.15, hw - w);
        quad(s, s + rng.range(1.2, 6), Math.min(d, d + lane * w), Math.max(d, d + lane * w));
      }
    });
    layer(0x0e0f10, 0.55, (quad) => { // tar seams
      for (let s = 12; s < track.length - 12; s += rng.range(5, 13)) quad(s, s + 0.09, -hwAt(s), hwAt(s));
    });
    layer(0x9ea3a4, 0.2, (quad) => { // pale, worn repairs
      for (let s = 30; s < track.length - 20; s += rng.range(16, 46)) {
        const lane = rng.sign(), hw = hwAt(s);
        quad(s, s + rng.range(2, 9), lane > 0 ? 0.3 : -hw, lane > 0 ? hw : -0.3);
      }
    });
    // Slow-down bars, as painted on real roads: the gaps shrink toward the corner, so holding
    // a steady speed feels like accelerating and too much speed feels alarming.
    layer(0xf0f1ea, 0.85, (quad) => {
      for (const c of track.corners) {
        if (c.kind !== 'hairpin' && c.kind !== 'tight') continue;
        let s = c.start - 4, gap = 2.2;
        for (let i = 0; i < 11 && s > 8; i++) {
          const hw = hwAt(s);
          for (const sg of [-1, 1]) for (const [a, b] of [[0.3, 0.95], [hw - 0.75, hw - 0.1]]) quad(s, s + 0.42, Math.min(sg * a, sg * b), Math.max(sg * a, sg * b));
          s -= gap;
          gap *= 1.17;
        }
      }
    });
    return group;
  }

  /** Black-on-yellow arrow boards round the outside of tight corners. */
  private chevrons() {
    const { track } = this;
    const spots: { i: number; side: 0 | 1; dir: number }[] = [];
    for (const c of track.corners) {
      if (c.kind !== 'hairpin' && c.kind !== 'tight') continue;
      const step = c.kind === 'hairpin' ? 7 : 9;
      for (let s = c.start + 4; s < c.end; s += step) spots.push({ i: Math.round(s / DS), side: c.dir > 0 ? 0 : 1, dir: c.dir });
    }
    const g = new THREE.Group();
    for (const dir of [1, -1]) {
      const list = spots.filter((s) => s.dir === dir);
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 0.9), new THREE.MeshStandardMaterial({
        map: chevronTexture(dir), side: THREE.DoubleSide, roughness: 0.4, emissive: 0xffc21a, emissiveMap: chevronTexture(dir), emissiveIntensity: this.pal.dark * 0.45,
      }), list.length);
      list.forEach((s, k) => {
        const d = (track.halfWidth[s.i] + 1.85) * (s.side ? 1 : -1), p = track.point(s.i * DS, d);
        // Face back across the road, leaning up toward the camera.
        const face = p.heading + (s.side ? -Math.PI / 2 : Math.PI / 2);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75, Math.PI / 2 - face, 0, 'YXZ'));
        mesh.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + 1.45, p.z), q, new THREE.Vector3(1, 1, 1)));
      });
      g.add(finish(mesh));
    }
    return g;
  }

  private gate(s: number, color: number) {
    const { track } = this;
    const g = new THREE.Group(), i = Math.round(s / DS), p = track.point(s);
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25 + this.pal.dark * 0.5, roughness: 0.5 });
    for (const sg of [-1, 1]) {
      const q = track.point(s, (track.halfWidth[i] + 0.7) * sg);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.6, 0.3), mat);
      m.position.set(q.x, q.y + 1.3, q.z);
      g.add(shadowed(m));
    }
    const flags = new THREE.Mesh(new THREE.PlaneGeometry(1.4, track.halfWidth[i] * 2 - 0.8), new THREE.MeshStandardMaterial({ map: checker(), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3 }));
    flags.rotation.set(-Math.PI / 2, 0, -p.heading, 'XYZ');
    flags.position.set(p.x, p.y + 0.035, p.z);
    g.add(flags);
    return g;
  }

  private lampPosts() {
    const { track, pal } = this;
    const group = new THREE.Group();
    const spots: { i: number; sg: number }[] = [];
    for (const c of track.corners) if (c.kind === 'hairpin') spots.push({ i: Math.round(c.apex / DS), sg: -c.dir });
    for (const s of [track.startS - 6, track.finishS + 4]) spots.push({ i: Math.round(s / DS), sg: 1 });
    const pole = new THREE.MeshStandardMaterial({ color: 0x5c6266, roughness: 0.6 });
    const head = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffa53a, emissiveIntensity: pal.dark * 3 });
    for (const { i, sg } of spots) {
      const e = track.halfWidth[i] + 1.9, base = track.point(i * DS, e * sg), tip = track.point(i * DS, (e - 2) * sg);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 6.4, 6), pole);
      post.position.set(base.x, base.y + 3.2, base.z);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.09, 0.09), pole);
      arm.position.set((base.x + tip.x) / 2, base.y + 6.4, (base.z + tip.z) / 2);
      arm.rotation.y = -Math.atan2(tip.z - base.z, tip.x - base.x);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.3), head);
      lamp.position.set(tip.x, base.y + 6.35, tip.z);
      lamp.rotation.y = arm.rotation.y;
      group.add(shadowed(post), arm, lamp);
      this.lamps.push(new THREE.Vector3(tip.x, base.y + 6, tip.z));
    }
    return group;
  }

  // --- Mountain ------------------------------------------------------------------

  private terrain() {
    const { track, pal } = this, t = track.terrain;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const noise = makeNoise2(5150), c = new THREE.Color();
    const grass = pal.grass.map((g) => new THREE.Color(g)), rock = new THREE.Color(pal.rock), white = new THREE.Color(0xf1f5f8);
    const at = (x: number, z: number) => t.h[clamp(z, 0, t.nz - 1) * t.nx + clamp(x, 0, t.nx - 1)];
    for (let iz = 0; iz < t.nz; iz++) for (let ix = 0; ix < t.nx; ix++) {
      const k = iz * t.nx + ix, wx = t.x0 + ix * t.cell, wz = t.z0 + iz * t.cell;
      pos.push(wx, t.h[k], wz);
      const slope = Math.hypot(at(ix + 1, iz) - at(ix - 1, iz), at(ix, iz + 1) - at(ix, iz - 1)) / (2 * t.cell);
      const n = noise(wx / 23, wz / 23), m = noise(wx / 6, wz / 6);
      c.copy(grass[0]).lerp(grass[1], n).lerp(grass[2], m * 0.7);
      const cliff = smoothstep(0.75, 1.25, slope + (m - 0.5) * 0.4);
      c.lerp(rock, cliff);
      c.lerp(white, pal.snowCover * (1 - cliff * 0.65) * (0.8 + 0.2 * n));
      col.push(c.r, c.g, c.b);
      // Skip cells far from the road: fog hides them anyway.
      if (ix < t.nx - 1 && iz < t.nz - 1 && t.dist[k] < 105) {
        const b = k + t.nx;
        idx.push(k, b, k + 1, b, b + 1, k + 1);
      }
    }
    const mesh = new THREE.Mesh(geometry(pos, idx, col), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
    return shadowed(mesh);
  }

  private trees() {
    const { track, pal } = this, t = track.terrain;
    const rng = new Rng(track.seed + ':trees'), noise = makeNoise2(99);
    const group = new THREE.Group();
    const trunk = (h: number) => paint(new THREE.CylinderGeometry(0.12, 0.18, h, 5).translate(0, h / 2, 0), 0x5a4636);
    const conifer = mergeGeometries([
      trunk(1.2),
      paint(new THREE.ConeGeometry(1.5, 2.8, 7).translate(0, 2.3, 0), 0xe0e0e0),
      paint(new THREE.ConeGeometry(1.15, 2.5, 7).translate(0, 3.8, 0), 0xf0f0f0),
      paint(new THREE.ConeGeometry(0.7, 2.0, 7).translate(0, 5.2, 0), 0xffffff),
    ]);
    const blob = (r: number, x: number, y: number, z: number, shade: number) => {
      const g = new THREE.IcosahedronGeometry(r, 1).translate(x, y, z);
      return paint(g, shade);
    };
    const leafy = mergeGeometries([trunk(2).toNonIndexed(), blob(1.5, 0, 3, 0, 0xffffff), blob(1.1, 0.9, 2.5, 0.5, 0xe2e2e2), blob(1.0, -0.8, 2.6, -0.6, 0xd6d6d6)]);
    // Grouped into tiles so the ones off screen are never drawn.
    const TILE = 64;
    const tiles = [new Map<string, { m: THREE.Matrix4; c: THREE.Color }[]>(), new Map<string, { m: THREE.Matrix4; c: THREE.Color }[]>()];
    const area = t.nx * t.nz * t.cell * t.cell, tries = Math.min(26000, Math.round(area / 22));
    const white = new THREE.Color(0xffffff);
    for (let k = 0; k < tries; k++) {
      const x = t.x0 + rng.next() * (t.nx - 1) * t.cell, z = t.z0 + rng.next() * (t.nz - 1) * t.cell;
      const near = t.dist[Math.round((z - t.z0) / t.cell) * t.nx + Math.round((x - t.x0) / t.cell)];
      if (near < 8.5 || near > 88) continue;
      if (rng.next() > 0.25 + noise(x / 26, z / 26) * 0.95) continue;
      const y = track.terrainHeight(x, z), size = rng.range(0.75, 1.35);
      const broad = noise(x / 40 + 7, z / 40) * 0.7 + rng.next() * 0.3 < pal.broadleaf ? 1 : 0;
      const tall = (broad ? 4.6 : 6.2) * size;
      // Never let foliage lean over the road from the camera's point of view.
      if (near < 40) {
        const p = track.locate(x, z);
        if ((y + tall - p.y) * 0.62 > near - p.halfWidth - 0.5) continue;
      }
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.3, z), new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rng.range(0, 6.3)), new THREE.Vector3(size, size * rng.range(0.85, 1.2), size));
      const c = new THREE.Color(rng.pick(broad ? pal.leaves : pal.conifer)).multiplyScalar(rng.range(0.85, 1.12));
      c.lerp(white, pal.snowCover * (broad ? 0.35 : 0.5) * rng.range(0.6, 1));
      const key = `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
      const tile = tiles[broad].get(key);
      if (tile) tile.push({ m, c }); else tiles[broad].set(key, [{ m, c }]);
    }
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    [conifer, leafy].forEach((g, k) => {
      for (const list of tiles[k].values()) {
        const mesh = new THREE.InstancedMesh(g, material, list.length);
        list.forEach((e, i) => { mesh.setMatrixAt(i, e.m); mesh.setColorAt(i, e.c); });
        group.add(finish(mesh));
      }
    });
    return group;
  }
}

// --- Helpers --------------------------------------------------------------------

function geometry(pos: number[], idx: number[], col?: number[], uv?: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // Every surface here is seen from above, so wind triangles to face up.
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  let up = 0;
  for (let i = 0; i < n.count; i++) up += n.getY(i);
  if (up < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}
function shadowed<T extends THREE.Mesh>(m: T, cast = true): T {
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}
function finish(mesh: THREE.InstancedMesh) {
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return shadowed(mesh);
}
export function paint<T extends THREE.BufferGeometry>(g: T, color: number): T {
  const c = new THREE.Color(color), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function grain() {
  const t = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#e6e6e6'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const v = 175 + Math.random() * 80;
      c.fillStyle = `rgba(${v},${v},${v},.55)`;
      c.fillRect(Math.random() * 256, Math.random() * 256, 1.6, 1.6);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function chevronTexture(dir: number) {
  return canvasTexture(160, 96, (c) => {
    c.fillStyle = '#f5b700'; c.fillRect(0, 0, 160, 96);
    c.fillStyle = '#16181a';
    if (dir < 0) { c.translate(160, 0); c.scale(-1, 1); }
    for (const x of [18, 82]) {
      c.beginPath(); c.moveTo(x, 10); c.lineTo(x + 28, 10); c.lineTo(x + 58, 48); c.lineTo(x + 28, 86); c.lineTo(x, 86); c.lineTo(x + 30, 48); c.fill();
    }
  });
}
function checker() {
  return canvasTexture(32, 192, (c) => {
    for (let y = 0; y < 12; y++) for (let x = 0; x < 2; x++) { c.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f0'; c.fillRect(x * 16, y * 16, 16, 16); }
  });
}
