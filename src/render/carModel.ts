import * as THREE from 'three';
import type { BodyStyle, CarSpec } from '../sim/cars';
import type { Paint } from '../sim/paint';
import { clamp, clamp01, lerp } from '../sim/math';
import { LAMP_OFFSET, type Vehicle } from '../sim/vehicle';

/** Exaggerate suspension movement so it reads from above. */
const LEAN = 1.8;

interface Shape {
  /** Deck height along the car, rear (0) to nose (1), as fractions of overall height. */
  deck: [number, number][];
  /** Plan-view half width, same axis. */
  plan: [number, number][];
  /** Cabin: base rear/front and roof rear/front, as fractions of length. */
  cabin: [number, number, number, number];
  wing: 'none' | 'lip' | 'gt';
}
const SHAPES: Record<BodyStyle, Shape> = {
  coupe: { deck: [[0, 0.6], [0.06, 0.67], [0.3, 0.69], [0.66, 0.67], [0.95, 0.55], [1, 0.46]], plan: [[0, 0.88], [0.08, 0.98], [0.5, 1], [0.92, 0.95], [1, 0.84]], cabin: [0.13, 0.67, 0.3, 0.53], wing: 'lip' },
  hatch: { deck: [[0, 0.62], [0.05, 0.69], [0.4, 0.7], [0.72, 0.68], [0.95, 0.56], [1, 0.46]], plan: [[0, 0.9], [0.08, 0.98], [0.5, 1], [0.9, 0.95], [1, 0.8]], cabin: [0.03, 0.74, 0.13, 0.56], wing: 'lip' },
  sedan: { deck: [[0, 0.62], [0.05, 0.68], [0.2, 0.69], [0.68, 0.67], [0.95, 0.57], [1, 0.47]], plan: [[0, 0.9], [0.08, 0.98], [0.5, 1], [0.92, 0.96], [1, 0.85]], cabin: [0.17, 0.7, 0.3, 0.55], wing: 'gt' },
  mid: { deck: [[0, 0.64], [0.06, 0.72], [0.34, 0.73], [0.74, 0.62], [0.95, 0.47], [1, 0.38]], plan: [[0, 0.92], [0.1, 1], [0.5, 0.97], [0.88, 0.92], [1, 0.74]], cabin: [0.3, 0.79, 0.4, 0.58], wing: 'lip' },
};
/** Cars whose outline the four body styles can't do. */
const LOOKS: Record<NonNullable<CarSpec['look']>, Partial<Shape>> = {
  // Upright and square, with a proper boot.
  boxy: { deck: [[0, 0.63], [0.03, 0.68], [0.3, 0.69], [0.7, 0.67], [0.97, 0.61], [1, 0.52]], plan: [[0, 0.95], [0.05, 0.99], [0.5, 1], [0.95, 0.98], [1, 0.93]] },
  // Miles of bonnet and a fastback.
  muscle: { deck: [[0, 0.64], [0.05, 0.71], [0.25, 0.72], [0.6, 0.7], [0.97, 0.64], [1, 0.52]], plan: [[0, 0.93], [0.1, 1], [0.35, 1], [0.6, 0.96], [0.96, 0.97], [1, 0.9]], cabin: [0.05, 0.58, 0.27, 0.46] },
  // Wide nose tapering to a narrow tail.
  saucer: { deck: [[0, 0.46], [0.1, 0.58], [0.35, 0.64], [0.66, 0.62], [0.9, 0.5], [1, 0.34]], plan: [[0, 0.68], [0.2, 0.84], [0.6, 1], [0.86, 0.98], [1, 0.72]], cabin: [0.12, 0.7, 0.28, 0.54], wing: 'none' },
  wedge: { deck: [[0, 0.7], [0.06, 0.74], [0.25, 0.74], [0.6, 0.68], [0.92, 0.5], [1, 0.36]], plan: [[0, 0.95], [0.1, 1], [0.45, 0.94], [0.78, 0.98], [1, 0.76]], cabin: [0.1, 0.58, 0.26, 0.45], wing: 'lip' },
};
const curve = (pts: [number, number][], t: number) => {
  for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (t - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
  return pts[pts.length - 1][1];
};

/** A fitting that rides on the bodywork: each vertex follows a few nearby panel vertices. */
interface Fitting {
  mesh: THREE.Mesh;
  rest: Float32Array;
  anchors: { panel: number; vertex: number; weight: number }[][];
}
const ANCHORS = 4;

/** Procedural car. Local axes: +x forward, +y up, +z right; origin on the ground under the middle. */
export class CarModel {
  readonly root = new THREE.Group();
  private chassis = new THREE.Group();
  private wheels: { steer: THREE.Group; roll: THREE.Group }[] = [];
  private brakeLights: THREE.MeshStandardMaterial;
  private headLights: THREE.MeshStandardMaterial[];
  /** Panels that crumple, their undamaged shapes, and the lights, mirrors and wing attached to them. */
  private dentable: THREE.Mesh[] = [];
  private panelRest: Float32Array[] = [];
  private fittings: Fitting[] = [];
  private wing: THREE.Object3D | null = null;
  private wingHealth = 1;
  readonly color: number;

  constructor(readonly spec: CarSpec, private dark: number, paint?: Paint) {
    this.color = paint?.color ?? spec.color;
    const paintMat = new THREE.MeshStandardMaterial({ color: this.color, roughness: 0.32, metalness: 0.25, flatShading: true, side: THREE.DoubleSide });
    const glass = new THREE.MeshStandardMaterial({ color: 0x10161c, roughness: 0.12, metalness: 0.5, flatShading: true, side: THREE.DoubleSide });
    const black = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.7, side: THREE.DoubleSide });
    this.brakeLights = new THREE.MeshStandardMaterial({ color: 0x8a1410, emissive: 0xff2a18, emissiveIntensity: 0.4 });
    this.headLights = [0, 1].map(() => new THREE.MeshStandardMaterial({ color: 0xf5f2e4, emissive: 0xfff0c8, emissiveIntensity: 0.3 + dark * 3 }));
    const shape: Shape = { ...SHAPES[spec.body], ...(spec.look && LOOKS[spec.look]) }, { length: L, width: W, height: H } = spec;

    // Lower body: a subdivided box pushed into shape, with enough vertices left over to dent.
    const body = new THREE.BoxGeometry(L, 1, W, 20, 3, 8);
    const p = body.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const t = p.getX(i) / L + 0.5, up = p.getY(i) + 0.5;
      const top = curve(shape.deck, t) * H, half = (curve(shape.plan, t) * W) / 2;
      const belt = 1 - 0.07 * up * up; // tumblehome
      p.setY(i, lerp(0.17, top, up));
      p.setZ(i, p.getZ(i) * ((half * 2) / W) * belt);
    }
    this.add(body, paintMat, true);

    // Cabin and roof.
    // Scoops and big wings are for rally specials.
    const special = !spec.origin && spec.power === 'ICE';
    if (shape.wing === 'gt' && !special) shape.wing = 'lip';
    const [b0, b1, r0, r1] = shape.cabin.map((v) => (v - 0.5) * L);
    const deckAt = (x: number) => curve(shape.deck, x / L + 0.5) * H - 0.03;
    const w0 = W * 0.44, w1 = W * 0.36;
    this.add(frustum(b0, b1, r0, r1, deckAt(b0), deckAt(b1), H - 0.03, w0, w1), glass, true);
    this.add(new THREE.BoxGeometry(r1 - r0 + 0.06, 0.05, w1 * 2 + 0.04, 6, 1, 4).translate((r0 + r1) / 2, H - 0.02, 0), paintMat, true);
    // Pillars, so the glass reads as windows from above.
    for (const sg of [-1, 1]) for (const [x0, y0, x1] of [[b0, deckAt(b0), r0], [b1, deckAt(b1), r1]]) {
      const from = new THREE.Vector3(x0, y0, sg * w0), to = new THREE.Vector3(x1, H - 0.02, sg * w1);
      const bar = new THREE.BoxGeometry(from.distanceTo(to), 0.07, 0.07);
      bar.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), to.clone().sub(from).normalize()));
      bar.translate((x0 + x1) / 2, (y0 + H) / 2, (sg * (w0 + w1)) / 2);
      this.add(bar, paintMat, true);
    }

    if (paint && paint.livery !== 'none') this.livery(paint, shape);

    // Trim.
    const sill = new THREE.BoxGeometry(L * 0.98, 0.14, W * 0.97, 8, 1, 2).translate(0, 0.2, 0);
    this.add(sill, black, true);
    if (spec.id === 'tanuki') this.add(new THREE.BoxGeometry(L * 0.99, 0.22, W * 1.005, 10, 1, 2).translate(0, 0.36, 0), black, true);
    if (spec.engine === 'mid') for (let k = 0; k < 4; k++) this.add(new THREE.BoxGeometry(0.09, 0.03, W * 0.5).translate(b0 - 0.12 - k * 0.17, deckAt(b0 - 0.12 - k * 0.17) + 0.05, 0), black);
    if (spec.body === 'sedan' && special) this.add(new THREE.BoxGeometry(0.42, 0.07, 0.55).translate(L * 0.31, deckAt(L * 0.31) + 0.05, 0), black);
    for (const sg of [-1, 1]) {
      this.add(new THREE.BoxGeometry(0.16, 0.13, 0.34).translate(L / 2 - 0.09, curve(shape.deck, 0.97) * H - 0.07, sg * W * LAMP_OFFSET), this.headLights[sg < 0 ? 0 : 1]);
      this.add(new THREE.BoxGeometry(0.1, 0.15, 0.42).translate(-L / 2 + 0.03, curve(shape.deck, 0.03) * H - 0.1, sg * W * 0.28), this.brakeLights);
      this.add(new THREE.BoxGeometry(0.16, 0.12, 0.16).translate(b1 - 0.25, deckAt(b1) + 0.1, sg * W * 0.52), paintMat);
    }
    if (shape.wing !== 'none') {
      const g = new THREE.Group(), gt = shape.wing === 'gt';
      const y = spec.body === 'hatch' ? H - 0.06 : curve(shape.deck, 0.05) * H + (gt ? 0.3 : 0.1);
      this.add(new THREE.BoxGeometry(gt ? 0.32 : 0.2, 0.04, W * 0.88, 1, 1, 6).translate(-L / 2 + 0.2, y, 0), gt ? black : paintMat, false, g);
      for (const sg of [-1, 1]) this.add(new THREE.BoxGeometry(0.1, gt ? 0.3 : 0.12, 0.04).translate(-L / 2 + 0.24, y - (gt ? 0.15 : 0.06), sg * W * 0.32), black, false, g);
      this.wing = g;
      this.chassis.add(g);
    }

    // Wheels.
    const R = spec.wheelRadius, tyreMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.9 });
    const rimMat = new THREE.MeshStandardMaterial({ color: spec.id === 'raijin' ? 0xc9a24a : 0xc4c8ca, roughness: 0.35, metalness: 0.6 });
    const a = spec.wheelbase * (1 - spec.weightFront), b = spec.wheelbase * spec.weightFront;
    // Body geometry is centred on the wheelbase; the sim's origin is the centre of mass.
    this.chassis.position.x = (a - b) / 2;
    for (const [x, z] of [[a, -1], [a, 1], [-b, -1], [-b, 1]]) {
      const steer = new THREE.Group(), roll = new THREE.Group();
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.21, 14).rotateX(Math.PI / 2), tyreMat);
      tyre.castShadow = true;
      roll.add(tyre);
      for (let k = 0; k < 3; k++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(R * 1.35, 0.06, 0.225), rimMat);
        spoke.rotation.z = (k * Math.PI) / 3;
        roll.add(spoke);
      }
      steer.add(roll);
      steer.position.set(x, R, (z * spec.track) / 2 + z * 0.03);
      this.root.add(steer);
      this.wheels.push({ steer, roll });
    }
    this.root.add(this.chassis);
    this.attachFittings();
  }

  /** Stripes and panels laid just over the paint, so they crumple with it. */
  private livery({ livery, accent }: Paint, shape: Shape) {
    const { length: L, width: W, height: H } = this.spec, m = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.4, metalness: 0.1, flatShading: true, side: THREE.DoubleSide });
    const [b0, b1, r0, r1] = shape.cabin, deck = (t: number) => curve(shape.deck, t) * H, half = (t: number) => (curve(shape.plan, t) * W * 0.93) / 2;
    /** A sheet over the deck between two points along the car. `lo` and `hi` give its edges at each point, right positive. */
    const sheet = (from: number, to: number, lo: (t: number) => number, hi: (t: number) => number, y: (t: number) => number = (t) => deck(t) + 0.018) => {
      const n = Math.max(2, Math.ceil((to - from) * 22)), g = new THREE.PlaneGeometry(1, 1, n, 2), p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) { const t = lerp(from, to, p.getX(i) + 0.5), k = p.getY(i) + 0.5; p.setXYZ(i, (t - 0.5) * L, y(t), lerp(lo(t), hi(t), k)); }
      g.computeVertexNormals();
      this.add(g, m);
    };
    const roof = () => H + 0.022, inside = 0.006;
    /** The same band over nose, roof and tail. */
    const band = (lo: number, hi: number) => {
      sheet(inside, b0, () => lo, () => hi); sheet(b1, 1 - inside, () => lo, () => hi);
      sheet(r0, r1, () => lo, () => hi, roof);
    };
    switch (livery) {
      case 'twin': band(-0.34, -0.09); band(0.09, 0.34); break;
      case 'offset': band(W * 0.1, W * 0.28); break;
      case 'shoulder': for (const sg of [-1, 1]) sheet(0.02, 0.98, (t) => sg * (half(t) - 0.17), (t) => sg * (half(t) - 0.03), (t) => deck(t) + 0.02); break;
      case 'twotone': sheet(b1, 1 - inside, (t) => -half(t), half); sheet(r0, r1, () => -W * 0.37, () => W * 0.37, roof); break;
      case 'slash':
        for (let k = 0; k < 3; k++) {
          const at = b1 + 0.02 + k * 0.07, end = Math.min(at + 0.2, 0.985), across = (t: number, w: number) => clamp(lerp(-half(t), half(t), (t - at) / 0.2) + w, -half(t), half(t));
          sheet(at, end, (t) => across(t, 0), (t) => across(t, 0.24));
        }
        sheet(r0, r1, () => -W * 0.37, () => -W * 0.2, roof);
        break;
      case 'check': { const n = 5, w = (W * 0.72) / n, l = (r1 - r0) / 4; for (let i = 0; i < 4; i++) for (let j = 0; j < n; j++) if ((i + j) % 2) sheet(r0 + i * l, r0 + (i + 1) * l, () => -W * 0.36 + j * w, () => -W * 0.36 + (j + 1) * w, roof); break; }
      case 'number': {
        const disc = (x: number, y: number, tilt: number) => {
          const map = numberTexture(1 + ([...this.spec.id].reduce((a, c) => a + c.charCodeAt(0), 0) * 7) % 98);
          const mat = new THREE.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.5, roughness: 0.4, side: THREE.DoubleSide });
          this.add(new THREE.PlaneGeometry(0.86, 0.86, 2, 2).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2).rotateZ(tilt).translate(x, y, 0), mat);
        };
        disc(((r0 + r1) / 2 - 0.5) * L, H + 0.028, 0);
        band(-0.05, 0.05);
      }
    }
  }

  /** Anything not added as a panel (`dent`) is a fitting, and will follow the panels around it. */
  private add(g: THREE.BufferGeometry, m: THREE.Material, dent = false, parent: THREE.Object3D = this.chassis) {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    if (dent) this.dentable.push(mesh); else this.fittings.push({ mesh, rest: new Float32Array(0), anchors: [] });
  }

  private attachFittings() {
    const copy = (m: THREE.Mesh) => Float32Array.from(m.geometry.getAttribute('position').array);
    this.panelRest = this.dentable.map(copy);
    for (const f of this.fittings) {
      f.rest = copy(f.mesh);
      for (let i = 0; i < f.rest.length; i += 3) {
        const near: Fitting['anchors'][number] = [];
        this.panelRest.forEach((r, panel) => {
          for (let k = 0; k < r.length; k += 3) {
            const d2 = (r[k] - f.rest[i]) ** 2 + (r[k + 1] - f.rest[i + 1]) ** 2 + (r[k + 2] - f.rest[i + 2]) ** 2;
            const weight = 1 / (d2 + 1e-4);
            if (near.length < ANCHORS || weight > near[near.length - 1].weight) {
              near.push({ panel, vertex: k / 3, weight });
              near.sort((a, b) => b.weight - a.weight);
              near.length = Math.min(near.length, ANCHORS);
            }
          }
        });
        const sum = near.reduce((a, n) => a + n.weight, 0);
        for (const n of near) n.weight /= sum;
        f.anchors.push(near);
      }
    }
  }

  private moveFittings() {
    const panels = this.dentable.map((m) => m.geometry.getAttribute('position').array);
    for (const { mesh, rest, anchors } of this.fittings) {
      const p = mesh.geometry.getAttribute('position');
      anchors.forEach((near, i) => {
        const at = [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]];
        for (const { panel, vertex, weight } of near) for (let c = 0; c < 3; c++) {
          at[c] += (panels[panel][vertex * 3 + c] - this.panelRest[panel][vertex * 3 + c]) * weight;
        }
        p.setXYZ(i, at[0], at[1], at[2]);
      });
      p.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }

  /** Crush the bodywork near a hit. (bx, by) is the contact point in the car's frame: forward, right. */
  dent(bx: number, by: number, dv: number) {
    if (dv < 2) return;
    const depth = Math.min(0.5, dv * 0.028), radius = 0.55 + Math.min(1, dv * 0.055);
    const cx = bx - this.chassis.position.x;
    for (const mesh of this.dentable) {
      const p = mesh.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const f = clamp01(1 - Math.hypot(x - cx, z - by) / radius);
        if (f <= 0) continue;
        const k = f * depth;
        // Position-based jitter keeps shared corners welded together.
        const j = Math.sin(x * 37.1 + y * 17.3 + z * 51.7) * 0.35 + 1;
        const nx = x - Math.sign(cx) * k * j * (Math.abs(cx) / 2), nz = z - Math.sign(by) * k * j * Math.abs(by);
        if (Math.abs(nx) < this.spec.length * 0.28 && Math.abs(x) > this.spec.length * 0.28) continue;
        p.setXYZ(i, nx, y + Math.sin(x * 23 + z * 41) * k * 0.3, nz);
      }
      p.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
    this.moveFittings();
    if (this.wing && bx < 0) {
      this.wingHealth -= dv / 14;
      this.wing.rotation.x = (1 - this.wingHealth) * 0.35;
      if (this.wingHealth <= 0) { this.chassis.remove(this.wing); this.wing = null; }
    }
  }

  update(v: Vehicle, x: number, y: number, z: number, yaw: number) {
    const { root, chassis } = this;
    if (v.tumble) {
      root.quaternion.set(...v.tumble.q);
      root.position.set(0, -0.5, 0).applyQuaternion(root.quaternion).add(new THREE.Vector3(...v.tumble.pos));
      chassis.rotation.set(0, 0, 0);
    } else {
      const g = v.proj.grade, h = v.proj.heading;
      const up = new THREE.Vector3(-g * Math.cos(h), 1, -g * Math.sin(h)).normalize();
      root.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, up).multiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw));
      root.position.set(x, y, z);
      chassis.rotation.set(-v.roll * LEAN, 0, v.pitch * LEAN);
    }
    v.wheels.forEach((w, i) => {
      this.wheels[i].steer.rotation.y = i < 2 ? -v.steerAngle : 0;
      this.wheels[i].roll.rotation.z = -w.spin;
    });
    this.headLights.forEach((m, k) => {
      const out = v.lampOutput(k);
      m.emissiveIntensity = (0.3 + this.dark * 3) * out;
      m.color.setHex(out === 0 ? 0x1b1d1f : 0xf5f2e4);
    });
    this.brakeLights.emissiveIntensity = v.brakeApplied > 0.05 && v.gear > 0 ? 5 : 0.6;
  }

  dispose() {
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); const m = o.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); } });
  }
}

function frustum(b0: number, b1: number, r0: number, r1: number, y0: number, y1: number, top: number, w0: number, w1: number) {
  const g = new THREE.BoxGeometry(1, 1, 1, 6, 2, 4), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = p.getX(i) + 0.5, u = p.getY(i) + 0.5, s = p.getZ(i) * 2;
    p.setXYZ(i, lerp(lerp(b0, b1, t), lerp(r0, r1, t), u), lerp(lerp(y0, y1, t), top, u), s * lerp(w0, w1, u));
  }
  return g;
}

function numberTexture(n: number) {
  const el = document.createElement('canvas');
  el.width = el.height = 128;
  const c = el.getContext('2d')!;
  c.fillStyle = '#f6f5ee'; c.beginPath(); c.arc(64, 64, 62, 0, 7); c.fill();
  c.fillStyle = '#15171a'; c.font = '700 80px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), 64, 69);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
