export interface Injury { name: string; days: number; /** 0..1, passed to the car as Vehicle.handicap. */ severity: number }

const TABLE: { over: number; name: string; days: number; severity: number }[] = [
  { over: 18, name: 'Broken arm', days: 9, severity: 0.65 },
  { over: 13, name: 'Cracked collarbone', days: 6, severity: 0.45 },
  { over: 9, name: 'Bruised ribs', days: 4, severity: 0.28 },
  { over: 5.5, name: 'Stiff neck', days: 2, severity: 0.12 },
];

/** Outcome of the worst hit of a race, m/s, after whatever a cage soaks up. */
export function injuryFrom(hit: number, cage = 0): Injury | null {
  const g = hit * (1 - cage * 0.6);
  const t = TABLE.find((x) => g >= x.over);
  return t ? { name: t.name, days: t.days, severity: t.severity } : null;
}

/** A second injury on top of a first is worse than either. */
export function combine(a: Injury | null, b: Injury | null): Injury | null {
  if (!a || !b) return a ?? b;
  const [w, l] = a.severity >= b.severity ? [a, b] : [b, a];
  return { name: w.name, days: Math.min(14, w.days + Math.ceil(l.days / 2)), severity: Math.min(0.85, w.severity + l.severity * 0.4) };
}
