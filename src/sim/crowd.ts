import type { Track } from './track';

/** A stretch of road with people watching from behind the barrier. */
export interface Stand { s0: number; s1: number; /** 0 left, 1 right. */ side: 0 | 1; /** How many people. */ people: number }

/** Drift points earned in front of a crowd count for more. */
export const CROWD_BONUS = 1.5;

/** Where people gather, best corners first. `size` 0..1: how much of a draw tonight is. */
export function placeCrowd(track: Track, size: number): Stand[] {
  if (size <= 0) return [];
  const spots = track.corners
    .filter((c) => (c.kind === 'hairpin' || c.kind === 'tight') && c.start > track.startS + 40 && c.end < track.finishS)
    .sort((a, b) => b.angle - a.angle)
    .slice(0, Math.max(1, Math.round((track.finishS - track.startS) / 1000 * (0.6 + 3.2 * size))));
  // They stand on the outside, where the view is.
  return spots.map((c) => ({ s0: c.start - 4, s1: c.end + 4, side: c.dir > 0 ? 0 : 1, people: Math.round(5 + 24 * size * Math.min(1.3, c.angle / 130)) }));
}
