import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01 } from '../sim/math';
import type { Race } from '../sim/race';
import { Rng } from '../sim/rng';
import { paint } from './world';

interface Person { x: number; y: number; z: number; /** Away from the road. */ ox: number; oz: number; yaw: number; beat: number; size: number; dive: number }

const COATS = [0xd8452e, 0x2f7fc0, 0xe0b020, 0x3c8a5a, 0xe9e4d8, 0x2b3038, 0x8a4fa0, 0xe07aa0];

/** Spectators at the corners. They cheer, wave phones about, and scatter if a car comes at them. */
export class Crowd {
  readonly mesh: THREE.InstancedMesh | null = null;
  private people: Person[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(private race: Race) {
    const { track } = race, rng = new Rng(race.config.seed + ':crowd');
    for (const st of race.stands) for (let k = 0; k < st.people; k++) {
      const s = st.s0 + ((k + rng.range(0.1, 0.9)) / st.people) * (st.s1 - st.s0), i = Math.min(track.n - 1, Math.round(s / 2)), sg = st.side ? 1 : -1;
      const barrier = track.barriers[st.side][i];
      if (barrier === 'none') continue; // nobody is that brave
      const wall = barrier === 'wall', p = track.point(s, (track.halfWidth[i] + (wall ? 1.75 : 1.75 + rng.next() * 0.35)) * sg);
      this.people.push({ x: p.x, z: p.z, y: p.y + (wall ? 1 + 0.35 * Math.sin(i / 9) : -0.05), ox: -Math.sin(p.heading) * sg, oz: Math.cos(p.heading) * sg, yaw: -p.heading + (sg > 0 ? Math.PI / 2 : -Math.PI / 2) + rng.range(-0.4, 0.4), beat: rng.range(0, 6), size: rng.range(0.86, 1.08), dive: 0 });
    }
    if (!this.people.length) return;
    const box = (l: number, h: number, w: number, x: number, y: number, z: number) => new THREE.BoxGeometry(l, h, w).translate(x, y, z).toNonIndexed();
    const g = mergeGeometries([
      paint(box(0.22, 0.75, 0.34, 0, 0.38, 0), 0x3b4149), paint(box(0.27, 0.62, 0.46, 0, 1.05, 0), 0xffffff), paint(new THREE.IcosahedronGeometry(0.16, 0).translate(0, 1.54, 0), 0xe6c3a0),
      // Arms up.
      paint(box(0.1, 0.6, 0.1, 0.1, 1.5, 0.3), 0xffffff), paint(box(0.1, 0.6, 0.1, 0.1, 1.5, -0.3), 0xffffff),
    ]);
    const mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), this.people.length);
    this.people.forEach((_, i) => mesh.setColorAt(i, new THREE.Color(rng.pick(COATS))));
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    this.update(0, 0, () => {});
  }

  dispose() { if (this.mesh) { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); } }

  /** @param flash called when somebody takes a photo */
  update(time: number, dt: number, flash: (x: number, y: number, z: number) => void) {
    if (!this.mesh) return;
    const cars = (this.race.solo ? this.race.entries.slice(0, 1) : this.race.entries).map((e) => e.car);
    this.people.forEach((p, i) => {
      let near = Infinity, danger = false, show = 0;
      for (const c of cars) {
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (d < near) { near = d; show = Math.abs(c.driftAngle); }
        // Anything off the road, or through the barrier, and heading this way.
        const off = c.tumble !== null || Math.abs(c.proj.d) > c.proj.halfWidth + 0.7;
        if (off && d < 9) danger = true;
      }
      p.dive = clamp01(p.dive + dt * (danger ? 6 : -0.5));
      // Louder for a slide than for someone driving past.
      const glee = clamp01(1 - (near - 6) / 26) * (0.35 + Math.min(1, show * 2.2));
      const hop = Math.abs(Math.sin(time * (5 + p.size * 2) + p.beat)) * 0.32 * glee + Math.sin(p.dive * Math.PI) * 0.8;
      const back = p.dive * 3.2;
      this.e.set(0, p.yaw, p.dive * 1.2);
      this.m.compose(new THREE.Vector3(p.x + p.ox * back, p.y + hop, p.z + p.oz * back), this.q.setFromEuler(this.e), new THREE.Vector3(p.size, p.size, p.size));
      this.mesh!.setMatrixAt(i, this.m);
      if (glee > 0.2 && Math.random() < dt * 0.55 * glee) flash(p.x, p.y + 1.5, p.z);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
