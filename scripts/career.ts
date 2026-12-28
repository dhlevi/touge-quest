/**
 * Plays whole careers with a scripted player, to check the economy. Races are decided by the
 * same estimate the bookmaker uses, so a career takes milliseconds.
 *   npx vite-node scripts/career.ts
 *   npx vite-node scripts/career.ts 24 - 0.75 Drifter    # one skill, driving in one style
 */
import { Career, type Outcome, type Offer } from '../src/career/career';
import { damageOf, needsRepair, repairCost, specOf, tyreCost, UPGRADES, upgradeCost, dealerStock, valueOf } from '../src/career/garage';
import type { CountryId } from '../src/sim/country';
import { sensibleTyre, weatherOn, type Racer } from '../src/career/world';
import { performanceIndex } from '../src/sim/cars';
import { Rng } from '../src/sim/rng';

declare const process: { argv: string[] };
const TRACE = process.argv[3] === 'trace';
const STYLE = process.argv[5];
const LAND = process.argv[6] as CountryId | undefined;
const MAX_DAYS = 600;
function play(run: string, skill: number, reckless: number) {
  const rng = new Rng(run + skill), c = Career.start(run, rng.int(0, 2), LAND), { s } = c;
  const reached: number[] = [], beaten: number[] = [];
  // A sensible player never spends the bus fare.
  const spare = () => s.money - 1000 - 300 * c.r;
  while (!s.over && s.day < MAX_DAYS) {
    // Garage first: fix, tyre up, trade up, upgrade.
    const w = weatherOn(s.run, s.day, s.region.country), want = sensibleTyre(w);
    if (!s.cars.length) { const i = s.lot.map((l, k) => [l.price, k]).filter(([p]) => p <= s.money).sort((a, b) => b[0] - a[0])[0]; if (i) c.buyUsed(i[1]); else { c.rest(); continue; } }
    const car = c.car!;
    if (!car.job) {
      const better = dealerStock(c.r).filter((x) => x.price <= spare() + valueOf(car) && performanceIndex(x) > performanceIndex(specOf(car)) + 20).pop();
      if (better) { c.sell(car); c.buyNew(better.id); continue; }
      if (car.tyres[want] === undefined || (car.tyres[want] ?? 0) > 0.75) { if (s.money > tyreCost(car.carId, want) + 100) c.buyTyres(car, want); } else c.fit(car, want);
      if (needsRepair(car) && damageOf(car) > 0.12 && s.money > repairCost(car)) c.repair(car);
      else { const u = UPGRADES.filter((x) => (!x.allowed || x.allowed(specOf(car))) && (car.upgrades[x.id] ?? 0) < x.levels.length).map((x) => ({ x, cost: upgradeCost(car.carId, x, (car.upgrades[x.id] ?? 0) + 1) })).sort((a, b) => a.cost - b.cost)[0]; if (u && u.cost < spare() * (c.r > 0 && specOf(car).price >= dealerStock(c.r).at(-1)!.price * 0.5 ? 0.5 : 0.15)) c.upgrade(car, u.x.id); }
    }
    if (car.job || (s.injury && s.injury.severity > 0.4)) { c.rest(); continue; }
    if (s.proBeaten) { beaten.push(s.day); c.moveOn(); reached.push(s.day); continue; }
    // Only take on the pro when it looks winnable.
    const pro = c.proOffer(), fancied = !c.proBlocked() && s.money > pro.stake + 600 && c.chances(pro, [{ ...car, id: 'me', name: 'me', skill, aggression: reckless } as unknown as Racer, s.region.pro], (x) => x.skill)[0] > 0.34;
    const o: Offer | undefined = fancied ? pro : c.offers().filter((x) => !c.blocked(x) && x.stake < Math.max(spare() * 0.6, 60)).sort((a, b) => b.prizes[0] - b.stake - (a.prizes[0] - a.stake))[rng.int(0, 1)] ?? c.offers().find((x) => !c.blocked(x));
    if (!o) { c.rest(); continue; }
    c.begin({ kind: 'race', offer: o });
    const me = { ...car, id: 'me', name: 'me', skill: Math.max(0, skill - (s.injury?.severity ?? 0) * 0.5), aggression: reckless, reputed: 0, seen: 0, wins: 0, starts: 0, outUntil: 0 } as Racer;
    const field = [me, ...o.rivals.map((id) => c.racer(id))];
    const p = c.chances(o, field, (x) => x.skill, c.grid(field.length, true)), left = field.map((_, i) => i), order: number[] = [];
    while (left.length) { let x = rng.next() * left.reduce((a, i) => a + p[i], 0), k = 0; while (k < left.length - 1 && (x -= p[left[k]]) > 0) k++; order.push(...left.splice(k, 1)); }
    const wrecked = rng.chance(0.02 + 0.07 * reckless * (1.2 - skill)), scrape = rng.chance(0.35 + 0.3 * reckless) ? rng.next() ** 2 * 0.35 : 0;
    const d = { front: car.damage.front + scrape, rear: car.damage.rear, left: car.damage.left + scrape * 0.5, right: car.damage.right };
    // Off the mountain: most cars come back dented, about a quarter don't come back.
    const crash = wrecked ? rng.next() ** 1.2 : 0, writtenOff = wrecked && Math.max(d.front, d.left) + crash > 0.85;
    if (wrecked) { d.front = Math.min(1, d.front + crash * 0.7); d.left = Math.min(1, d.left + crash * 0.7); d.right = Math.min(1, d.right + crash * 0.4); }
    const finished = field.map((_, i) => !(i === 0 && wrecked));
    if (wrecked) { order.splice(order.indexOf(0), 1); order.push(0); }
    const out: Outcome = { order, finished, times: finished.map((f) => (f ? 90 : null)), player: { damage: d, lamps: car.lamps, wear: Math.min(1, (car.tyres[car.fitted] ?? 0) + 0.05), hit: wrecked ? 2 + crash * 18 : scrape * 25, wrecked, writtenOff,
      ...(STYLE && { topSpeed: 20, drift: STYLE === 'Drifter' ? 2500 : 0, tally: { bumps: STYLE === 'Menace' ? 3 : 0, scrapes: STYLE === 'Gentleman' ? 0 : 2, smashes: 0, scares: 0, tickets: 0, into: (STYLE === 'Menace' ? { [rng.int(1, field.length - 1)]: 3 } : {}) as Record<number, number> } }) } };
    const before = s.money;
    const said = c.finish(out);
    if (TRACE) console.log(s.day, `R${c.r + 1}`, specOf(car).name, JSON.stringify(car.upgrades), o.kind, o.rivals.length, `stake ${o.stake}`, said.title, `$${before}->$${s.money}`, `rep ${s.rep}`, said.lines.map((l) => l.join(' ')).filter((x) => /Car|Inj|Rep/.test(x)).join('; '));
  }
  return { region: c.r + (s.proBeaten ? 1 : 0), day: s.day, races: s.stats.races, wins: s.stats.wins, wrecks: s.stats.wrecks, money: s.money, won: s.over?.won, reached, beaten };
}

const N = Number(process.argv[2] ?? 8);
const LEVELS: [number, number][] = process.argv[4] ? [[Number(process.argv[4]), 0.35]] : [[0.35, 0.6], [0.55, 0.5], [0.75, 0.4], [0.95, 0.3]];
for (const [skill, reckless] of LEVELS) {
  const runs = Array.from({ length: N }, (_, i) => play(`bot${i}`, skill, reckless)), mean = (f: (r: (typeof runs)[0]) => number) => (runs.reduce((a, r) => a + f(r), 0) / runs.length).toFixed(1);
  // Days from arriving to beating the pro. The last one ends with the career.
  const spent = (r: (typeof runs)[0], k: number) => { const end = k < 4 ? r.beaten[k] : r.won ? r.day : undefined, from = k ? r.reached[k - 1] : 1; return end && from ? end - from : undefined; };
  const cols = [0, 1, 2, 3, 4].map((k) => { const v = runs.map((r) => spent(r, k)).filter((x): x is number => x !== undefined); return v.length ? `${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(0)}(${v.length})` : '-'; });
  console.log(`skill ${skill}: legends ${runs.filter((r) => r.won).length}/${N}, broke ${runs.filter((r) => r.won === false).length}, mean races ${mean((r) => r.races)}, wins ${mean((r) => r.wins)}, wrecks ${mean((r) => r.wrecks)}, days ${mean((r) => r.day)}, final region ${mean((r) => r.region)}; days spent in each region (runs): ${cols.join(' ')}; end money ${mean((r) => r.money)}`);
}
