/** Keyboard bindings, shared by the input reader and every bit of UI that names a key. */

import { t } from './text';

export const ACTIONS = {
  throttle: ['Throttle', ['ArrowUp', 'KeyW']], brake: ['Brake and reverse', ['ArrowDown', 'KeyS']], left: ['Steer left', ['ArrowLeft', 'KeyA']], right: ['Steer right', ['ArrowRight', 'KeyD']],
  handbrake: ['Handbrake', ['Space']], shiftUp: ['Shift up', ['KeyE']], shiftDown: ['Shift down', ['KeyQ']], clutch: ['Clutch (hold)', ['ShiftLeft', 'ShiftRight']], nitrous: ['Nitrous', ['KeyF']],
  rewind: ['Rewind', ['KeyZ']], recover: ['Reset to road', ['KeyR']], line: ['Racing line', ['KeyL']], camera: ['Camera angle', ['KeyC']], zoomIn: ['Camera closer', ['Equal', 'NumpadAdd']], zoomOut: ['Camera further away', ['Minus', 'NumpadSubtract']], tiltUp: ['Camera higher', ['BracketRight']], tiltDown: ['Camera lower', ['BracketLeft']], watch: ['Switch car when watching', ['KeyV']],
  photo: ['Hide everything, in replays', ['KeyH']], pause: ['Pause', ['Escape', 'KeyP']], mute: ['Mute', ['KeyM']],
} as const satisfies Record<string, readonly [string, readonly string[]]>;
export type Action = keyof typeof ACTIONS;

const STORE = 'touge-quest:keys';
const defaults = () => Object.fromEntries(Object.entries(ACTIONS).map(([a, [, k]]) => [a, [...k]])) as Record<Action, string[]>;

function load(): Record<Action, string[]> {
  try { return { ...defaults(), ...(JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Record<Action, string[]>>) }; } catch { return defaults(); }
}
let bound = load();
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(bound)); } catch { /* storage may be blocked */ } };

export const keysFor = (a: Action) => bound[a];
export const actionFor = (code: string) => (Object.keys(bound) as Action[]).find((a) => bound[a].includes(code));

/** Bind one key to an action, taking it from whatever had it. */
export function bind(a: Action, code: string) {
  for (const k of Object.keys(bound) as Action[]) bound[k] = bound[k].filter((c) => c !== code);
  bound[a] = [code];
  save();
}
export function resetKeys() { bound = defaults(); save(); }

const NAMES: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Alt', AltRight: 'Right Alt', MetaLeft: 'Cmd', MetaRight: 'Right Cmd', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\' };
export const keyName = (code: string) => t(NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num '));
/** Is a finger, rather than a key or a pad, what was last used? Hints and controls follow it. */
let touch = false;
export const touching = () => touch;
export function setTouching(on: boolean) {
  touch = on;
  document.documentElement.classList.toggle('touch', on);
}
const DRAWN: Partial<Record<Action, string>> = { rewind: '↺', line: '〜' };
/** First key for an action, for hints, or what is drawn on its button. */
export const label = (a: Action) => (touch && DRAWN[a] ? DRAWN[a] : bound[a][0] ? keyName(bound[a][0]) : t('not set'));
