/** Every number that decides how hard the career is, in one place. */

/** Index by region, 0 first. Later regions repeat the last value. */
const by = (xs: number[]) => (region: number) => xs[Math.min(region, xs.length - 1)];

export const LAST_REGION = 4;
/** Typical stake for a race. Most other money scales from this. */
export const STAKE = by([300, 1000, 2400, 4800, 8000]);
/** Food, rent, fuel. Charged every day, so standing still costs something. */
export const LIVING = by([40, 100, 200, 350, 600]);
/** Total reputation needed before the regional pro will look at you. */
export const REP_FOR_PRO = by([45, 185, 375, 800, 1650]);
/** What a sponsor puts up when you arrive somewhere new, so a better car is within reach. */
export const SPONSOR = by([0, 5000, 13000, 24000, 34000]);
export const REP_WIN = by([9, 12, 15, 18, 21]);
export const REP_PRO = by([12, 18, 25, 32, 40]);
export const REP_WRECK = -4;
/** Dearest car the regional dealer will stock. */
export const DEALER_LIMIT = by([8000, 21000, 36000, 1e9, 1e9]);

export const START_MONEY = 2600;
/** Cost of the 2nd, 3rd... garage slot. */
export const SLOT_COST = [1800, 5000, 12000, 25000];
export const MAX_SLOTS = SLOT_COST.length + 1;
/** Bookmaker's cut. */
export const BET_MARGIN = 0.1;
export const MAX_BET = (region: number) => STAKE(region) * 5;
export const DAYS_PER_SEASON = 7;
/** Days before the pro will race you again after a loss. */
export const PRO_COOLDOWN = 3;
/** Prize split by finishing position. */
export const SPLIT: Record<number, number[]> = { 2: [1], 3: [0.75, 0.25], 4: [0.65, 0.25, 0.1], 5: [0.6, 0.25, 0.15], 6: [0.55, 0.25, 0.13, 0.07] };
/** How much is on the road, 0..1, by region. */
export const ROAD_BUSY = by([0.25, 0.32, 0.38, 0.44, 0.5]);
/** Outings on a pass before you are allowed the racing line there: its shape, then braking points, then all of it. */
export const LEARN = { shape: 1, corners: 3, on: 6 };
export const START_REWINDS = 2;
export const MAX_REWINDS = 5;
/** Drift points that earn a rewind, and what the crowd pays per point. */
export const DRIFT_PER_REWIND = 5000;
export const DRIFT_TIP = by([0.03, 0.06, 0.11, 0.18, 0.28]);
/** Drift points per km that count as putting on a show. */
export const SIDEWAYS = 900;
export const STYLE_REP = by([2, 3, 3, 4, 5]);
export const FINE = by([60, 140, 280, 500, 900]);
/** Paying for somebody's bumper. */
export const BUMPER = by([120, 220, 400, 650, 1000]);
/** Share of the points that earns each medal in a safety touge, and what they pay as a share of a stake. */
export const MEDALS = [{ name: 'Gold', share: 0.85, pay: 1.1, rep: 1 }, { name: 'Silver', share: 0.65, pay: 0.6, rep: 0.6 }, { name: 'Bronze', share: 0.45, pay: 0.25, rep: 0.3 }] as const;

/** A name fades by this much each race, so it reflects how you drive now, not last season. */
export const NAME_FADE = 0.94;
/** How much of a style it takes to be known for it, a little, a lot, and everywhere. */
export const NAME_LEVELS = [2.5, 5, 8];
/** How many turn out to watch, 0..1, by region, and what a Drifter adds per level. */
export const CROWD_SIZE = by([0.15, 0.2, 0.28, 0.36, 0.45]);
export const DRIFTER = { crowd: 0.18, tips: 0.2, purse: 0.15 };
/** A Gentleman's chance of an invitation each night, and what one pays as a share of a stake. */
export const GENTLEMAN = { chance: [0.45, 0.65, 0.85], purse: [2, 2.6, 3.3] };
/** People this much calmer than average get out of a Menace's way. */
export const MENACE = { wary: [0.3, 0.42, 0.55] };
/** Extra a challenger will stake to race a Rocket. */
export const ROCKET = 0.15;
export const MAX_GRUDGE = 3;
/** Days for a grudge to cool by one. */
export const GRUDGE_COOLS = 6;

/** Something other than a straight race: chance per night, and what it pays against a stake. */
export const EVENT = { chance: 0.42, stake: 0.5, purse: 0.9 };

/** Spectators and side bets add this share of the stake to the winner's take. */
export const CROWD = 0.7;

/** Police interest in a pass. Each night of racing adds to it, and it fades a little every day you stay away. */
export const HEAT = {
  race: 1.4, /** Per rival after the first. */ rival: 0.15, ticket: 0.8, smash: 0.4, practice: 0.4, max: 6, cools: 0.55,
  /** From here there is an extra speed trap; from the second, a patrol car that gives chase. */
  watched: 2, hot: 3.6,
};
/** Share of the grip a patrol car uses, by region, and how much more on the hottest roads. */
export const PATROL = { pace: by([0.8, 0.83, 0.86, 0.89, 0.92]), hotter: 0.05 };
/** Being pulled over: the fine as a multiple of an ordinary one, and days the car is held. */
export const BUSTED = { fine: 3, days: 2 };
export const ESCAPE_REP = by([2, 3, 4, 5, 6]);

/** 0..3, like a grudge, but the other way. From `ally` they will race on your side; from `close` they look out for you, and may follow you to the next region. */
export const BOND = { max: 3, clean: 0.34, team: 0.5, teamWin: 0.8, ally: 1, close: 2 };
/** Racing two against two: chance a night once you have a friend, and the prize as a multiple of the stake. */
export const TEAM = { chance: 0.6, prize: 2.6 };

/** What happens to everybody else, per day. Gentle on purpose: a region that gets quicker while you save up is no fun. */
export const LIFE = { races: 2, crash: 0.05, learn: 0.001, savings: by([350, 900, 1800, 3400, 5200]), changes: 2, buys: 0.08 };
/** Days a piece of news stays worth repeating. */
export const NEWS_DAYS = 6;
