import { MEDALS } from '../src/career/balance';
import { stockLot, TUNING, UPGRADES } from '../src/career/garage';
import { injuryFrom } from '../src/career/injury';
import { Rng } from '../src/sim/rng';
import { afterEach, describe, expect, it } from 'vitest';
import { CARS, ORIGIN_NAME } from '../src/sim/cars';
import { TYRES } from '../src/sim/conditions';
import { ANIMAL_NAME, COUNTRIES, ROAD_NAME } from '../src/sim/country';
import { siteName, type SiteKind } from '../src/sim/hazards';
import { RIVALS } from '../src/sim/names';
import { ACCENTS, COLORS, LIVERIES } from '../src/sim/paint';
import { ACTIONS } from '../src/keys';
import { LANGUAGES, measure, num, preferred, setLanguage, t, type Dictionary, type Lang } from '../src/text';

const files = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });
const read = (f: string) => files[`../${f}`];
/** Every string literal in the first argument of calls to `fn`, whichever way a condition goes. */
function calls(src: string, fn: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(new RegExp(`(?<![\\w.])${fn}\\(`, 'g'))) {
    let depth = 0, i = m.index + m[0].length, arg = '';
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "'") { const e = src.indexOf("'", i + 1); arg += src.slice(i, e + 1); i = e; continue; }
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c) && depth-- === 0) break;
      if (c === ',' && depth === 0) break;
      arg += c;
    }
    // What a condition compares with is not shown to anybody.
    for (const q of arg.replace(/[!=]==? '[^']*'/g, '').matchAll(/'([^']*)'/g)) out.push(q[1]);
  }
  return out;
}

/** Everything that can be asked for. */
function keysInUse(): Set<string> {
  const menu = read('src/ui/menu.ts'), keys = new Set<string>();
  for (const f of ['src/main.ts', 'src/keys.ts', 'src/ui/hud.ts', 'src/ui/results.ts', 'src/ui/replayBar.ts', 'src/ui/paintShop.ts', 'src/ui/keyPanel.ts', 'src/ui/touch.ts', 'src/ui/menu.ts', 'src/ui/career/hub.ts', 'src/career/world.ts']) calls(read(f), 't').forEach((k) => keys.add(k));
  calls(read('src/sim/race.ts').replace(/this\.say/g, 'say'), 'say').forEach((k) => keys.add(k));
  calls(read('src/career/career.ts'), 'tr').forEach((k) => keys.add(k));
  calls(read('src/career/career.ts').replace(/(this|c)\.note/g, 'note').replace('note(text: string', ''), 'note').forEach((k) => keys.add(k));
  for (const m of read('src/sim/race.ts').matchAll(/why = (?:won === cat \? )?'([^']+)'(?: : '([^']+)')?/g)) { keys.add(m[1]); if (m[2]) keys.add(m[2]); }
  calls(read('src/career/career.ts'), 'tell').forEach((k) => keys.add(k));
  for (const a of TUNING) for (const k of [a.name, a.low, a.high]) keys.add(k);
  for (const m of read('src/career/career.ts').matchAll(/s\.over = \{ won: \w+, text: '([^']+)'/g)) keys.add(m[1]);
  for (const u of UPGRADES) for (const k of [u.name, `${u.name} work`, ...u.levels]) keys.add(k);
  for (const k of ['Gentleman', 'Menace', 'Drifter', 'Rocket', ...MEDALS.map((m) => m.name)]) keys.add(k);
  for (const hit of [6, 10, 14, 20]) keys.add(injuryFrom(hit)!.name);
  for (let i = 0; i < 300; i++) for (const l of stockLot(new Rng(`${i}`), 2, () => 0)) keys.add(l.note);
  for (const m of menu.matchAll(/choice\((?:s, set, )?'\w+', '([^']+)'/g)) keys.add(m[1]);
  for (const m of menu.matchAll(/\[(?:'[\w-]*'|\d+|true|false|label\([^)]*\)|`[^`]*`|steer), '([^']+)'\]/g)) keys.add(m[1]);
  for (const m of menu.matchAll(/(?:race|drift|rally|regularity|timed|chase|battle): '([^']+)'/g)) keys.add(m[1]);
  for (const m of read('src/render/view.ts').match(/CAMERA_NAME[^{]*\{([^}]*)\}/)![1].matchAll(/'([^']+)'/g)) keys.add(m[1]);
  for (const [name] of Object.values(ACTIONS)) keys.add(name);
  for (const k of ['Space', 'Shift', 'Right Shift', 'Ctrl', 'Right Ctrl', 'Esc', 'Drove the wrong way', 'Pulled over by the police', 'Held by the police', 'Rewound', 'Factory colour', 'km/h', 'mph', 'kg', 'PS', 'hp', 'm', 'km', 'mi', 'ft', 'lb']) keys.add(k);
  for (const c of CARS) keys.add(c.blurb);
  for (const c of Object.values(COUNTRIES)) for (const k of [c.name, c.continent, c.blurb, ...c.year.map((q) => q.name)]) keys.add(k);
  for (const x of Object.values(TYRES)) keys.add(x.name === 'Snow' || x.name === 'Gravel' ? `${x.name}|tyre` : x.name);
  for (const list of [ORIGIN_NAME, ANIMAL_NAME, ROAD_NAME, LIVERIES]) for (const k of Object.values(list)) keys.add(k);
  for (const [, k] of [...COLORS, ...ACCENTS]) keys.add(k);
  for (const k of ['traffic', 'oncoming', 'roadworks', 'rocks', 'branch', 'spill', 'police', 'cyclist', 'hiker', 'pothole', 'sand'] as SiteKind[]) keys.add(siteName(k, COUNTRIES.japan));
  for (const r of Object.values(RIVALS)) keys.add(r.note);
  keys.delete(''); keys.delete('Num ');
  return keys;
}

const others = (Object.keys(LANGUAGES) as Lang[]).filter((l) => l !== 'en');
const book = async (l: Lang) => (await import(`../src/lang/${l}.ts`) as { default: Dictionary }).default;
const gaps = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  afterEach(() => setLanguage('en'));

  it('finds the text in the code', () => {
    const k = keysInUse();
    expect(k.size).toBeGreaterThan(350);
    for (const x of ['Hydroplaning', 'Split {n}: {gap} s down', 'Gearbox', 'Trackside', 'Potholes']) expect(k).toContain(x);
  });
  it.each(others)('%s covers all of it, with nothing left over', async (l) => {
    const d = await book(l), keys = keysInUse();
    expect([...keys].filter((k) => !d[k]?.trim())).toEqual([]);
    expect(Object.keys(d).filter((k) => !keys.has(k))).toEqual([]);
  });
  it.each(others)('%s keeps every gap to fill, and shows no markers', async (l) => {
    for (const [k, v] of Object.entries(await book(l))) {
      expect(gaps(v), k).toEqual(gaps(k));
      // Plural forms are the one place a | belongs, and only for a number the text has.
      for (const m of v.matchAll(/\{(\w+)#[^|{}]+\|[^|{}]+\|[^|{}]+\}/g)) expect(gaps(k), k).toContain(m[1]);
      expect(v.replace(/\{\w+#[^|{}]+\|[^|{}]+\|[^|{}]+\}/g, '')).not.toMatch(/[|#]/);
    }
  });

  it('fills gaps, translates what is marked, and falls back to English', async () => {
    expect(t('None|fog')).toBe('None');
    expect(t('{animal} bolted', { animal: '@Deer' })).toBe('Deer bolted');
    await setLanguage('ja');
    expect(t('{animal} bolted', { animal: '@Deer' })).toBe('鹿が逃げ出した');
    expect(t('Something nobody has translated {n}', { n: 3 })).toBe('Something nobody has translated 3');
    await setLanguage('de');
    expect(num(1234.5, 1)).toBe('1.234,5');
  });

  it('picks the right plural', async () => {
    await setLanguage('ru');
    expect([1, 2, 5, 11, 21, 22, 112].map((n) => t('{n} days', { n }))).toEqual(['1 день', '2 дня', '5 дней', '11 дней', '21 день', '22 дня', '112 дней']);
    expect(t('{n} points', { n: num(1201) })).toBe(`${num(1201)} очко`);
    expect(t('{n} points', { n: num(2.5, 1) })).toBe('2,5 очка');
  });

  it('writes units the local way, and leaves names alone', async () => {
    await setLanguage('ru');
    expect(measure('100 km/h')).toBe('100 км/ч');
    expect(measure('1060 kg')).toBe(`${num(1060)} кг`);
    expect(measure('Sam')).toBe('Sam');
    expect(t('Speed trap: {speed}', { speed: '100 km/h' })).toBe('Радар: 100 км/ч');
    expect(t('Average, {unit}', { unit: 'km/h' })).toBe('Средняя, км/ч');
  });

  it('follows the browser', () => {
    expect(preferred(['fr-CA', 'en'])).toBe('fr');
    expect(preferred(['pt-PT'])).toBe('pt-BR');
    expect(preferred(['nl', 'ja-JP', 'en'])).toBe('ja');
    expect(preferred(['zh-CN', 'en'])).toBe('zh-Hans');
    expect(preferred(['en-CA', 'fr-CA'])).toBe('en');
    expect(preferred(['nl'])).toBe('en');
    expect(preferred([])).toBe('en');
  });
});
