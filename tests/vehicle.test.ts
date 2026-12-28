import { describe, expect, it } from 'vitest';
import { CARS, carById } from '../src/sim/cars';
import { RoadSurface, TYRES, type Conditions } from '../src/sim/conditions';
import { Track } from '../src/sim/track';
import { neutral, Vehicle } from '../src/sim/vehicle';
import { brakeTest, driftTest, flatPad, launchTest, skidpad } from './helpers';

const DT = 1 / 120;
const pad = flatPad();
const surf = (weather: Conditions['weather']) => new RoadSurface({ weather, time: 'day', season: weather === 'snow' ? 'winter' : 'summer' }, 't');
const dry = surf('dry');
const rolling = (id: string, speed: number, track = pad, s = 1000) => {
  const v = new Vehicle(carById(id), 'street', track, dry);
  v.placeAt(s, 0);
  v.vx = Math.cos(v.yaw) * speed; v.vz = Math.sin(v.yaw) * speed;
  for (const w of v.wheels) w.omega = speed / v.spec.wheelRadius;
  return v;
};

describe.each(CARS)('$name', (car) => {
  it('performs like a road car', () => {
    const { t100, drift } = launchTest(car, pad, dry);
    expect(t100).toBeGreaterThan(3);
    expect(t100).toBeLessThan(18);
    expect(Math.abs(drift)).toBeLessThan(0.5);
    const stop = brakeTest(car, pad, dry);
    expect(stop).toBeGreaterThan(32);
    expect(stop).toBeLessThan(48);
    const { g } = skidpad(car, pad, dry);
    expect(g).toBeGreaterThan(0.75);
    expect(g).toBeLessThan(1.15);
  });

  it('sits still when left alone', () => {
    const v = rolling(car.id, 0);
    for (let i = 0; i < 600; i++) v.step(DT, neutral());
    expect(v.speed).toBeLessThan(0.05);
  });

  it('steers right when told to steer right', () => {
    const v = rolling(car.id, 15);
    for (let i = 0; i < 60; i++) v.step(DT, { ...neutral(), steer: 0.6 });
    expect(v.yawRate).toBeGreaterThan(0.1);
    // Weight goes to the outside, and the body leans that way.
    expect(v.wheels[0].load).toBeGreaterThan(v.wheels[1].load);
    expect(v.roll).toBeGreaterThan(0);
  });
});

describe('drivetrains', () => {
  it('rear-drive cars hold a power slide, front-drive cars pull straight', () => {
    for (const id of ['tanuki', 'kamakiri']) {
      const a = driftTest(carById(id), pad, dry);
      for (const angle of a.slice(4)) { expect(angle).toBeGreaterThan(20); expect(angle).toBeLessThan(70); }
    }
    expect(Math.abs(driftTest(carById('suzume'), pad, dry).at(-1)!)).toBeLessThan(10);
  });

  it('all-wheel drive wins the launch when it is slippery', () => {
    const wet = surf('snow');
    expect(launchTest(carById('raijin'), pad, wet).t60).toBeLessThan(launchTest(carById('kamakiri'), pad, wet).t60 * 0.8);
  });
});

describe('heat and wear', () => {
  it('punishes cold and, more harshly, overheated tyres', () => {
    const t = TYRES.street, g = (x: number) => Vehicle.tempGrip(t, x);
    expect(g(t.optimalTemp)).toBeCloseTo(1);
    expect(g(10)).toBeLessThan(0.95);
    expect(g(t.optimalTemp + 70)).toBeLessThan(g(t.optimalTemp - 70));
  });

  it('fades brakes that are used over and over', () => {
    const v = rolling('raijin', 27), stops: number[] = [];
    for (let n = 0; n < 9; n++) {
      v.vx = 40; v.vz = 0; v.yaw = 0; v.yawRate = 0;
      for (const w of v.wheels) w.omega = 40 / v.spec.wheelRadius;
      const x0 = v.x;
      while (v.u > 8) v.step(DT, { ...neutral(), brake: 1 });
      stops.push(v.x - x0);
      v.placeAt(1000, 0);
    }
    expect(Math.max(...v.wheels.map((w) => w.brakeTemp))).toBeGreaterThan(450);
    expect(stops.at(-1)!).toBeGreaterThan(stops[1]);
  });

  it('wears tyres in a long slide', () => {
    const v = rolling('tanuki', 17);
    for (let i = 0; i < 20 / DT; i++) v.step(DT, { ...neutral(), throttle: 1, steer: i < 100 ? 1 : 0.4, handbrake: i > 30 && i < 90 });
    expect(v.wheels[2].wear).toBeGreaterThan(v.wheels[0].wear);
    expect(v.wheels[2].wear).toBeGreaterThan(0.02);
  });
});

describe('cooling', () => {
  const parked = (weather: Conditions['weather']) => {
    const v = new Vehicle(carById('tanuki'), 'street', pad, surf(weather));
    v.placeAt(1000, 0);
    for (const w of v.wheels) { w.temp = 130; w.brakeTemp = 500; }
    for (let i = 0; i < 30 / DT; i++) v.step(DT, { ...neutral(), handbrake: true });
    return v.wheels[0];
  };
  it('cools tyres and brakes when you stop, and faster in the wet', () => {
    expect(parked('dry').temp).toBeLessThan(95);
    expect(parked('dry').brakeTemp).toBeLessThan(400);
    expect(parked('rain').temp).toBeLessThan(parked('dry').temp - 10);
  });
});

describe('standing water', () => {
  /** Hold a speed through water of a given depth, turning, and report the front left tyre. */
  const through = (depth: number, speed: number, tyre: 'street' | 'semislick' = 'street') => {
    const s = surf('rain');
    s.water = () => depth;
    const v = new Vehicle(carById('suzume'), tyre, pad, s);
    v.placeAt(1000, 0);
    v.vx = speed;
    for (const w of v.wheels) { w.omega = speed / v.spec.wheelRadius; w.temp = 70; }
    for (let i = 0; i < 40; i++) v.step(DT, { ...neutral(), steer: 0.6 });
    return { mu: v.wheels[0].mu, aqua: v.wheels[0].aquaplane, speed: v.u };
  };
  it('hydroplanes only when it is both deep and fast', () => {
    expect(through(1, 11).aqua).toBe(0);
    expect(through(0, 28).aqua).toBe(0);
    expect(through(1, 28).aqua).toBeGreaterThan(0.8);
    expect(through(1, 28).mu).toBeLessThan(through(1, 11).mu * 0.4);
  });
  it('punishes slicks sooner, and drags the car down', () => {
    expect(through(0.8, 18, 'semislick').aqua).toBeGreaterThan(through(0.8, 18).aqua);
    expect(through(1, 20).speed).toBeLessThan(through(0, 20).speed - 0.3);
  });
});

describe('snow', () => {
  it('slows you down when it is deep, less once someone has driven through it', () => {
    const run = (lie: number, packed: boolean) => {
      const s = surf('snow');
      s.snowLie = () => lie;
      if (packed) for (let x = 990; x < 1100; x++) for (let d = -2; d <= 2; d += 0.5) s.pack(x, d, 1);
      const v = new Vehicle(carById('raijin'), 'winter', pad, s);
      v.placeAt(1000, 0);
      v.vx = 20;
      for (const w of v.wheels) w.omega = 20 / v.spec.wheelRadius;
      for (let i = 0; i < 200; i++) v.step(DT, neutral());
      return v.u;
    };
    expect(run(0.2, false)).toBeLessThan(run(0.03, false) - 1.5);
    expect(run(0.2, true)).toBeGreaterThan(run(0.2, false) + 0.4);
  });
});

describe('clutch gearbox', () => {
  const car = () => {
    const v = new Vehicle(carById('tanuki'), 'street', pad, dry);
    v.assists.gearbox = 'clutch';
    v.placeAt(1000, 0);
    return v;
  };
  const hold = (v: Vehicle, secs: number, c: Partial<ReturnType<typeof neutral>>) => { for (let i = 0; i < secs / DT; i++) v.step(DT, { ...neutral(), ...c }); };

  it('pulls away when the clutch comes up on some revs', () => {
    const v = car();
    hold(v, 0.8, { clutch: 1, throttle: 1 });
    expect(v.u).toBeLessThan(0.3);
    hold(v, 2, { throttle: 1 });
    expect(v.stalled).toBe(false);
    expect(v.u).toBeGreaterThan(6);
  });

  it('stalls if you drop it at idle, and restarts with clutch and throttle', () => {
    const v = car();
    hold(v, 0.3, { clutch: 1 });
    hold(v, 1, {});
    expect(v.stalled).toBe(true);
    hold(v, 1.2, { clutch: 1, throttle: 1 });
    expect(v.stalled).toBe(false);
  });

  it('crunches instead of shifting unless the clutch is down', () => {
    const v = car();
    hold(v, 0.8, { clutch: 1, throttle: 1 });
    hold(v, 1.5, { throttle: 1 });
    v.step(DT, { ...neutral(), throttle: 1, shift: 1 });
    expect(v.gear).toBe(1);
    expect(v.grind).toBeGreaterThan(0);
    hold(v, 0.12, { clutch: 1 });
    v.step(DT, { ...neutral(), clutch: 1, shift: 1 });
    expect(v.gear).toBe(2);
  });

  it('kicks the back out when dumped at high revs in a corner', () => {
    const slide = (kick: boolean) => {
      const v = car();
      v.vx = 13; v.gear = 2; v.assists.drift = 0;
      for (const w of v.wheels) { w.omega = 13 / v.spec.wheelRadius; w.temp = 75; }
      hold(v, 0.5, { steer: 0.8, throttle: 0.6 });
      hold(v, 0.35, { steer: 0.8, throttle: kick ? 1 : 0.5, clutch: kick ? 1 : 0 });
      let most = 0;
      for (let i = 0; i < 0.6 / DT; i++) { v.step(DT, { ...neutral(), steer: 0.8, throttle: 0.5 }); most = Math.max(most, v.wheels[2].slip); }
      return most;
    };
    expect(slide(true)).toBeGreaterThan(slide(false) * 1.2);
  });
});

describe('crashing', () => {
  it('dents the car against a barrier without gaining energy', () => {
    const track = new Track({ seed: 'usui', length: 1200, direction: 'downhill' });
    for (const b of track.barriers) b.fill('wall');
    const v = rolling('suzume', 14, track, 300);
    v.yaw += 0.9; // aimed at the wall
    v.vx = Math.cos(v.yaw) * 14; v.vz = Math.sin(v.yaw) * 14;
    for (let i = 0; i < 200; i++) v.step(DT, neutral());
    expect(v.totalDamage).toBeGreaterThan(0);
    expect(v.speed).toBeLessThan(14.5);
    expect(Math.abs(v.proj.d)).toBeLessThan(v.proj.edge);
  });

  it('breaks the headlight on the side that was hit, and only that one', () => {
    const v = rolling('tanuki', 0), { length, width } = v.spec;
    v.hurt(2.2, length / 2, -width / 2); // a brush
    expect(v.lampOutput(0)).toBe(1);
    v.hurt(4, length / 2, -width / 2);
    expect(v.lampOutput(0)).toBe(0.45);
    v.hurt(4, length / 2, -width / 2);
    expect([v.lampOutput(0), v.lampOutput(1)]).toEqual([0, 1]);
    v.hurt(8, -length / 2, width / 2); // rear hits leave the front alone
    expect(v.lampOutput(1)).toBe(1);
    v.hurt(8, length / 2, width / 2);
    expect([v.lampOutput(0), v.lampOutput(1)]).toEqual([0, 0]);
  });

  it('is out once it leaves the road, but only scrapped by a real crash', () => {
    const track = new Track({ seed: 'usui', length: 1200, direction: 'downhill' });
    for (const b of track.barriers) b.fill('none');
    const off = (speed: number, s: number) => {
      const v = rolling('raijin', speed, track, s);
      v.yaw += 0.5; v.vx = Math.cos(v.yaw) * speed; v.vz = Math.sin(v.yaw) * speed;
      for (let i = 0; i < 30 / DT && !v.tumble?.atRest; i++) v.step(DT, neutral());
      expect(v.wrecked).toBe(true);
      return v;
    };
    const at = [250, 400, 550, 700, 850, 1000];
    for (const s of at) { const v = off(7, s); expect(v.beyondRepair).toBe(false); expect(v.totalDamage).toBeLessThan(0.3); }
    expect(at.some((s) => off(45, s).beyondRepair)).toBe(true);
  });

  it('turns rather than ploughs when the wheel is held over in a hairpin', () => {
    for (const c of CARS) for (const brake of [0, 1]) {
      const v = rolling(c.id, brake ? 15 : 10);
      let slip = 0;
      for (let i = 0; i < 1 / DT; i++) { v.step(DT, { ...neutral(), steer: Math.min(1, i * DT * 4), brake }); if (i * DT > 0.4 && v.u > 5) slip = Math.max(slip, (v.wheels[0].slip + v.wheels[1].slip) / 2); }
      // Just past the peak of the front tyres, not three times over it.
      expect(slip).toBeLessThan(2.3);
      if (!brake) expect(v.yaw * 57.3).toBeGreaterThan(33);
    }
  });

  it('goes over the edge, tumbles downhill and comes to rest', () => {
    const track = new Track({ seed: 'usui', length: 1200, direction: 'downhill' });
    for (const b of track.barriers) b.fill('none');
    const v = rolling('raijin', 25, track, 300);
    for (let i = 0; i < 40 / DT && !v.tumble?.atRest; i++) v.step(DT, neutral());
    expect(v.wrecked).toBe(true);
    expect(v.tumble!.atRest).toBe(true);
    expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
    // Resting on the ground, not under it or in orbit.
    expect(Math.abs(v.tumble!.pos[1] - track.groundHeight(v.x, v.z, v.tumble!.hint))).toBeLessThan(3);
  });
});
