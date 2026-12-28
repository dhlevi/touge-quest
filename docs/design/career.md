# Career: design

A run is meant to last one or two evenings. You arrive in a region with a cheap car, earn a name, beat the local
pro, and move on. Lose your car with no money for another and the run ends.

Rules live in `src/career/` as plain data and logic with no UI, so whole careers can be simulated
(`npm run balance`). All tuning numbers are in `src/career/balance.ts`.

## Built

**Regions.** Five, each with 5 permanent passes (1.3 to 3 km), 11 regulars and a pro. Passes, people and weather all
come from the run's world seed. Later regions have better drivers, better cars, bigger stakes and higher living costs.

**Days.** One outing a day: race, practise, watch, challenge the pro, or rest. Garage and dealer visits are free, but work
takes days. Living costs are charged daily. Seven days to a season; weather follows the season and tomorrow's is known.
Some nights have fog at one height on every pass: about one in three in autumn or after rain, few in summer. It counts in
betting odds, safety touge targets and spotter runs.

**Races.** 1 to 5 rivals. Entry rules by drivetrain, body, class, year or power source. Every night has one free open meet
and one paid race your car can enter, so nobody is stuck. The stake is paid at the start. Quitting, or closing the window,
forfeits it.

**Reputation.** Earned by finishing, more for winning, for bigger grids and for better company. Lost by wrecking or walking
out. The pro needs a set amount. Beating the pro opens the next region.

**Betting.** Odds come from a lap-time estimate and the grid draw. The two constants were fitted to 200 simulated races, and
predicted win rates match real ones. The bookmaker works from each driver's *reputation*, which may be wrong. Watching or
racing people shows you how good they really are: that is how you beat the book.

**Cars.** 17, from 1984 to 2023, petrol and electric, all invented. Class D to S from power, weight, grip and traction, so
upgrades can push a car out of a class it was winning.

**Garage.** Repairs, four tyre types, eight upgrade lines. Work takes the car off the road. One space to start, up to five.

**Injuries.** From the worst hit of the night. Steering, braking and reactions are slower until healed. Resting heals twice
as fast. A roll cage takes most of the sting out.

**The road.** Every pass has its own set of hazards each night, the same for everyone who drives it (`sim/hazards.ts`).

| Hazard | What happens |
|---|---|
| Slow and oncoming traffic | Solid. You pay for the damage |
| Roadworks | Cones scatter; the digger does not |
| Rockfall, fallen branch | Damage |
| Oil | Very little grip |
| Speed trap | A fine above 70 km/h |
| Cyclists and hikers | Always jump clear. It costs you reputation, not them. Slow down or give them room and they stay put |

Rivals recognise most hazards before they reach them, better drivers more so, and sometimes get it wrong.

**Spotter runs.** One a night, before a race, without using up the day. A hazard is marked once you have had a clear look at
it, about a second's worth. Speed, darkness and broken headlights all cut how much you take in; around 80 km/h at night you
start missing things. There is a time limit, so crawling means never seeing the top. Marked hazards appear on the map and as
warnings in the race. Unmarked ones do not.

**Safety touge.** Some days. Hold an average speed through traffic, scored every 100 m. Incidents cost points.

**Knowing the road.** The racing line is earned per pass: its shape through corners after 1 outing, braking points after 3,
all of it after 6. Any kind of outing counts.

**Style.** Races give extra reputation for a clean run, a sideways show, or beating what the car should do, and take it away
for leaning on people. Do one often enough and it becomes what you are known as. The four counts fade by 6% a race, so the
name follows how you drive now. Each has three levels, reached after roughly 3, 6 and 11 races of driving that way.

- **Drifter:** more people at the corners, bigger tips, and bigger winner's bonuses.
- **Gentleman:** invitations. No stake, the best regulars, a good purse. Hit another car twice and you get nothing.
- **Menace:** calm drivers move over for you. Hotheads arrive already cross.
- **Rocket:** challengers stake more.

**Events.** About two nights in five offer one, at half the usual stake: drift, rally or regularity (`RaceMode` in `sim/race.ts`).
In both rallies everyone sets off at once but alone: rivals are simulated on the same stage, unseen, with no contact. Rally roads
are closed, so only potholes, sand and spills remain. Regularity is scored by the average error over three secret checks and
the finish. Drift points only count on new road, so circling one hairpin earns nothing.

**Leaving the road** ends the race. The car is only lost if it is at least 80% damaged when it stops (`BEYOND_REPAIR` in
`sim/vehicle.ts`); otherwise it comes back with whatever it hit on the way down, to be repaired as usual.

**Countries.** One is chosen at the start and lasts the run. Each has four quarters of its own (monsoon, dry season, high
summer), pass types, names and hazards. All of it is data in `sim/country.ts`, so adding one is a single entry. The first pass
in a region is always tarmac.

**Coasts.** `coast.share` in `sim/country.ts` is how many passes run along the sea, or 75% if the region is named after one.
Regions made before coasts existed keep the passes they had.

**Pace.** Target days per region: 15, 20 to 30, 30 to 40, then 50 to 80 for each of the last two. Reputation sets the length, and
a sponsor's cheque on arrival keeps money from being the wall. `npm run balance` prints days per region. A strong scripted
driver takes about 13, 25, 38, 41 and 58; a middling one 12, 23, 38, 76 and 50. Moving on jumps to the first day of the next
season. Injuries heal and workshop jobs finish on the way, and nothing is charged for it.

**Crowds.** They stand on the outside of the sharpest corners. Drift points count for 1.5 times as much in front of them.
Crowds never affect how anyone drives, and they jump clear of a car that leaves the road.

**Contact.** Whoever was closing the gap gets the blame. Being rammed does not cost you a clean run.

**Grudges.** Hit someone twice in a race, or put them out, and they remember, whatever you are known as. From 0 to 3:

- They block, tailgate and, from 2, lean on you. Tests check they hit you more than they otherwise would.
- From 2 they may call you out to a grudge match with a higher stake. Win it without hitting them and it is settled.
- Calm drivers at 2 or more refuse to race you instead.
- A clean race together takes one off, and so do six days.
- Move region with someone at 2 or more and the worst of them follows, in a better car.

**Drift points.** The crowd tips for them, and every 5,000 earns a rewind.

**Rewinds.** Go back about 4 seconds, then a 3 second countdown. After a crash the 4 seconds count from leaving the
road, however long you watched, and up to 3 more if you were already sliding by then. Carry up to 5. Earned by drifting, safety gold and beating pros.
Rewinds and replays both rely on the sim being exactly repeatable (`sim/replay.ts`), and tests hold it to that.

## Later

- **Police and heat** beyond the speed trap: racing the same pass night after night draws attention.
- **Rivals with a life:** they buy cars and get hurt. Friends as well as enemies who turn up in the next region.
- **Tuning:** gearing, brake bias and springs, not just levels.
- **Race formats:** cat and mouse, drift battles, timed touge.
- **Between runs:** something small that carries over. Undecided.

## Questions for playtesting

- Is region one too gentle for a good driver? The regulars there are slow on purpose.
- Does the first wreck feel fair? A sensible player should keep about $1,000 back.
- Overtaking AI on narrow roads is hard, and the grid draw matters a lot. Right for touge, or frustrating?
- Does a spotter run feel worth the time? And is it clear when you are going too fast to see?
- Is region two still slow? Does region four drag instead?
- Is gravel fun on a keyboard? Is the car too light over crests?
- Do grudges feel personal or just annoying? Is leaning on you at level 2 too much?
- Does the blame for contact match what you saw?
- Is fog tense or blind? Sight in the thick of it is one number in `sim/fog.ts` (20 to 29 m).
- Are drift rivals beatable? Novices score about 700 points per km, the best about 1,400.
- Is the regularity target speed right? Is seeing your average too easy?
- Are rewinds too generous? Two to start, five at most.
