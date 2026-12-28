import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Biome, Country } from '../sim/country';
import { clamp } from '../sim/math';
import { Rng } from '../sim/rng';
import { DS, SEA_LEVEL, type Track } from '../sim/track';
import type { Palette } from './palette';
import { finish, paint, shadowed } from './world';

/** Shallow and deep water, house walls and roofs. */
interface Shore { sea: [number, number]; walls: number[]; roofs: number[]; flat?: boolean; shutter?: number }
const PASTEL = [0xf0d9a8, 0xe8a77e, 0xf2e6cf, 0xe9c46a, 0xd98c6a, 0xf0c9b0], TILE = [0xb5573a, 0xc4684a, 0xa64d34];
const WARM: Shore = { sea: [0x3fc0b8, 0x12688f], walls: PASTEL, roofs: TILE };
const COLD: Shore = { sea: [0x5d9a9a, 0x24505f], walls: [0xe9e6da, 0xd6d2c4, 0xc9b79c], roofs: [0x4b525a, 0x5a5f63, 0x6a4a42] };
const SHORES: Partial<Record<Biome, Shore>> = {
  mediterranean: WARM, cactus: WARM, savanna: { ...WARM, walls: [0xf4f1e6, 0xefe7d2], roofs: [0x8a7a5c, 0x4f5d58] },
  tropical: { ...WARM, sea: [0x55c4a0, 0x1b7080] }, ghats: { ...WARM, sea: [0x5fb89c, 0x1f6672] },
  desert: { sea: [0x4fd0c4, 0x0f6f9c], walls: [0xe8d6ae, 0xf1e6cc, 0xd9bd8c], roofs: [0xe0cba0], flat: true },
  canyon: { sea: [0x5fb0ac, 0x1c5a7c], walls: [0xf0ece0, 0xb9c9c9, 0xd9b48c], roofs: [0x6b5a50, 0x5a6266] },
  karst: { sea: [0x63b3a0, 0x1f6070], walls: [0xf0ede4, 0xdcd6c8, 0xc8c2b4], roofs: [0x3c4246, 0x4a5054] },
  outback: { sea: [0x4cc8c4, 0x11608c], walls: [0xf2eee0, 0xd8cdb4, 0xb9c4b8], roofs: [0x8f9a9e, 0x9c4a38, 0x5f7a6a] },
  fern: { sea: [0x4fb0a8, 0x175a74], walls: [0xf4f2ea, 0xdfe4dc, 0xe6d8a8], roofs: [0x9c3c30, 0x4a6a58, 0x6c7478] },
  granite: { sea: [0x55b0b4, 0x1a5478], walls: [0xe9e4d8, 0xd4ccbc, 0xc9d4d8], roofs: [0x2f6a94, 0xb0563c, 0x4b5358] },
  volcanic: { ...WARM, sea: [0x4fc0ac, 0x16646e], walls: [0xeadfc4, 0xf2ead4, 0xb8d0b8], roofs: [0xa8502f, 0x8c4428, 0x6a4a38] },
  plateau: { ...WARM, sea: [0x5fb8a0, 0x1f6470], walls: [0xe8cf9c, 0xd8a878, 0xf0e4cc], roofs: [0x8a5a44, 0x9a9e9c, 0xa8482e] },
  rift: { ...WARM, sea: [0x58d0c0, 0x147896], walls: [0xf6f2e6, 0xeee4cc], roofs: [0xa88c5c, 0x947a50] },
  atlas: { sea: [0x48b4b0, 0x145c80], walls: [0xd8946a, 0xe6b48c, 0xf2e8d8], roofs: [0xc88a60], flat: true },
  sahel: { sea: [0x44c8c8, 0x0f6496], walls: [0xf8f6f0, 0xf2f0ea], roofs: [0xf0ede4], flat: true, shutter: 0x2a62b0 },
  nordic: { sea: [0x5a94a0, 0x20485c], walls: [0x9a3328, 0xa83a2c, 0x8c2c24, 0xe8d9a8], roofs: [0x3c4044, 0x4c4644] },
  taiga: { sea: [0x5c8c94, 0x213f50], walls: [0x7a6248, 0x4f7a8c, 0x5f8a5c, 0xb89a5c], roofs: [0x4c5458, 0x6a4a40] },
  anatolia: { sea: [0x3cc4c0, 0x0f6494], walls: [0xf6f1e4, 0xf0e2c4, 0xe8c8a0], roofs: TILE },
  japan: { sea: [0x4fa5a5, 0x1d5672], walls: [0xe6dfcd, 0xcfc4ae, 0x9b8a72], roofs: [0x3f4850, 0x4d565d, 0x54636b] },
};

/** The sea and what sits beside it: water, rocks, boats, a village or two and a lighthouse. */
export class Coast {
  readonly group = new THREE.Group();
  private time = { value: 0 };
  private boats: { mesh: THREE.Object3D; phase: number }[] = [];
  private look: Shore;

  constructor(private track: Track, private pal: Palette, land: Country) {
    this.look = SHORES[land.biome] ?? COLD;
    const rng = new Rng(`${track.seed}:shore`);
    this.group.add(this.water(), this.rocks(rng), this.village(rng));
    this.fleet(rng);
    this.lighthouse(rng);
  }

  update(time: number) {
    this.time.value = time;
    for (const { mesh, phase } of this.boats) {
      mesh.position.y = SEA_LEVEL + 0.12 * Math.sin(time * 1.1 + phase);
      mesh.rotation.x = 0.07 * Math.sin(time * 0.9 + phase);
    }
  }

  private water() {
    const { track } = this, t = track.terrain, pos: number[] = [], depth: number[] = [], idx: number[] = [], slot = new Map<number, number>();
    const at = (k: number, ix: number, iz: number) => {
      let v = slot.get(k);
      if (v === undefined) { slot.set(k, (v = depth.length)); pos.push(t.x0 + ix * t.cell, SEA_LEVEL, t.z0 + iz * t.cell); depth.push(SEA_LEVEL - t.h[k]); }
      return v;
    };
    for (let iz = 0; iz < t.nz - 1; iz++) for (let ix = 0; ix < t.nx - 1; ix++) {
      const k = iz * t.nx + ix, ks = [k, k + 1, k + t.nx, k + t.nx + 1];
      if (Math.min(...ks.map((j) => t.h[j])) > SEA_LEVEL) continue;
      const [a, b, c, d] = ks.map((j, q) => at(j, ix + (q & 1), iz + (q >> 1)));
      idx.push(a, c, b, c, d, b);
    }
    // Open water out to the horizon, past where the seabed is worked out.
    const far = 700, x1 = t.x0 + (t.nx - 1) * t.cell, z1 = t.z0 + (t.nz - 1) * t.cell, sheet = (xa: number, xb: number, za: number, zb: number) => {
      const n = depth.length;
      for (const [x, z] of [[xa, za], [xb, za], [xa, zb], [xb, zb]]) { pos.push(x, SEA_LEVEL, z); depth.push(6); }
      idx.push(n, n + 2, n + 1, n + 2, n + 3, n + 1);
    };
    const out = track.sea > 0 ? [z1, z1 + far] : [t.z0 - far, t.z0];
    sheet(t.x0 - far, x1 + far, out[0], out[1]);
    for (const [ix, xa, xb] of [[0, t.x0 - far, t.x0], [t.nx - 1, x1, x1 + far]]) {
      let iz = track.sea > 0 ? t.nz - 1 : 0;
      while (iz >= 0 && iz < t.nz && t.h[iz * t.nx + ix] < SEA_LEVEL) iz -= track.sea;
      const z = t.z0 + clamp(iz, 0, t.nz - 1) * t.cell;
      sheet(xa, xb, Math.min(z, track.sea > 0 ? z1 : t.z0), Math.max(z, track.sea > 0 ? z1 : t.z0));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(depth.flatMap(() => [0, 1, 0]), 3));
    g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ roughness: 0.42, side: THREE.DoubleSide });
    const [shallow, deep] = this.look.sea.map((c) => new THREE.Color(c).lerp(new THREE.Color(0x7d8a90), this.pal.gloom * 0.4));
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uTime: this.time, uShallow: { value: shallow }, uDeep: { value: deep } });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float depth; varying float vDepth; varying vec2 vSea;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDepth = depth; vSea = position.xz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', /* glsl */ `#include <common>
        varying float vDepth; varying vec2 vSea;
        uniform float uTime; uniform vec3 uShallow, uDeep;
        float seaHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float seaNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(seaHash(i), seaHash(i + vec2(1., 0.)), f.x), mix(seaHash(i + vec2(0., 1.)), seaHash(i + vec2(1.)), f.x), f.y); }`)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float swell = seaNoise(vSea * .16 + uTime * vec2(.22, .13)) * .6 + seaNoise(vSea * .43 - uTime * vec2(.2, .34)) * .4;
        vec3 sea = mix(uShallow, uDeep, smoothstep(.4, 5., vDepth + (swell - .5) * 1.6));
        // Flat bands rather than a gradient, to sit with the low-poly land.
        sea *= .9 + .2 * floor(swell * 5.) / 4.;
        // Waves run in, break and slide back, each stretch of shore in its own time.
        float beat = sin(uTime * .9 + seaNoise(vSea * .05) * 14.);
        float foam = smoothstep(.12, 0., abs(vDepth - 1.5 - .7 * beat - swell * .5) - .16) * .75;
        foam = max(foam, smoothstep(1.05, .75, vDepth - .35 * beat - swell * .5));
        float cap = smoothstep(.8, .84, swell) * smoothstep(3., 5., vDepth) * .5;
        diffuseColor.rgb = mix(sea, vec3(.95), clamp(foam + cap, 0., 1.));`);
    };
    return shadowed(new THREE.Mesh(g, m), false);
  }

  /** A point off the seaward or landward edge of the road, or null if some other bit of road is close by. */
  private beside(s: number, out: number, need: number) {
    const { track } = this, i = clamp(Math.round(s / DS), 0, track.n - 1), p = track.point(s, out * track.sea * (Math.cos(track.heading[i]) < 0 ? -1 : 1)), q = track.locate(p.x, p.z);
    const near = Math.hypot(p.x - track.x[q.i], p.z - track.z[q.i]);
    return near < need ? null : { x: p.x, z: p.z, y: track.terrainHeight(p.x, p.z), near: near - q.halfWidth, road: q.y, heading: track.heading[i] };
  }

  private rocks(rng: Rng) {
    const { track, pal } = this, list: THREE.Matrix4[] = [];
    for (let s = 0; s < track.length; s += rng.range(14, 60)) {
      const far = rng.range(16, 62);
      for (let k = rng.int(1, 4); k > 0; k--) {
        const p = this.beside(s + rng.range(-9, 9), far + rng.range(-7, 7), 12);
        if (!p || p.y > -0.4) continue;
        const r = rng.range(0.8, 3.4);
        list.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, SEA_LEVEL - r * 0.2, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.range(0, 3), rng.range(0, 6), 0)), new THREE.Vector3(r, r * rng.range(0.7, 1.5), r)));
      }
    }
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), Math.max(1, list.length)), c = new THREE.Color(pal.rock), t = new THREE.Color();
    if (!list.length) mesh.count = 0;
    list.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, t.copy(c).multiplyScalar(rng.range(0.7, 1.05))); });
    return finish(mesh);
  }

  /** Little stacks of houses on the slope above the road. */
  private village(rng: Rng) {
    const { track, pal, look } = this, spots: { x: number; y: number; z: number; w: number; d: number; h: number; a: number }[] = [], group = new THREE.Group();
    for (let s = track.startS + rng.range(40, 200); s < track.length - 40; s += rng.range(330, 640)) for (let k = rng.int(12, 22); k > 0; k--) {
      const h = rng.range(3.4, 7), w = rng.range(4.2, 7), d = rng.range(4, 6), p = this.beside(s + rng.range(-38, 38), (rng.chance(0.2) ? 1 : -1) * rng.range(12, 46), 13);
      if (!p || p.y < SEA_LEVEL + 1.6 || (p.y + h + 2 - p.road) * 0.62 > p.near - 5) continue;
      if (spots.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 7.4)) continue;
      spots.push({ x: p.x, y: p.y, z: p.z, w, d, h, a: -p.heading + rng.pick([0, 0, 0.12, -0.12]) });
    }
    if (!spots.length) return group;
    const n = spots.length, rough = { roughness: 0.95 }, dug = 6;
    const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial(rough), n);
    const roof = new THREE.InstancedMesh(look.flat ? new THREE.BoxGeometry(1.06, 0.3, 1.06) : new THREE.ConeGeometry(0.78, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ ...rough, flatShading: true }), n);
    // Shutters by day, lamplight by night.
    const panes: THREE.BufferGeometry[] = [];
    for (const x of [-0.27, 0.27]) for (const side of [-1, 1]) { panes.push(new THREE.BoxGeometry(0.16, 1.1, 0.03).translate(x, 0, side * 0.5)); panes.push(new THREE.BoxGeometry(0.03, 1.1, 0.16).translate(side * 0.5, 0, x)); }
    const pane = new THREE.InstancedMesh(mergeGeometries(panes), new THREE.MeshStandardMaterial({ color: pal.dark > 0.3 ? 0xffd08a : look.shutter ?? 0x4d6460, emissive: 0xffa84a, emissiveIntensity: pal.dark * 1.3, roughness: 0.6 }), n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color(), white = new THREE.Color(0xf2f5f7);
    spots.forEach((o, i) => {
      q.setFromAxisAngle(up, o.a);
      wall.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y + (o.h - dug) / 2, o.z), q, new THREE.Vector3(o.w, o.h + dug, o.d)));
      wall.setColorAt(i, c.set(rng.pick(look.walls)));
      roof.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y + o.h, o.z), q, new THREE.Vector3(o.w, look.flat ? 1 : 1.9, o.d)));
      roof.setColorAt(i, c.set(rng.pick(look.roofs)).lerp(white, pal.snowCover * 0.8));
      pane.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y + o.h - 1.3, o.z), q, new THREE.Vector3(o.w, 1, o.d)));
    });
    group.add(finish(wall), finish(roof), finish(pane));
    return group;
  }

  private fleet(rng: Rng) {
    const hull = paint(new THREE.CylinderGeometry(0.75, 0.45, 0.8, 6).scale(2.6, 1, 1), 0xf4f1e8), keel = paint(new THREE.CylinderGeometry(0.77, 0.76, 0.16, 6).scale(2.6, 1, 1).translate(0, 0.36, 0), 0x2f5f86);
    const mast = paint(new THREE.CylinderGeometry(0.05, 0.05, 5.6, 5).translate(0.2, 3, 0), 0x6b5440);
    const sail = (sx: number, w: number, h: number) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([sx, 1.1, 0, sx + w, 1.1, 0.35, sx, 1.1 + h, 0], 3)); g.setIndex([0, 1, 2]); g.computeVertexNormals(); return paint(g, 0xfdfbf4); };
    const boat = mergeGeometries([hull, keel, mast].map((g) => { g.deleteAttribute('uv'); return g; })), cloth = mergeGeometries([sail(0.1, -2, 4.3), sail(0.3, 1.5, 3.7)]);
    const wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true }), canvas = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
    for (let s = rng.range(30, 160); s < this.track.length; s += rng.range(70, 260)) {
      const p = this.beside(s, rng.range(30, 64), 24);
      if (!p || p.y > -4) continue;
      const mesh = new THREE.Group();
      mesh.add(shadowed(new THREE.Mesh(boat, wood)));
      // Some are only fishing, sails down.
      if (rng.chance(0.65)) mesh.add(shadowed(new THREE.Mesh(cloth, canvas)));
      mesh.position.set(p.x, SEA_LEVEL, p.z);
      mesh.rotation.y = rng.range(0, 6.3);
      this.boats.push({ mesh, phase: rng.range(0, 6) });
      this.group.add(mesh);
    }
  }

  private lighthouse(rng: Rng) {
    const { track, pal } = this;
    for (let k = 0; k < 30; k++) {
      const p = this.beside(rng.range(track.startS + 150, track.finishS), rng.range(27, 40), 25);
      if (!p || p.y > -3) continue;
      const g = new THREE.Group(), add = (geo: THREE.BufferGeometry, y: number, color: number, glow = 0) => { const m = shadowed(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true, emissive: 0xffe2a0, emissiveIntensity: glow }))); m.position.y = y; g.add(m); };
      add(new THREE.CylinderGeometry(3.4, 6.5, 6, 8), 0, pal.rock);
      for (let i = 0; i < 4; i++) add(new THREE.CylinderGeometry(1.45 - i * 0.16, 1.61 - i * 0.16, 2.5, 12), 4.2 + i * 2.5, i % 2 ? 0xc23a2c : 0xf4f1e8);
      add(new THREE.CylinderGeometry(1.5, 1.5, 0.2, 12), 13, 0x33383c);
      add(new THREE.CylinderGeometry(0.75, 0.75, 1.2, 8), 13.7, 0xfff0c0, 0.3 + pal.dark * 3);
      add(new THREE.ConeGeometry(1.05, 0.9, 8), 14.7, 0xc23a2c);
      g.position.set(p.x, SEA_LEVEL, p.z);
      this.group.add(g);
      return;
    }
  }
}
