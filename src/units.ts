/** How the player wants things measured. The sim itself is always metric. */
export type Units = 'auto' | 'metric' | 'imperial';
export type Power = 'ps' | 'hp';

const now: { units: Units; power: Power } = { units: 'auto', power: 'ps' };
export function useUnits(s: { units: Units; power: Power }) { now.units = s.units; now.power = s.power; }

export const imperial = () => now.units === 'imperial';
/** Speeds in mph? Left on auto, whatever the road signs in that country say. */
export const inMph = (country: { mph?: boolean }) => (now.units === 'auto' ? !!country.mph : imperial());
export const speedIn = (country: { mph?: boolean }, ms: number) => ms * (inMph(country) ? 2.23694 : 3.6);
export const speedUnit = (country: { mph?: boolean }) => (inMph(country) ? 'mph' : 'km/h');
/** Tyres and brakes, from °C. */
export const degrees = (c: number) => (imperial() ? c * 1.8 + 32 : c);

const FEET = 3.28084;
/** A figure as written by the game, in the unit the player asked for, with the decimals it deserves. */
export function convert(n: number, unit: string): [number, string, number] {
  switch (unit) {
    case 'PS': return now.power === 'hp' ? [n * 0.98632, 'hp', 0] : [n, unit, 0];
    case 'km/h': return imperial() ? [n / 1.609344, 'mph', 0] : [n, unit, 0];
    case 'mph': return now.units === 'metric' ? [n * 1.609344, 'km/h', 0] : [n, unit, 0];
    case 'kg': return imperial() ? [n * 2.20462, 'lb', 0] : [n, unit, 0];
    case 'km': return imperial() ? [n / 1.609344, 'mi', 1] : [n, unit, 1];
    // Nobody reads 197 ft off a sign.
    case 'm': return imperial() ? [n * FEET < 60 ? n * FEET : Math.round((n * FEET) / 10) * 10, 'ft', 0] : [n, unit, 0];
    default: return [n, unit, 0];
  }
}
