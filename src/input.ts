import { actionFor, keysFor, type Action } from './keys';
import { approach, clamp } from './sim/math';
import type { Controls } from './sim/vehicle';

const PRESSES = ['pause', 'recover', 'camera', 'mute', 'watch', 'line', 'rewind', 'zoomIn', 'zoomOut', 'tiltUp', 'tiltDown', 'photo'] as const satisfies Action[];
type Press = (typeof PRESSES)[number];

/** Keyboard and gamepad, merged into the sim's Controls. */
export class Input {
  private down = new Set<string>();
  private steer = 0;
  private shift = 0;
  /** Right stick, for turning a free camera. */
  readonly look = { x: 0, y: 0 };
  private padButtons: boolean[] = [];
  onAction: (a: Press) => void = () => {};

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const a = actionFor(e.code);
      if (!a) return;
      // Keep the page still, but let a focused button have its Space and Enter.
      if (!(e.target instanceof HTMLButtonElement)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      if (a === 'shiftUp') this.shift = 1;
      if (a === 'shiftDown') this.shift = -1;
      if ((PRESSES as readonly Action[]).includes(a)) this.onAction(a as Press);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  private held(a: Action) { return keysFor(a).some((c) => this.down.has(c)); }

  /** Up or down, for a free camera: the shift keys, held. */
  lift() {
    const pad = navigator.getGamepads?.().find((g) => g?.connected && g.mapping === 'standard');
    return (this.held('shiftUp') || pad?.buttons[5].pressed ? 1 : 0) - (this.held('shiftDown') || pad?.buttons[4].pressed ? 1 : 0);
  }

  /** Call once per rendered frame. */
  read(dt: number, out: Controls) {
    const want = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
    // Keys are on/off, so wind the wheel on, snap it back through centre, and release quickly.
    const rate = want === 0 ? 7 : Math.sign(want) !== Math.sign(this.steer) ? 9 : 4.2;
    this.steer = approach(this.steer, want, rate * dt);
    out.steer = this.steer;
    out.throttle = this.held('throttle') ? 1 : 0;
    out.brake = this.held('brake') ? 1 : 0;
    out.handbrake = this.held('handbrake');
    out.clutch = this.held('clutch') ? 1 : 0;
    out.nitrous = this.held('nitrous');

    const pad = navigator.getGamepads?.().find((g) => g?.connected && g.mapping === 'standard');
    this.look.x = this.look.y = 0;
    if (pad) {
      for (const [k, v] of [['x', pad.axes[2]], ['y', pad.axes[3]]] as const) this.look[k] = Math.abs(v ?? 0) > 0.12 ? v : 0;
      const x = pad.axes[0], dead = 0.1;
      if (Math.abs(x) > dead) out.steer = clamp(Math.sign(x) * Math.pow((Math.abs(x) - dead) / (1 - dead), 1.4), -1, 1);
      out.throttle = Math.max(out.throttle, pad.buttons[7].value);
      out.brake = Math.max(out.brake, pad.buttons[6].value);
      out.handbrake ||= pad.buttons[0].pressed;
      if (pad.buttons[2].pressed) out.clutch = 1;
      out.nitrous ||= pad.buttons[1].pressed;
      const edge = (i: number, f: () => void) => { if (pad.buttons[i]?.pressed && !this.padButtons[i]) f(); };
      edge(5, () => { this.shift = 1; }); edge(4, () => { this.shift = -1; });
      for (const [i, a] of [[3, 'recover'], [9, 'pause'], [8, 'camera'], [12, 'line'], [14, 'rewind']] as const) edge(i, () => this.onAction(a));
      this.padButtons = pad.buttons.map((b) => b.pressed);
    }
    out.shift = this.shift;
    this.shift = 0;
  }
}
