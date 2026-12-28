import { ACTIONS, bind, keyName, keysFor, resetKeys, type Action } from '../keys';
import { h } from './dom';

/** Lists every action with its key. Click one, press a key. */
export function openKeys(closed: () => void) {
  let waiting: Action | null = null;
  const el = h('div', { class: 'overlay keypanel', role: 'dialog', 'aria-label': 'Controls' });
  const draw = (focus?: Action) => {
    el.replaceChildren(h('h2', {}, 'Controls'), h('p', {}, waiting ? 'Press the key you want. Esc cancels.' : 'Choose an action, then press a key. A key can only do one thing.'),
      h('div', { class: 'binds' }, ...(Object.keys(ACTIONS) as Action[]).map((a) => h('button', { type: 'button', 'data-act': a, 'aria-pressed': waiting === a, onclick: () => { waiting = a; draw(a); } },
        h('span', {}, ACTIONS[a][0]), h('kbd', {}, waiting === a ? 'press a key' : keysFor(a).map(keyName).join(' or ') || 'not set')))),
      h('p', { class: 'dim' }, 'Gamepad: triggers drive, A handbrake, X clutch, B nitrous, bumpers shift, Y reset, D-pad left rewinds, D-pad up racing line, Back camera, Start pause. The mouse wheel zooms.'),
      h('div', { class: 'actions' }, h('button', { class: 'go', type: 'button', onclick: close }, 'Done'), h('button', { type: 'button', onclick: () => { resetKeys(); waiting = null; draw(); } }, 'Back to defaults')));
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
