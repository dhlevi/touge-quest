import { clamp01 } from './sim/math';
import type { Vehicle } from './sim/vehicle';

/** Synthesised engine, tyres, wind and impacts. No samples. */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private osc: OscillatorNode[] = [];
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private squeal!: GainNode;
  private squealFilter!: BiquadFilterNode;
  private wind!: GainNode;
  private hiss!: GainNode;
  private wail!: GainNode;
  private siren!: OscillatorNode;
  private windFilter!: BiquadFilterNode;
  private noise!: AudioBuffer;
  muted = false;

  /** Browsers only allow sound after a user gesture, so call this from a click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    this.master = gain(ctx, this.muted ? 0 : 0.5, ctx.destination);
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineGain = gain(ctx, 0, this.master);
    this.engineFilter.connect(this.engineGain);
    for (const [type, level] of [['sawtooth', 0.4], ['square', 0.22], ['sawtooth', 0.16]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.connect(gain(ctx, level, this.engineFilter));
      o.start();
      this.osc.push(o);
    }
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type: BiquadFilterType, f: number, q: number) => {
      const s = ctx.createBufferSource(), bf = ctx.createBiquadFilter(), g = gain(ctx, 0, this.master);
      s.buffer = this.noise; s.loop = true; bf.type = type; bf.frequency.value = f; bf.Q.value = q;
      s.connect(bf).connect(g); s.start();
      return { g, bf };
    };
    ({ g: this.squeal, bf: this.squealFilter } = loop('bandpass', 950, 7));
    this.hiss = loop('bandpass', 2400, 0.6).g;
    this.wail = gain(ctx, 0, this.master);
    this.siren = ctx.createOscillator();
    this.siren.type = 'triangle';
    this.siren.connect(this.wail);
    this.siren.start();
    ({ g: this.wind, bf: this.windFilter } = loop('lowpass', 420, 0.5));
  }

  /** @param police how close a siren is, 0..1 */
  update(v: Vehicle | null, loose: boolean, police = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = 0.03;
    if (!v) { for (const g of [this.engineGain, this.squeal, this.wind, this.hiss, this.wail]) g.gain.setTargetAtTime(0, t, 0.08); return; }
    // Two notes, turn and turn about.
    this.wail.gain.setTargetAtTime(police * police * 0.16, t, 0.1);
    this.siren.frequency.setTargetAtTime(t % 1.1 < 0.55 ? 760 : 580, t, 0.02);
    const f = Math.max(20, v.rpm / 30), load = v.throttleApplied;
    [1, 0.5, 2.01].forEach((m, i) => this.osc[i].frequency.setTargetAtTime(f * m, t, k));
    this.engineFilter.frequency.setTargetAtTime(320 + f * 5 + load * 1500, t, k);
    this.engineGain.gain.setTargetAtTime(v.rpm < 100 ? 0 : 0.13 + load * 0.17, t, k);
    const slip = Math.max(...v.wheels.map((w) => clamp01((w.slip - 0.85) * 0.9) * clamp01(w.slipSpeed / 5) * clamp01(w.load / 2500)));
    this.squeal.gain.setTargetAtTime(slip * (loose ? 0.08 : 0.42), t, 0.05);
    this.squealFilter.frequency.setTargetAtTime(loose ? 380 : 800 + v.speed * 14, t, 0.05);
    // Wind roar climbs steeply, in volume and pitch, so speed can be heard as well as seen.
    const rush = clamp01(v.speed / 38);
    this.wind.gain.setTargetAtTime(rush * rush * 0.6, t, 0.1);
    this.windFilter.frequency.setTargetAtTime(260 + rush * 1500, t, 0.1);
    // Water or snow thrown up under the car, with a thud as it goes in.
    const deep = v.tumble ? 0 : Math.max(...v.wheels.map((w) => Math.max(w.water, w.snow * 4))) * clamp01(v.speed / 22);
    this.hiss.gain.setTargetAtTime(clamp01(deep) * 0.5, t, 0.03);
    if (deep > 0.45 && this.wasDeep < 0.2) this.thump(0.25 * clamp01(deep));
    this.wasDeep = deep;
    if (v.grind > 0.3) this.thump(0.16);
    for (const hit of v.impacts) if (hit.speed > 1.2) this.thump(Math.min(1, hit.speed / 14));
  }

  private wasDeep = 0;
  private lastThump = 0;
  private thump(power: number) {
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastThump < 0.05) return;
    this.lastThump = t;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = gain(ctx, power * 1.3, this.master);
    s.buffer = this.noise; f.type = 'lowpass';
    f.frequency.setValueAtTime(2600 * power + 300, t);
    f.frequency.exponentialRampToValueAtTime(90, t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + power * 0.35);
    s.connect(f).connect(g);
    s.start(t, Math.random()); s.stop(t + 0.7);
  }

  beep(high: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = gain(this.ctx, 0.22, this.master);
    o.frequency.value = high ? 1320 : 660;
    g.gain.setTargetAtTime(0, t + (high ? 0.4 : 0.12), 0.05);
    o.connect(g); o.start(); o.stop(t + 0.8);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.02);
    return this.muted;
  }
}

function gain(ctx: AudioContext, value: number, to: AudioNode) {
  const g = ctx.createGain();
  g.gain.value = value;
  g.connect(to);
  return g;
}
