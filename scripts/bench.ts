/** Prints headline numbers for every car, and AI results across conditions. Run after touching the physics. */
import { CARS, peakPower } from '../src/sim/cars';
import { RoadSurface, type TyreId, type Weather } from '../src/sim/conditions';
import { simulate } from '../src/sim/race';
import { flatPad, launchTest, brakeTest, skidpad, driftTest } from '../tests/helpers';

console.log('car            PS    0-100  0-160  100-0(m)  skidpad(g)  drift/balance');
for (const c of CARS) {
  const pad = flatPad();
  const surf = new RoadSurface({ weather: 'dry', time: 'day', season: 'summer' }, 'x');
  const a = launchTest(c, pad, surf), b = brakeTest(c, pad, surf), k = skidpad(c, pad, surf);
  console.log(c.name.padEnd(14), String(peakPower(c)).padEnd(5), a.t100.toFixed(1).padEnd(6), a.t160.toFixed(1).padEnd(6), b.toFixed(1).padEnd(9), k.g.toFixed(2).padEnd(11), k.balance, '| drift angle by half-second', driftTest(c, pad, surf).join(' '));
}
const cases: [Weather, TyreId][] = [['dry', 'street'], ['rain', 'street'], ['snow', 'winter'], ['ice', 'winter'], ['snow', 'street']];
for (const [weather, tyre] of cases) for (const skill of [0.3, 0.95]) {
  const row: string[] = [];
  for (const c of CARS) {
    const r: string[] = [];
    for (const seed of ['akina', 'usui']) {
      const t0 = performance.now();
      const race = simulate({ seed, length: 2500, direction: 'downhill', conditions: { weather, time: 'night', season: weather === 'dry' ? 'summer' : 'winter' }, entries: [{ carId: c.id, tyre, driver: { name: 'T', skill, aggression: 0.5 } }] }, 400);
      const e = race.entries[0], ms = performance.now() - t0;
      const tt = Math.max(...e.car.wheels.map((w) => w.temp)), bt = Math.max(...e.car.wheels.map((w) => w.brakeTemp));
      r.push(`${e.finishTime ? e.finishTime.toFixed(0) : `OUT@${race.progress(e).toFixed(2)}${e.car.tumble ? 'T' : ''}`}/${(e.car.totalDamage * 100).toFixed(0)}% ${tt.toFixed(0)}°${bt.toFixed(0)}°w${Math.max(...e.car.wheels.map((w) => w.wear * 100)).toFixed(0)} ${ms.toFixed(0)}ms`);
    }
    row.push(`  ${c.id.padEnd(9)} ${r.join(' | ')}`);
  }
  console.log(`\n${weather} on ${tyre}, skill ${skill}\n${row.join('\n')}`);
}

// How often does it go wrong? This is what makes betting interesting.
for (const [skill, aggression] of [[0.15, 0.9], [0.4, 0.5], [0.7, 0.5], [0.95, 0.3]]) for (const weather of ['dry', 'rain'] as Weather[]) {
  let out = 0, dmg = 0, rec = 0, time = 0;
  const N = 24;
  for (let i = 0; i < N; i++) {
    const race = simulate({ seed: `s${i}`, length: 1500, direction: 'downhill', conditions: { weather, time: 'night', season: 'autumn' }, entries: [{ carId: CARS[i % 4].id, tyre: 'street', driver: { name: 'T', skill, aggression } }] }, 400);
    const e = race.entries[0];
    out += e.finishTime === null ? 1 : 0; dmg += e.car.totalDamage; rec += e.penalty / 5; time += e.finishTime ?? 0;
  }
  console.log(`${weather} skill ${skill} aggression ${aggression}: ${out}/${N} did not finish, mean damage ${((dmg / N) * 100).toFixed(0)}%, recoveries ${rec}, mean time ${(time / (N - out)).toFixed(0)}s`);
}
