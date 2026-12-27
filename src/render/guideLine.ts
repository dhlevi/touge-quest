import * as THREE from 'three';
import { lerp, smoothstep } from '../sim/math';
import type { Race } from '../sim/race';
import { cornerWeight, SpeedGuide, type LineMode } from '../sim/guide';

export type { LineMode };
const ORDER: LineMode[] = ['off', 'shape', 'corners', 'on'];
export const atMost = (want: LineMode, cap: LineMode) => ORDER[Math.min(ORDER.indexOf(want), ORDER.indexOf(cap))];

const SPACING = 1.5;
const MAX = 150;
/** Cross-section: soft glow either side of a solid core. Offsets are fractions of the half width. */
const PROFILE: [number, number][] = [[-1, 0], [-0.34, 1], [0.34, 1], [1, 0]];

// Values above 1 survive tone mapping as a glow.
const PLAIN = new THREE.Color(0xbfd3e6);
const GREEN = new THREE.Color(0x14ff86).multiplyScalar(1.15), AMBER = new THREE.Color(0xffb300), RED = new THREE.Color(0xff1a10).multiplyScalar(1.5);

/** The racing line painted on the road ahead, coloured by whether you are too fast for it. */
export class GuideLine {
  readonly mesh: THREE.Mesh;
  private pos = new THREE.BufferAttribute(new Float32Array(MAX * PROFILE.length * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private col = new THREE.BufferAttribute(new Float32Array(MAX * PROFILE.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private guides: SpeedGuide[];
  private c = new THREE.Color();

  constructor(private race: Race) {
    this.guides = race.entries.map((e) => new SpeedGuide(race.line, e.car));
    const g = new THREE.BufferGeometry(), idx: number[] = [], w = PROFILE.length;
    for (let i = 0; i < MAX - 1; i++) for (let j = 0; j < w - 1; j++) {
      const a = i * w + j, b = a + w;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  /** 0..1: how badly the car is overcommitted to what is coming. Works whether or not the line is shown. */
  danger(focus: number) {
    const { car } = this.race.entries[focus];
    if (car.tumble || car.speed < 8) return 0;
    return Math.max(0, this.guides[focus].excess(car.proj.s + car.speed * 0.3, car.speed) - 0.5) * 2;
  }

  update(dt: number, focus: number, mode: LineMode) {
    const { race, mesh } = this, e = race.entries[focus], { car } = e;
    const guide = this.guides[focus];
    guide.update(dt);
    mesh.visible = mode !== 'off' && !e.out && e.finishTime === null;
    if (!mesh.visible) return;
    const speed = car.speed;
    // Fixed marks on the road, so the line slides under the car instead of shimmering with it.
    const first = Math.ceil((car.proj.s + 1) / SPACING);
    const reach = 32 + speed * 4.5, from = car.proj.s;
    const count = Math.max(0, Math.min(MAX, Math.floor((Math.min(from + reach, race.track.finishS + 6) - first * SPACING) / SPACING) + 1));
    for (let i = 0; i < count; i++) {
      const s = (first + i) * SPACING, x = mode === 'shape' ? 0 : guide.excess(s, speed);
      if (mode === 'shape') this.c.copy(PLAIN); else if (x < 0.5) this.c.copy(GREEN).lerp(AMBER, x * 2); else this.c.copy(AMBER).lerp(RED, x * 2 - 1);
      // Red is also wider and more solid, so the warning does not rest on colour alone.
      const half = lerp(0.3, 0.62, smoothstep(0.35, 1, x));
      // Corners only still shows any warning, however far before the corner the braking has to start.
      const show = mode !== 'on' ? Math.max(cornerWeight(race.track, s), smoothstep(0, 0.4, x)) : 1;
      const alpha = show * lerp(0.72, 0.94, smoothstep(0.2, 0.8, x)) * smoothstep(0.5, 5, s - from) * (1 - smoothstep(reach * 0.72, reach, s - from));
      const mid = race.line.offsetAt(s);
      PROFILE.forEach(([o, a], j) => {
        const p = race.track.point(s, mid + o * half), k = i * PROFILE.length + j;
        this.pos.setXYZ(k, p.x, p.y + 0.04, p.z);
        this.col.setXYZW(k, this.c.r, this.c.g, this.c.b, a * alpha);
      });
    }
    mesh.geometry.setDrawRange(0, Math.max(0, count - 1) * (PROFILE.length - 1) * 6);
    this.pos.needsUpdate = this.col.needsUpdate = true;
  }
}
