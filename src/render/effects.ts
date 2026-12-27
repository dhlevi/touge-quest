import * as THREE from 'three';
import type { Track } from '../sim/track';
import type { Weather } from '../sim/conditions';

/** Tyre marks: a ring buffer of quads laid on the road. */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;
  private head = 0;
  private last = new Map<string, { x: number; y: number; z: number; nx: number; nz: number; a: number }>();

  constructor(private max = 6000) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(max * 16), 4).setUsage(THREE.DynamicDrawUsage);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) idx.set([0, 2, 1, 2, 3, 1].map((k) => k + i * 4), i * 6);
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Extend one wheel's mark, or lift the pen when alpha is 0. */
  mark(key: string, x: number, y: number, z: number, alpha: number, color: THREE.Color) {
    const prev = this.last.get(key);
    if (alpha <= 0.02) { this.last.delete(key); return; }
    if (!prev) { this.last.set(key, { x, y, z, nx: 0, nz: 0, a: 0 }); return; }
    const dx = x - prev.x, dz = z - prev.z, len = Math.hypot(dx, dz);
    if (len < 0.25) return;
    if (len > 4) { this.last.delete(key); return; }
    const nx = (-dz / len) * 0.1, nz = (dx / len) * 0.1;
    const px = prev.nx || nx, pz = prev.nz || nz, k = this.head * 4;
    this.pos.setXYZ(k, prev.x - px, prev.y, prev.z - pz); this.pos.setXYZ(k + 1, prev.x + px, prev.y, prev.z + pz);
    this.pos.setXYZ(k + 2, x - nx, y, z - nz); this.pos.setXYZ(k + 3, x + nx, y, z + nz);
    for (let i = 0; i < 4; i++) this.col.setXYZW(k + i, color.r, color.g, color.b, i < 2 ? prev.a : alpha);
    this.pos.addUpdateRange(k * 3, 12); this.col.addUpdateRange(k * 4, 16);
    this.pos.needsUpdate = this.col.needsUpdate = true;
    this.head = (this.head + 1) % this.max;
    this.last.set(key, { x, y, z, nx, nz, a: alpha });
  }
}

interface Puff { life: number; max: number; vx: number; vy: number; vz: number; grow: number; gravity: number }

/** Soft sprites: smoke, dust, spray and sparks. */
export class Particles {
  readonly points: THREE.Points;
  private head = 0;
  private p: Puff[];
  private pos: THREE.BufferAttribute; private col: THREE.BufferAttribute; private size: THREE.BufferAttribute;
  private alpha0: Float32Array;

  constructor(private max: number, additive: boolean) {
    this.p = Array.from({ length: max }, () => ({ life: 0, max: 1, vx: 0, vy: 0, vz: 0, grow: 0, gravity: 0 }));
    this.alpha0 = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    const attr = (n: number) => new THREE.BufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', (this.pos = attr(3)));
    g.setAttribute('tint', (this.col = attr(4)));
    g.setAttribute('size', (this.size = attr(1)));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { scale: { value: 800 } },
      vertexShader: `attribute vec4 tint; attribute float size; uniform float scale; varying vec4 vC;
        void main(){ vC=tint; vec4 m=modelViewMatrix*vec4(position,1.); gl_PointSize=size*scale/-m.z; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `varying vec4 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.15,r); if(a*vC.a<.004) discard; gl_FragColor=vec4(vC.rgb,a*vC.a);
        #include <colorspace_fragment>
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  set scale(v: number) { (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = v; }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, o: { life: number; size: number; grow: number; alpha: number; color: THREE.Color; gravity?: number }) {
    const i = this.head;
    this.head = (i + 1) % this.max;
    Object.assign(this.p[i], { life: o.life, max: o.life, vx, vy, vz, grow: o.grow, gravity: o.gravity ?? 0 });
    this.pos.setXYZ(i, x, y, z);
    this.col.setXYZW(i, o.color.r, o.color.g, o.color.b, o.alpha);
    this.size.setX(i, o.size);
    this.alpha0[i] = o.alpha;
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { this.col.setW(i, 0); this.size.setX(i, 0); continue; }
      p.vy -= p.gravity * dt;
      const drag = Math.exp(-dt * (p.gravity ? 0.3 : 1.6));
      p.vx *= drag; p.vz *= drag;
      this.pos.setXYZ(i, this.pos.getX(i) + p.vx * dt, this.pos.getY(i) + p.vy * dt, this.pos.getZ(i) + p.vz * dt);
      this.size.setX(i, this.size.getX(i) + p.grow * dt);
      this.col.setW(i, this.alpha0[i] * (p.life / p.max));
    }
    this.pos.needsUpdate = this.col.needsUpdate = this.size.needsUpdate = true;
  }
}

/** Bits of guardrail and bodywork that bounce about after a crash. */
export class Debris {
  readonly mesh: THREE.InstancedMesh;
  private head = 0;
  private items: { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: THREE.Vector3; hint: number; live: boolean }[] = [];
  private m = new THREE.Matrix4();

  constructor(private track: Track, private max = 160) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.2 }), max);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) {
      this.items.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: new THREE.Vector3(), hint: 0, live: false });
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    }
  }

  spawn(p: THREE.Vector3, v: THREE.Vector3, size: THREE.Vector3, color: THREE.Color, hint: number) {
    const i = this.head, it = this.items[i];
    this.head = (i + 1) % this.max;
    it.p.copy(p); it.v.copy(v); it.s.copy(size); it.hint = hint; it.live = true;
    it.w.set(rand(9), rand(9), rand(9));
    this.mesh.setColorAt(i, color);
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      if (!it.live) continue;
      it.v.y -= 9.81 * dt;
      it.p.addScaledVector(it.v, dt);
      it.hint = this.track.project(it.p.x, it.p.z, it.hint).i;
      const g = this.track.groundHeight(it.p.x, it.p.z, it.hint) + 0.05;
      if (it.p.y < g) {
        it.p.y = g; it.v.y = Math.abs(it.v.y) * 0.35; it.v.x *= 0.7; it.v.z *= 0.7; it.w.multiplyScalar(0.6);
        if (it.v.length() < 0.6) it.live = false;
      }
      const a = it.w.length();
      if (a > 0.01) it.q.premultiply(new THREE.Quaternion().setFromAxisAngle(it.w.clone().divideScalar(a), a * dt));
      this.mesh.setMatrixAt(i, this.m.compose(it.p, it.q, it.s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
const rand = (r: number) => (Math.random() * 2 - 1) * r;

/** Rain or snow in a box that follows the camera's target. */
export class Precipitation {
  readonly object: THREE.LineSegments | THREE.Points | null = null;
  private drops: Float32Array;
  private n = 0;
  constructor(private weather: Weather, dark: number) {
    this.drops = new Float32Array(0);
    if (weather !== 'rain' && weather !== 'snow') return;
    this.n = weather === 'rain' ? 1100 : 1300;
    this.drops = Float32Array.from({ length: this.n * 3 }, () => Math.random());
    const g = new THREE.BufferGeometry(), bright = 1 - dark * 0.45;
    const color = new THREE.Color(0xdbe8f2).multiplyScalar(bright);
    if (weather === 'rain') {
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 6), 3));
      this.object = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false }));
    } else {
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 3), 3));
      this.object = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.2, transparent: true, opacity: 0.85, depthWrite: false }));
    }
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
  }
  update(t: number, at: THREE.Vector3) {
    if (!this.object) return;
    const a = this.object.geometry.getAttribute('position'), W = 70, H = 30, rain = this.weather === 'rain';
    const fall = rain ? 34 : 4.5, wind = rain ? 5 : 2.4;
    const wrap = (v: number, m: number) => ((v % m) + m) % m;
    for (let i = 0; i < this.n; i++) {
      const sway = rain ? 0 : Math.sin(t * 1.3 + i) * 0.8;
      const x = at.x - W / 2 + wrap(this.drops[i * 3] * W + t * wind + sway - at.x, W);
      const y = at.y - 3 + wrap(this.drops[i * 3 + 1] * H - t * fall * (0.8 + 0.4 * this.drops[i * 3 + 2]), H);
      const z = at.z - W / 2 + wrap(this.drops[i * 3 + 2] * W + t * wind * 0.4 - at.z, W);
      if (rain) { a.setXYZ(i * 2, x, y, z); a.setXYZ(i * 2 + 1, x - 0.16, y + 1.1, z - 0.06); } else a.setXYZ(i, x, y, z);
    }
    a.needsUpdate = true;
  }
}
