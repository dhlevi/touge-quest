import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CarModel } from '../src/render/carModel';
import { CARS } from '../src/sim/cars';

const box = (m: THREE.Mesh) => new THREE.Box3().setFromBufferAttribute(m.geometry.getAttribute('position') as THREE.BufferAttribute);

describe.each(CARS)('$name crash damage', (spec) => {
  it('keeps every fitting attached to the crumpled bodywork', () => {
    const car = new CarModel(spec, 0) as unknown as { dent(x: number, y: number, dv: number): void; dentable: THREE.Mesh[]; fittings: { mesh: THREE.Mesh }[] };
    // Distance from each fitting to the closest bit of bodywork.
    const gaps = () => {
      const panel = car.dentable.flatMap((m) => {
        const p = m.geometry.getAttribute('position');
        return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i));
      });
      return car.fittings.map((f) => { const b = box(f.mesh); return Math.min(...panel.map((v) => b.distanceToPoint(v))); });
    };
    // Lights are the fittings furthest forward and back.
    const ends = () => { const x = car.fittings.map((f) => box(f.mesh).getCenter(new THREE.Vector3()).x); return [Math.max(...x), Math.min(...x)]; };
    const before = gaps(), [front, back] = ends();
    const L = spec.length / 2, W = spec.width / 2;
    for (let i = 0; i < 4; i++) for (const [x, y] of [[L, W], [L, -W], [-L, W], [-L, -W]]) car.dent(x, y, 9);
    const [front2, back2] = ends();
    expect(front - front2).toBeGreaterThan(0.15); // pushed in at both ends
    expect(back2 - back).toBeGreaterThan(0.15);
    gaps().forEach((g, i) => expect(g).toBeLessThan(before[i] + 0.12));
  });
});
