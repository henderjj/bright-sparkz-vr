# Building a track

Players build on the same table they race on, at real size, both at once. **Design** on the set-up screen, or **Design a track** in the game menu, puts the cars away and brings out a rack of parts along each long side of the table. The parts a track needs most of are in the middle of the rack, straights to the left and bends to the right; the rarer ones are towards the ends. It starts from an empty table, one of your own tracks or a ready-made one. The track that was there stays as it is: **Stop building** returns it, and a new layout is saved under a name of its own.

## What the player does

Either hand does all of this. A beam shows where it points, and a label there says what its buttons do ([pointing.md](pointing.md)).

| To | Do this |
| --- | --- |
| Take a part | Squeeze the grip at a model on the rack: the one that lights up. It comes out full size |
| Join it on | Hold it near an open end. A green ghost shows how it will click on; let go |
| Move a section | Squeeze the grip on it and pull it off. The rest stays put |
| Move everything joined to it | The same, with the trigger held as well |
| Turn it | Turn your hand, or push that hand's stick sideways. A bend flips from left to right, a ramp from up to down |
| Throw it away | Let go anywhere off the table |
| Add quickly | Point at a green plus. That hand's stick changes the piece, its trigger adds it. An empty table has one plus, for the start gantry |
| Bank a bend | Point at an R2 or R3 bend and pull the trigger: once for 10°, again for 30°, and once more to lay it flat. All the bends joined to it bank together. The trigger banks one you hold too |
| Add barriers | Take a **Barrier** from the rack, point at an edge and pull the trigger ([barriers.md](barriers.md)) |
| Finish the loop | Point at the sign over the gap and pull the trigger |
| Get to the other side | Push the turning stick forward, point at a blue arrow and let go ([moving.md](moving.md#jumping-round-the-table)). What you hold comes too |
| Work from the middle | Pull yourself or walk straight into the table ([moving.md](moving.md#into-the-table-while-building)). You are put back beside it when building ends |
| Undo | A (X if your throttle is on the left) |
| Finish the loop, undo, redo, clear | Buttons in the game menu (Y) while you build |
| Finish | **Race on it**, which goes to the set-up screen with it, or **Stop building**, to save it, finish it later or throw it away |

A red ghost would lie on something else. Sections that are wrong glow red, and the wall boards say why, with the controls below. Once the loop is ready to race the boards show its length, a lap time and [how the two lanes compare](#is-one-lane-better).

Without a headset, Tab picks an open end, left and right change the piece, Enter adds it (or lays the start gantry on an empty table), Backspace undoes, C closes the loop and B adds barriers along every edge or takes them off.

## Getting the ends to meet

Two things help, both without opening the menu:

- **Ends that nearly meet click together.** Each joint gives up to 4 mm, as plastic track's do, so the ends of a road of ten sections or more are eased together from up to 40 mm apart, if they face each other at the same level. It happens as the last section goes down, and undoing that section undoes it.
- **A sign on the table offers to finish the loop.** From four sections on, the missing ones show faintly in gold with the sign above them. It turns to face you, and steps aside while you hold a section. Point at it to see them clearly, and pull the trigger to lay them. **Close the loop** in the menu does the same.

The search uses straights and R1 to R3 bends, and ramps when the ends are at different heights. It prefers few and plain sections. When nothing fits between the ends, it takes up to four sections off each end first, and those show red while you point at the sign. It never takes off the gantry or a crossroads. A track with no gantry gets one, and a gantry without enough straight for the grid changes places with a straight that has enough, if there is one. With a track in two halves the sign says **Join these ends** first.

If there is no sign, no way was found: clear a path between the ends, or take a few sections off.

The first version of **Close the loop** was only in the menu. It looked for at most five flat sections that fitted to within 10 mm. Tried on 150 made-up half-built tracks whose ends had come back within 90 cm of each other, it closed 25; this one closes 146. The other four, and any gap a player leaves on purpose, still need a hand.

## Is one lane better?

As soon as the loop is ready to race, the wall boards and the game menu give the length of each lane and what the difference is worth, and they follow every change:

> Outside lane 6.07 m, inside 5.58 m
> Close to even: inside gains 0.2 s in 10 laps

Length alone misleads. On any loop that never crosses itself, and has no lane swap, the outside lane is exactly 49 cm longer, however many bends it has and whichever way they go. But its bends are wider, so a car takes them faster, and that wins back most of the distance or all of it. So the game also has a good computer driver do a flying lap in each lane, in the hypercar with the standard magnet, and compares the times:

| Difference in lap time | The board says |
| --- | --- |
| Under 1 % | Close to even |
| 1 to 2.5 % | Small advantage |
| 2.5 % and over | Big advantage, in amber |

The other cars and magnets shift it a little: with no magnet the gap on a plain oval grows from about 0.8 % to 1.4 %. A driver well short of the limit gains less from the wide bends, so for a beginner the shorter lane is worth more than the board says. Cars that change lane at a lane changer choose for themselves, which the comparison leaves out.

To even a track up: make it cross itself, over a bridge or a crossroads, so both lanes are the same length (the order of the bends can still favour one a little: on Crossroads the left lane gains 0.4 s in 10 laps); put in one **Lane swap**, and every car drives both lanes in turn; or set **Lanes** to **Swap halfway** on the set-up screen's rules. On a track with lane swaps, or that turns as much one way as the other, neither lane is outside all the way round, so the lanes are called left and right, as seen from behind the start line.

## Keeping and sharing

**Save this track** in the game menu keeps the finished track in this browser under a name, on either player's page, and works while you are still building once the loop is closed. A track left half built is kept too, and waits on Design. Sharing, backups and the library of saved tracks are in [saved-tracks.md](saved-tracks.md).

## Rules for a track that can be raced

- One closed loop with exactly one start gantry
- No sections on top of one another, and 88 mm from road to road under a bridge
- All of it on the table, with at most 80 sections
- At least 700 mm of straight at the grid

## How it works

`src/sim/builder.ts` treats every change as "take these sections away, put these down", with undo. The host's layout is the one that counts. A guest's change shows at once on their page and goes to the host. If the opponent got there first the host refuses it, and either way it sends the whole layout back. Picking up and putting down count as one step for undo. A held section is drawn in the opponent's hand from packets sent 30 times a second.

`src/systems/editor-system.ts` has the hands, what they point at and the network (the beams and labels are in [pointing.md](pointing.md)), `src/scene-assets/parts-rack.scene-asset.ts` the rack. The test hook is `window.__build`.

`src/sim/close-loop.ts` eases the ends together, on the host and the guest alike, and searches out from both ends at once until they meet. The search is spread over frames, at most 1.5 ms in each.

The practice opponent adds one piece about eight seconds after each change you make, if something is open: the next one towards finishing the loop when there is a way to.

## Differences from the design document

- Ramps are parts on the rack, rather than appearing when an open end is lifted.
- The models on the rack are about a third of full size, so all of them fit within reach.

## Tests

`test/builder.test.ts`, `test/close-loop.test.ts`, step 5b of `scripts/xr-smoke-test.mjs` and the building checks in `npm run test:net`.

## Headset check

1. Menu, **Design a track**, **Ready-made**, **Start building**. The cars should go and the rack appear in front of you. Say whether you can read the labels and reach the ends of the rack, and whether the parts you want most are in the middle.
2. Pull a section off and click it back on. Then move the whole track with grip and trigger together.
3. In the menu press **Stop building**, then **Design a track** from an empty table: the table should be empty, with no start lights left hanging. Take a part from the rack, then build a loop by pointing at green pluses. Time it: the aim is under five minutes with two of you.
4. Do the pointing check in [pointing.md](pointing.md#headset-check). Then bank a bend at 10° and at 30°, lay it flat again, and build a bridge. Then bring the ends roughly back towards each other and point at the **Finish the loop** sign. Say whether you noticed the sign by yourself, whether it gets in the way while you build, and whether you like the sections it chose.
5. **Race on it**, then **Save this track** under a name.
6. Build a plain loop with only R3 bends and hardly any straight, and read the boards: they should say the inside lane has a big advantage. Swap a straight for a **Lane swap** and they should say it is fair. Say whether you can read the lines from where you build.
7. With a second player, both pull at the same section. One of you should get it.
