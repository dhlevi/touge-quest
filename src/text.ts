import { convert } from './units';

/**
 * Words on screen, in the player's language. Keys are the English text itself, so anything not translated
 * yet simply shows in English. No DOM and no game state: safe to use anywhere outside src/sim, which
 * passes keys along instead (see Notice in sim/race.ts).
 */
export type Lang = 'en' | 'fr' | 'de' | 'es' | 'pt-BR' | 'it' | 'ru' | 'ja' | 'ko' | 'zh-Hans';
export type Dictionary = Record<string, string>;

/** What each language calls itself. */
export const LANGUAGES: Record<Lang, string> = { en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', 'pt-BR': 'Português (Brasil)', ru: 'Русский', ja: '日本語', ko: '한국어', 'zh-Hans': '简体中文' };
const LOAD: Record<Exclude<Lang, 'en'>, () => Promise<{ default: Dictionary }>> = {
  fr: () => import('./lang/fr'), de: () => import('./lang/de'), es: () => import('./lang/es'), 'pt-BR': () => import('./lang/pt-BR'), ja: () => import('./lang/ja'),
  it: () => import('./lang/it'), ru: () => import('./lang/ru'), ko: () => import('./lang/ko'), 'zh-Hans': () => import('./lang/zh-Hans'),
};

let lang: Lang = 'en', words: Dictionary = {};
export const language = () => lang;

export async function setLanguage(l: Lang) {
  words = l === 'en' ? {} : (await LOAD[l]()).default;
  lang = l;
}

/** The first language someone reads that the game has, going by their browser. Any Portuguese is better than English to a Portuguese reader, and the same goes for Chinese. */
export function preferred(wanted: readonly string[]): Lang {
  const have = Object.keys(LANGUAGES) as Lang[];
  for (const w of wanted) {
    const hit = have.find((l) => l.toLowerCase() === w.toLowerCase()) ?? have.find((l) => l.split('-')[0] === w.toLowerCase().split('-')[0]);
    if (hit) return hit;
  }
  return 'en';
}

/**
 * Translate. `{name}` takes a value from `vars`; a value starting with @ is itself translated, and a
 * measurement gets its unit translated. Anything after
 * a | in a key only tells apart two uses of the same English word, and is never shown. A translation can
 * pick a word to suit a number, for languages where one and many are not enough: `{n} {n#день|дня|дней}`
 * gives the forms for 1, 2 and 5.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const text = words[key] ?? key.replace(/\|.*$/, '');
  return vars ? text.replace(/\{(\w+)#([^|}]*)\|([^|}]*)\|([^}]*)\}/g, (_, k: string, one: string, few: string, many: string) => ({ one, many } as Record<string, string>)[amount(vars[k])] ?? few).replace(/\{(\w+)\}/g, (all, k: string) => { const v = vars[k]; return v === undefined ? all : typeof v === 'string' && v.startsWith('@') ? t(v.slice(1)) : measure(String(v)); }) : text;
}

/**
 * A measurement, in the units the player chose and the way the language writes them. Takes plain digits: "100 km/h",
 * "1060 kg", "1.9 km". A unit alone is only translated.
 */
export const measure = (s: string) => s.replace(/^(?:(-?[\d.]+) )?(km\/h|mph|kg|PS|km|m)$/, (_, n: string | undefined, unit: string) => {
  if (n === undefined) return t(unit);
  const [value, to, digits] = convert(Number(n), unit);
  return `${num(value, digits)} ${t(to)}`;
});

/** Which plural a number takes. Numbers may arrive already written out ("1 200", "2,5"). Fractions take the same form as "few". */
const amount = (v: string | number) => new Intl.PluralRules(lang).select(typeof v === 'number' ? v : parseFloat(v.replace(/\s/g, '').replace(',', '.')));

/** A number the way the language writes it. */
export const num = (n: number, digits = 0) => n.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
