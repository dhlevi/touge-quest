import { speedIn, speedText, speedUnit } from '../sim/country';
import type { Entry, Race, RaceMode } from '../sim/race';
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

export const MODE_NAME: Record<RaceMode, string> = { race: 'Race', drift: 'Drift contest', rally: 'Rally stage', regularity: 'Regularity' };
/** What counted, for one entry. */
export function scoreText(race: Race, e: Entry): string {
  if (e.finishTime === null) return e.dq ? 'disqualified' : 'out';
  return race.mode === 'drift' ? `${Math.round(e.driftScore).toLocaleString('en')} pts` : race.mode === 'regularity' ? `${race.off(e).toFixed(2)} s off` : formatTime(e.finishTime);
}

const signed = (n: number, digits: number) => { const t = Math.abs(n).toFixed(digits); return Number(t) === 0 ? t : `${n > 0 ? '+' : '−'}${t}`; };

/** Regularity: everyone's average against the target, and where they gained or lost it. */
export function averages(race: Race): HTMLElement {
  const { country } = race, target = speedIn(country, race.config.target!), unit = speedUnit(country), last = race.checkpoints.length - 1;
  const cells = (e: Entry) => {
    const avg = race.average(e);
    if (avg === null) return [h('td', { colspan: race.checkpoints.length + 3 }, e.dq ?? `Out after ${Math.round(race.progress(e) * 100)}%`)];
    const v = speedIn(country, avg);
    return [h('td', {}, h('b', {}, v.toFixed(1))), h('td', {}, signed(v - target, 1)), ...race.misses(e).map((m) => h('td', {}, signed(m, 1))), h('td', {}, h('b', {}, `${race.off(e).toFixed(2)} s`))];
  };
  return h('div', { class: 'averages' }, h('p', {}, `Target average ${target.toFixed(1)} ${unit}. The smallest miss wins: how many seconds late (+) or early (−) you were at each check, averaged.`),
    h('div', { class: 'averages-scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ...['Driver', `Average, ${unit}`, 'Off target', ...race.checkpoints.map((_, i) => (i === last ? 'Finish' : `Check ${i + 1}`)), 'Miss'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, ...race.standings().map((e) => h('tr', { class: e.ai ? '' : 'me' }, h('th', { scope: 'row' }, e.name), ...cells(e)))))));
}

export function results(race: Race, player: Entry | null, again: () => void, garage: () => void, replay: () => void) {
  const order = race.standings();
  const focus = player ?? order[0];
  const over = focus.car.tumble !== null;
  const won = order[0] === focus && focus.finishTime !== null;
  const title = !player ? (focus.finishTime !== null ? `${focus.name} takes it` : 'Nobody made it')
    : over ? 'Over the edge' : focus.dq ? 'Disqualified' : focus.out ? 'Car is finished' : race.entries.length === 1 ? race.track.direction === 'downhill' ? 'Made it down' : 'Made it up' : won ? 'You win' : `${order[0].name} wins`;
  const row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  const card = (e: Entry) => h('div', { class: 'result-card' },
    h('h3', {}, e.name, h('small', {}, e.car.spec.name)),
    h('dl', {},
      ...row('Time', e.finishTime !== null ? formatTime(e.finishTime) : e.dq ?? `Out after ${Math.round(race.progress(e) * 100)}%`),
      ...row('Top speed', speedText(race.country, e.topSpeed)),
      ...row('Drift points', Math.round(e.driftScore).toLocaleString('en')),
      ...(e.penalty ? row('Resets', `${e.penalty / RECOVERY_PENALTY} (+${e.penalty} s)`) : []),
      ...(e.car.tumble ? row('Barrel rolls', String(e.car.tumble.rolls)) : []),
      ...row('Driver', injury(e)),
      ...row('Repairs', e.car.beyondRepair ? `Write-off, $${e.car.spec.price.toLocaleString('en')}` : repairBill(e) ? `$${repairBill(e).toLocaleString('en')}` : 'None')));
  return h('div', { class: 'overlay results', tabindex: -1 },
    h('h2', { class: over ? 'bad' : won ? 'good' : '' }, title),
    race.mode === 'regularity' && averages(race),
    h('div', { class: 'result-cards' }, ...order.map(card)),
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: again }, 'Run it again'), h('button', { type: 'button', 'data-key': 'replay', onclick: replay }, 'Watch replay'), h('button', { type: 'button', onclick: garage }, 'Back to garage')));
}
