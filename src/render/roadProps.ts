import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { carById } from '../sim/cars';
import type { AnimalKind } from '../sim/country';
import type { Body } from '../sim/hazards';
import type { Race } from '../sim/race';
import { CarModel } from './carModel';
import type { Palette } from './palette';
import { paint } from './world';

const COLORS = [0xd8dcd8, 0x8d9aa5, 0x6f8f86, 0xb7a98a, 0x9c5a4a, 0x4e5f78];

/** Leg length, body length, height and width, neck length and lean, colour, and anything on top. */
const BEASTS: Record<AnimalKind, { leg: number; l: number; h: number; w: number; neck: number; lean: number; color: number; head?: number; hump?: boolean; horns?: number; /** Stands on its back legs. */ upright?: boolean; tail?: number; spots?: number }> = {
  deer: { leg: 0.62, l: 1.05, h: 0.42, w: 0.34, neck: 0.5, lean: 0.6, color: 0xa9713f, horns: 0.4 }, sheep: { leg: 0.3, l: 0.95, h: 0.6, w: 0.58, neck: 0.12, lean: 0.8, color: 0xeeeade, head: 0x2a2826 },
  goat: { leg: 0.42, l: 0.85, h: 0.42, w: 0.34, neck: 0.28, lean: 0.6, color: 0xd8cbb4, horns: 0.22 }, boar: { leg: 0.28, l: 1.1, h: 0.56, w: 0.42, neck: 0.05, lean: 1.3, color: 0x4a3c32 },
  moose: { leg: 1.05, l: 1.8, h: 0.78, w: 0.6, neck: 0.5, lean: 0.9, color: 0x4d3828, horns: 0.85 }, cow: { leg: 0.62, l: 1.65, h: 0.72, w: 0.66, neck: 0.25, lean: 0.95, color: 0xe6ddcc, horns: 0.3 },
  capybara: { leg: 0.2, l: 0.85, h: 0.46, w: 0.42, neck: 0.05, lean: 1.2, color: 0x8a5f3a }, guanaco: { leg: 0.75, l: 1.1, h: 0.45, w: 0.38, neck: 0.8, lean: 0.25, color: 0xc48a52, head: 0x6f665c },
  camel: { leg: 1.15, l: 1.7, h: 0.72, w: 0.6, neck: 0.95, lean: 0.7, color: 0xc79a62, hump: true }, antelope: { leg: 0.72, l: 1.15, h: 0.48, w: 0.36, neck: 0.5, lean: 0.55, color: 0xb87a45, horns: 0.55 },
  buffalo: { leg: 0.6, l: 1.75, h: 0.85, w: 0.78, neck: 0.15, lean: 1.2, color: 0x4a474a, horns: 0.55 }, kangaroo: { leg: 0.42, l: 0.42, h: 0.8, w: 0.38, neck: 0.16, lean: 0.3, color: 0xb07a50, upright: true, tail: 0.95 },
  monkey: { leg: 0.24, l: 0.46, h: 0.24, w: 0.22, neck: 0.2, lean: 0.15, color: 0x8a7660, head: 0xc79a80, tail: 0.5 }, giraffe: { leg: 1.75, l: 1.5, h: 0.75, w: 0.6, neck: 1.9, lean: 0.35, color: 0xdcae62, horns: 0.2, spots: 0x9a5f2c },
  reindeer: { leg: 0.7, l: 1.3, h: 0.55, w: 0.45, neck: 0.4, lean: 0.8, color: 0x9a8a78, head: 0x6c5c4e, horns: 0.75 }, bear: { leg: 0.42, l: 1.5, h: 0.8, w: 0.8, neck: 0.1, lean: 1.1, color: 0x5a3f2a, tail: 0.1 },
};

/** Everything on the road that isn't racing. Rebuilt after a rewind. */
export class RoadProps {
  readonly group = new THREE.Group();
  private items: { mesh: THREE.Object3D; site: number; body: number; blink?: THREE.MeshStandardMaterial[] }[] = [];
  private cars: CarModel[] = [];

  constructor(private race: Race, private pal: Palette) {
    race.road.sites.forEach((site, si) => {
      site.bodies.forEach((b, bi) => {
        const made = this.make(b, si * 7 + bi);
        this.items.push({ ...made, site: si, body: bi });
        this.group.add(made.mesh);
      });
    });
    for (const p of race.surface.spills) this.group.add(this.patch(p, p.sand ? { color: 0xe0c48c, roughness: 1, metalness: 0, opacity: 0.9 } : { color: 0x0c0a12, roughness: 0.12, metalness: 0.4, opacity: 0.82 }));
    for (const p of race.surface.holes) {
      this.group.add(this.patch({ s: p.s, d: p.d, ls: p.r * 1.35, ld: p.r * 1.35 }, { color: 0x8d8a82, roughness: 1, metalness: 0, opacity: 0.55 }), this.patch({ s: p.s, d: p.d, ls: p.r, ld: p.r }, { color: 0x08090a, roughness: 1, metalness: 0, opacity: 0.95 }, 0.04));
    }
  }

  dispose() {
    this.cars.forEach((c) => c.dispose());
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }

  update(time: number) {
    for (const { mesh, site: si, body, blink } of this.items) {
      const site = this.race.road.sites[si], b = site.bodies[body];
      mesh.visible = !b.gone;
      const beast = b.kind === 'animal', hop = b.dive > 0 && b.dive < 1 ? (beast ? Math.abs(Math.sin(b.dive * Math.PI * 3)) * (this.race.country.animal === 'kangaroo' ? 1.1 : 0.4) : Math.sin(b.dive * Math.PI) * 0.9) : 0;
      mesh.position.set(b.x, b.y + hop, b.z);
      // Divers end up face down in the ferns, unharmed and furious.
      mesh.rotation.set(0, -b.yaw, 0);
      if (b.dive > 0 && !beast) mesh.rotateX(Math.sign(b.lane) * b.dive * 1.35);
      if (b.loose && (b.kind === 'cone' || b.kind === 'board')) mesh.rotateZ(1.4);
      blink?.forEach((m, k) => { m.emissiveIntensity = (b.kind === 'police' ? site.alert : true) && Math.sin(time * (b.kind === 'police' ? 16 : 7) + k * Math.PI) > 0 ? 6 : 0.1; });
    }
  }

  private solid(parts: [THREE.BufferGeometry, number][], roughness = 0.75) {
    const g = mergeGeometries(parts.map(([p, c]) => paint(p.index ? p.toNonIndexed() : p, c)));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness, flatShading: true }));
    m.castShadow = m.receiveShadow = true;
    return m;
  }
  private lamp(x: number, y: number, z: number, color: number, power: number, size = 0.16) {
    const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: power }), l = new THREE.Mesh(new THREE.BoxGeometry(size * 0.6, size * 0.7, size * 1.6), m);
    l.position.set(x, y, z);
    return { l, m };
  }

  private make(b: Body, n: number): { mesh: THREE.Object3D; blink?: THREE.MeshStandardMaterial[] } {
    const box = (l: number, h: number, w: number, x: number, y: number, z: number) => new THREE.BoxGeometry(l, h, w).translate(x, y, z), dark = this.pal.dark;
    switch (b.kind) {
      case 'kei': case 'saloon': case 'police': {
        const base = carById(b.kind === 'kei' ? 'hotaru' : 'kuma'), car = new CarModel({ ...base, color: b.kind === 'police' ? 0xf4f5f5 : COLORS[n % COLORS.length] }, dark);
        this.cars.push(car);
        if (b.kind !== 'police') return { mesh: car.root };
        const L = base.length, W = base.width;
        car.root.add(this.solid([[box(L * 0.9, 0.34, W + 0.03, 0, 0.42, 0), 0x17191b]]));
        const red = this.lamp(0, base.height + 0.08, -0.32, 0xff2418, 0.1, 0.24), red2 = this.lamp(0, base.height + 0.08, 0.32, 0xff2418, 0.1, 0.24);
        car.root.add(red.l, red2.l);
        return { mesh: car.root, blink: [red.m, red2.m] };
      }
      case 'lorry': {
        const g = new THREE.Group();
        g.add(this.solid([[box(4.3, 2, 2.05, -0.85, 1.75, 0), 0xe5e6e0], [box(4.3, 0.1, 2.1, -0.85, 1.2, 0), 0x2d62a8], [box(1.6, 1.5, 1.95, 2.2, 1.25, 0), COLORS[(n + 2) % COLORS.length]], [box(0.1, 0.65, 1.7, 2.98, 1.6, 0), 0x14181c], [box(6, 0.35, 1.7, 0, 0.55, 0), 0x25282b],
          ...[-2, 1.9].flatMap((x) => [-0.9, 0.9].map((z): [THREE.BufferGeometry, number] => [new THREE.CylinderGeometry(0.42, 0.42, 0.28, 10).rotateX(Math.PI / 2).translate(x, 0.42, z), 0x17181a]))]));
        for (const z of [-0.75, 0.75]) g.add(this.lamp(3.05, 0.8, z, 0xfff0c8, 0.3 + dark * 3).l, this.lamp(-3.05, 0.8, z, 0xff2a18, 0.8).l);
        return { mesh: g };
      }
      case 'cone': return { mesh: this.solid([[new THREE.CylinderGeometry(0.03, 0.17, 0.7, 8).translate(0, 0.37, 0), 0xf05a1e], [new THREE.CylinderGeometry(0.085, 0.12, 0.17, 8).translate(0, 0.42, 0), 0xffffff], [box(0.42, 0.05, 0.42, 0, 0.03, 0), 0xf05a1e]]) };
      case 'board': {
        const g = new THREE.Group(), a = this.lamp(-0.1, 1.42, -0.55, 0xffa21c, 1, 0.26), c = this.lamp(-0.1, 1.42, 0.55, 0xffa21c, 1, 0.26);
        g.add(this.solid([[box(0.08, 0.95, 1.6, 0, 0.8, 0), 0xf5b700], [box(0.1, 0.16, 1.62, -0.01, 0.95, 0), 0x16181a], [box(0.1, 0.16, 1.62, -0.01, 0.62, 0), 0x16181a], [box(0.4, 0.3, 0.1, 0, 0.15, -0.6), 0x444a4e], [box(0.4, 0.3, 0.1, 0, 0.15, 0.6), 0x444a4e]]), a.l, c.l);
        return { mesh: g, blink: [a.m, c.m] };
      }
      case 'digger': {
        const g = new THREE.Group(), a = this.lamp(-0.4, 2.62, 0, 0xffa21c, 1, 0.26);
        g.add(this.solid([[box(3, 0.6, 0.5, 0, 0.35, -0.85), 0x25282b], [box(3, 0.6, 0.5, 0, 0.35, 0.85), 0x25282b], [box(2.3, 0.95, 2, -0.2, 1.15, 0), 0xf0a81e], [box(1.1, 1.05, 0.95, 0, 2.05, -0.45), 0x1a2026], [box(2.1, 0.3, 0.3, 1.5, 2.2, 0.45).rotateZ(0.15), 0xf0a81e], [box(1.5, 0.24, 0.24, 2.4, 1.6, 0.45).rotateZ(-0.12), 0xf0a81e], [box(0.6, 0.5, 0.8, 2.75, 0.5, 0.45), 0x4a4f53]]), a.l);
        return { mesh: g, blink: [a.m] };
      }
      case 'rock': { const r = b.length / 2; return { mesh: this.solid([[new THREE.IcosahedronGeometry(r * 1.12, 0).rotateX(n).scale(1, 0.85, 1).translate(0, r * 0.7, 0), 0x86817a]], 1) }; }
      case 'branch': return { mesh: this.solid([[new THREE.CylinderGeometry(0.09, 0.15, 2.9, 6).rotateX(Math.PI / 2).translate(0, 0.16, 0), 0x5a4636], [new THREE.CylinderGeometry(0.04, 0.07, 1.2, 5).rotateX(1).translate(0.3, 0.3, 0.5), 0x5a4636], ...[[0.35, 0.95], [-0.25, 1.25], [0.3, -0.2]].map(([x, z]): [THREE.BufferGeometry, number] => [new THREE.IcosahedronGeometry(0.42, 0).translate(x, 0.35, z), this.pal.leaves[0]])], 1) };
      case 'animal': {
        const a = BEASTS[this.race.country.animal], top = a.leg + a.h, shade = new THREE.Color(a.color).multiplyScalar(0.82 + ((n * 0.37) % 1) * 0.3).getHex(), face = a.head ?? shade;
        const nx = a.l / 2 + Math.sin(a.lean) * a.neck, ny = top - 0.1 + Math.cos(a.lean) * a.neck, k = a.h * 0.55;
        const parts: [THREE.BufferGeometry, number][] = [
          [box(a.l, a.h, a.w, 0, a.leg + a.h / 2, 0), shade],
          [new THREE.BoxGeometry(k * 0.75, a.neck + 0.25, k * 0.7).rotateZ(-a.lean).translate(a.l / 2 + Math.sin(a.lean) * a.neck * 0.45, top - 0.1 + Math.cos(a.lean) * a.neck * 0.45, 0), shade],
          [box(k * 1.5, k * 0.8, k * 0.75, nx + k * 0.4, ny, 0), face],
          ...(a.upright ? [-0.1] : [-1, 1]).flatMap((x) => [-1, 1].map((z): [THREE.BufferGeometry, number] => [box(0.11, a.leg + 0.1, 0.11, x * a.l * 0.4, a.leg / 2, z * a.w * 0.34), a.head ?? shade])),
        ];
        if (a.upright) for (const z of [-1, 1]) parts.push([box(0.42, 0.09, 0.1, 0.1, 0.05, z * a.w * 0.34), shade], [new THREE.BoxGeometry(0.34, 0.07, 0.07).rotateZ(-0.5).translate(a.l / 2 + 0.12, top - 0.35, z * 0.13), shade], [box(0.07, 0.24, 0.05, nx + 0.1, ny + 0.28, z * 0.08), shade]);
        if (a.tail) parts.push([new THREE.BoxGeometry(a.tail, a.h * 0.16, a.h * 0.16).rotateZ(a.upright ? 0.45 : -0.5).translate(-a.l / 2 - a.tail * 0.42, a.upright ? a.leg - 0.1 : a.leg + a.h * 0.9, 0), shade]);
        if (a.spots) for (let i = 0; i < 9; i++) parts.push([box(0.26, 0.2, a.w + 0.03, a.l * (((i * 0.37) % 1) - 0.5) * 0.8, a.leg + a.h * (0.2 + 0.6 * ((i * 0.61) % 1)), 0), a.spots], [box(0.17, 0.2, k * 0.72, a.l / 2 + Math.sin(a.lean) * a.neck * (i / 10), top + Math.cos(a.lean) * a.neck * (i / 10), 0), i % 2 ? a.spots : shade]);
        if (a.hump) parts.push([new THREE.IcosahedronGeometry(0.42, 1).scale(1.1, 0.9, 0.8).translate(-0.05, top + 0.12, 0), shade]);
        if (a.horns) for (const z of [-1, 1]) parts.push([new THREE.BoxGeometry(0.07, a.horns, 0.07).rotateX(z * 0.6).translate(nx, ny + a.horns * 0.55, z * (0.1 + a.horns * 0.25)), 0xd8cdb8]);
        return { mesh: this.solid(parts, 1) };
      }
      case 'cyclist': return { mesh: this.solid([...[-0.5, 0.5].map((x): [THREE.BufferGeometry, number] => [new THREE.TorusGeometry(0.33, 0.035, 5, 14).translate(x, 0.36, 0), 0x17181a]), [box(0.9, 0.06, 0.05, 0, 0.72, 0), 0x2f9ad0], [box(0.55, 0.3, 0.34, 0.05, 1.18, 0), 0xe6f03a], [box(0.2, 0.5, 0.26, -0.1, 0.85, 0), 0x23303c], [new THREE.IcosahedronGeometry(0.15, 1).translate(0.38, 1.45, 0), 0xf2f2f2]]) };
      case 'hiker': return { mesh: this.solid([[box(0.22, 0.75, 0.32, 0, 0.4, 0), 0x3b4652], [box(0.26, 0.6, 0.42, 0, 1.05, 0), [0xd8452e, 0x2f7fc0, 0xe0b020][n % 3]], [box(0.24, 0.5, 0.36, -0.24, 1.1, 0), 0x4b5a3a], [new THREE.IcosahedronGeometry(0.15, 1).translate(0, 1.52, 0), 0xe8c39e], [new THREE.CylinderGeometry(0.22, 0.22, 0.05, 10).translate(0, 1.63, 0), 0xc9b27a]]) };
    }
  }

  /** A ragged ellipse lying on the road. */
  private patch(p: { s: number; d: number; ls: number; ld: number }, look: { color: number; roughness: number; metalness: number; opacity: number }, lift = 0.03) {
    const { track } = this.race, pos: number[] = [], idx: number[] = [], N = 28;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, k = i === N ? 0 : 0.88 + 0.08 * Math.sin(a * 3) + 0.05 * Math.sin(a * 5 + 1), q = i === N ? track.point(p.s, p.d) : track.point(p.s + Math.cos(a) * p.ls * k, p.d + Math.sin(a) * p.ld * k);
      pos.push(q.x, q.y + lift, q.z);
      if (i < N) idx.push(N, i, (i + 1) % N);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ ...look, transparent: true, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.renderOrder = lift > 0.03 ? 2 : 1;
    m.receiveShadow = true;
    return m;
  }
}
