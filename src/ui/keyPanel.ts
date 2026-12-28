import { ACTIONS, bind, keyName, keysFor, resetKeys, type Action } from '../keys';
import { t } from '../text';
import { h } from './dom';

/** Can this page fill the screen by itself? iPhones only allow it from the home screen. */
export const canFill = () => document.fullscreenEnabled === true;
const installed = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;

/** Lists every action with its key. Click one, press a key. */
export function openKeys(closed: () => void) {
  let waiting: Action | null = null;
  const el = h('div', { class: 'overlay keypanel', role: 'dialog', 'aria-label': t('Controls') });
  const draw = (focus?: Action) => {
    el.replaceChildren(h('h2', {}, t('Controls')),
      h('div', { class: 'touch-only' }, h('p', {}, t('Steer with your left thumb and work the pedals with your right. Rest it between two pedals to press both. In replays, drag to look round, use two fingers to move, and pinch to zoom.')), !canFill() && !installed() && h('p', {}, t('To play full screen, add this page to your home screen and open it from there.'))),
      h('p', { class: 'keys-only' }, waiting ? t('Press the key you want. Esc cancels.') : t('Choose an action, then press a key. A key can only do one thing.')),
      h('div', { class: 'binds keys-only' }, ...(Object.keys(ACTIONS) as Action[]).map((a) => h('button', { type: 'button', 'data-act': a, 'aria-pressed': waiting === a, onclick: () => { waiting = a; draw(a); } },
        h('span', {}, t(ACTIONS[a][0])), h('kbd', {}, waiting === a ? t('press a key') : keysFor(a).map(keyName).join(t(' or ')) || t('not set'))))),
      h('p', { class: 'dim keys-only' }, t('Gamepad: triggers drive, A handbrake, X clutch, B nitrous, bumpers shift, Y reset, D-pad left rewinds, D-pad up racing line, Back camera, Start pause. The mouse wheel zooms.')),
      h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: close }, t('Done')), h('button', { type: 'button', class: 'keys-only', onclick: () => { resetKeys(); waiting = null; draw(); } }, t('Back to defaults'))));
    if (focus) el.querySelector<HTMLElement>(`[data-act="${focus}"]`)?.focus();
  };
  // Runs before the game sees the key.
  const grab = (e: KeyboardEvent) => {
    if (!waiting) { if (e.code === 'Escape') { e.stopImmediatePropagation(); close(); } return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    const a = waiting;
    waiting = null;
    if (e.code !== 'Escape' || a === 'pause') bind(a, e.code);
    draw(a);
  };
  function close() { removeEventListener('keydown', grab, true); el.remove(); closed(); }
  addEventListener('keydown', grab, true);
  draw();
  document.querySelector('#ui')!.append(el);
  el.querySelector<HTMLElement>('.go')?.focus();
}
