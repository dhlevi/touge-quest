import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { carById } from '../sim/cars';
import type { Body } from '../sim/hazards';
import type { Race } from '../sim/race';
import { CarModel } from './carModel';
import type { Palette } from './palette';
import { paint } from './world';

const COLORS = [0xd8dcd8, 0x8d9aa5, 0x6f8f86, 0xb7a98a, 0x9c5a4a, 0x4e5f78];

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
    for (const p of race.surface.spills) this.group.add(this.spill(p));
  }

  dispose() {
    this.cars.forEach((c) => c.dispose());
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }

  update(time: number) {
    for (const { mesh, site: si, body, blink } of this.items) {
      const site = this.race.road.sites[si], b = site.bodies[body];
      mesh.visible = !b.gone;
      const hop = b.dive > 0 && b.dive < 1 ? Math.sin(b.dive * Math.PI) * 0.9 : 0;
      mesh.position.set(b.x, b.y + hop, b.z);
      // Divers end up face down in the ferns, unharmed and furious.
      mesh.rotation.set(0, -b.yaw, 0);
      if (b.dive > 0) mesh.rotateX(Math.sign(b.lane) * b.dive * 1.35);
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
      case 'cyclist': return { mesh: this.solid([...[-0.5, 0.5].map((x): [THREE.BufferGeometry, number] => [new THREE.TorusGeometry(0.33, 0.035, 5, 14).translate(x, 0.36, 0), 0x17181a]), [box(0.9, 0.06, 0.05, 0, 0.72, 0), 0x2f9ad0], [box(0.55, 0.3, 0.34, 0.05, 1.18, 0), 0xe6f03a], [box(0.2, 0.5, 0.26, -0.1, 0.85, 0), 0x23303c], [new THREE.IcosahedronGeometry(0.15, 1).translate(0.38, 1.45, 0), 0xf2f2f2]]) };
      case 'hiker': return { mesh: this.solid([[box(0.22, 0.75, 0.32, 0, 0.4, 0), 0x3b4652], [box(0.26, 0.6, 0.42, 0, 1.05, 0), [0xd8452e, 0x2f7fc0, 0xe0b020][n % 3]], [box(0.24, 0.5, 0.36, -0.24, 1.1, 0), 0x4b5a3a], [new THREE.IcosahedronGeometry(0.15, 1).translate(0, 1.52, 0), 0xe8c39e], [new THREE.CylinderGeometry(0.22, 0.22, 0.05, 10).translate(0, 1.63, 0), 0xc9b27a]]) };
    }
  }

  private spill(p: { s: number; d: number; ls: number; ld: number }) {
    const { track } = this.race, pos: number[] = [], idx: number[] = [], N = 28;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, k = i === N ? 0 : 0.88 + 0.08 * Math.sin(a * 3) + 0.05 * Math.sin(a * 5 + 1), q = i === N ? track.point(p.s, p.d) : track.point(p.s + Math.cos(a) * p.ls * k, p.d + Math.sin(a) * p.ld * k);
      pos.push(q.x, q.y + 0.03, q.z);
      if (i < N) idx.push(N, i, (i + 1) % N);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x0c0a12, roughness: 0.12, metalness: 0.4, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.renderOrder = 1;
    return m;
  }
}
