import type { Conditions, Season } from '../sim/conditions';
import { countryOf, type Biome } from '../sim/country';

export type Plant = 'conifer' | 'leafy' | 'cypress' | 'palm' | 'cactus' | 'scrub' | 'acacia' | 'boulder' | 'pine';
interface Look {
  grass: number[]; rock: number; shoulder?: number;
  /** Gravel roads. */
  loose?: number;
  /** The upright plant and the round one, and their colours. */
  plants: [Plant, Plant]; conifer: number[]; leaves: number[];
  /** Fraction that are the round one, and how thickly they grow. */
  broadleaf: number; density: number;
  /** Haze by day. */
  sky?: number;
}
const GREEN = [0x4c8a3a, 0x5d9a40, 0x3e7a36, 0x6da347], FALL = [0xc8602a, 0xe0862a, 0xe8b030, 0xa8502a], BARE = [0x6b5c4c, 0x776756, 0x5c5044];
const LOOKS: Record<Exclude<Biome, 'japan'>, (s: Season) => Look> = {
  moor: (s) => ({ grass: s === 'autumn' ? [0x8a7a4e, 0x7d6675, 0x6d7a45] : s === 'winter' ? [0x83805a, 0x8f8a62, 0x6f6f4c] : [0x6f8f48, 0x7f9a50, 0x5d8040], rock: 0x7d7c76, shoulder: 0x77805a, plants: ['conifer', 'leafy'], conifer: [0x2b5038, 0x355e40], leaves: s === 'autumn' ? FALL : s === 'winter' ? BARE : GREEN, broadleaf: 0.85, density: 0.42 }),
  alps: (s) => ({ grass: s === 'autumn' ? [0x8a8a48, 0x979050, 0x72783e] : s === 'winter' ? [0x7d7f5e, 0x898a66, 0x6a6e50] : [0x5c8f40, 0x6d9e48, 0x4c7d38], rock: 0x8b8d90, plants: ['conifer', 'leafy'], conifer: [0x1f4632, 0x295440, 0x30603f], leaves: s === 'autumn' ? FALL : s === 'winter' ? BARE : GREEN, broadleaf: 0.22, density: 1.3 }),
  mediterranean: (s) => ({ grass: s === 'spring' ? [0x8a9a50, 0x9aa65a, 0x758a45] : [0xa89c5a, 0xb8a968, 0x92894c], rock: 0xc2b59a, shoulder: 0xb8a888, loose: 0xd6cbb2, plants: ['cypress', 'leafy'], conifer: [0x2c4a30, 0x365838], leaves: [0x7d8f58, 0x8e9e68, 0x6b7f4a], broadleaf: 0.62, density: 0.6 }),
  boreal: (s) => ({ grass: s === 'autumn' ? [0x8f8545, 0x9a8f4c, 0x77763c] : s === 'winter' ? [0x77785a, 0x828262, 0x66694c] : [0x5f8045, 0x6d8c4e, 0x4f6f3c], rock: 0x7b7f82, loose: 0x958a78, plants: ['conifer', 'leafy'], conifer: [0x1d4230, 0x27503a, 0x2f5c44], leaves: s === 'autumn' ? [0xe8b830, 0xe0a02c, 0xf0c848] : s === 'winter' ? BARE : [0x6da347, 0x7db052], broadleaf: s === 'autumn' ? 0.34 : 0.18, density: 1.45 }),
  canyon: () => ({ grass: [0xb5623a, 0xc4764a, 0xa35532], rock: 0xa8492a, shoulder: 0xb5744e, loose: 0xb87850, plants: ['conifer', 'scrub'], conifer: [0x3f5a3a, 0x4a6642], leaves: [0x7d8050, 0x8c8a58, 0x6a7048], broadleaf: 0.62, density: 0.6 }),
  cactus: (s) => ({ grass: s === 'summer' ? [0x8f9a50, 0xa3a65a, 0x7f8a48] : [0xb39a5a, 0xc2a868, 0x9c8a4c], rock: 0xa8805a, shoulder: 0xb59a6a, loose: 0xbf9d6c, plants: ['cactus', 'scrub'], conifer: [0x4a7a45, 0x5a864c, 0x3f6c3e], leaves: [0x7f8a48, 0x92954f, 0x6d7a42], broadleaf: 0.42, density: 0.75 }),
  tropical: (s) => ({ grass: s === 'summer' ? [0x3f7f34, 0x4c8f3a, 0x35702e] : [0x5a8a3a, 0x6a9642, 0x4a7834], rock: 0x7a5240, shoulder: 0xa5643e, loose: 0xb0603a, plants: ['palm', 'leafy'], conifer: [0x4a9a3e, 0x5aa648], leaves: [0x2f7a36, 0x3d8a3c, 0x57993f, 0x2a6b38], broadleaf: 0.56, density: 1.4 }),
  andes: (s) => ({ grass: s === 'spring' ? [0x9a9f60, 0xaaa86a, 0x868a55] : [0xa89a62, 0xb8a56c, 0x938858], rock: 0x86695c, shoulder: 0xa8977a, loose: 0xb09a7c, plants: ['scrub', 'boulder'], conifer: [0x9a9458, 0x8a8a50, 0xb0a460], leaves: [0x8a7468, 0x9a8274, 0x786458], broadleaf: 0.3, density: 0.42 }),
  desert: () => ({ grass: [0xd9b878, 0xe3c68a, 0xcaa566], rock: 0xb28255, shoulder: 0xd8bb84, loose: 0xcfae76, plants: ['palm', 'boulder'], conifer: [0x6f8a45, 0x7d964e], leaves: [0xb98f62, 0xc9a070, 0xa67f56], broadleaf: 0.68, density: 0.3, sky: 0xd6c6a2 }),
  arid: (s) => ({ grass: s === 'spring' ? [0x9a9862, 0xa8a26a, 0x868456] : [0xa8906a, 0xb59c74, 0x947d5c], rock: 0x866f5a, shoulder: 0xaa9270, loose: 0xb39a74, plants: ['cypress', 'scrub'], conifer: [0x42583a, 0x4e6442], leaves: [0x8f8a5a, 0x7f7c50, 0xa0966a], broadleaf: 0.68, density: 0.45, sky: 0xc9c2ae }),
  savanna: (s) => ({ grass: s === 'summer' ? [0x9da04a, 0xafac55, 0x868c42] : [0xc2a24e, 0xd0b25c, 0xa98f45], rock: 0xa0704e, shoulder: 0xb98a5a, loose: 0xb87848, plants: ['acacia', 'scrub'], conifer: [0x667f3a, 0x788c44, 0x5a7234], leaves: [0x8f8a48, 0x7d7d42, 0xa39850], broadleaf: 0.4, density: 0.65 }),
  ghats: (s) => ({ grass: s === 'summer' ? [0x9a9a50, 0xa8a45a, 0x808844] : [0x4a8a3a, 0x5a9a44, 0x3f7a34], rock: 0x73594a, shoulder: 0xa56a44, loose: 0xab6440, plants: ['palm', 'leafy'], conifer: [0x4f963e, 0x5da24a], leaves: [0x3f8238, 0x4f923f, 0x336f34, 0x6da347], broadleaf: 0.62, density: 1.1 }),
};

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
  loose: number;
  sand: number;
  /** 1 under rain or snow clouds. */
  gloom: number;
  plants: [Plant, Plant];
  /** How thickly things grow, 1 being a Japanese hillside. */
  density: number;
}

export function paletteFor(c: Conditions, coast = false): Palette {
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
  const land = countryOf(c.country), look = land.biome === 'japan' ? null : LOOKS[land.biome](c.season);
  // Lavender, between the olives.
  if (land.id === 'france' && look) Object.assign(look, { plants: ['leafy', 'scrub'], conifer: look.leaves, leaves: c.season === 'autumn' || c.season === 'winter' ? [0x8a8a68, 0x7f8262] : [0x8d78b5, 0x7d6aa8, 0x8e9e68], broadleaf: 0.52, density: 0.75 } satisfies Partial<Look>);
  // By the sea: umbrella pines and maquis, whatever grows inland.
  if (coast && land.biome === 'mediterranean' && look) Object.assign(look, { plants: ['pine', 'scrub'], conifer: [0x3f6b3c, 0x4b7a44, 0x35603a], leaves: [0x6b7f4a, 0x7d8f58, 0x8a8a50], broadleaf: 0.6, density: 0.8, rock: 0xc79a78, sky: 0xbcd6e0 } satisfies Partial<Look>);
  if (look?.sky && c.time === 'day') time.sky = look.sky;
  const wet = c.weather === 'rain';
  if (wet || c.weather === 'snow') { time.sunPower *= 0.45; time.hemiPower *= 1.15; if (c.time === 'day') time.sky = 0x93a1a8; }
  return {
    ...time, ...season,
    mist: (land.dust ? { day: 0xd6b987, dusk: 0xb58a68, night: 0x3e3428 } : { day: 0xd3dcdf, dusk: 0xb59a9f, night: 0x2c3a4c })[c.time],
    fogNear: wet || c.weather === 'snow' ? 55 : 90,
    fogFar: wet || c.weather === 'snow' ? 190 : 330,
    asphalt: c.weather === 'snow' ? 0xd5dde2 : wet ? 0x2a2e33 : c.weather === 'ice' ? 0x3b4046 : 0x45484c,
    patch: c.weather === 'snow' ? 0xa5bccb : wet ? 0x18212b : 0xa9cbdc,
    shoulder: 0x7b7462, rock: 0x7a756c, snowCover: white, loose: 0x9a8a70, sand: 0xe3d2a6, gloom: wet || c.weather === 'snow' ? 1 : 0, plants: ['conifer', 'leafy'], density: 1,
    ...look, ...(look?.sky && { sky: time.sky }),
  };
}
