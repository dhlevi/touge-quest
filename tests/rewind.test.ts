import { describe, expect, it } from 'vitest';
import { Race, type RaceConfig } from '../src/sim/race';
import { Rewinder } from '../src/sim/replay';
import { DS } from '../src/sim/track';

const cfg = (seed: string): RaceConfig => ({ seed, length: 1500, direction: 'downhill', conditions: { weather: 'dry', time: 'day', season: 'summer' },
  entries: [{ carId: 'suzume', tyre: 'street' }, { carId: 'kitsune', tyre: 'street', driver: { name: 'B', skill: 0.5, aggression: 0.3 } }] });

/** Drive down the middle for a while, then steer off the edge. Returns the race and when it ended for the player. */
function crash(seed: string, slideFor: number, watchFor: number) {
  const race = new Race(cfg(seed)), tape = new Rewinder(race), me = race.entries[0], { track } = race;
  let step = 0, lost = -1;
  const go = () => { tape.tick(step++); race.step(); };
  for (const b of track.barriers) b.fill('none');
  while (race.time < 14) {
    const p = track.point(me.car.proj.s + 9), turn = Math.atan2(p.z - me.car.z, p.x - me.car.x) - me.car.yaw;
    Object.assign(me.controls, { steer: Math.max(-1, Math.min(1, Math.atan2(Math.sin(turn), Math.cos(turn)) * 2.2)), throttle: me.car.speed < 11 ? 0.6 : 0, brake: me.car.speed > 13 ? 0.4 : 0 });
    go();
  }
  expect(me.out).toBe(false);
  // Sideways on the road before it goes over.
  for (let t = 0; t < slideFor * 120; t++) { me.car.placeAt(track.startS + 150, 0); me.car.yaw = me.car.proj.heading + 1.2; me.car.vx = 9 * Math.cos(me.car.proj.heading); me.car.vz = 9 * Math.sin(me.car.proj.heading); go(); }
  const i = Math.round(me.car.proj.s / DS), way = track.heading[i] + Math.PI / 2;
  me.car.yaw = way; me.car.vx = Math.cos(way) * 18; me.car.vz = Math.sin(way) * 18;
  Object.assign(me.controls, { steer: 0, throttle: 1, brake: 0 });
  for (let k = 0; k < 120 * 6 && lost < 0; k++) { go(); if (me.out) lost = race.time; }
  expect(lost).toBeGreaterThan(0);
  for (let k = 0; k < 120 * watchFor; k++) go();
  return { race, tape, me, lost };
}

describe('rewinding a crash', () => {
  it.each([0, 4, 19])('goes back to before the road was left, after watching for %d s', (watch) => {
    const { race, tape, me, lost } = crash('akina', 0, watch);
    expect(tape.back(4)).not.toBeNull();
    expect(me.out).toBe(false);
    expect(me.car.tumble).toBeNull();
    expect(race.time).toBeLessThanOrEqual(lost - 4 + 0.01);
    expect(race.time).toBeGreaterThan(lost - 8);
    expect(Math.abs(me.car.proj.d)).toBeLessThan(me.car.proj.halfWidth);
  });
  it('lands in the same place however long you wait', () => {
    const at = [0, 12].map((w) => { const c = crash('usui', 0, w); return [c.tape.back(4), c.me.car.x, c.me.car.z]; });
    expect(at[1]).toEqual(at[0]);
  });
  it('goes further back if the car was already sideways', () => {
    const { race, tape, me, lost } = crash('akina', 5, 2);
    tape.back(4);
    expect(race.time).toBeLessThan(lost - 5);
    expect(Math.abs(me.car.driftAngle)).toBeLessThan(0.45);
  });
  it('can be done twice in a row', () => {
    const { race, tape } = crash('akina', 0, 8);
    tape.back(4);
    const first = race.time;
    tape.back(4);
    expect(race.time).toBeLessThanOrEqual(first - 4 + 0.01);
    expect(race.entries[0].out).toBe(false);
  });
});
