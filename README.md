# Touge Quest

Top-down touge racing on generated mountain passes, with a four-wheel physics model underneath.

```sh
npm install
npm run dev      # then open the printed URL
```

| | Keyboard | Gamepad |
|---|---|---|
| Throttle, brake (hold brake at a stop for reverse) | Up, Down or W, S | RT, LT |
| Steer | Left, Right or A, D | Left stick |
| Handbrake | Space | A |
| Shift (either manual gearbox) | E up, Q down | RB, LB |
| Clutch (Manual with clutch only) | Shift | X |
| Reset to road, +5 s | R | Y |
| Camera angle: high chase, close, low, far, fixed direction, straight down | C | Back |
| Camera closer or further | = and -, or the mouse wheel | |
| Camera higher or lower | ] and [ | |
| Nitrous, if fitted | F | B |
| Rewind | Z | D-pad left |
| Racing line: full, corners only, off | L | D-pad up |
| Pause | Esc or P | Start |
| Switch car when watching | V | |
| Mute | M | |

Change any key under **Controls** on the title screen.

Starting a drift: turn in, tap the handbrake, then stay on the throttle and steer less than you think.
The front wheels countersteer by themselves. Turn Drift assist off in the garage to do it the hard way.

## Career

Start with a cheap car and a little money. Each day, pick one: race, practise, watch and bet, challenge the regional pro, or
rest. Win reputation, beat the pro, move to the next region. Five regions make a legend. Leaving the road ends the race; the car is only lost if it is smashed beyond repair. Lose it without the
money for another and it is over. Do a spotter run before a race to find out what is on the
road tonight: slow enough to see, quick enough to finish. The game saves by itself, and leaving mid-race forfeits the stake.

How you drive becomes who you are. Clean drivers get invitations, drifters draw crowds, and people you hit remember it.
Region > How you drive shows what you are known for, and the list of regulars shows who has a problem with you.

Pick one of twenty-seven countries to start in. It decides the side of the road, the seasons, the landscape and signs, how much
of the road is gravel, and what is likely to be standing on it. Deserts have no winter, but they have dust and sand.
Moving to a new region takes you into the next season.

Some passes run along the sea instead of down a mountain, most often in Italy, France and South Africa. In a quick race, set
**Where** to By the sea. Going over the edge there puts the car in the water.

Some nights there is something other than a straight race: a **drift contest** (most points wins, but you have to finish, and
driving the wrong way for more than a few seconds gets you thrown out), a **rally stage** (alone on a closed road, fastest run
wins) or a **regularity rally** (alone, closest to a set average speed, with secret checks on the way). Quick race has all
three under What wins.

There are 32 cars from Japan, Europe and America, all invented. Paint and liveries are free, in the garage.

Any race you drove can be watched again from its results screen.

Quick race on the title screen has any car, country, road and weather with nothing at risk, and a Hazards setting.

## Gearboxes

- **Auto:** shifts itself. Hold the brake at a stop for reverse.
- **Manual (no clutch):** you pick the gear, the clutch is handled for you.
- **Manual (clutch):** hold the clutch, shift, let it up. Pull away on some revs or the engine stalls; to restart, hold
  clutch and throttle. Hold the clutch when stopping, and with the handbrake. Below first are neutral, then reverse,
  where the throttle drives you backwards. Dropping the clutch at high revs kicks the back out, which is another way to
  start a drift.

## Heat and weather

- **Tyres** warm up from cornering and sliding, and cool when you ease off, stop, or run through water or snow.
- **Brakes** start to fade at 380 °C and get steadily worse. Long descents in heavy cars are where it bites. Air flow cools
  them, so give them a rest between corners.
- **Rain** leaves puddles. They drag at the car, and above about 55 km/h in the deepest ones the tyres float and stop
  steering. Worn tyres and semi-slicks float sooner.
- **Snow** lies in drifts and in banks at the road's edge, and keeps falling. Deep snow slows you down. Cars press
  tracks into it, so following someone is easier than leading.
- **Gravel** is a third down on grip with road tyres. Gravel tyres get most of it back and are only fair on tarmac. It
  slides early and gently, throws up dust behind you, and has more bumps and fewer barriers. Loose stretches are brown on the map.
- **Crests and dips** have a warning sign and a row of white teeth on tarmac. The car goes light over a crest: brake before it.
- **Potholes** kick the wheel, and cost a little damage and tread each time.
- **Fog** lies at a height: in the valley, half way up, or on the top. You drive into it and out again. Deep in it you see
  20 to 30 m, so go by the corner signs and the map, where it shows as a pale smudge. Other drivers slow down too.

## Racing line

Shows the line ahead, coloured for the speed you are doing now:

- **Green:** carry on.
- **Amber into red:** at this speed you must be braking by the time you get here. The red spreads toward you as you
  gain speed and shrinks away as you slow down, so brake when you reach it and ease off as it clears.

It allows for your car, tyre type, tyre heat and wear, hot brakes, weather and gradient. It knows
where the deep puddles are, but not ice patches or snow drifts.

**Corners only** hides the line between corners and through fast sweepers. Braking warnings always show, even when they
start well before the corner.

## Replays and pictures

**Watch the replay** after a race opens a player: a position slider you can drag, 5 seconds back or on, and quarter to 4x speed.
Space plays and pauses, Left and Right skip, E and Q change speed. Besides the driving angles there are trackside, circling
and free cameras. The free one looks where you drag, moves with the driving keys, and goes up and down with E and Q. H hides
everything on screen. **Save picture** saves a PNG without the controls; mid-race it is under Pause > Take a picture.

## Speed effects

Motion blur, camera buzz and tunnel vision grow with speed. The camera also shudders and the edges darken when you are
too fast for what is coming, whether or not the racing line is on. Set Speed effects to Subtle or Off in the garage if
it is too much; it starts Off if your system asks for reduced motion.

## Other commands

```sh
npm test         # sim tests, no browser needed
npm run bench    # performance figures, AI times and crash rates: run after touching physics
npm run balance  # plays whole careers with a scripted driver, to check the economy
npm run build    # type-check and bundle to dist/
```

Design notes and the roadmap are in [docs/design/overview.md](docs/design/overview.md) and [docs/design/career.md](docs/design/career.md).
