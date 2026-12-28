import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PUDDLE, type RoadSurface } from '../sim/conditions';
import { countryOf, type Country } from '../sim/country';
import { clamp, lerp, smoothstep } from '../sim/math';
import { makeNoise2, Rng } from '../sim/rng';
import { DS, SEA_LEVEL, type Track } from '../sim/track';
import { Coast } from './coast';
import type { Palette, Plant } from './palette';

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
  private land: Country;
  private coast: Coast | null = null;
  private time = { value: 0 };

  constructor(readonly track: Track, surface: RoadSurface, private pal: Palette) {
    this.land = countryOf(surface.conditions.country);
    this.group.add(this.road(surface), this.shoulders(), this.markings(), this.terrain());
    const w = surface.conditions.weather;
    if (w === 'rain') this.group.add(this.puddles(surface));
    if (w === 'snow') this.group.add(this.snow(surface));
    this.rails = [this.railSide(0), this.railSide(1)];
    this.posts = [this.postSide(0), this.postSide(1)];
    this.intact = [...this.rails, ...this.posts].map((m) => (m.instanceMatrix.array as Float32Array).slice());
    this.group.add(...this.rails, ...this.posts, this.walls(), this.trees(), this.chevrons(), this.warnings(), this.delineators(), this.wear(), this.lampPosts(), this.gate(track.startS, 0xffffff), this.gate(track.finishS, 0xf5b700));
    if (track.sea) this.group.add((this.coast = new Coast(track, pal, this.land)).group);
  }

  update(time: number) { this.time.value = time; this.coast?.update(time); }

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
    const dirt = new THREE.Color(pal.loose), pale = new THREE.Color(pal.loose).lerp(new THREE.Color(0xffffff), 0.28);
    // Japan lays red anti-skid surfacing in the braking zone and first half of tight corners.
    const redness = new Float32Array(track.n);
    if (this.land.id === 'japan') for (const k of track.corners) if (k.kind === 'hairpin') {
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
        const loose = snow ? 0 : surface.loose(s);
        if (loose > 0) {
          // Two pale wheel tracks with looser stuff heaped between and beside them.
          const lane = 1 - smoothstep(0.25, 0.9, Math.abs(Math.abs(d) - 1.45));
          c.lerp(rut.copy(dirt).lerp(pale, 0.25 + 0.75 * lane), loose);
          c.multiplyScalar(lerp(1, 0.82 + 0.3 * noise(s / 2.5, d * 1.7 + 9), loose));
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
    // Nobody paints gravel.
    const sealed = (k: number) => !track.loose || track.loose[k] < 0.5, { centre, edge } = this.land.signs;
    mk(centre.color, (p, i) => {
      if (centre.style === 'double') for (const o of [-0.15, 0.15]) this.ribbon(() => o - 0.055, () => o + 0.055, 0.02, sealed, p, i);
      else this.ribbon(() => -0.08, () => 0.08, 0.02, centre.style === 'solid' ? sealed : (k) => sealed(k) && k % 5 < 3, p, i);
    });
    mk(edge, (p, i) => {
      this.ribbon((k) => -hw[k] + 0.25, (k) => -hw[k] + 0.4, 0.02, sealed, p, i);
      this.ribbon((k) => hw[k] - 0.4, (k) => hw[k] - 0.25, 0.02, sealed, p, i);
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

  /** Standing water: dark at the rim, holding the colour of the sky where it is deep, pocked by the rain. */
  private puddles(surface: RoadSurface) {
    const { track, pal } = this, pos: number[] = [], at: number[] = [], idx: number[] = [], REACH = 0.6;
    // Laid on the same squares as the road. The outline is worked out for every pixel, from the same noise the tyres feel.
    const wet = (i: number) => { for (let s = i * DS - 0.5; s <= (i + 1) * DS + 0.5; s += 0.5) for (let d = -track.halfWidth[i] - REACH; d <= track.halfWidth[i] + REACH; d += 0.4) if (surface.water(s, d) > 0) return true; return false; };
    for (let i = 0; i < track.n - 1; i++) {
      if (!wet(i)) continue;
      const k = pos.length / 3;
      for (const r of [i, i + 1]) for (let j = 0; j <= COLS; j++) {
        const w = track.halfWidth[r] + REACH, d = lerp(-w, w, j / COLS), p = track.point(r * DS, d);
        pos.push(p.x, p.y + 0.02, p.z);
        at.push(r * DS, d);
      }
      for (let j = 0; j < COLS; j++) { const a = k + j, b = a + COLS + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    const g = geometry(pos, idx);
    g.setAttribute('road', new THREE.Float32BufferAttribute(at, 2));
    const m = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.08, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const sky = new THREE.Color(pal.sky).lerp(new THREE.Color(0x9fb6c8), 0.35).multiplyScalar(pal.dark > 0.9 ? 1.5 : 0.8), f = (n: number) => n.toFixed(4);
    const layer = ([along, across, off, weight]: readonly number[]) => `${f(weight)} * roadNoise(vec2(p.x / ${f(along)}, p.y / ${f(across)} + ${f(off)}))`;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uTime: this.time, uSky: { value: sky }, uGrain: { value: surface.grain } });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 road; varying highp vec2 vRoad;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = road;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', /* glsl */ `#include <common>
        varying highp vec2 vRoad;
        uniform float uTime; uniform vec3 uSky; uniform highp int uGrain;
        // makeNoise2 in sim/rng.ts, bit for bit.
        float roadHash(ivec2 p){
          highp int n = (p.x * 374761393) ^ (p.y * 668265263) ^ uGrain;
          n = (n ^ int(uint(n) >> 13u)) * 1274126177;
          return float(uint(n) ^ (uint(n) >> 16u)) / 4294967296.;
        }
        float roadNoise(highp vec2 p){
          ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(roadHash(i), roadHash(i + ivec2(1, 0)), f.x), mix(roadHash(i + ivec2(0, 1)), roadHash(i + ivec2(1)), f.x), f.y);
        }
        float pool(highp vec2 p){ return ${layer(PUDDLE.broad)} + ${layer(PUDDLE.ragged)}; }
        // Slope of the rings spreading from raindrops, one drop per square at a time.
        vec2 drops(highp vec2 p, float size, float rate){
          highp vec2 q = p / size; ivec2 i = ivec2(floor(q));
          float t = uTime * rate + roadHash(i + 911) * 9., age = fract(t);
          ivec2 k = i + int(floor(t)) * 57;
          vec2 away = fract(q) - (.3 + .4 * vec2(roadHash(k + 17), roadHash(k + 43)));
          float r = length(away), ring = r - age * .32;
          return away / max(r, .001) * sin(clamp(ring * 38., -3.14, 3.14)) * (1. - age);
        }`)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float level = pool(vRoad), soft = max(fwidth(level), .0015);
        float deep = smoothstep(${f(PUDDLE.from)}, ${f(PUDDLE.full)}, level);
        float shore = smoothstep(-soft, soft, level - ${f(PUDDLE.from + (PUDDLE.full - PUDDLE.from) * 0.1)});
        vec2 rings = (drops(vRoad, .55, 1.7) + drops(vRoad + 3.7, .8, 1.2)) * shore;
        diffuseColor.rgb = mix(vec3(.004, .007, .01), uSky, smoothstep(.12, .75, deep)) * (1. + .3 * (rings.x + rings.y));
        diffuseColor.a = shore * mix(.62, .9, smoothstep(.05, .4, deep));`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + .16 * vec3(rings.x, rings.y, 0.));');
    };
    const mesh = shadowed(new THREE.Mesh(g, m), false);
    mesh.renderOrder = 1;
    return mesh;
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

  private get parapet() { return this.track.sea && ['mediterranean', 'moor', 'savanna', 'desert', 'ghats', 'atlas', 'sahel', 'anatolia', 'karst', 'volcanic', 'plateau', 'rift'].includes(this.land.biome) ? new THREE.Color(this.pal.rock).lerp(new THREE.Color(0xffffff), 0.45).getHex() : 0; }

  private railSide(side: 0 | 1) {
    const { track } = this;
    const beam = mergeGeometries([
      new THREE.BoxGeometry(1.03, 0.13, 0.09).translate(0, 0.09, 0),
      new THREE.BoxGeometry(1.03, 0.13, 0.09).translate(0, -0.09, 0),
      new THREE.BoxGeometry(1.03, 0.1, 0.03),
    ]);
    // Along a shore it is a low stone parapet.
    const stone = this.parapet, mesh = stone
      ? new THREE.InstancedMesh(mergeGeometries([new THREE.BoxGeometry(1.03, 0.8, 0.4).translate(0, -0.32, 0), new THREE.BoxGeometry(1.03, 0.1, 0.52).translate(0, 0.13, 0)]), new THREE.MeshStandardMaterial({ color: stone, roughness: 0.95 }), track.n)
      : new THREE.InstancedMesh(beam, new THREE.MeshStandardMaterial({ color: 0xdfe3e2, roughness: 0.45, metalness: 0.35 }), track.n);
    for (let i = 0; i < track.n; i++) mesh.setMatrixAt(i, track.barriers[side][i] === 'rail' ? this.place(i, side, 0.05, 0.62, 1, 1, 1) : hidden);
    return finish(mesh);
  }

  private postSide(side: 0 | 1) {
    const { track } = this;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 1, 0.12), new THREE.MeshStandardMaterial({ color: 0x9aa09f, roughness: 0.6 }), track.n);
    for (let i = 0; i < track.n; i++) {
      const m = this.place(i, side, 0.18, 0.3, 1, 1, 1);
      if (track.barriers[side][i] !== 'rail' || i % 2 || this.parapet) m.copy(hidden);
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
        if (track.loose && track.loose[clamp(Math.round(s0 / DS), 0, track.n - 1)] > 0.3) return;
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
      // A row of teeth on the way up to a crest or into a dip.
      for (const b of track.bumps) { const s = b.s - b.length / 2, hw = hwAt(s); for (let d = -hw + 0.3; d < hw - 0.4; d += 1.05) quad(s, s + 1.3, d, d + 0.5); }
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
        map: chevronTexture(dir, this.land.signs.chevron), side: THREE.DoubleSide, roughness: 0.4, emissive: 0xffffff, emissiveMap: chevronTexture(dir, this.land.signs.chevron), emissiveIntensity: this.pal.dark * 0.45,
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

  /** Roadside warnings for hairpins and bumps, in the local style. */
  private warnings() {
    const { track, land, pal } = this, group = new THREE.Group(), side = land.keep === 'left' ? -1 : 1;
    const spots = new Map<string, number[]>();
    const add = (icon: string, s: number) => { if (s > 12) spots.set(icon, [...(spots.get(icon) ?? []), s]); };
    for (const c of track.corners) if (c.kind === 'hairpin') add(c.dir > 0 ? 'right' : 'left', c.start - 42);
    for (const b of track.bumps) add(b.height > 0 ? 'hump' : 'dip', b.s - 34);
    const post = new THREE.MeshStandardMaterial({ color: 0x9aa09f, roughness: 0.6 });
    for (const [icon, list] of spots) {
      const map = warningTexture(land.signs.warning, icon, land.signs.paper, land.signs.rim);
      const boards = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.7, 1.7), new THREE.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.4, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: pal.dark * 0.4 }), list.length);
      const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 1.5, 0.09).translate(0, 0.75, 0), post, list.length);
      list.forEach((s, k) => {
        const p = track.point(s, (track.halfWidth[Math.round(s / DS)] + 2.1) * side);
        boards.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + 2, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75, -Math.PI / 2 - p.heading, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)));
        posts.setMatrixAt(k, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
      });
      group.add(finish(boards), finish(posts));
    }
    return group;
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
    for (const c of track.corners) if (c.kind === 'hairpin' && !(track.loose && track.loose[Math.round(c.apex / DS)] > 0.5)) spots.push({ i: Math.round(c.apex / DS), sg: -c.dir });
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
    const grass = pal.grass.map((g) => new THREE.Color(g)), rock = new THREE.Color(pal.rock), white = new THREE.Color(0xf1f5f8), sand = new THREE.Color(pal.sand);
    const at = (x: number, z: number) => t.h[clamp(z, 0, t.nz - 1) * t.nx + clamp(x, 0, t.nx - 1)];
    for (let iz = 0; iz < t.nz; iz++) for (let ix = 0; ix < t.nx; ix++) {
      const k = iz * t.nx + ix, wx = t.x0 + ix * t.cell, wz = t.z0 + iz * t.cell;
      pos.push(wx, t.h[k], wz);
      const slope = Math.hypot(at(ix + 1, iz) - at(ix - 1, iz), at(ix, iz + 1) - at(ix, iz - 1)) / (2 * t.cell);
      const n = noise(wx / 23, wz / 23), m = noise(wx / 6, wz / 6);
      c.copy(grass[0]).lerp(grass[1], n).lerp(grass[2], m * 0.7);
      const cliff = smoothstep(0.75, 1.25, slope + (m - 0.5) * 0.4);
      c.lerp(rock, cliff);
      if (track.sea) {
        // Sand where the slope is gentle, wet rock where it isn't.
        const low = 1 - smoothstep(0.9, 2.6, t.h[k] - SEA_LEVEL + (n - 0.5) * 1.4);
        c.lerp(sand, low * (1 - cliff)).multiplyScalar(1 - 0.28 * low * cliff);
      }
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
    const cone = (r: number, h: number, y: number, shade: number, n = 7) => paint(new THREE.ConeGeometry(r, h, n).translate(0, y, 0), shade).toNonIndexed();
    const stem = (r: number, h: number, color: number, x = 0, y = h / 2, z = 0) => paint(new THREE.CylinderGeometry(r * 0.85, r, h, 6).translate(x, y, z), color).toNonIndexed();
    /** Trees are tinted by their leaves, trunk and all. Undo that for pale bark. */
    const bark = (g: THREE.BufferGeometry, which: 0 | 1) => {
      const a = g.getAttribute('color'), m = new THREE.Color(0), list = which ? pal.leaves : pal.conifer;
      for (const c of list) m.add(new THREE.Color(c).multiplyScalar(1 / list.length));
      for (let i = 0; i < a.count; i++) a.setXYZ(i, Math.min(6, a.getX(i) / m.r), Math.min(6, a.getY(i) / m.g), Math.min(6, a.getZ(i) / m.b));
      return g;
    };
    const shapes: Record<Plant, () => THREE.BufferGeometry> = {
      conifer: () => conifer, leafy: () => leafy,
      cypress: () => mergeGeometries([stem(0.12, 0.8, 0x5a4636), cone(0.75, 1.6, 1.3, 0xe0e0e0), cone(0.8, 4.6, 3.6, 0xffffff)]),
      palm: () => mergeGeometries([stem(0.16, 4.4, 0x86694a), ...Array.from({ length: 7 }, (_, k) => paint(new THREE.BoxGeometry(2.3, 0.07, 0.5).translate(1.15, 0, 0).rotateZ(-0.38).rotateY((k / 7) * Math.PI * 2).translate(0, 4.5, 0), k % 2 ? 0xffffff : 0xd8d8d8).toNonIndexed())]),
      cactus: () => mergeGeometries([stem(0.3, 3.4, 0xffffff), stem(0.2, 1.3, 0xe4e4e4, 0.85, 2.3), stem(0.2, 1, 0xe4e4e4, -0.8, 1.9), paint(new THREE.BoxGeometry(0.8, 0.32, 0.32).translate(0.45, 1.65, 0), 0xdadada).toNonIndexed(), paint(new THREE.BoxGeometry(0.75, 0.32, 0.32).translate(-0.42, 1.4, 0), 0xdadada).toNonIndexed()]),
      scrub: () => mergeGeometries([paint(new THREE.IcosahedronGeometry(0.95, 0).scale(1, 0.75, 1).translate(0, 0.72, 0), 0xffffff), paint(new THREE.IcosahedronGeometry(0.65, 0).scale(1, 0.75, 1).translate(0.9, 0.6, 0.35), 0xdcdcdc)]),
      acacia: () => mergeGeometries([stem(0.17, 2.7, 0x6b5440), paint(new THREE.IcosahedronGeometry(1.55, 1).scale(1.15, 0.28, 1.15).translate(0, 3.1, 0), 0xffffff), paint(new THREE.IcosahedronGeometry(1.1, 1).scale(1.1, 0.26, 1.1).translate(0.8, 2.6, 0.5), 0xdedede)]),
      pine: () => mergeGeometries([stem(0.17, 4.4, 0x6b4f3a), paint(new THREE.IcosahedronGeometry(1.7, 1).scale(1.2, 0.36, 1.2).translate(0, 4.8, 0), 0xffffff), paint(new THREE.IcosahedronGeometry(1.2, 1).scale(1.15, 0.36, 1.15).translate(-0.7, 4.4, 0.6), 0xdcdcdc)]),
      gum: () => mergeGeometries([bark(stem(0.16, 4.2, 0xd8cdbc), 0), bark(stem(0.09, 1.9, 0xcfc2b0, 0.55, 3.4), 0), blob(1.15, 0.1, 5, 0, 0xffffff), blob(0.85, 1, 4.4, 0.4, 0xe2e2e2), blob(0.8, -0.9, 4.2, -0.4, 0xd2d2d2)]),
      bamboo: () => mergeGeometries([[0, 0, 5.6], [0.5, 0.35, 4.8], [-0.45, 0.4, 5.1], [0.1, -0.55, 4.4]].flatMap(([x, z, h]) => [stem(0.07, h, 0xb9c878, x, h / 2, z), paint(new THREE.IcosahedronGeometry(0.62, 0).scale(1, 1.7, 1).translate(x * 1.5, h - 0.4, z * 1.5), 0xffffff).toNonIndexed()])),
      fern: () => mergeGeometries([stem(0.17, 2.9, 0x4a3a2c), ...Array.from({ length: 11 }, (_, k) => paint(new THREE.BoxGeometry(1.9, 0.06, 0.55).translate(0.95, 0, 0).rotateZ(k % 2 ? -0.22 : 0.12).rotateY((k / 11) * Math.PI * 2).translate(0, 2.95, 0), k % 2 ? 0xffffff : 0xc8c8c8).toNonIndexed())]),
      birch: () => mergeGeometries([bark(stem(0.12, 3.4, 0xeeeae0), 1), stem(0.125, 0.16, 0x2c2a28, 0, 1.1), stem(0.122, 0.12, 0x2c2a28, 0, 1.9), blob(1.15, 0, 3.7, 0, 0xffffff), blob(0.85, 0.3, 4.8, 0.1, 0xe6e6e6)]),
      poplar: () => mergeGeometries([stem(0.13, 1.1, 0x7a6a56), paint(new THREE.IcosahedronGeometry(1, 1).scale(0.78, 2.7, 0.78).translate(0, 3.5, 0), 0xffffff)]),
      boulder: () => paint(new THREE.IcosahedronGeometry(1.1, 0).scale(1.2, 0.75, 1).translate(0, 0.45, 0), 0xffffff),
    };
    const HEIGHT: Record<Plant, number> = { conifer: 6.2, leafy: 4.6, cypress: 5.9, palm: 4.9, cactus: 3.4, scrub: 1.6, acacia: 3.6, pine: 5.5, gum: 6, bamboo: 6, fern: 3.4, birch: 5.6, poplar: 6.2, boulder: 1.3 };
    // Grouped into tiles so the ones off screen are never drawn.
    const TILE = 64;
    const tiles = [new Map<string, { m: THREE.Matrix4; c: THREE.Color }[]>(), new Map<string, { m: THREE.Matrix4; c: THREE.Color }[]>()];
    const area = t.nx * t.nz * t.cell * t.cell, tries = Math.min(26000, Math.round(area / 22));
    const white = new THREE.Color(0xffffff);
    for (let k = 0; k < tries; k++) {
      const x = t.x0 + rng.next() * (t.nx - 1) * t.cell, z = t.z0 + rng.next() * (t.nz - 1) * t.cell;
      const near = t.dist[Math.round((z - t.z0) / t.cell) * t.nx + Math.round((x - t.x0) / t.cell)];
      if (near < 8.5 || near > 88) continue;
      if (rng.next() > (0.25 + noise(x / 26, z / 26) * 0.95) * pal.density) continue;
      const y = track.terrainHeight(x, z), size = rng.range(0.75, 1.35);
      if (track.sea && y < SEA_LEVEL + 2) continue;
      const broad = noise(x / 40 + 7, z / 40) * 0.7 + rng.next() * 0.3 < pal.broadleaf ? 1 : 0;
      const tall = HEIGHT[pal.plants[broad]] * size;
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
    pal.plants.map((p) => shapes[p]()).forEach((g, k) => {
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
export function shadowed<T extends THREE.Mesh>(m: T, cast = true): T {
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}
export function finish(mesh: THREE.InstancedMesh) {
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
/** A warning sign: yellow diamond, or white triangle with a red border. */
function warningTexture(shape: 'diamond' | 'triangle', icon: string, paper = '#f7f6f0', rim = '#d3261c') {
  return canvasTexture(128, 128, (c) => {
    c.clearRect(0, 0, 128, 128);
    const path = (pts: number[][]) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); };
    c.lineJoin = 'round';
    if (shape === 'diamond') {
      path([[64, 6], [122, 64], [64, 122], [6, 64]]); c.fillStyle = '#f5b700'; c.fill();
      path([[64, 13], [115, 64], [64, 115], [13, 64]]); c.strokeStyle = '#16181a'; c.lineWidth = 4; c.stroke();
    } else { path([[64, 14], [118, 110], [10, 110]]); c.fillStyle = paper; c.fill(); c.strokeStyle = rim; c.lineWidth = 13; c.stroke(); }
    c.strokeStyle = c.fillStyle = '#16181a'; c.lineWidth = 9; c.lineCap = 'round';
    c.translate(64, shape === 'diamond' ? 64 : 76); c.scale(shape === 'diamond' ? 1 : 0.72, shape === 'diamond' ? 1 : 0.72);
    if (icon === 'left') c.scale(-1, 1);
    c.beginPath();
    if (icon === 'hump') { c.moveTo(-32, 14); c.quadraticCurveTo(0, -38, 32, 14); c.closePath(); c.fill(); }
    else if (icon === 'dip') { c.moveTo(-34, -10); c.lineTo(-20, -10); c.quadraticCurveTo(0, 32, 20, -10); c.lineTo(34, -10); c.stroke(); }
    else { c.moveTo(-14, 28); c.lineTo(-14, -8); c.arc(0, -8, 14, Math.PI, 0); c.lineTo(14, 6); c.stroke(); c.beginPath(); c.moveTo(0, 4); c.lineTo(28, 4); c.lineTo(14, 24); c.fill(); }
  });
}
function chevronTexture(dir: number, [board, arrow]: [string, string]) {
  return canvasTexture(160, 96, (c) => {
    c.fillStyle = board; c.fillRect(0, 0, 160, 96);
    c.fillStyle = arrow;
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
