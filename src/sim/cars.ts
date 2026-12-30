export type Drivetrain = 'FWD' | 'RWD' | 'AWD';
export type EngineLayout = 'front' | 'mid';
export type BodyStyle = 'coupe' | 'hatch' | 'sedan' | 'mid';
export type Origin = 'japan' | 'europe' | 'america';
export const ORIGIN_NAME: Record<Origin, string> = { japan: 'Japanese', europe: 'European', america: 'American' };

export interface CarSpec {
  id: string;
  name: string;
  blurb: string;
  drivetrain: Drivetrain;
  engine: EngineLayout;
  body: BodyStyle;
  /** Left out: Japan. */
  origin?: Origin;
  /** A silhouette of its own, where the body style's isn't right. */
  look?: 'muscle' | 'boxy' | 'saucer' | 'wedge';
  color: number;
  /** kg */
  mass: number;
  /** Fraction of static weight on the front axle. */
  weightFront: number;
  /** metres */
  wheelbase: number;
  track: number;
  cgHeight: number;
  length: number;
  width: number;
  height: number;
  wheelRadius: number;
  /** [rpm, Nm] pairs, ascending. */
  torqueCurve: [number, number][];
  redline: number;
  gears: number[];
  finalDrive: number;
  shiftTime: number;
  /** AWD only: share of torque sent rearward. */
  rearShare: number;
  /** 0 = open diff, 1 = welded. */
  lsdFront: number;
  lsdRear: number;
  /** Total brake torque at full pedal, Nm, and share to the front axle. */
  brakeTorque: number;
  brakeBias: number;
  /** Degrees of roll per g. Bigger leans more and transfers load more lazily. */
  rollPerG: number;
  /** Share of roll stiffness on the front axle. Higher pushes toward understeer. */
  rollFront: number;
  cdA: number;
  /** Downforce, N per (m/s)^2. */
  downforce: number;
  /** Full steering lock, degrees. */
  steerLock: number;
  /** Tyre width effect on grip. */
  gripScale: number;
  price: number;
  /** Model year, and what drives it. */
  year: number;
  power: 'ICE' | 'EV';
  /** Bigger brakes soak up more heat. 1 is standard. */
  brakeMass?: number;
  /** Springs, -1 soft .. 1 stiff. Soft ones keep the tyres on a road that is wet, loose or broken. */
  stiff?: number;
  /** Wheels leaned in, -1 little .. 1 a lot: more grip in corners, less in a straight line, and more wear. */
  camber?: number;
  /** Seconds of nitrous on board. */
  nitrous?: number;
  /** Roll cage and harness: share of a hit the driver is spared, 0..1. */
  cage?: number;
}

/** Performance class, worst to best. */
export const CLASSES = ['D', 'C', 'B', 'A', 'S'] as const;
export type CarClass = (typeof CLASSES)[number];

/** Torque curve shapes: [fraction of redline, fraction of peak torque]. */
const SHAPE = {
  na: [[0.1, 0.62], [0.35, 0.86], [0.62, 0.97], [0.75, 1], [0.92, 0.91], [1.04, 0.7]],
  turbo: [[0.1, 0.38], [0.28, 0.62], [0.44, 0.97], [0.66, 1], [0.87, 0.87], [1.04, 0.64]],
  ev: [[0, 1], [0.32, 1], [0.5, 0.68], [0.75, 0.45], [1.03, 0.31]],
} as const;

type Quick = Pick<CarSpec, 'id' | 'name' | 'blurb' | 'body' | 'drivetrain' | 'color' | 'mass' | 'weightFront' | 'wheelbase' | 'length' | 'width' | 'height' | 'redline' | 'price' | 'year'>
  & { ps: number; shape: keyof typeof SHAPE } & Partial<CarSpec>;

/** Fill in everything that follows from the headline numbers. */
function build(q: Quick): CarSpec {
  const { ps, shape, ...rest } = q;
  const ev = shape === 'ev', sporty = Math.min(1, (q.price - 1500) / 40000);
  const spec: CarSpec = {
    engine: q.body === 'mid' ? 'mid' : 'front', power: ev ? 'EV' : 'ICE',
    track: q.width * 0.865, cgHeight: ev ? 0.43 : 0.36 + q.height * 0.1, wheelRadius: 0.28 + Math.min(0.045, q.mass / 40000),
    torqueCurve: SHAPE[shape].map(([r, t]) => [Math.round(r * q.redline), t * 100]),
    gears: ev ? [1] : [3.35, 2.05, 1.42, 1.05, 0.82], finalDrive: ev ? 8.4 : 4.35,
    shiftTime: 0.25 - 0.07 * sporty, rearShare: q.drivetrain === 'AWD' ? 0.6 : q.drivetrain === 'RWD' ? 1 : 0,
    lsdFront: q.drivetrain === 'RWD' ? 0 : 0.2 + 0.3 * sporty, lsdRear: q.drivetrain === 'FWD' ? 0 : 0.35 + 0.3 * sporty,
    brakeTorque: q.mass * (3.75 + 0.45 * sporty), brakeBias: q.body === 'mid' ? 0.56 : q.drivetrain === 'FWD' ? 0.7 : 0.63,
    rollPerG: 5.2 - 2.4 * sporty - (ev ? 0.4 : 0), rollFront: q.drivetrain === 'FWD' ? 0.43 : q.drivetrain === 'AWD' ? 0.48 : 0.58,
    cdA: 0.33 * q.width * q.height * 0.9, downforce: 0.1 + 0.4 * sporty, steerLock: q.drivetrain === 'RWD' ? 41 : 37,
    gripScale: 0.93 + 0.17 * sporty, brakeMass: 0.9 + 0.5 * sporty,
    ...rest,
  };
  const k = ps / peakPowerExact(spec);
  spec.torqueCurve = spec.torqueCurve.map(([r, t]) => [r, t * k]);
  return spec;
}

export const CARS: CarSpec[] = [
  {
    id: 'tanuki', name: 'Tanuki 1600', body: 'coupe', drivetrain: 'RWD', engine: 'front',
    blurb: 'Light, underpowered, honest. Carry speed or lose.',
    color: 0xf1efe6, mass: 940, weightFront: 0.53, wheelbase: 2.4, track: 1.38, cgHeight: 0.5,
    length: 4.1, width: 1.63, height: 1.3, wheelRadius: 0.29,
    torqueCurve: [[800, 95], [2500, 125], [4500, 145], [5800, 150], [7200, 134], [8000, 105]],
    redline: 7800, gears: [3.59, 2.02, 1.38, 1.0, 0.86], finalDrive: 4.55, shiftTime: 0.24,
    rearShare: 1, lsdFront: 0, lsdRear: 0.65, brakeTorque: 3500, brakeBias: 0.64,
    rollPerG: 4.6, rollFront: 0.57, cdA: 0.68, downforce: 0.1, steerLock: 42, gripScale: 0.97, price: 4200, year: 1985, power: 'ICE',
  },
  {
    id: 'suzume', name: 'Suzume Type-S', body: 'hatch', drivetrain: 'FWD', engine: 'front',
    blurb: 'Screaming front-drive hatch. Lift mid-corner and hang on.',
    color: 0xe3b81f, mass: 1070, weightFront: 0.62, wheelbase: 2.57, track: 1.47, cgHeight: 0.49,
    length: 4.05, width: 1.69, height: 1.36, wheelRadius: 0.295,
    torqueCurve: [[800, 110], [3000, 150], [5500, 170], [6500, 180], [7800, 174], [8600, 140]],
    redline: 8400, gears: [3.23, 2.1, 1.46, 1.11, 0.85], finalDrive: 4.4, shiftTime: 0.2,
    rearShare: 0, lsdFront: 0.55, lsdRear: 0, brakeTorque: 4100, brakeBias: 0.7,
    rollPerG: 3.6, rollFront: 0.42, cdA: 0.66, downforce: 0.2, steerLock: 36, gripScale: 1.0, price: 7800, year: 1995, power: 'ICE',
  },
  {
    id: 'kamakiri', name: 'Kamakiri MR', body: 'mid', drivetrain: 'RWD', engine: 'mid',
    blurb: 'Mid-engine turbo. Brilliant until it swaps ends on you.',
    color: 0xc8321f, mass: 1220, weightFront: 0.43, wheelbase: 2.4, track: 1.49, cgHeight: 0.45,
    length: 4.17, width: 1.7, height: 1.23, wheelRadius: 0.305,
    torqueCurve: [[800, 110], [2400, 190], [3400, 290], [4800, 300], [6200, 262], [7200, 200]],
    redline: 7000, gears: [3.23, 1.91, 1.26, 0.92, 0.73], finalDrive: 4.29, shiftTime: 0.22,
    rearShare: 1, lsdFront: 0, lsdRear: 0.5, brakeTorque: 4800, brakeBias: 0.56,
    rollPerG: 3.1, rollFront: 0.6, cdA: 0.6, downforce: 0.3, steerLock: 38, gripScale: 1.04, price: 14500, year: 1991, power: 'ICE',
  },
  {
    id: 'raijin', name: 'Raijin RS-4', body: 'sedan', drivetrain: 'AWD', engine: 'front',
    blurb: 'Rally-bred turbo sedan. Heavy nose, absurd traction in the wet.',
    color: 0x2a55b8, mass: 1360, weightFront: 0.59, wheelbase: 2.55, track: 1.5, cgHeight: 0.52,
    length: 4.4, width: 1.77, height: 1.42, wheelRadius: 0.31,
    torqueCurve: [[800, 130], [2500, 240], [3300, 350], [4800, 356], [6200, 312], [7300, 230]],
    redline: 7200, gears: [2.93, 1.95, 1.41, 1.03, 0.76], finalDrive: 4.53, shiftTime: 0.22,
    rearShare: 0.58, lsdFront: 0.25, lsdRear: 0.55, brakeTorque: 5400, brakeBias: 0.64,
    rollPerG: 3.7, rollFront: 0.47, cdA: 0.72, downforce: 0.35, steerLock: 37, gripScale: 1.04, price: 19800, year: 1996, power: 'ICE',
  },
  // --- The rest of the scene, roughly by age. All invented. ---
  build({ id: 'hotaru', name: 'Hotaru 1300', blurb: 'Someone\'s aunt drove it to the shops for thirty years. Weighs nothing.', body: 'hatch', drivetrain: 'FWD', shape: 'na', ps: 82, color: 0x8fb7a5, mass: 760, weightFront: 0.62, wheelbase: 2.3, length: 3.7, width: 1.55, height: 1.36, redline: 6800, price: 1600, year: 1984 }),
  build({ id: 'kuma', name: 'Kuma 4WD', blurb: 'Farmer\'s saloon with a lever for the back axle. Slow, and unstoppable in snow.', body: 'sedan', drivetrain: 'AWD', shape: 'na', ps: 118, color: 0x7a6a4a, mass: 1060, weightFront: 0.58, wheelbase: 2.47, length: 4.37, width: 1.66, height: 1.42, redline: 6400, price: 2600, year: 1986 }),
  build({ id: 'mame', name: 'Mame Turbo', blurb: 'A microcar with the engine behind your ears. Corners like a wasp.', body: 'mid', drivetrain: 'RWD', shape: 'turbo', ps: 78, color: 0xe8612c, mass: 700, weightFront: 0.44, wheelbase: 2.24, length: 3.3, width: 1.4, height: 1.18, redline: 8800, finalDrive: 5.6, price: 3400, year: 1992 }),
  build({ id: 'kitsune', name: 'Kitsune 2.0T', blurb: 'The drifter\'s choice. Cheap parts, long wheelbase, happiest sideways.', body: 'coupe', drivetrain: 'RWD', shape: 'turbo', ps: 205, color: 0x4d6f8f, mass: 1180, weightFront: 0.55, wheelbase: 2.48, length: 4.47, width: 1.69, height: 1.29, redline: 7200, lsdRear: 0.6, price: 6900, year: 1989 }),
  build({ id: 'yamaneko', name: 'Yamaneko R-4', blurb: 'Homologation hatch with a scoop the size of a letterbox.', body: 'hatch', drivetrain: 'AWD', shape: 'turbo', ps: 230, color: 0x2f3338, mass: 1220, weightFront: 0.62, wheelbase: 2.43, length: 3.98, width: 1.69, height: 1.4, redline: 7400, price: 11500, year: 1990 }),
  build({ id: 'tsubame', name: 'Tsubame R7', blurb: 'Tiny spinning engine, perfect balance, all the power at once.', body: 'coupe', drivetrain: 'RWD', shape: 'turbo', ps: 268, color: 0xd9b310, mass: 1255, weightFront: 0.5, wheelbase: 2.42, length: 4.28, width: 1.76, height: 1.23, redline: 8200, gripScale: 1.05, price: 23000, year: 1992 }),
  build({ id: 'shiba', name: 'Shiba S24', blurb: 'Modern, light and simple. Proof that somebody still cares.', body: 'coupe', drivetrain: 'RWD', shape: 'na', ps: 235, color: 0xb8432f, mass: 1270, weightFront: 0.53, wheelbase: 2.57, length: 4.26, width: 1.77, height: 1.31, redline: 7500, price: 25500, year: 2022 }),
  build({ id: 'denki', name: 'Denki e', blurb: 'Silent, heavy and quicker off the line than anyone expects.', body: 'hatch', drivetrain: 'FWD', shape: 'ev', ps: 204, color: 0xe9eef0, mass: 1510, weightFront: 0.56, wheelbase: 2.62, length: 4.06, width: 1.76, height: 1.5, redline: 14500, price: 16500, year: 2020 }),
  build({ id: 'komainu', name: 'Komainu R4', blurb: 'Rally car with a number plate. Three doors, no manners.', body: 'hatch', drivetrain: 'AWD', shape: 'turbo', ps: 284, color: 0xf3f3f1, mass: 1280, weightFront: 0.59, wheelbase: 2.56, length: 3.99, width: 1.8, height: 1.45, redline: 7200, gripScale: 1.08, price: 33000, year: 2021 }),
  build({ id: 'ryujin', name: 'Ryujin GT', blurb: 'The legend. Heavy, clever, and capable of far more than the brochure admitted.', body: 'coupe', drivetrain: 'AWD', shape: 'turbo', ps: 335, color: 0x5b3b7a, mass: 1530, weightFront: 0.56, wheelbase: 2.67, length: 4.6, width: 1.78, height: 1.36, redline: 8000, rearShare: 0.7, gripScale: 1.08, price: 36000, year: 1995 }),
  build({ id: 'tengu', name: 'Tengu NX', blurb: 'All-aluminium mid-engine poise. Rewards precision, punishes everything else.', body: 'mid', drivetrain: 'RWD', shape: 'na', ps: 290, color: 0xa81f24, mass: 1345, weightFront: 0.42, wheelbase: 2.53, length: 4.43, width: 1.81, height: 1.17, redline: 8300, gripScale: 1.1, price: 41000, year: 1991 }),
  build({ id: 'oni', name: 'Oni Type-Z', blurb: 'Four hundred horsepower through two tyres. Bring courage.', body: 'coupe', drivetrain: 'RWD', shape: 'turbo', ps: 405, color: 0x1d4a3a, mass: 1560, weightFront: 0.55, wheelbase: 2.55, length: 4.38, width: 1.85, height: 1.32, redline: 7100, gripScale: 1.11, price: 48000, year: 2023 }),
  build({ id: 'inazuma', name: 'Inazuma EV-S', blurb: 'Two motors, no noise, no gears, no mercy. Watch the weight into hairpins.', body: 'sedan', drivetrain: 'AWD', shape: 'ev', ps: 470, color: 0x9fb4c9, mass: 1930, weightFront: 0.5, wheelbase: 2.85, length: 4.7, width: 1.88, height: 1.43, redline: 16000, finalDrive: 9, gripScale: 1.12, brakeMass: 1.5, price: 59000, year: 2023 }),
  // --- Europe ---
  build({ id: 'badger', origin: 'europe', look: 'boxy', name: 'Badger 1600', blurb: 'Two doors, a live axle and forty years of forest rallies.', body: 'coupe', drivetrain: 'RWD', shape: 'na', ps: 115, color: 0xe9e6da, mass: 910, weightFront: 0.54, wheelbase: 2.4, length: 3.98, width: 1.6, height: 1.38, redline: 7000, lsdRear: 0.6, price: 4600, year: 1976 }),
  build({ id: 'grenouille', origin: 'europe', look: 'boxy', name: 'Grenouille Turbo', blurb: 'French shopping car with a turbo the size of a melon. Nothing, nothing, everything.', body: 'hatch', drivetrain: 'FWD', shape: 'turbo', ps: 118, color: 0x2146a8, mass: 830, weightFront: 0.63, wheelbase: 2.41, length: 3.59, width: 1.59, height: 1.37, redline: 6600, price: 3700, year: 1987 }),
  build({ id: 'heron', origin: 'europe', name: 'Heron GTE', blurb: 'British motorway hero. More engine than front tyres.', body: 'hatch', drivetrain: 'FWD', shape: 'na', ps: 156, color: 0xb3202a, mass: 1020, weightFront: 0.63, wheelbase: 2.52, length: 4, width: 1.66, height: 1.39, redline: 7000, price: 5100, year: 1989 }),
  build({ id: 'baleine', origin: 'europe', look: 'saucer', name: 'Baleine 21', blurb: 'A spaceship from 1967. Floats over everything, leans like a yacht.', body: 'sedan', drivetrain: 'FWD', shape: 'na', ps: 115, color: 0x54707c, mass: 1260, weightFront: 0.64, wheelbase: 3.12, length: 4.84, width: 1.79, height: 1.47, redline: 6000, rollPerG: 6.6, price: 5600, year: 1967 }),
  build({ id: 'vipera', origin: 'europe', look: 'boxy', name: 'Vipera Coupé', blurb: 'Italian, beautiful, and singing all the way to the breakdown lane.', body: 'coupe', drivetrain: 'RWD', shape: 'na', ps: 132, color: 0x9c1f24, mass: 1010, weightFront: 0.54, wheelbase: 2.35, length: 4.08, width: 1.58, height: 1.31, redline: 7000, lsdRear: 0.55, price: 6400, year: 1971 }),
  build({ id: 'libellule', origin: 'europe', name: 'Libellule GTI', blurb: 'Light as a crisp packet. Will lift a back wheel to say hello.', body: 'hatch', drivetrain: 'FWD', shape: 'na', ps: 120, color: 0xe3b81f, mass: 925, weightFront: 0.62, wheelbase: 2.39, length: 3.74, width: 1.62, height: 1.36, redline: 7200, rollFront: 0.39, price: 5300, year: 1998 }),
  build({ id: 'cigale', origin: 'europe', name: 'Cigale RS', blurb: 'The hot hatch the others are measured against.', body: 'hatch', drivetrain: 'FWD', shape: 'na', ps: 182, color: 0x3f8fb5, mass: 1090, weightFront: 0.62, wheelbase: 2.47, length: 3.82, width: 1.67, height: 1.41, redline: 7500, gripScale: 1.02, price: 9400, year: 2004 }),
  build({ id: 'falke', origin: 'europe', look: 'boxy', name: 'Falke Sport 2.3', blurb: 'German touring car with number plates. Square, balanced, incorruptible.', body: 'coupe', drivetrain: 'RWD', shape: 'na', ps: 200, color: 0xf1efe6, mass: 1190, weightFront: 0.52, wheelbase: 2.56, length: 4.35, width: 1.68, height: 1.37, redline: 7300, lsdRear: 0.6, gripScale: 1.03, price: 14200, year: 1988 }),
  build({ id: 'abeille', origin: 'europe', look: 'boxy', name: 'Abeille E5', blurb: 'Yesterday\'s supermini reborn on batteries. Cheerful, instant, and yellow if you ask.', body: 'hatch', drivetrain: 'FWD', shape: 'ev', ps: 150, color: 0x7cc06a, mass: 1450, weightFront: 0.57, wheelbase: 2.54, length: 3.92, width: 1.77, height: 1.5, redline: 14000, price: 13800, year: 2024 }),
  build({ id: 'stoat', origin: 'europe', name: 'Stoat RS', blurb: 'All-wheel drive, a drift button, and no idea when to stop.', body: 'hatch', drivetrain: 'AWD', shape: 'turbo', ps: 350, color: 0x2f7fd0, mass: 1560, weightFront: 0.59, wheelbase: 2.65, length: 4.39, width: 1.82, height: 1.47, redline: 6800, rearShare: 0.65, gripScale: 1.06, price: 28500, year: 2016 }),
  build({ id: 'blitz', origin: 'europe', name: 'Blitz EV', blurb: 'German electric saloon. Rear-driven, brutally heavy, eerily composed.', body: 'sedan', drivetrain: 'RWD', shape: 'ev', ps: 340, color: 0x5b6166, mass: 2040, weightFront: 0.48, wheelbase: 2.86, length: 4.78, width: 1.85, height: 1.45, redline: 15500, gripScale: 1.09, brakeMass: 1.5, price: 35000, year: 2022 }),
  build({ id: 'corvo', origin: 'europe', name: 'Corvo Furioso', blurb: 'A family saloon that lost its temper. Light on its feet, heavy on tyres.', body: 'sedan', drivetrain: 'RWD', shape: 'turbo', ps: 505, color: 0x8a1420, mass: 1620, weightFront: 0.5, wheelbase: 2.82, length: 4.64, width: 1.87, height: 1.43, redline: 7400, gripScale: 1.12, price: 54000, year: 2017 }),
  // --- America ---
  build({ id: 'bison', origin: 'america', look: 'muscle', name: 'Bison 302', blurb: 'Long bonnet, short patience. Corners are something that happens to other cars.', body: 'coupe', drivetrain: 'RWD', shape: 'na', ps: 290, color: 0xe8612c, mass: 1470, weightFront: 0.57, wheelbase: 2.74, length: 4.76, width: 1.82, height: 1.29, redline: 6200, gripScale: 0.96, rollPerG: 5, price: 15800, year: 1969 }),
  build({ id: 'rattler', origin: 'america', look: 'wedge', name: 'Rattler 427', blurb: 'Plastic body, enormous V8, front-mid balance. Better than it has any right to be.', body: 'coupe', drivetrain: 'RWD', shape: 'na', ps: 436, color: 0xe3b81f, mass: 1455, weightFront: 0.51, wheelbase: 2.69, length: 4.44, width: 1.85, height: 1.24, redline: 6800, gripScale: 1.08, price: 42000, year: 2006 }),
  build({ id: 'condor', origin: 'america', name: 'Condor P', blurb: 'Silicon Valley saloon. The dashboard is a telly and the throttle is a catapult.', body: 'sedan', drivetrain: 'AWD', shape: 'ev', ps: 460, color: 0xf1f1ee, mass: 1840, weightFront: 0.48, wheelbase: 2.88, length: 4.69, width: 1.85, height: 1.44, redline: 16500, finalDrive: 9, gripScale: 1.1, brakeMass: 1.35, price: 46000, year: 2021 }),
];

export const carById = (id: string): CarSpec => {
  const c = CARS.find((x) => x.id === id);
  if (!c) throw new Error(`Unknown car: ${id}`);
  return c;
};

export function engineTorque(spec: CarSpec, rpm: number): number {
  const t = spec.torqueCurve;
  if (rpm <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (rpm <= t[i][0]) {
      const f = (rpm - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
      return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * f;
    }
  }
  return t[t.length - 1][1];
}

function peakPowerExact(spec: CarSpec): number {
  let best = 0;
  for (let rpm = 1000; rpm <= spec.redline; rpm += 100) best = Math.max(best, (engineTorque(spec, rpm) * rpm * Math.PI) / 30);
  return best / 735.5;
}

/** Peak power in PS, for the garage card. */
export const peakPower = (spec: CarSpec) => Math.round(peakPowerExact(spec));

/** One number for how quick a car is: power to weight, adjusted for grip and traction. */
export function performanceIndex(spec: CarSpec): number {
  return Math.round((peakPowerExact(spec) / spec.mass) * 1000 + (spec.gripScale - 1) * 300 + (spec.drivetrain === 'AWD' ? 15 : 0) + (spec.power === 'EV' ? 22 : 0));
}
const CLASS_FROM: Record<CarClass, number> = { D: 0, C: 150, B: 190, A: 232, S: 275 };
export function carClass(spec: CarSpec): CarClass {
  const pi = performanceIndex(spec);
  return [...CLASSES].reverse().find((c) => pi >= CLASS_FROM[c])!;
}
