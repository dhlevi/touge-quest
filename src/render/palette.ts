import type { Conditions, Season } from '../sim/conditions';
import { countryOf, type Biome } from '../sim/country';

export type Plant = 'conifer' | 'leafy' | 'cypress' | 'palm' | 'cactus' | 'scrub' | 'acacia' | 'boulder' | 'pine' | 'gum' | 'bamboo' | 'fern' | 'birch' | 'poplar';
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
  karst: (s) => ({ grass: s === 'autumn' ? [0x7f8f48, 0x8f9a50, 0x6b7d3e] : s === 'winter' ? [0x6f8256, 0x7f8f60, 0x5e704a] : [0x4f8a48, 0x62994e, 0x3f783f], rock: 0xa9ada6, shoulder: 0x8c8b78, loose: 0xa08c6c, plants: ['bamboo', 'leafy'], conifer: [0x7fae4a, 0x8fba55, 0x6b9c42], leaves: s === 'autumn' ? [0xc8602a, 0x8a9a42, 0xd99a30] : [0x3f7f45, 0x4f8f4a, 0x356f3e], broadleaf: 0.52, density: 1.25, sky: 0xc3cfcb }),
  outback: (s) => ({ grass: s === 'winter' || s === 'spring' ? [0xb8854e, 0xa9904f, 0xb36f42] : [0xc07a48, 0xcb8c52, 0xb0683c], rock: 0xa65236, shoulder: 0xb8683f, loose: 0xb95a34, plants: ['gum', 'scrub'], conifer: [0x7f9468, 0x8fa074, 0x6f8659], leaves: [0x9a9a5c, 0xa8a266, 0x868a50], broadleaf: 0.48, density: 0.62 }),
  fern: (s) => ({ grass: s === 'summer' || s === 'autumn' ? [0x8fae48, 0xa3b04e, 0x7a9c42] : s === 'winter' ? [0xa39a58, 0xb0a563, 0x8c8a4c] : [0x6fa04a, 0x82b052, 0x5c8c42], rock: 0x75787a, shoulder: 0x84856a, loose: 0x9a968a, plants: ['fern', 'leafy'], conifer: [0x3f8a3a, 0x4d9a42, 0x347a34], leaves: [0x2f6a38, 0x3c7a40, 0x4a8a46], broadleaf: 0.48, density: 1 }),
  granite: (s) => ({ grass: s === 'autumn' ? [0x94864a, 0xa08f52, 0x7d743e] : s === 'winter' ? [0x86806a, 0x938c74, 0x746f5c] : [0x5f8a44, 0x6f9a4c, 0x50783a], rock: 0xc2bbad, shoulder: 0x9a917c, plants: ['pine', 'leafy'], conifer: [0x3a6a3c, 0x477a44, 0x2f5c36], leaves: s === 'autumn' ? [0xd23a26, 0xe8622a, 0xf0a82c, 0xc02c24] : s === 'winter' ? BARE : s === 'spring' ? [0xf0b4c8, 0xf6cdd8, 0x86b04e, 0x7aa548] : GREEN, broadleaf: 0.56, density: 0.95 }),
  volcanic: () => ({ grass: [0x4f8038, 0x6a9a40, 0x3f6c30], rock: 0x4d4644, shoulder: 0x5c524a, loose: 0x5f544c, plants: ['palm', 'leafy'], conifer: [0x4a9440, 0x5aa348], leaves: [0x2c7034, 0x3a803c, 0x4f9440, 0x266030], broadleaf: 0.6, density: 1.3 }),
  plateau: (s) => ({ grass: s === 'winter' ? [0xc4a862, 0xd0b56e, 0xad9452] : s === 'autumn' ? [0x9aa04c, 0xaaaa56, 0x858c42] : [0x5c9a3c, 0x6eaa46, 0x4b8635], rock: 0x8c7d70, shoulder: 0xa8623c, loose: 0xb05c34, plants: ['palm', 'leafy'], conifer: [0x4c8a3c, 0x5c9844], leaves: s === 'winter' ? [0x8a8a44, 0x9a944c, 0x76803e] : [0x3f7f38, 0x4f8f40, 0x347030], broadleaf: 0.72, density: 0.6 }),
  rift: (s) => ({ grass: s === 'spring' || s === 'autumn' ? [0x7fa045, 0x92ae4e, 0x6c8c3c] : [0xc0a552, 0xcdb35e, 0xa89048], rock: 0x96573a, shoulder: 0xab5a38, loose: 0xa95f3c, plants: ['acacia', 'scrub'], conifer: [0x5a8a3a, 0x6a9842, 0x4d7a34], leaves: [0x7a8c42, 0x8a9a48, 0x687a3a], broadleaf: 0.38, density: 0.72 }),
  atlas: (s) => ({ grass: s === 'spring' ? [0xa8925a, 0x9a9a58, 0xb58058] : [0xbd8a5c, 0xc89a68, 0xac764c], rock: 0xa8553a, shoulder: 0xbc8058, loose: 0xc08a5e, plants: ['palm', 'scrub'], conifer: [0x5f8044, 0x6e8e4c], leaves: [0x6f8048, 0x858c52, 0x9a8a52], broadleaf: 0.78, density: 0.5, sky: 0xc4d0d2 }),
  sahel: (s) => ({ grass: s === 'spring' || s === 'winter' ? [0xb5ac68, 0xc2b572, 0xa09c5c] : [0xd0b478, 0xdcc088, 0xbfa268], rock: 0xcbb48c, shoulder: 0xd0bb90, loose: 0xd3b98a, plants: ['palm', 'leafy'], conifer: [0x64884a, 0x739654], leaves: [0x74875a, 0x85966a, 0x667a4e], broadleaf: 0.7, density: 0.45, sky: 0xcfd2c2 }),
  nordic: (s) => ({ grass: s === 'autumn' ? [0x9a7a42, 0xa8623c, 0x80803e] : s === 'winter' ? [0x7c7a5e, 0x888466, 0x6a6a50] : [0x6a9048, 0x7a9c52, 0x587e3e], rock: 0x969a9e, shoulder: 0x8c8878, loose: 0xa59a88, plants: ['conifer', 'birch'], conifer: [0x24503a, 0x2e5c42, 0x1e4634], leaves: s === 'autumn' ? [0xf0c02e, 0xe8a828, 0xf4d050] : s === 'winter' ? BARE : [0x86b84e, 0x96c45a, 0x76a846], broadleaf: 0.42, density: 1.25 }),
  taiga: (s) => ({ grass: s === 'autumn' ? [0xa08c48, 0xae9850, 0x88803e] : s === 'winter' ? [0x86806a, 0x928b72, 0x74705c] : s === 'spring' ? [0x8a8a50, 0x979658, 0x787a46] : [0x64884a, 0x749654, 0x54783e], rock: 0x74706a, shoulder: 0x7d725e, loose: 0x8a785e, plants: ['conifer', 'birch'], conifer: s === 'autumn' ? [0xb8963a, 0x2c5038, 0x365c40] : [0x1f4030, 0x294c38, 0x335842], leaves: s === 'autumn' ? [0xf0b428, 0xe89c24] : s === 'winter' ? BARE : [0x7aa84a, 0x8ab454], broadleaf: 0.62, density: 1.4 }),
  anatolia: (s) => ({ grass: s === 'spring' ? [0x8aa04e, 0x9aac58, 0x768e44] : s === 'winter' ? [0x948a66, 0xa09670, 0x827a5a] : [0xc2a45a, 0xceb066, 0xac904e], rock: 0xb09a80, shoulder: 0xb8a47c, loose: 0xc0aa82, plants: ['poplar', 'scrub'], conifer: s === 'autumn' ? [0xe0b03a, 0xd09c30, 0xc8a840] : s === 'winter' ? [0x8a7e66, 0x7a705a] : [0x6a9444, 0x7aa24c, 0x5c863c], leaves: [0x7f8a4c, 0x8f965a, 0x6c7a42], broadleaf: 0.6, density: 0.55 }),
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
