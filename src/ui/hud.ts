import { clamp, clamp01 } from '../sim/math';
import { FADE_START, type Vehicle } from '../sim/vehicle';
import { AWAY, CAUGHT, type Entry, type Race } from '../sim/race';
import type { FogBank } from '../sim/fog';
import type { Corner, Track } from '../sim/track';
import { degrees, speedIn, speedUnit } from '../units';
import { LOOK_TIME, siteName } from '../sim/hazards';
import { label, touching } from '../keys';
import { measure, num, t } from '../text';
import { formatTime, h, svg } from './dom';

const TACH_SWEEP = 240;
const polar = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [100 + r * Math.cos(a), 100 + r * Math.sin(a)];
};
const arc = (r: number, a0: number, a1: number) => {
  const [x0, y0] = polar(r, a0), [x1, y1] = polar(r, a1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
};

/** Cold blue, happy white, hot red. */
function heatColor(t: number, cold: number, ideal: number, hot: number) {
  if (t < ideal) { const k = clamp01((t - cold) / (ideal - cold)); return `color-mix(in oklab, #eef1ea ${k * 100}%, #4a90d9)`; }
  const k = clamp01((t - ideal) / (hot - ideal));
  return `color-mix(in oklab, #ff3b22 ${k * 100}%, #eef1ea)`;
}

export function routePath(track: Track, w: number, h: number, pad = 8) {
  const xs = track.x, zs = track.z;
  // Progress runs up the map, so x becomes -y.
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const k = Math.min((h - pad * 2) / (maxX - minX), (w - pad * 2) / (maxZ - minZ));
  const ox = (w - (maxZ - minZ) * k) / 2;
  const at = (x: number, z: number): [number, number] => [ox + (z - minZ) * k, h - pad - (x - minX) * k];
  let d = '';
  for (let i = 0; i < track.n; i += 3) { const [a, b] = at(xs[i], zs[i]); d += `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }
  return { d, at };
}

/** Pale smudges along the map where fog lies on the road. Goes under the route. */
export function fogPaths(track: Track, fog: FogBank | null, at: (x: number, z: number) => [number, number]): string {
  return (fog?.stretches(track) ?? []).map(([a, b]) => {
    let d = '';
    for (let i = a; i <= b; i += 3) { const [x, y] = at(track.x[i], track.z[i]); d += `${i > a ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }
    return `<path d="${d}" class="route-fog"/>`;
  }).join('');
}

/** Brown dashes over the stretches of a mixed or gravel pass that are loose. */
export function loosePaths(track: Track, at: (x: number, z: number) => [number, number]): string {
  let d = '', on = false;
  if (track.loose) for (let i = 0; i < track.n; i += 3) {
    const l = track.loose[i] > 0.5, [x, y] = at(track.x[i], track.z[i]);
    if (l) d += `${on ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    on = l;
  }
  return d && `<path d="${d}" class="route-loose"/>`;
}

/** Road-sign arrow for the corner ahead. */
function cornerArrow(c: Corner): string {
  const m = c.dir < 0 ? 'transform="translate(100 0) scale(-1 1)"' : '';
  const path = {
    hairpin: 'M36 78V40a13 13 0 0 1 26 0v16', tight: 'M40 78V50q0-8 8-8h12', medium: 'M42 78V58q0-10 7-17l8-8', fast: 'M46 78V56q0-14 6-24',
  }[c.kind];
  const head = { hairpin: 'M50 54h24L62 70z', tight: 'M58 30v24l16-12z', medium: 'M49 27l19-3-4 18z', fast: 'M42 34l13-16 7 20z' }[c.kind];
  return `<g ${m}><path d="${path}" fill="none" stroke="#14171a" stroke-width="9"/><path d="${head}" fill="#14171a"/></g>`;
}

export class Hud {
  readonly el: HTMLElement;
  private q = new Map<string, HTMLElement | SVGElement>();
  private map: ReturnType<typeof routePath>;
  private shownCorner: Corner | null | undefined = null;
  private redline = 0;

  /** Rewinds left, or null when they don't apply. */
  rewinds: number | null = null;
  /** Watching a recording: show everything that was there, and leave out advice. */
  replay = false;
  private flash: { text: string; until: number } | null = null;
  /** A word about something that is not part of the race, such as the camera. */
  say(text: string) { this.flash = { text, until: performance.now() + 1400 }; }

  constructor(private race: Race) {
    const { track } = race;
    this.map = routePath(track, 150, 230);
    const wheel = (id: string, x: number, y: number) => `<rect data-id="b${id}" x="${x + (x < 50 ? 11 : -5)}" y="${y + 6}" width="5" height="16" rx="1"/><rect data-id="t${id}" x="${x}" y="${y}" width="11" height="28" rx="3"/>`;
    this.el = h('div', { class: 'hud' },
      h('div', { class: 'hud-top' },
        h('div', { class: 'clock', 'data-id': 'clock' }, '0:00.00'),
        h('div', { class: 'gap', 'data-id': 'gap' })),
      h('div', { class: 'sign', 'data-id': 'sign' }, svg(`<svg viewBox="0 0 100 100">${race.country.signs.warning === 'diamond' ? '<rect x="17" y="17" width="66" height="66" rx="7" transform="rotate(45 50 50)" fill="#f5b700" stroke="#14171a" stroke-width="2.5"/><g data-id="arrow"></g>' : `<path d="M50 9 94 87H6z" fill="${race.country.signs.paper ?? '#f7f6f0'}" stroke="${race.country.signs.rim ?? '#d3261c'}" stroke-width="9" stroke-linejoin="round"/><g transform="translate(19 28) scale(.62)"><g data-id="arrow"></g></g>`}</svg>`), h('span', { 'data-id': 'signDist' })),
      h('div', { class: 'hazard', 'data-id': 'hazard' }, svg('<svg viewBox="0 0 60 54" aria-hidden="true"><path d="M30 4 57 50H3z" fill="#fff" stroke="#e0402c" stroke-width="7" stroke-linejoin="round"/><path d="M30 20v14" stroke="#14171a" stroke-width="5" stroke-linecap="round"/><circle cx="30" cy="42" r="3" fill="#14171a"/></svg>'), h('span', { 'data-id': 'hazardText' })),
      h('div', { class: 'toast', 'data-id': 'toast', role: 'status' }),
      h('div', { class: 'task', 'data-id': 'task' }),
      h('div', { class: 'route' }, svg(`<svg viewBox="0 0 150 230">${fogPaths(race.track, race.fog, this.map.at)}<path d="${this.map.d}" class="route-bg"/><path d="${this.map.d}" class="route-fg"/>${loosePaths(race.track, this.map.at)}<g data-id="sites"></g><g data-id="dots"></g></svg>`)),
      h('div', { class: 'drift', 'data-id': 'drift' }, h('b', { 'data-id': 'driftPts' }), h('span', { 'data-id': 'driftDeg' })),
      h('div', { class: 'big', 'data-id': 'big' }),
      h('div', { class: 'warn', 'data-id': 'warn', role: 'status' }),
      h('div', { class: 'cluster' },
        svg(`<svg class="car-state" viewBox="0 0 100 164"><path data-id="dl" d="M29 30v66"/><path data-id="dr" d="M71 30v66"/><path data-id="df" d="M32 18q18-9 36 0"/><path data-id="dk" d="M32 108h36"/><circle data-id="l0" cx="36" cy="27" r="4.5"/><circle data-id="l1" cx="64" cy="27" r="4.5"/>${wheel('0', 8, 22)}${wheel('1', 81, 22)}${wheel('2', 8, 78)}${wheel('3', 81, 78)}<text x="50" y="58" data-id="wear"></text><text x="50" y="72" class="tiny">${t('tread')}</text><text x="4" y="136" class="temp-label">${t('Tyres')}</text><text x="97" y="136" class="temp" data-id="tyreT"></text><text x="4" y="155" class="temp-label">${t('Brakes')}</text><text x="97" y="155" class="temp" data-id="brakeT"></text></svg>`),
        svg(`<svg class="tach" viewBox="0 0 200 175"><path class="tach-bg" d="${arc(84, -120, 120)}"/><path class="tach-red" data-id="red"/><path class="tach-fg" data-id="tach" d="${arc(84, -120, 120)}" pathLength="100"/><text x="100" y="104" class="gear" data-id="gear"></text><text x="100" y="140" class="speed" data-id="speed"></text><text x="100" y="157" class="unit">${measure(speedUnit(race.country))}</text></svg>`)));
    this.el.querySelectorAll<HTMLElement>('[data-id]').forEach((e) => this.q.set(e.dataset.id!, e));
    const dots = this.q.get('dots')!;
    race.entries.forEach((_, i) => dots.insertAdjacentHTML('afterbegin', `<circle r="${i ? 4.5 : 5.5}" class="dot${i} ${i ? (race.entries[i].team !== undefined && race.entries[i].team === race.entries[0].team ? 'mate' : 'other') : ''}"/>`));
  }

  private text(id: string, v: string) { const e = this.q.get(id)!; if (e.textContent !== v) e.textContent = v; }

  update(focus: number, big: { text: string; tone?: string } | null) {
    const { race } = this, e = race.entries[focus], v = e.car;
    this.text('clock', formatTime(Math.max(0, e.finishTime !== null && race.mode !== 'chase' ? e.finishTime : race.clock(e) + e.penalty)));
    this.gap(e);

    const c = race.phase === 'over' || v.wrecked ? undefined : race.track.nextCorner(v.proj.s);
    if (c !== this.shownCorner) {
      this.shownCorner = c;
      if (c) this.q.get('arrow')!.innerHTML = cornerArrow(c);
    }
    const dist = c ? Math.max(0, c.start - v.proj.s) : 999;
    this.q.get('sign')!.classList.toggle('on', dist < 40 + v.speed * 5);
    this.text('signDist', dist >= 5 ? measure(`${Math.round(dist / 10) * 10} m`) : c?.kind === 'hairpin' ? t('hairpin') : t('now'));

    race.entries.forEach((o, i) => {
      const [x, y] = this.map.at(o.car.x, o.car.z), d = this.q.get('dots')!.querySelector(`.dot${i}`)!;
      d.setAttribute('cx', x.toFixed(1)); d.setAttribute('cy', y.toFixed(1));
    });

    this.roadside(focus);
    const chain = Math.round(e.driftChain);
    this.q.get('drift')!.classList.toggle('on', chain > 40);
    this.text('driftPts', String(chain));
    const worth = race.worth(e);
    this.text('driftDeg', `${Math.round(Math.abs(v.driftAngle) * 57.3)}°${race.mode === 'battle' ? ` ×${num(worth, 1)}` : ''}${race.watched(v.proj.s) ? ` ${t('for the crowd')}` : ''}`);

    if (this.redline !== v.spec.redline) {
      this.redline = v.spec.redline;
      this.q.get('red')!.setAttribute('d', arc(84, -120 + TACH_SWEEP * (this.redline / (this.redline + 800)) * 0.94, 120));
    }
    this.q.get('tach')!.style.strokeDasharray = `${clamp((v.rpm / (v.spec.redline + 800)) * 100, 0, 100).toFixed(1)} 200`;
    this.text('gear', v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : String(v.gear));
    this.text('speed', String(Math.round(speedIn(race.country, v.speed))));
    v.wheels.forEach((w, i) => {
      this.q.get(`t${i}`)!.style.fill = heatColor(w.temp, 5, v.tyre.optimalTemp, v.tyre.optimalTemp + 70);
      this.q.get(`b${i}`)!.style.fill = heatColor(w.brakeTemp, 20, 200, 560);
    });
    const tyreT = v.wheels.reduce((a, w) => a + w.temp, 0) / 4, brakeT = Math.max(...v.wheels.map((w) => w.brakeTemp));
    this.text('tyreT', `${Math.round(degrees(tyreT))}°`);
    this.text('brakeT', `${Math.round(degrees(brakeT) / 5) * 5}°`);
    this.q.get('tyreT')!.style.fill = heatColor(tyreT, 5, v.tyre.optimalTemp, v.tyre.optimalTemp + 70);
    this.q.get('brakeT')!.style.fill = heatColor(brakeT, -200, 200, 560);
    this.text('warn', race.phase === 'racing' && !v.wrecked && e.finishTime === null ? this.warnings(v).join('  ·  ') : '');
    this.text('wear', `${Math.round((1 - Math.max(...v.wheels.map((w) => w.wear))) * 100)}%`);
    const dmg = v.damage;
    for (const [id, amt] of [['df', dmg.front], ['dk', dmg.rear], ['dl', dmg.left], ['dr', dmg.right]] as const) {
      this.q.get(id)!.style.stroke = amt < 0.03 ? 'rgb(238 241 234 / .55)' : `color-mix(in oklab, #ff3b22 ${40 + amt * 60}%, #f5b700)`;
      this.q.get(id)!.style.strokeWidth = String(3 + amt * 6);
    }
    for (const k of [0, 1]) {
      const out = v.lampOutput(k);
      this.q.get(`l${k}`)!.setAttribute('class', out === 0 ? 'lamp dead' : out < 1 ? 'lamp cracked' : 'lamp');
    }
    this.text('big', big?.text ?? '');
    this.q.get('big')!.setAttribute('class', `big ${big?.tone ?? ''}`);
  }

  /** Hazards you know about, what you have just been told, and how the job is going. */
  private roadside(focus: number) {
    const { race } = this, e = race.entries[focus], s = e.car.proj.s, known = e.ai && !this.replay ? [] : race.road.sites.filter((x) => race.knows(x.id));
    const at = (x: (typeof known)[number]) => x.kind === 'oncoming' && x.s < s ? Infinity : x.s - s;
    const next = known.filter((x) => at(x) > -8 && at(x) < 60 + e.car.speed * 4 && !(x.bodies.length && x.bodies.every((b) => b.gone))).sort((a, b) => at(a) - at(b))[0];
    this.q.get('hazard')!.classList.toggle('on', !!next && !e.out && e.finishTime === null);
    if (next) this.text('hazardText', `${t(siteName(next.kind, race.country))}${at(next) > 12 ? t(', ') + measure(`${Math.round(at(next) / 10) * 10} m`) : ''}`);
    const marks = known.map((x) => { const p = race.track.point(x.s), [a, b] = this.map.at(p.x, p.z); return `<path d="M${a.toFixed(1)} ${(b - 5).toFixed(1)}l5 9h-10z"/>`; }).join('');
    if (marks !== this.marks) { this.marks = marks; this.q.get('sites')!.innerHTML = marks; }

    const note = race.notices.filter((n) => race.time - n.time < 2.6).at(-1), el = this.q.get('toast')!;
    if (this.flash && performance.now() > this.flash.until) this.flash = null;
    this.text('toast', this.flash?.text ?? (note ? t(note.text, note.vars) : ''));
    el.setAttribute('class', `toast ${this.flash ? '' : note?.tone ?? ''}`);

    const out: string[] = [];
    if (race.mode !== 'race' && race.time < 6 && !this.replay) out.push({ drift: t('Most drift points wins'), rally: t('Fastest run wins'), regularity: t('Closest to the average wins'), timed: t('Fastest run wins'), battle: race.lead === focus ? t('Lead, and drift') : t('Stay close behind, and drift'), chase: race.lead === focus ? t('Lose them') : t('Do not let them go') }[race.mode]);
    if (race.config.limit) {
      const seeing = race.road.sites.some((x) => { const n = race.looked[x.id] ?? 0; return n > 0 && n < LOOK_TIME && x.s > s - 4; });
      out.push(t('{n} marked', { n: known.length }), t('{n} s of evening left', { n: Math.max(0, Math.ceil(race.config.limit - Math.max(0, race.time))) }), seeing ? t('Something ahead...') : race.clear < 0.35 ? t('Too fast to see much') : '');
    }
    const p = race.paper;
    if (p) {
      const v = (Math.max(1, s - race.track.startS - p.sector * 100) / Math.max(0.5, race.time - p.since)), want = race.config.target!;
      out.push(t('Hold {speed} average', { speed: `${Math.round(speedIn(race.country, want))} ${speedUnit(race.country)}` }), race.time > 1 ? t('This stretch {speed}', { speed: Math.round(speedIn(race.country, v)) }) : '', p.last !== null ? t('{n} points (last +{last})', { n: p.points, last: p.last }) : t('{n} points', { n: p.points }));
    }
    // On a touch screen the count is on the button.
    if (this.rewinds !== null && !touching()) out.push(this.rewinds ? t(this.rewinds > 1 ? '{n} rewinds ({key})' : '{n} rewind ({key})', { n: this.rewinds, key: label('rewind') }) : '');
    this.text('task', out.filter(Boolean).join('  ·  '));
  }
  private marks = '';

  private warnings(v: Vehicle): string[] {
    const out: string[] = [], { wheels, tyre } = v, law = this.race.police;
    if (law && v === this.race.entries[0].car) out.push(`${t('Police {gap} behind', { gap: `${Math.max(0, Math.round(v.proj.s - law.s))} m` })}${this.race.bust > 0.05 ? ` ${'▮'.repeat(Math.ceil(this.race.bust * 5))}${'▯'.repeat(5 - Math.ceil(this.race.bust * 5))}` : ''}`);
    if (this.race.fog && this.race.fog.thick(v.y) > 0.5) out.push(this.race.country.dust ? t('Dust') : t('Fog'));
    if (v.nitrous > 0) out.push(t('Nitrous {n} s', { n: num(v.nitrous, 1) }));
    if (v.stalled) out.push(t('Stalled: hold clutch and throttle'));
    if (v.grind > 0) out.push(t('Clutch in to shift'));
    if (wheels.some((w) => w.aquaplane > 0.35)) out.push(t('Hydroplaning'));
    if (wheels.some((w) => w.snow > 0.15) && v.speed > 4) out.push(t('Deep snow'));
    const brake = Math.max(...wheels.map((w) => w.brakeTemp));
    if (brake > 560) out.push(t('Brakes cooked')); else if (brake > FADE_START) out.push(t('Brakes fading'));
    if (Math.max(...wheels.map((w) => w.temp)) > tyre.optimalTemp + 45) out.push(t('Tyres overheating'));
    return out;
  }

  private gap(e: Entry) {
    const { race } = this;
    const el = this.q.get('gap')!;
    const side = race.teams();
    if (side) {
      this.text('gap', t('Your side {mine}, them {theirs}', { mine: side.mine, theirs: side.theirs }));
      el.classList.toggle('behind', !side.won);
      return;
    }
    if (race.mode === 'chase') {
      const lead = race.lead === race.entries.indexOf(e), gap = Math.round(race.breathing);
      this.text('gap', gap < 0 ? t(lead ? 'They are past you' : 'You are past them') : t(lead ? '{gap} clear. Hold {near}, or reach {far}' : '{gap} behind. Stay within {near}', { gap: `${gap} m`, near: `${CAUGHT} m`, far: `${AWAY} m` }));
      el.classList.toggle('behind', lead ? gap <= CAUGHT : gap > CAUGHT);
      return;
    }
    if (race.mode === 'timed') {
      // The road says nothing about who is quicker when everybody set off at a different time.
      const best = race.entries.filter((x) => x !== e && x.finishTime !== null).sort((a, b) => a.finishTime! - b.finishTime!)[0];
      this.text('gap', best ? t('{time} to beat, {name}', { time: formatTime(best.finishTime!), name: best.name }) : t('{n}% down the road', { n: Math.round(race.progress(e) * 100) }));
      el.classList.toggle('behind', !!best && race.clock(e) + e.penalty > best.finishTime!);
      return;
    }
    if (race.showy) {
      const total = (x: Entry) => Math.round(x.driftScore + x.driftChain), pos = race.standings().indexOf(e), best = race.entries.filter((x) => x !== e && !x.out).sort((a, b) => total(b) - total(a))[0];
      this.text('gap', `${t('{n} points', { n: num(total(e)) })}${best ? `, ${best.name} ${num(total(best))}` : ''}`);
      el.classList.toggle('behind', pos > 0);
      return;
    }
    if (race.mode === 'regularity') {
      const gone = e.car.proj.s - race.track.startS, { country: c } = race;
      this.text('gap', race.time > 3 ? t('Average {now}, aim for {target}', { now: speedIn(c, gone / (race.time + e.penalty)).toFixed(0), target: `${Math.round(speedIn(c, race.config.target!))} ${speedUnit(c)}` }) : t('Average {target}', { target: `${Math.round(speedIn(c, race.config.target!))} ${speedUnit(c)}` }));
      el.classList.remove('behind');
      return;
    }
    if (race.mode === 'rally' && race.entries.length > 1) {
      // Everyone set off at the same moment in their own world, so the gap on the road is a gap in time.
      const o = race.entries.filter((x) => x !== e && !x.out).sort((a, b) => b.car.proj.s - a.car.proj.s)[0], pos = race.standings().indexOf(e);
      const lead = o && o.finishTime === null ? (e.car.proj.s - o.car.proj.s) / Math.max(8, (e.car.speed + o.car.speed) / 2) : null;
      this.text('gap', lead === null ? t('{n}% done', { n: Math.round(race.progress(e) * 100) }) : t(lead >= 0 ? '{pos} of {all}, {gap} s up on {name}' : '{pos} of {all}, {gap} s down on {name}', { pos: pos + 1, all: race.entries.length, gap: num(Math.abs(lead), 1), name: o.name }));
      el.classList.toggle('behind', lead !== null && lead < 0);
      return;
    }
    if (race.entries.length > 2) {
      const order = race.standings(), pos = order.indexOf(e), ahead = order[pos - 1], behind = order[pos + 1], near = ahead ?? behind;
      const dist = Math.abs(near.car.proj.s - e.car.proj.s).toFixed(0), me = e.ai ? `${e.name}: ` : '';
      this.text('gap', `${me}${near.out || near.finishTime !== null ? t('{pos} of {all}', { pos: pos + 1, all: order.length }) : t(ahead ? '{pos} of {all}, {name} {gap} ahead' : '{pos} of {all}, {name} {gap} behind', { pos: pos + 1, all: order.length, name: near.name, gap: `${dist} m` })}`);
      el.classList.toggle('behind', pos > 0);
      return;
    }
    if (race.entries.length < 2) { this.text('gap', t('{n}% down the road', { n: Math.round(race.progress(e) * 100) })); return; }
    const o = race.entries.find((x) => x !== e)!;
    const lead = e.car.proj.s - o.car.proj.s;
    this.text('gap', t(o.out ? '{name} is out' : o.finishTime !== null ? '{name} finished' : lead >= 0 ? 'ahead of {name} by {gap}' : 'behind {name} by {gap}', { name: o.name, gap: `${Math.abs(lead).toFixed(0)} m` }));
    el.classList.toggle('behind', !o.out && lead < 0);
  }
}
