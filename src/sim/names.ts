import { countryOf, type CountryId } from './country';
import type { DriverProfile } from './driver';
import { Rng } from './rng';

const HEAD = ['Kuro', 'Aka', 'Shira', 'Kitsune', 'Oni', 'Taka', 'Kiri', 'Hebi', 'Yuki', 'Kaze', 'Tsuki', 'Ishi', 'Sugi', 'Karasu', 'Nagi', 'Fuka'];
const TAIL = ['tani', 'zaka', 'mine', 'mori', 'sawa', 'ne', 'taki', 'iwa', 'hara', 'kawa', 'dake', 'yama'];

/** Every seed gets a pass name and a route number. */
export function passIdentity(seed: string, country?: CountryId, coast = false): { name: string; route: number } {
  const r = new Rng(seed + ':name'), c = countryOf(country);
  if (coast) return { name: c.coast.pass(r.pick(c.coast.words)), route: r.int(11, 399) };
  if (c.words.length) return { name: c.pass(r.pick(c.words)), route: r.int(11, 399) };
  return { name: r.pick(HEAD) + r.pick(TAIL), route: r.int(11, 399) };
}

export type RivalId = 'rookie' | 'regular' | 'ace';
export const RIVALS: Record<RivalId, DriverProfile & { note: string }> = {
  rookie: { name: 'Shun', skill: 0.2, aggression: 0.85, note: 'New licence, no fear.' },
  regular: { name: 'Reiko', skill: 0.62, aggression: 0.45, note: 'Here every Saturday.' },
  ace: { name: 'Old Man Goto', skill: 0.97, aggression: 0.4, note: 'Delivers rice. Never loses.' },
};
