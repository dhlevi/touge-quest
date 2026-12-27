import { speedText } from '../sim/country';
import type { Entry, Race } from '../sim/race';
import { RECOVERY_PENALTY } from '../sim/race';
import { formatTime, h } from './dom';

/** Rough medical outcome from the worst hit. The career mode will turn these into lasting injuries. */
export function injury(e: Entry): string {
  const g = Math.max(e.car.maxHit, (e.car.tumble?.maxHit ?? 0));
  if (g < 5) return 'Not a scratch';
  if (g < 9) return 'Stiff neck';
  if (g < 13) return 'Bruised ribs';
  if (g < 18) return 'Cracked collarbone';
  return 'Broken arm, wounded pride';
}
export const repairBill = (e: Entry) => Math.round((e.car.spec.price * Math.pow(e.car.totalDamage, 1.15) * 0.9) / 10) * 10;

export function results(race: Race, player: Entry | null, again: () => void, garage: () => void, replay: () => void) {
  const order = race.standings();
  const focus = player ?? order[0];
  const over = focus.car.tumble !== null;
  const won = order[0] === focus && focus.finishTime !== null;
  const title = !player ? (focus.finishTime !== null ? `${focus.name} takes it` : 'Nobody made it')
    : over ? 'Over the edge' : focus.out ? 'Car is finished' : race.entries.length === 1 ? race.track.direction === 'downhill' ? 'Made it down' : 'Made it up' : won ? 'You win' : `${order[0].name} wins`;
  const row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  const card = (e: Entry) => h('div', { class: 'result-card' },
    h('h3', {}, e.name, h('small', {}, e.car.spec.name)),
    h('dl', {},
      ...row('Time', e.finishTime !== null ? formatTime(e.finishTime) : `Out after ${Math.round(race.progress(e) * 100)}%`),
      ...row('Top speed', speedText(race.country, e.topSpeed)),
      ...row('Drift points', Math.round(e.driftScore).toLocaleString('en')),
      ...(e.penalty ? row('Resets', `${e.penalty / RECOVERY_PENALTY} (+${e.penalty} s)`) : []),
      ...(e.car.tumble ? row('Barrel rolls', String(e.car.tumble.rolls)) : []),
      ...row('Driver', injury(e)),
      ...row('Repairs', e.car.tumble || e.car.totalDamage >= 1 ? `Write-off, $${e.car.spec.price.toLocaleString('en')}` : repairBill(e) ? `$${repairBill(e).toLocaleString('en')}` : 'None')));
  return h('div', { class: 'overlay results', tabindex: -1 },
    h('h2', { class: over ? 'bad' : won ? 'good' : '' }, title),
    h('div', { class: 'result-cards' }, ...order.map(card)),
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: again }, 'Run it again'), h('button', { type: 'button', 'data-key': 'replay', onclick: replay }, 'Watch replay'), h('button', { type: 'button', onclick: garage }, 'Back to garage')));
}
