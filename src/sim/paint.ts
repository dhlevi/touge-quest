import type { Rng } from './rng';

/** How a car is painted. `accent` is the colour of the livery. */
export interface Paint { color: number; livery: LiveryId; accent: number }
export type LiveryId = 'none' | 'twin' | 'offset' | 'shoulder' | 'twotone' | 'slash' | 'number' | 'check';

export const LIVERIES: Record<LiveryId, string> = {
  none: 'Plain', twin: 'Twin stripes', offset: 'Offset stripe', shoulder: 'Shoulder lines', twotone: 'Two-tone', slash: 'Slashes', number: 'Race number', check: 'Chequered roof',
};
export const COLORS: [number, string][] = [
  [0xf1efe6, 'White'], [0xb9bfc2, 'Silver'], [0x5b6166, 'Gunmetal'], [0x1b1d21, 'Black'], [0xb3202a, 'Red'], [0xe8612c, 'Orange'], [0xe3b81f, 'Yellow'],
  [0x2f7a45, 'Green'], [0x1d4a3a, 'Dark green'], [0x3f8fb5, 'Sky blue'], [0x2146a8, 'Blue'], [0x5b3b7a, 'Purple'], [0xd98aa5, 'Pink'], [0x7a5a3c, 'Bronze'],
];
export const ACCENTS: [number, string][] = [[0xf4f3ec, 'White'], [0x17191c, 'Black'], [0xc4202a, 'Red'], [0xd9a52a, 'Gold'], [0x2f6fc0, 'Blue']];

/** What a local has done to their car: often nothing. */
export function someonesPaint(rng: Rng, stock: number): Paint {
  const color = rng.chance(0.45) ? stock : rng.pick(COLORS)[0], dark = ((color >> 16) & 255) * 0.3 + ((color >> 8) & 255) * 0.59 + (color & 255) * 0.11 < 110;
  return { color, livery: rng.chance(0.55) ? 'none' : rng.pick(['twin', 'offset', 'shoulder', 'twotone', 'slash', 'number'] as const), accent: dark ? ACCENTS[0][0] : ACCENTS[1][0] };
}
