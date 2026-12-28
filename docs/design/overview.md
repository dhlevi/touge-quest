# Touge Quest: design overview

## The game

You start as a rookie street racer with a cheap car. You race strangers on mountain passes for money and
reputation, and bet on races you are not in. Wreck the car and you need the cash for another one, or the
run is over. Accidents also injure you, and injuries last.

## Stack

TypeScript, Three.js and Vite, with a hand-written vehicle sim.

- **Three.js instead of a 2D engine.** The view is top-down, but headlights, shadows, body roll, elevation
  and cars falling off cliffs are all 3D problems.
- **No physics engine.** General rigid-body engines have weak tyre models, and tyres are the whole game.
  The parts we need (planar car, wall and car contacts, one tumbling box) are small.

## Architecture

```
src/sim/      The game. Pure TypeScript, no DOM or Three.js, deterministic.
  track.ts      seed -> road, elevation, barriers, terrain
  vehicle.ts    drivetrain, tyres, heat, suspension, barrier contact
  tumble.ts     3D rigid body, takes over when a car leaves the road
  driver.ts     racing line, speed plan, AI driver
  guide.ts      speed plan for the player's racing-line overlay
  race.ts       fixed-step race loop, scoring, simulate()
  hazards.ts    traffic, roadworks, debris, police and people
  replay.ts     recordings and rewinding
  conditions.ts weather, season, tyre compounds, puddles and ice patches
  paint.ts      colours and liveries
  country.ts    twenty-seven countries: climate, driving side, signs, names, gravel, hazards. Colours are in render/palette.ts
  crowd.ts      where people stand to watch
  (a coast road is a Track option: `coast`. It has its own sections in track.ts and is drawn by render/coast.ts)
  fog.ts        where fog lies, how far you can see in it, how much it slows a driver
  cars.ts       car data
src/text.ts   Translation. Keys are the English text; dictionaries are in src/lang/
              A dictionary can give plural forms (Russian does), and measure() translates units
src/career/   The roguelite around the races: days, money, reputation, garage, betting. Plain data and logic.
src/render/   Draws a Race. Reads the sim, never writes to it.
src/ui/touch.ts  On-screen controls. Input merges them with keys and pad. <html class="touch"> decides which hints and controls show
src/ui/       Garage, HUD, results, replay player (plain DOM)
src/main.ts   Game loop and screens
```

Rules worth keeping:

1. **`src/sim` never imports from `render` or `ui`.** That is what allows `simulate()` to settle a race
   nobody watched in a fraction of a second.
2. **The sim always steps at 1/120 s** and takes all randomness from `Rng`. The same config gives the same
   result on the same JavaScript engine. (`Math.sin` and friends may differ between browsers, so do not
   compare results across machines without checking.)
3. **AI drivers use the same `Controls` as the player** and get no extra grip.

## Physics summary

| Area | Model |
|---|---|
| Tyres | Combined slip, magic-formula curve, load sensitivity. Grip depends on compound, surface, temperature and wear |
| Weight transfer | Sprung roll and pitch pass load between wheels, so it lags the way a soft car does. Crests go light |
| Drivetrain | Torque curve, gears, engine inertia, open to locked differentials, AWD centre coupling. Optional manual clutch with slip, stalling and clutch kicks |
| Brakes | Bias, ABS, disc temperature, fade from 380 °C |
| Surfaces | Dry, rain, snow with packed ice, black ice in patches on damp road |
| Standing water | Puddle depth gives drag, cooling and an hydroplaning speed set by depth, tread and wear. AI drivers lift for puddles; better ones judge it better |
| Lying snow | Depth from ruts, drifts, edge banks and snowfall gives drag and less grip. Wheels pack it down, which helps the next car |
| Damage | Per side. Front costs power, uneven sides bend the steering |
| Headlights | Each lamp has its own health and fails before the bodywork does: cracked (dim, aimed wide), then dead. AI drivers slow down when they lose light |
| Leaving the road | Guardrails break above about 62 kJ. Past the edge the car becomes a 3D tumbling body |

**Assists.** Front wheels self-align toward the direction of travel, and steering input is an offset from
that. Drift assist damps the spin at big angles. ABS is always on for now.

**Words.** Wrap anything a player reads in `t('English text')`, with `{gaps}` for values. The sim never translates: it passes
keys along in notices. `tests/text.test.ts` finds every key in the code and fails if a language is missing one, or has one
left over. Changing English wording therefore means changing the key in `src/lang/` too. Names of people, passes and cars stay
as they are. Diary entries, injuries and the like are saved in English
with their values, and translated when shown, so a save can change language.

**Repeatability.** Replays re-run the race from its config and the player's inputs. Any new state that changes during a race
must live on `Entry`, `Vehicle`, `AiDriver` or a `Site` (all copied automatically), or be added to `REST` in `replay.ts`.

**Known simplifications.** Cars do not hit trees. No camber or road banking. Car-to-car contact is flat,
so cars cannot ride up over each other. In a quick race, injury text and repair costs are only for show.

## Selling speed

From above, speed is easy to miss, so several things work together. Keep them in mind when changing the camera or road.

- **Things to pass.** Reflector posts every 10 m, tar seams and patches. Slow-down bars before tight corners get closer
  together, as on real roads, so arriving too fast looks alarming.
- **Lens.** The field of view widens with speed while the framing stays about the same, so tall things sweep past.
- **Blur** (`speedBlur.ts`). Along the direction of travel only. Each car blurs by its own movement relative to the
  camera, so the followed car stays sharp.
- **Overcommitment.** `GuideLine.danger()` compares speed with the plan for the road ahead and drives the shudder and
  edge darkening.

## Roadmap

- **Stage 0: prototype.** Done.
- **Stage 1: feel.** Ongoing. Tune as you play.
- **Stage 2: the career.** Core loop done. See [career.md](career.md).
- **Stage 3: spotter runs and hazards.** Done, with safety touge, rewinds and replays.
- **Stage 4: depth.** Police, rivals with memory, tuning, more race formats.

## Open questions

- What carries over between runs, if anything?
