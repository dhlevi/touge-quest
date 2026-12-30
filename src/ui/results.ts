import { speedText } from '../sim/country';
import { speedIn, speedUnit } from '../units';
import type { Entry, Race, RaceMode } from '../sim/race';
import { RECOVERY_PENALTY } from '../sim/race';
import { measure, num, t } from '../text';
import { formatTime, h } from './dom';

/** Rough medical outcome from the worst hit. The career mode will turn these into lasting injuries. */
export function injury(e: Entry): string {
  const g = Math.max(e.car.maxHit, (e.car.tumble?.maxHit ?? 0));
  if (g < 5) return t('Not a scratch');
  if (g < 9) return t('Stiff neck');
  if (g < 13) return t('Bruised ribs');
  if (g < 18) return t('Cracked collarbone');
  return t('Broken arm, wounded pride');
}
export const repairBill = (e: Entry) => Math.round((e.car.spec.price * Math.pow(e.car.totalDamage, 1.15) * 0.9) / 10) * 10;

export const MODE_NAME: Record<RaceMode, string> = { race: 'Race', drift: 'Drift contest', rally: 'Rally stage', regularity: 'Regularity', timed: 'Timed touge', chase: 'Cat and mouse', battle: 'Drift battle' };
/** What counted, for one entry. */
export function scoreText(race: Race, e: Entry): string {
  if (e.finishTime === null) return e.dq ? t('disqualified') : t('out');
  if (race.mode === 'chase') return race.entries[race.verdict ?? 0] === e ? t('won') : t('lost');
  return race.showy ? t('{n} pts', { n: num(e.driftScore) }) : race.mode === 'regularity' ? t('{n} s off', { n: num(race.off(e), 2) }) : formatTime(e.finishTime);
}

/** A driver's name, or the word for the player. */
export const whose = (e: Entry) => (e.ai ? e.name : t('You'));
const signed = (n: number, digits: number) => { const x = num(Math.abs(n), digits); return Number(Math.abs(n).toFixed(digits)) === 0 ? x : `${n > 0 ? '+' : '−'}${x}`; };

/** Regularity: everyone's average against the target, and where they gained or lost it. */
export function averages(race: Race): HTMLElement {
  const { country } = race, target = speedIn(country, race.config.target!), unit = speedUnit(country), last = race.checkpoints.length - 1;
  const cells = (e: Entry) => {
    const avg = race.average(e);
    if (avg === null) return [h('td', { colspan: race.checkpoints.length + 3 }, e.dq ? t(e.dq) : t('Out after {n}%', { n: Math.round(race.progress(e) * 100) }))];
    const v = speedIn(country, avg);
    return [h('td', {}, h('b', {}, num(v, 1))), h('td', {}, signed(v - target, 1)), ...race.misses(e).map((m) => h('td', {}, signed(m, 1))), h('td', {}, h('b', {}, t('{n} s', { n: num(race.off(e), 2) })))];
  };
  return h('div', { class: 'averages' }, h('p', {}, t('Target average {speed}. The smallest miss wins: how many seconds late (+) or early (−) you were at each check, averaged.', { speed: `${num(target, 1)} ${unit}` })),
    h('div', { class: 'averages-scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ...[t('Driver'), t('Average, {unit}', { unit }), t('Off target'), ...race.checkpoints.map((_, i) => (i === last ? t('Finish') : t('Check {n}', { n: i + 1 }))), t('Miss')].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, ...race.standings().map((e) => h('tr', { class: e.ai ? '' : 'me' }, h('th', { scope: 'row' }, whose(e)), ...cells(e)))))));
}

export function results(race: Race, player: Entry | null, again: () => void, garage: () => void, replay: () => void) {
  const order = race.standings();
  const focus = player ?? order[0];
  const over = focus.car.tumble !== null;
  const won = order[0] === focus && focus.finishTime !== null;
  const title = !player ? (focus.finishTime !== null ? t('{name} takes it', { name: focus.name }) : t('Nobody made it'))
    : over ? t('Over the edge') : focus.dq ? t('Disqualified') : focus.out ? t('Car is finished') : race.entries.length === 1 ? race.track.direction === 'downhill' ? t('Made it down') : t('Made it up') : won ? t('You win') : t('{name} wins', { name: order[0].name });
  const row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
  const card = (e: Entry) => h('div', { class: 'result-card' },
    h('h3', {}, whose(e), h('small', {}, e.car.spec.name)),
    h('dl', {},
      ...row(race.mode === 'chase' ? t('Result') : t('Time'), race.mode === 'chase' && !e.dq && race.verdict !== null ? scoreText(race, e) : e.finishTime !== null ? formatTime(e.finishTime) : e.dq ? t(e.dq) : t('Out after {n}%', { n: Math.round(race.progress(e) * 100) })),
      ...row(t('Top speed'), measure(speedText(race.country, e.topSpeed))),
      ...row(t('Drift points'), num(e.driftScore)),
      ...(e.penalty ? row(t('Resets'), `${e.penalty / RECOVERY_PENALTY} (+${e.penalty} s)`) : []),
      ...(e.car.tumble ? row(t('Barrel rolls'), String(e.car.tumble.rolls)) : []),
      ...row(t('Driver'), injury(e)),
      ...row(t('Repairs'), e.car.beyondRepair ? t('Write-off, {cost}', { cost: `$${num(e.car.spec.price)}` }) : repairBill(e) ? `$${num(repairBill(e))}` : t('None|repairs'))));
  return h('div', { class: 'overlay results', tabindex: -1 },
    h('h2', { class: over ? 'bad' : won ? 'good' : '' }, title),
    race.mode === 'regularity' && averages(race),
    h('div', { class: 'result-cards' }, ...order.map(card)),
    h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: again }, t('Run it again')), h('button', { type: 'button', 'data-key': 'replay', onclick: replay }, t('Watch replay')), h('button', { type: 'button', onclick: garage }, t('Back to garage'))));
}
