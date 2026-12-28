import { ACCENTS, COLORS, LIVERIES, type LiveryId, type Paint } from '../sim/paint';
import { t } from '../text';
import { h } from './dom';

export const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Colour, livery and livery colour. `set` gets the whole paint job. */
export function paintShop(paint: Paint | undefined, stock: number, set: (p: Paint | undefined) => void, off = false): HTMLElement {
  const now: Paint = paint ?? { color: stock, livery: 'none', accent: ACCENTS[0][0] };
  const change = (p: Partial<Paint>) => { const n = { ...now, ...p }; set(n.color === stock && n.livery === 'none' ? undefined : n); };
  const swatches = (label: string, key: 'color' | 'accent', list: [number, string][]) => h('fieldset', { class: 'choice' }, h('legend', {}, label), h('div', { class: 'swatches' }, ...list.map(([c, name]) =>
    h('button', { type: 'button', class: 'swatch', disabled: off, style: `--paint:${hex(c)}`, title: t(name), 'aria-label': t(name), 'aria-pressed': now[key] === c, 'data-key': `paint-${key}-${c}`, onclick: () => change({ [key]: c }) }))));
  return h('div', { class: 'paint-shop' },
    swatches(t('Colour'), 'color', [[stock, 'Factory colour'], ...COLORS.filter(([c]) => c !== stock)]),
    h('fieldset', { class: 'choice' }, h('legend', {}, t('Livery')), h('div', {}, ...(Object.keys(LIVERIES) as LiveryId[]).map((l) => h('button', { type: 'button', disabled: off, 'aria-pressed': now.livery === l, 'data-key': `paint-livery-${l}`, onclick: () => change({ livery: l }) }, t(LIVERIES[l]))))),
    ...(now.livery === 'none' ? [] : [swatches(t('Livery colour'), 'accent', ACCENTS)]));
}
