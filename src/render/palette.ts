import type { Conditions } from '../sim/conditions';

export interface Palette {
  sky: number; fogNear: number; fogFar: number;
  /** Colour of fog lying on the mountain. */
  mist: number;
  sun: number; sunPower: number; sunDir: [number, number, number];
  hemiSky: number; hemiGround: number; hemiPower: number;
  /** 0 day .. 1 night. Drives headlights, lamps and particle brightness. */
  dark: number;
  asphalt: number; patch: number; shoulder: number;
  grass: number[]; rock: number;
  leaves: number[]; conifer: number[];
  /** Fraction of trees that are broadleaf. */
  broadleaf: number;
  snowCover: number;
}

export function paletteFor(c: Conditions): Palette {
  const white = c.weather === 'snow' ? 1 : c.weather === 'ice' ? 0.35 : 0;
  const time = {
    day:   { sky: 0xb9cbd3, sun: 0xfff1d8, sunPower: 3.1, sunDir: [-0.45, 0.8, 0.5], hemiSky: 0xcfe2f0, hemiGround: 0x6b6650, hemiPower: 1.5, dark: 0 },
    dusk:  { sky: 0x9a7480, sun: 0xffb884, sunPower: 2.5, sunDir: [0.8, 0.36, 0.42], hemiSky: 0xa9a4d6, hemiGround: 0x5a4c50, hemiPower: 1.45, dark: 0.5 },
    night: { sky: 0x101a2e, sun: 0x9dbcf2, sunPower: 0.85, sunDir: [-0.5, 0.75, -0.4], hemiSky: 0x5d7fbd, hemiGround: 0x232d3b, hemiPower: 0.85, dark: 1 },
  }[c.time] as Pick<Palette, 'sky' | 'sun' | 'sunPower' | 'sunDir' | 'hemiSky' | 'hemiGround' | 'hemiPower' | 'dark'>;
  const season = {
    spring: { grass: [0x6f8f45, 0x83a052, 0x5f7f3f], leaves: [0xf2b7c6, 0xf7cfd8, 0xe89ab0, 0x8fb457, 0x7ca34c], conifer: [0x2f5a3a, 0x3a6a42], broadleaf: 0.55 },
    summer: { grass: [0x4f7a38, 0x5f8a3f, 0x426b32], leaves: [0x4c8a3a, 0x5d9a40, 0x3e7a36, 0x6da347], conifer: [0x25503a, 0x2f5f3f], broadleaf: 0.6 },
    autumn: { grass: [0x8d8242, 0x9a8b4a, 0x776f3a], leaves: [0xc8412a, 0xe0702a, 0xe8a530, 0xb0321f, 0xd98a2c], conifer: [0x2e5138, 0x3a5d3d], broadleaf: 0.68 },
    winter: { grass: [0x7d7a5a, 0x8a8562, 0x6c6a50], leaves: [0x6b5c4c, 0x776756, 0x5c5044], conifer: [0x2b4a3c, 0x365645], broadleaf: 0.35 },
  }[c.season];
  const wet = c.weather === 'rain';
  if (wet || c.weather === 'snow') { time.sunPower *= 0.45; time.hemiPower *= 1.15; if (c.time === 'day') time.sky = 0x93a1a8; }
  return {
    ...time, ...season,
    mist: { day: 0xd3dcdf, dusk: 0xb59a9f, night: 0x2c3a4c }[c.time],
    fogNear: wet || c.weather === 'snow' ? 55 : 90,
    fogFar: wet || c.weather === 'snow' ? 190 : 330,
    asphalt: c.weather === 'snow' ? 0xd5dde2 : wet ? 0x2a2e33 : c.weather === 'ice' ? 0x3b4046 : 0x45484c,
    patch: c.weather === 'snow' ? 0xa5bccb : wet ? 0x18212b : 0xa9cbdc,
    shoulder: 0x7b7462, rock: 0x7a756c, snowCover: white,
  };
}
