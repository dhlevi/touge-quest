import { afterEach, describe, expect, it } from 'vitest';
import { measure, setLanguage, t } from '../src/text';
import { degrees, speedIn, speedUnit, useUnits } from '../src/units';

const england = { mph: true }, japan = {};
describe('units', () => {
  afterEach(async () => { useUnits({ units: 'auto', power: 'ps' }); await setLanguage('en'); });

  it('follow the country unless told otherwise', () => {
    const speeds = () => [england, japan].map((c) => `${Math.round(speedIn(c, 27.78))} ${speedUnit(c)}`);
    expect(speeds()).toEqual(['62 mph', '100 km/h']);
    useUnits({ units: 'metric', power: 'ps' });
    expect(speeds()).toEqual(['100 km/h', '100 km/h']);
    useUnits({ units: 'imperial', power: 'ps' });
    expect(speeds()).toEqual(['62 mph', '62 mph']);
  });
  it('convert everything written on screen', () => {
    useUnits({ units: 'imperial', power: 'hp' });
    expect(['100 km/h', '1060 kg', '1.9 km', '30 m', '10 m', '205 PS', '62 mph'].map(measure)).toEqual(['62 mph', '2,337 lb', '1.2 mi', '100 ft', '33 ft', '202 hp', '62 mph']);
    expect(t('Police {gap} behind', { gap: '60 m' })).toBe('Police 200 ft behind');
    expect(degrees(100)).toBe(212);
    useUnits({ units: 'metric', power: 'ps' });
    expect(['62 mph', '1060 kg', '1.9 km', '205 PS'].map(measure)).toEqual(['100 km/h', '1,060 kg', '1.9 km', '205 PS']);
  });
  it('keep power separate, for metric countries that count in hp', () => {
    useUnits({ units: 'metric', power: 'hp' });
    expect([measure('205 PS'), measure('100 km/h')]).toEqual(['202 hp', '100 km/h']);
  });
  it('do not touch a unit by itself, or convert twice', async () => {
    useUnits({ units: 'imperial', power: 'hp' });
    expect(t('speeds in {unit}', { unit: 'km/h' })).toBe('speeds in km/h');
    expect(measure(measure('1060 kg'))).toBe('2,337 lb');
    await setLanguage('de');
    expect(measure('1.9 km')).toBe('1,2 mi');
  });
});
