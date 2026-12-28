import * as THREE from 'three';
import { clamp, clamp01, lerp, smoothstep, wrapAngle } from '../sim/math';
import type { Entry, Race } from '../sim/race';
import { LAMP_OFFSET, type Vehicle } from '../sim/vehicle';
import { CarModel } from './carModel';
import { Crowd } from './crowd';
import { Debris, Particles, Precipitation, SkidMarks } from './effects';
import { GuideLine, type LineMode } from './guideLine';
import { paletteFor, type Palette } from './palette';
import { RoadProps } from './roadProps';
import { SpeedBlur } from './speedBlur';
import { SNOW_LIFT, World } from './world';

export type CameraMode = 'follow' | 'near' | 'low' | 'far' | 'fixed' | 'overhead' | 'trackside' | 'circle' | 'free';
/** Angles for driving: how far from straight down, in radians, how far away in metres, and whether the view turns with the road. */
const ANGLES: Partial<Record<CameraMode, { tilt: number; dist: number; turns: boolean }>> = {
  follow: { tilt: 0.52, dist: 52, turns: true }, near: { tilt: 0.78, dist: 36, turns: true }, low: { tilt: 1.08, dist: 23, turns: true }, far: { tilt: 0.46, dist: 76, turns: true },
  fixed: { tilt: 0.52, dist: 52, turns: false }, overhead: { tilt: 0.02, dist: 52, turns: true },
};
export const CAMERA_NAME: Record<CameraMode, string> = { follow: 'High chase', near: 'Close chase', low: 'Low chase', far: 'Far away', fixed: 'Fixed direction', overhead: 'Straight down', trackside: 'Trackside', circle: 'Circling', free: 'Free' };
/** The player's own adjustment on top of an angle. */
export const ZOOM = [0.5, 1.7] as const, TILT = [-0.5, 0.6] as const;
/** How strongly speed is sold: 1 full, 0 off. */
export const SPEED_FX = { full: 1, subtle: 0.45, off: 0 } as const;
export const CAMERA_MODES: CameraMode[] = ['follow', 'near', 'low', 'far', 'fixed', 'overhead'];
/** More to choose from when nobody has to steer. */
export const REPLAY_CAMERAS: CameraMode[] = ['trackside', 'circle', ...CAMERA_MODES, 'free'];

const BASE_FOV = 34;
const HEADLIGHT = 560;
const HEADLIGHT_DECAY = 1.15;

interface Pose { x: number; y: number; z: number; yaw: number }

/** Draws a Race. Reads the sim, never writes to it. */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 1, 700);
  mode: CameraMode = 'follow';
  /** Distance multiplier and extra tilt chosen by the player. */
  readonly tune = { zoom: 1, tilt: 0 };
  private flying: { x: number; y: number; z: number; yaw: number; pitch: number; fov: number } | null = null;
  private stand: { s: number; at: THREE.Vector3 } | null = null;
  /** Slow orbit round the first car, for the garage. */
  orbit = false;
  /** How much of the racing line to draw ahead of the followed car. */
  line: LineMode = 'off';
  /** The race is being held still, so nothing should streak. */
  held = false;
  /** 0..1, see SPEED_FX. */
  speedFx = 1;
  /** Pixels of the left edge covered by UI, so the subject sits in the clear part. */
  inset = 0;

  private race: Race | null = null;
  private world: World | null = null;
  private pal!: Palette;
  private models: CarModel[] = [];
  /** The car being followed. On a rally stage it is the only one there. */
  private shown = 0;
  private prev: Pose[] = [];
  private skids!: SkidMarks;
  private smoke!: Particles;
  private sparks!: Particles;
  private debris!: Debris;
  private guide!: GuideLine;
  private props!: RoadProps;
  private crowd!: Crowd;
  private weather!: Precipitation;
  private sun = new THREE.DirectionalLight();
  private hemi = new THREE.HemisphereLight();
  private heads: { spot: THREE.SpotLight; car: number; lamp: 0 | 1 }[] = [];
  /** Lamp output last step, to catch the moment one breaks. */
  private lampSeen: number[][] = [];
  private lampLights: THREE.PointLight[] = [];
  private target = new THREE.Vector3();
  private camYaw = 0;
  private zoom = 1;
  private shake = 0;
  private time = 0;
  private post = new SpeedBlur();
  /** Smoothed longitudinal acceleration and overcommitment, for camera feel. */
  private surge = 0;
  private danger = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    const r = this.renderer.getPixelRatio();
    this.post.resize(Math.round(innerWidth * r), Math.round(innerHeight * r));
    this.sizeSprites();
  }

  private sizeSprites() {
    const k = (innerHeight * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    if (this.smoke) { this.smoke.scale = k; this.sparks.scale = k; }
  }

  load(race: Race) {
    this.world?.dispose();
    this.models.forEach((m) => m.dispose());
    this.props?.dispose();
    this.crowd?.dispose();
    for (const o of [this.skids?.mesh, this.smoke?.points, this.sparks?.points, this.debris?.mesh, this.guide?.mesh, this.weather?.object]) {
      if (o) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    }
    this.scene.clear();
    this.race = race;
    const pal = (this.pal = paletteFor(race.config.conditions, race.config.coast));
    this.scene.background = new THREE.Color(pal.sky);
    this.scene.fog = new THREE.Fog(pal.sky, pal.fogNear, pal.fogFar);
    const { u } = this.post, { fog } = race;
    if (fog) { u.fog.value.set(fog.bottom, fog.top, fog.edge, fog.deep); u.fogColor.value.set(pal.mist); } else u.fog.value.set(0, 0, 1, 0);
    this.world = new World(race.track, race.surface, pal);
    this.models = race.entries.map((e) => this.model(e));
    this.props = new RoadProps(race, pal);
    this.crowd = new Crowd(race);
    if (this.crowd.mesh) this.scene.add(this.crowd.mesh);
    this.skids = new SkidMarks();
    this.smoke = new Particles(1800, false);
    this.sparks = new Particles(400, true);
    this.debris = new Debris(race.track);
    this.guide = new GuideLine(race);
    this.weather = new Precipitation(race.config.conditions.weather, pal.dark);
    this.scene.add(this.world.group, ...this.models.map((m) => m.root), this.skids.mesh, this.smoke.points, this.sparks.points, this.debris.mesh, this.guide.mesh, this.props.group);
    if (this.weather.object) this.scene.add(this.weather.object);

    this.hemi = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiPower);
    this.sun = new THREE.DirectionalLight(pal.sun, pal.sunPower);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const s = this.sun.shadow.camera;
    s.left = s.bottom = -48; s.right = s.top = 48; s.near = 1; s.far = 220;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.heads = [];
    this.lampLights = [];
    if (pal.dark > 0) {
      // Real beams for the followed car and whoever is nearest; more would be slow and mostly off screen.
      race.entries.slice(0, 2).forEach((_, car) => {
        for (const lamp of [0, 1] as const) {
          const spot = new THREE.SpotLight(0xffefcf, 0, 95, 0.34, 0.6, HEADLIGHT_DECAY);
          spot.castShadow = car === 0;
          spot.shadow.mapSize.set(1024, 1024);
          spot.shadow.camera.near = 1.5; spot.shadow.bias = -0.0015; spot.shadow.normalBias = 0.05;
          this.heads.push({ spot, car, lamp });
          this.scene.add(spot, spot.target);
        }
      });
      for (let i = 0; i < 3; i++) {
        const l = new THREE.PointLight(0xff9d3c, 0, 34, 1.7);
        this.lampLights.push(l);
        this.scene.add(l);
      }
    }
    this.prev = race.entries.map((e) => pose(e.car));
    this.lampSeen = race.entries.map((e) => [e.car.lampOutput(0), e.car.lampOutput(1)]);
    const f = race.entries[0].car;
    this.target.set(f.x, f.y, f.z);
    this.camYaw = f.yaw;
    this.flying = this.stand = null;
    this.zoom = 1;
    this.surge = this.danger = 0;
    this.resize();
  }

  /** Cars turn up wearing whatever happened to them last time. */
  private model({ car: { damage: d, spec }, paint }: Entry): CarModel {
    const m = new CarModel(spec, this.pal.dark, paint), L = spec.length / 2, W = spec.width / 2;
    for (const [amt, x, y] of [[d.front, L, W * 0.7], [d.front, L, -W * 0.7], [d.rear, -L, W * 0.7], [d.rear, -L, -W * 0.7], [d.left, L * 0.4, -W], [d.right, L * 0.4, W]] as const) if (amt > 0.04) m.dent(x, y, 2 + amt * 13);
    return m;
  }

  /** The race has been put back in time: rebuild whatever may have changed. */
  rewound() {
    const race = this.race!;
    this.models.forEach((m) => { this.scene.remove(m.root); m.dispose(); });
    this.models = race.entries.map((e) => this.model(e));
    this.scene.remove(this.props.group);
    this.props.dispose();
    this.props = new RoadProps(race, this.pal);
    this.scene.add(...this.models.map((m) => m.root), this.props.group);
    this.world!.mendRails();
    this.lampSeen = race.entries.map((e) => [e.car.lampOutput(0), e.car.lampOutput(1)]);
    this.beforeStep();
    this.shake = this.danger = this.surge = 0;
    // Look the right way at once: there is only a moment to work out where you are.
    const { car } = race.entries[this.shown];
    this.camYaw = race.track.point(car.proj.s + 6 + car.speed * 0.7).heading;
    this.target.set(car.x, car.y, car.z);
  }

  /** Call before each sim step so rendering can interpolate between the two most recent states. */
  beforeStep() { this.race?.entries.forEach((e, i) => { this.prev[i] = pose(e.car); }); }

  /** Call after each sim step: turns what happened into marks, smoke and noise. */
  afterStep(dt: number) {
    const race = this.race!;
    const weather = race.config.conditions.weather;
    const light = 1 - this.pal.dark * 0.72;
    const loose = weather === 'snow', { surface } = race;
    const spray = new THREE.Color(0xdbe9f2).multiplyScalar(light);
    const puff = new THREE.Color(loose ? 0xf4f8fb : weather === 'rain' ? 0xb9c6d0 : 0xd9d7d2).multiplyScalar(light);
    const dust = new THREE.Color(loose ? 0xf4f8fb : 0x9c8a6a).multiplyScalar(light);
    const rubber = loose ? new THREE.Color(0x77838c) : new THREE.Color(0x0b0b0c);
    const earth = new THREE.Color(this.pal.loose).lerp(new THREE.Color(0xffffff), 0.45).multiplyScalar(light), scuff = new THREE.Color(this.pal.loose).multiplyScalar(0.5);
    race.entries.forEach((e, ei) => {
      if (race.solo && ei !== this.shown) return;
      const dirt = loose ? 0 : surface.loose(e.car.proj.s), dusty = dirt > 0.5 && weather !== 'rain';
      const v = e.car, cos = Math.cos(v.yaw), sin = Math.sin(v.yaw);
      v.wheels.forEach((w, k) => {
        const x = v.x + cos * w.px - sin * w.py, z = v.z + sin * w.px + cos * w.py;
        const sliding = v.tumble || w.load < 200 ? 0 : clamp01((w.slip - 1) * 0.8) * clamp01(w.slipSpeed / 4);
        const a = loose ? (v.speed > 1 && !v.tumble ? 0.22 + sliding * 0.4 : 0) : dirt > 0.5 ? (v.speed > 2 ? 0.1 : 0) + sliding * 0.4 : sliding * (weather === 'dry' ? 0.62 : 0.22);
        const d = v.proj.d + w.py;
        this.skids.mark(`${ei}${k}`, x, v.y + 0.03 + (loose ? surface.snowLie(v.proj.s, v.proj.d + w.py, v.proj.halfWidth) * SNOW_LIFT : 0) + (v.proj.grade * (cos * Math.cos(v.proj.heading) + sin * Math.sin(v.proj.heading))) * w.px, z, a, dirt > 0.5 ? scuff : rubber);
        const off = Math.abs(d) > v.proj.halfWidth;
        const amount = off ? clamp01(v.speed / 12) * 0.5 : dusty ? clamp01((v.speed - 4) / 24) * (k < 2 ? 0.16 : 0.4) + sliding * 0.45 : weather === 'rain' ? sliding * 0.4 + clamp01((v.speed - 8) / 25) * 0.3 : loose ? sliding * 0.6 + clamp01(v.speed / 25) * 0.15 : sliding * clamp01((w.temp - 25) / 40);
        if (!v.tumble && Math.random() < amount * dt * 60) {
          this.smoke.emit(x, v.y + 0.2, z, v.vx * 0.25 + rnd(1), 0.6 + Math.random(), v.vz * 0.25 + rnd(1), {
            life: 0.6 + Math.random() * (weather === 'dry' && !off ? 1.1 : 0.4) + (dusty ? 0.5 : 0), size: 0.7, grow: dusty ? 3.4 : 2.6, alpha: off ? 0.3 : dusty ? 0.34 : weather === 'rain' ? 0.16 : 0.26, color: dirt > 0.5 ? earth : off ? dust : puff,
          });
        }
      });
      if (!v.tumble) v.wheels.forEach((w, k) => {
        const x = v.x + cos * w.px - sin * w.py, z = v.z + sin * w.px + cos * w.py, side = Math.sign(w.py);
        // Sheets of water off the tyres in a puddle, or a bow wave of snow in a drift.
        const deep = Math.max(w.water > 0.12 ? w.water : 0, smoothstep(0.055, 0.19, w.snow)) * smoothstep(4, 20, v.speed);
        for (let n = deep * dt * 260 * (k < 2 ? 1 : 0.5) + Math.random(); n >= 1; n--) {
          const out = side * (2 + Math.random() * 5) * (0.5 + deep), up = (1.2 + Math.random() * 3.2) * (0.5 + deep);
          this.smoke.emit(x, v.y + 0.15, z, v.vx * 0.45 - sin * out + rnd(0.8), up, v.vz * 0.45 + cos * out + rnd(0.8), {
            life: 0.35 + Math.random() * 0.5, size: 0.35, grow: 2.8, alpha: 0.2 + 0.32 * deep, color: loose ? puff : spray, gravity: 6,
          });
        }
        // Brakes on the way out smoke.
        if (w.brakeTemp > 480 && Math.random() < dt * 16 * smoothstep(480, 700, w.brakeTemp)) {
          this.smoke.emit(x, v.y + 0.4, z, v.vx * 0.3 + rnd(0.6), 0.9, v.vz * 0.3 + rnd(0.6), { life: 1.1, size: 0.4, grow: 1.8, alpha: 0.24, color: puff });
        }
      });
      if (v.boosting && Math.random() < dt * 90) {
        const back = v.spec.length / 2 + 0.2;
        this.sparks.emit(v.x - cos * back, v.y + 0.35, v.z - sin * back, v.vx * 0.6 - cos * 4 + rnd(0.5), rnd(0.4), v.vz * 0.6 - sin * 4 + rnd(0.5), { life: 0.18, size: 0.55, grow: -1.5, alpha: 0.9, color: new THREE.Color(0x58a6ff) });
      }
      // A holed radiator steams.
      if (v.damage.front > 0.4 && Math.random() < dt * 14 * v.damage.front) {
        this.smoke.emit(v.x + cos * 1.6, v.y + 0.8, v.z + sin * 1.6, v.vx * 0.4 + rnd(0.5), 1.8, v.vz * 0.4 + rnd(0.5), { life: 1.4, size: 0.6, grow: 2, alpha: 0.3, color: puff });
      }
      for (const hit of v.impacts) this.impact(e.car, this.models[ei], hit, light);
      for (const k of [0, 1]) {
        const out = v.lampOutput(k);
        if (out < this.lampSeen[ei][k]) this.shatter(v, k, out === 0);
        this.lampSeen[ei][k] = out;
      }
    });
  }

  /** A lamp lets go: a spray of glass where it was. */
  private shatter(v: Vehicle, k: number, dead: boolean) {
    const fwd = v.spec.length / 2, side = v.spec.width * LAMP_OFFSET * (k ? 1 : -1), cos = Math.cos(v.yaw), sin = Math.sin(v.yaw);
    const x = v.x + cos * fwd - sin * side, z = v.z + sin * fwd + cos * side, glass = new THREE.Color(0xdff1ff);
    for (let i = 0; i < (dead ? 30 : 12); i++) this.sparks.emit(x, v.y + 0.65, z, v.vx * 0.5 + rnd(3.5), 1 + Math.random() * 3.5, v.vz * 0.5 + rnd(3.5), { life: 0.4 + Math.random() * 0.6, size: 0.14, grow: 0, alpha: 0.9, color: glass, gravity: 9.8 });
  }

  private impact(v: Vehicle, model: CarModel, hit: Vehicle['impacts'][number], light: number) {
    const spark = new THREE.Color(0xffb347), body = new THREE.Color(model.color), steel = new THREE.Color(0xc9cecd);
    if (hit.kind === 'hole') {
      this.shake = Math.min(1.6, this.shake + hit.speed * 0.22);
      return;
    }
    if (v.tumble?.sunk) {
      const foam = new THREE.Color(0xf2f8fa).multiplyScalar(light);
      for (let i = 0; i < Math.min(60, 12 + hit.speed * 5); i++) this.smoke.emit(hit.x + rnd(1.6), hit.y + 0.2, hit.z + rnd(1.6), rnd(4), 3 + Math.random() * 8, rnd(4), { life: 0.7 + Math.random() * 0.8, size: 0.5, grow: 1.6, alpha: 0.75, color: foam, gravity: 12 });
      return;
    }
    model.dent(hit.bx, hit.by, hit.speed * (hit.kind === 'ground' ? 0.8 : 0.9));
    this.shake = Math.min(1.6, this.shake + hit.speed * 0.045);
    const n = Math.min(26, Math.round(hit.speed * (hit.kind === 'ground' ? 0.7 : 2.2)));
    for (let i = 0; i < n; i++) this.sparks.emit(hit.x, hit.y, hit.z, v.vx * 0.5 + rnd(5), 1 + Math.random() * 5, v.vz * 0.5 + rnd(5), { life: 0.25 + Math.random() * 0.5, size: 0.2, grow: -0.15, alpha: 1, color: spark, gravity: 9.8 });
    if (hit.kind === 'ground' && hit.speed > 2) {
      const dust = new THREE.Color(this.pal.snowCover > 0.9 ? 0xf2f6f9 : 0x9b8a6c).multiplyScalar(light);
      for (let i = 0; i < 5; i++) this.smoke.emit(hit.x + rnd(0.6), hit.y, hit.z + rnd(0.6), rnd(2), 1.4, rnd(2), { life: 1.2, size: 1.2, grow: 3, alpha: 0.35, color: dust });
    }
    if (hit.speed > 4.5) for (let i = 0; i < Math.min(9, hit.speed * 0.6); i++) {
      this.debris.spawn(new THREE.Vector3(hit.x, hit.y + 0.2, hit.z), new THREE.Vector3(v.vx * 0.6 + rnd(4), 2 + Math.random() * 4, v.vz * 0.6 + rnd(4)),
        new THREE.Vector3(0.15 + Math.random() * 0.4, 0.04, 0.1 + Math.random() * 0.3), Math.random() < 0.7 ? body : new THREE.Color(0x1a1c1e), v.proj.i);
    }
    if (hit.kind === 'break') for (const p of this.world!.breakRail(hit.x, hit.z)) {
      this.debris.spawn(p, new THREE.Vector3(v.vx * 0.7 + rnd(4), 2 + Math.random() * 5, v.vz * 0.7 + rnd(4)), new THREE.Vector3(1.8, 0.3, 0.06), steel, v.proj.i);
    }
  }

  /** @param alpha fraction of a sim step to interpolate; @param focus index of the car to follow */
  render(dt: number, alpha: number, focus: number, real = dt) {
    const race = this.race;
    if (!race || !this.world) return;
    this.time += dt;
    this.shown = focus;
    const poses = race.entries.map((e, i) => {
      this.models[i].root.visible = !race.solo || i === focus;
      const a = this.prev[i], b = pose(e.car);
      const p = { x: lerp(a.x, b.x, alpha), y: lerp(a.y, b.y, alpha), z: lerp(a.z, b.z, alpha), yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * alpha };
      this.models[i].update(e.car, p.x, p.y, p.z, p.yaw);
      return p;
    });
    this.smoke.update(dt); this.sparks.update(dt); this.debris.update(dt);
    const car = race.entries[focus].car, p = poses[focus];
    if (this.mode === 'free' && !this.orbit) this.fly();
    else if ((this.mode === 'trackside' || this.mode === 'circle') && !this.orbit) this.film(real, car, p);
    else this.moveCamera(dt, car, p, focus);
    this.guide.update(dt, focus, this.orbit ? 'off' : this.line);
    this.weather.update(this.time, this.target);
    this.world.update(this.time);
    this.props.update(this.time);
    this.crowd.update(this.time, dt, (x, y, z) => this.sparks.emit(x, y, z, 0, 0, 0, { life: 0.09, size: 1.1, grow: 4, alpha: 0.95, color: new THREE.Color(0xffffff) }));

    const nearest = this.nearest(race, focus);
    for (const { spot, car: which, lamp } of this.heads) {
      const i = nearest[which];
      if (i === undefined) { spot.intensity = 0; continue; }
      const v = race.entries[i].car, m = this.models[i].root;
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(m.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(m.quaternion);
      const right = new THREE.Vector3(0, 0, lamp ? 1 : -1).applyQuaternion(m.quaternion);
      const out = v.lampOutput(lamp), cracked = out > 0 && out < 1;
      // Beams splay slightly so each lights its own side of the road. A cracked lamp is knocked wide and low.
      spot.position.copy(m.position).addScaledVector(fwd, v.spec.length / 2 + 0.1).addScaledVector(up, 0.75).addScaledVector(right, v.spec.width * LAMP_OFFSET);
      spot.target.position.copy(m.position).addScaledVector(fwd, 24).addScaledVector(up, cracked ? -2 : -0.7).addScaledVector(right, cracked ? 7 : 3.4);
      const flicker = v.tumble?.atRest || cracked ? (Math.sin(this.time * 23) + Math.sin(this.time * 7.3) > -1.1 ? 1 : 0.25) : 1;
      spot.intensity = HEADLIGHT * this.pal.dark * out * flicker;
    }
    if (this.lampLights.length) {
      const near = [...this.world.lamps].sort((a, b) => a.distanceToSquared(this.target) - b.distanceToSquared(this.target));
      this.lampLights.forEach((l, i) => {
        if (!near[i]) return;
        l.position.copy(near[i]);
        // Fade with distance so lights swap between posts unseen.
        l.intensity = 330 * this.pal.dark * (1 - smoothstep(60, 95, near[i].distanceTo(this.target)));
      });
    }
    const d = this.pal.sunDir;
    // Snap the shadow camera so edges don't crawl.
    const sx = Math.round(this.target.x / 2) * 2, sy = Math.round(this.target.y / 2) * 2, sz = Math.round(this.target.z / 2) * 2;
    this.sun.target.position.set(sx, sy, sz);
    this.sun.position.set(sx + d[0] * 100, sy + d[1] * 100, sz + d[2] * 100);
    const { u } = this.post, lamps = (car.lampOutput(0) + car.lampOutput(1)) / 2;
    u.eye.value.set(p.x, p.y + 1, p.z);
    u.time.value = this.time;
    u.beam.value.set(Math.cos(p.yaw), 0, Math.sin(p.yaw)).multiplyScalar(0.001 + 0.16 * this.pal.dark * lamps);
    this.exposure(race, focus);
    this.post.render(this.renderer, this.scene, this.camera);
  }

  /** Entry indexes by distance from the followed car, which comes first. */
  private nearest(race: Race, focus: number): number[] {
    if (race.solo) return [focus];
    const f = race.entries[focus].car, d = race.entries.map((e, i) => (i === focus ? -1 : (e.car.x - f.x) ** 2 + (e.car.z - f.z) ** 2));
    return d.map((_, i) => i).sort((a, b) => d[a] - d[b]);
  }

  /** Tell the blur pass how far everything travels while the shutter is open. */
  private exposure(race: Race, focus: number) {
    const { u } = this.post, car = race.entries[focus].car;
    const k = this.orbit || this.held || this.mode === 'free' ? 0 : this.speedFx * smoothstep(9, 30, car.speed);
    // Longer than a real shutter: from this height an honest one would barely show.
    const shutter = 0.036 * k * (car.tumble ? 0.5 : 1);
    u.move.value.set(car.vx, 0, car.vz).multiplyScalar(shutter);
    u.vignette.value = this.orbit || !ANGLES[this.mode] ? 0 : this.speedFx * (0.3 * k + 0.32 * this.danger);
    const nearest = this.nearest(race, focus);
    u.carHalf.value.forEach((half, slot) => {
      const i = nearest[slot], e = race.entries[i];
      if (!e) { half.set(0, 0, 0); return; }
      const { length, width, height } = e.car.spec, root = this.models[i].root;
      root.updateMatrixWorld();
      half.set(length / 2 + 0.35, height + 0.2, width / 2 + 0.2);
      u.carInv.value[slot].copy(root.matrixWorld).invert();
      u.carMove.value[slot].set(e.car.vx, 0, e.car.vz).multiplyScalar(shutter);
    });
  }

  // --- Cameras for replays and pictures ----------------------------------------------

  private lens(fov: number) {
    const cam = this.camera;
    if (cam.view) cam.clearViewOffset();
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); this.sizeSprites(); }
    cam.up.set(0, 1, 0);
    this.haze(0);
  }
  /** Push the haze back when the camera is far away, so the road stays clear. */
  private haze(extra: number) {
    const f = this.scene.fog as THREE.Fog;
    f.near = this.pal.fogNear + extra; f.far = this.pal.fogFar + extra;
  }
  private overGround(x: number, y: number, z: number, gap: number) {
    const { track } = this.race!, q = track.locate(x, z);
    return Math.max(y, (Math.abs(q.d) <= q.edge ? q.y : Math.max(track.sea ? 0 : -1e9, track.terrainHeight(x, z))) + gap);
  }

  /** Somebody with a tripod beside the road, or circling the car. */
  private film(dt: number, car: Vehicle, p: Pose) {
    const { track } = this.race!, cam = this.camera, { zoom, tilt } = this.tune;
    this.target.set(p.x, p.y + 0.6, p.z);
    if (this.mode === 'circle') {
      this.camYaw += dt * 0.35;
      const r = 9.5 * zoom, up = clamp(0.5 - tilt * 0.7, 0.12, 1.2);
      this.lens(38);
      const x = p.x + Math.cos(this.camYaw) * Math.cos(up) * r, z = p.z + Math.sin(this.camYaw) * Math.cos(up) * r;
      cam.position.set(x, this.overGround(x, p.y + Math.sin(up) * r, z, 1.2), z);
      cam.lookAt(this.target);
      return;
    }
    const GAP = 85, s = Math.round((car.proj.s - 8) / GAP) * GAP + 22;
    if (!this.stand || this.stand.s !== s) {
      const i = clamp(Math.round(s / 2), 0, track.n - 1), bend = track.curvature[i];
      // Outside of the corner, where the car comes towards you. By the sea on a straight, look inland-out.
      const side = Math.abs(bend) > 0.004 ? -Math.sign(bend) : track.sea ? -track.sea : i % 2 ? 1 : -1;
      const at = track.point(i * 2, side * (track.halfWidth[i] + 3.2));
      this.stand = { s, at: new THREE.Vector3(at.x, this.overGround(at.x, at.y + 4.6, at.z, 2.5), at.z) };
    }
    cam.position.copy(this.stand.at);
    // Zoom in on the far side of the stretch, pull wide as it comes past.
    const away = cam.position.distanceTo(this.target);
    this.lens(clamp((2 * Math.atan((9.5 * zoom) / Math.max(6, away)) * 180) / Math.PI, 9, 68));
    cam.lookAt(this.target);
  }

  /** Let go of the car and leave the camera where it is. */
  startFlying() {
    const cam = this.camera, d = cam.getWorldDirection(new THREE.Vector3());
    // Coming from high above, drop to somewhere with a view.
    const pitch = Math.max(-1.1, Math.asin(clamp(d.y, -1, 1))), yaw = Math.hypot(d.x, d.z) < 0.05 ? this.camYaw : Math.atan2(d.z, d.x), away = Math.min(38, cam.position.distanceTo(this.target));
    const x = this.target.x - Math.cos(yaw) * Math.cos(pitch) * away, z = this.target.z - Math.sin(yaw) * Math.cos(pitch) * away;
    this.flying = { x, y: this.overGround(x, this.target.y - Math.sin(pitch) * away, z, 1), z, yaw, pitch, fov: 40 };
    this.mode = 'free';
  }
  /** Metres along the view, sideways and up. */
  move(along: number, side: number, up: number) {
    const f = this.flying;
    if (!f) return;
    f.x += Math.cos(f.yaw) * along - Math.sin(f.yaw) * side;
    f.z += Math.sin(f.yaw) * along + Math.cos(f.yaw) * side;
    f.y = clamp(this.overGround(f.x, f.y + Math.sin(f.pitch) * along + up, f.z, 0.7), -20, 400);
  }
  turn(yaw: number, pitch: number) {
    if (!this.flying) return;
    this.flying.yaw += yaw;
    this.flying.pitch = clamp(this.flying.pitch + pitch, -1.5, 1.2);
  }
  /** Zoom by a factor, on whatever camera is in use. */
  zoomBy(k: number) {
    if (this.mode === 'free' && this.flying) this.flying.fov = clamp(this.flying.fov * k, 8, 80);
    else this.tune.zoom = clamp(this.tune.zoom * k, ZOOM[0], ZOOM[1]);
  }
  tiltBy(a: number) { if (this.mode === 'free') this.turn(0, a); else this.tune.tilt = clamp(this.tune.tilt + a, TILT[0], TILT[1]); }

  private fly() {
    if (!this.flying) this.startFlying();
    const f = this.flying!, cam = this.camera, d = new THREE.Vector3(Math.cos(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), Math.sin(f.yaw) * Math.cos(f.pitch));
    this.lens(f.fov);
    cam.position.set(f.x, f.y, f.z);
    // Shadows are only drawn near this point.
    this.target.copy(cam.position).addScaledVector(d, 30);
    cam.lookAt(this.target);
  }

  /** What is on the canvas, as a PNG. */
  picture(): Promise<Blob | null> {
    this.post.render(this.renderer, this.scene, this.camera);
    return new Promise((r) => this.renderer.domElement.toBlob(r, 'image/png'));
  }

  private moveCamera(dt: number, car: Vehicle, p: Pose, focus = 0) {
    const cam = this.camera;
    if (this.inset) cam.setViewOffset(innerWidth, innerHeight, -this.inset / 2, 0, innerWidth, innerHeight);
    else if (cam.view) cam.clearViewOffset();
    const fx = this.speedFx;
    const setFov = (f: number) => { if (Math.abs(cam.fov - f) > 0.01) { cam.fov = f; cam.updateProjectionMatrix(); this.sizeSprites(); } };
    if (this.orbit) {
      setFov(BASE_FOV);
      const a = car.proj.heading + 2.5 + Math.sin(this.time * 0.12) * 0.7;
      this.target.set(p.x, p.y + 0.5, p.z);
      cam.up.set(0, 1, 0);
      cam.position.set(p.x + Math.cos(a) * 12.5, p.y + 6, p.z + Math.sin(a) * 12.5);
      cam.lookAt(this.target);
      return;
    }
    const angle = ANGLES[this.mode] ?? ANGLES.follow!;
    const speed = car.speed, tumbling = car.tumble !== null;
    // Look where the car is going, not where it is pointing: that is what makes a drift readable.
    const look = tumbling ? 0.1 : lerp(0.5, 0.34, fx * smoothstep(12, 32, speed)) * clamp((angle.dist * this.tune.zoom) / 52, 0.25, 1);
    // Brake and the car surges up the screen; accelerate and it squats back.
    this.surge += ((tumbling ? 0 : clamp(car.ax, -11, 7)) - this.surge) * (1 - Math.exp(-dt * 5));
    const lurch = this.surge * 0.26 * fx;
    const want = new THREE.Vector3(p.x + car.vx * look + Math.cos(p.yaw) * lurch, p.y, p.z + car.vz * look + Math.sin(p.yaw) * lurch);
    const far = this.target.distanceTo(want) > 60;
    this.target.lerp(want, far ? 1 : 1 - Math.exp(-dt * 7));
    const ahead = this.race!.track.point(car.proj.s + 6 + speed * 0.7).heading;
    if (angle.turns && !tumbling) this.camYaw += wrapAngle(ahead - this.camYaw) * (1 - Math.exp(-dt * 2.2));
    const yaw = angle.turns ? this.camYaw : 0;
    const pace = smoothstep(4, 32, speed);
    const zoomWant = tumbling ? 0.62 : lerp(0.8, lerp(1.18, 1.08, fx), pace);
    this.zoom += (zoomWant - this.zoom) * (1 - Math.exp(-dt * 1.4));
    // Portrait and narrow windows need more height to see the same road.
    // A wider lens from closer in frames the same road, but everything tall sweeps past much faster.
    setFov(tumbling ? cam.fov : lerp(BASE_FOV, lerp(BASE_FOV, 50, fx), pace));
    const dist = this.tune.zoom * ((angle.dist * Math.tan((BASE_FOV * Math.PI) / 360)) / Math.tan((cam.fov * Math.PI) / 360)) * this.zoom * clamp(1.15 / cam.aspect, 1, 1.9);
    const tilt = clamp(angle.tilt + this.tune.tilt + (angle.tilt < 0.1 ? 0 : 0.09 * pace * fx), 0.02, 1.32);
    // From low down, look past the car at what is coming.
    const past = tumbling ? 0 : smoothstep(0.65, 1.2, tilt) * dist * 0.22;
    this.haze(Math.max(0, Math.min(dist, 160) - 60));
    this.shake *= Math.exp(-dt * 6);
    const s = this.shake * 0.55;
    cam.position.set(
      this.target.x - Math.cos(yaw) * Math.sin(tilt) * dist + rnd(s),
      tilt > 0.7 ? this.overGround(this.target.x - Math.cos(yaw) * Math.sin(tilt) * dist, this.target.y + Math.cos(tilt) * dist, this.target.z - Math.sin(yaw) * Math.sin(tilt) * dist, 3) + rnd(s) : this.target.y + Math.cos(tilt) * dist + rnd(s),
      this.target.z - Math.sin(yaw) * Math.sin(tilt) * dist + rnd(s),
    );
    cam.up.set(Math.cos(yaw), 0, Math.sin(yaw));
    cam.lookAt(this.target.x + Math.cos(yaw) * past, this.target.y, this.target.z + Math.sin(yaw) * past);

    // Buzz with speed, rattle on the shoulder, and shudder when arriving too fast for the corner.
    this.danger += ((tumbling ? 0 : this.guide.danger(focus)) - this.danger) * (1 - Math.exp(-dt * 6));
    if (tumbling || fx === 0 || this.held) return;
    const rough = Math.abs(car.proj.d) > car.proj.halfWidth ? clamp01(speed / 14) : 0.4 * this.race!.surface.loose(car.proj.s) * clamp01(speed / 20);
    const buzz = fx * 0.35 * (0.05 * smoothstep(15, 36, speed) + 0.07 * this.danger * clamp01(speed / 16) + 0.07 * rough);
    const t = this.time;
    cam.translateX(buzz * (Math.sin(t * 30) + 0.6 * Math.sin(t * 50 + 1)));
    cam.translateY(buzz * (Math.sin(t * 30 + 2) + 0.6 * Math.sin(t * 60)));
    cam.rotateZ(buzz * 0.012 * Math.sin(t * 30));
  }
}


const pose = (v: Vehicle): Pose => ({ x: v.x, y: v.y, z: v.z, yaw: v.yaw });
const rnd = (r: number) => (Math.random() * 2 - 1) * r;
