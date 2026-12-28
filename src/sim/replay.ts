import { RacingLine } from './driver';
import { Race, type RaceConfig } from './race';
import { RoadSurface } from './conditions';
import { Track } from './track';
import type { Assists, Controls } from './vehicle';

/**
 * Two things that fall out of the sim being repeatable.
 *
 * A Recording is just the race config and what the player did at every step: feeding
 * it back through a new Race plays the same race. A Rewinder keeps recent snapshots
 * of a live race so it can be put back to one.
 */

const PER_STEP = 8;

export class Recording {
  private data = new Float64Array(PER_STEP * 4096);
  steps = 0;
  constructor(readonly config: RaceConfig, readonly assists: Assists) {}

  push(c: Controls, recover: boolean) {
    if ((this.steps + 1) * PER_STEP > this.data.length) { const d = new Float64Array(this.data.length * 2); d.set(this.data); this.data = d; }
    this.data.set([c.steer, c.throttle, c.brake, c.handbrake ? 1 : 0, c.shift, c.clutch, c.nitrous ? 1 : 0, recover ? 1 : 0], this.steps++ * PER_STEP);
  }
  /** Load step `i` into `c`. Returns whether the car was reset on that step. */
  read(i: number, c: Controls): boolean {
    const o = i * PER_STEP, d = this.data, past = i >= this.steps;
    c.steer = past ? 0 : d[o]; c.throttle = past ? 0 : d[o + 1]; c.brake = past ? 0 : d[o + 2]; c.handbrake = !past && d[o + 3] > 0;
    c.shift = past ? 0 : d[o + 4]; c.clutch = past ? 0 : d[o + 5]; c.nitrous = !past && d[o + 6] > 0;
    return !past && d[o + 7] > 0;
  }
  cut(steps: number) { this.steps = Math.min(this.steps, steps); }

  /** The same race again, ready to be stepped with `read`. */
  race(): Race {
    const r = new Race(this.config);
    if (!r.entries[0].ai) r.entries[0].car.assists = { ...this.assists };
    return r;
  }
}

/** Objects that never change during a race, or that are restored by hand. */
const shared = (v: object) => v instanceof Track || v instanceof RacingLine || v instanceof RoadSurface || v instanceof Float64Array || Object.isFrozen(v);

/** Deep copy of live state, keeping prototypes and any object that is reached twice. */
function copy<T>(v: T, seen: Map<object, unknown>, keep: Set<object>): T {
  if (typeof v !== 'object' || v === null || typeof v === 'function') return v;
  if (keep.has(v) || shared(v)) return v;
  const had = seen.get(v);
  if (had) return had as T;
  if (v instanceof Map) { const m = new Map(); seen.set(v, m); v.forEach((x, k) => m.set(k, copy(x, seen, keep))); return m as T; }
  const out = Array.isArray(v) ? [] : Object.create(Object.getPrototypeOf(v)) as object;
  seen.set(v, out);
  for (const k of Object.keys(v)) (out as Record<string, unknown>)[k] = copy((v as Record<string, unknown>)[k], seen, keep);
  return out as T;
}

interface Snapshot { step: number; time: number; phase: Race['phase']; entries: unknown[]; sites: unknown; surface: ReturnType<RoadSurface['capture']>; barriers: string[]; rest: Record<string, unknown> }
/** Race fields that change as it runs, besides the cars and the road. */
const REST = ['looked', 'notices', 'paper', 'scared', 'late', 'clear'];

const EVERY = 60;
const KEEP = 26;

export class Rewinder {
  private snaps: Snapshot[] = [];
  /** @param every steps between snapshots @param most how many to hold on to */
  constructor(private race: Race, private every = EVERY, private most = KEEP) {}

  private keep() { return new Set<object>([this.race.config, ...this.race.entries.flatMap((e) => [e.car.spec, e.car.tyre, ...(e.ai ? [e.ai.profile] : [])])]); }

  /** Call once per sim step, before it runs. */
  tick(step: number) {
    // Playing a stretch again after jumping back: it is already here.
    if (step % this.every || (this.snaps.at(-1)?.step ?? -1) >= step) return;
    const { race } = this, keep = this.keep(), seen = new Map<object, unknown>();
    this.snaps.push({
      step, time: race.time, phase: race.phase, entries: race.entries.map((e) => copy(e, seen, keep)), sites: copy(race.road.sites, seen, keep),
      surface: race.surface.capture(), barriers: race.track.barriers.map((b) => b.join()),
      rest: Object.fromEntries(REST.map((k) => [k, copy((race as unknown as Record<string, unknown>)[k], seen, keep)])),
    });
    if (this.snaps.length > this.most) this.snaps.shift();
  }

  /** Put the race back by at least `seconds`. Returns the step to resume from, or null if there is no history. */
  back(seconds: number): number | null {
    const { race } = this, at = race.time - seconds;
    while (this.snaps.length > 1 && this.snaps[this.snaps.length - 1].time > at) this.snaps.pop();
    const s = this.snaps.pop();
    if (!s) return null;
    this.restore(s);
    return s.step;
  }

  /** The step `jump` would land on. */
  latest(step: number): number | null { return this.snaps.filter((x) => x.step <= step).at(-1)?.step ?? null; }

  /** For recordings, where what comes next is already known: go to the last snapshot at or before `step`. */
  jump(step: number): number | null {
    const s = this.snaps.filter((x) => x.step <= step).at(-1);
    if (!s) return null;
    this.restore(s);
    return s.step;
  }

  private restore(s: Snapshot) {
    const { race } = this;
    const keep = this.keep(), seen = new Map<object, unknown>();
    race.time = s.time; race.phase = s.phase;
    // Others hold references to these cars, so refill them in place.
    s.entries.forEach((saved, i) => {
      const live = race.entries[i], from = saved as Race['entries'][number];
      seen.set(from.car, live.car); if (from.ai) seen.set(from.ai, live.ai);
    });
    s.entries.forEach((saved, i) => {
      const live = race.entries[i], from = saved as Race['entries'][number];
      for (const [to, src] of [[live.car, from.car], [live.ai, from.ai], [live, from]] as const) {
        if (!to || !src) continue;
        for (const k of Object.keys(src)) {
          if (to === live && (k === 'car' || k === 'ai')) continue;
          (to as unknown as Record<string, unknown>)[k] = copy((src as unknown as Record<string, unknown>)[k], seen, keep);
        }
      }
    });
    race.road.sites.splice(0, Infinity, ...(copy(s.sites, seen, keep) as Race['road']['sites']));
    for (const k of REST) (race as unknown as Record<string, unknown>)[k] = copy(s.rest[k], seen, keep);
    race.surface.restore(s.surface);
    s.barriers.forEach((b, i) => { race.track.barriers[i].splice(0, Infinity, ...(b.split(',') as Race['track']['barriers'][0])); });
  }
}
