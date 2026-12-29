# Moving round the table

You pull yourself along, as in Brass Tactics. Moving by hand like this is easier on the stomach than a thumbstick, because the world moves only as your hand does.

| Control | What it does |
| --- | --- |
| Either grip on empty space, then pull | You slide the opposite way. A flick as you let go glides a little further |
| Both grips, then twist | You turn |
| Stick on the hand without the throttle (left, unless you swap in the menu) | Snap turn 45° about your head |
| The same stick forward, point, let go | Jump to a spot round the table ([below](#jumping-round-the-table)) |
| Stick on the throttle hand | Walk |

Settings' Moving page sets the sticks up:

| Choice | Options |
| --- | --- |
| Snap turn | Off, 30°, **45°**, 90° |
| Turning stick | **Free hand** (the one without the throttle), Left, Right. The other stick walks. While building, either stick pushed sideways turns the piece that hand holds, or changes the one it points at ([pointing.md](pointing.md)) |
| Stick walking | Off, Slow (0.75 m/s), **Normal** (1.5), Fast (2.5) |

Pulling yourself along with the grips works whatever these say.

Your height never changes, and your head stops 20 cm from the table and 30 cm from the walls, sliding along them. A grip near the car always picks it up instead, and the other hand can keep driving while one pulls. The sums are in `src/sim/room-walk.ts`, the system in `src/systems/room-walk-system.ts`, the test hook is `window.__walk`.

## Jumping round the table

Push the turning stick forward and a blue arrow stands at each of eight spots round the table: three along each long side, one at each end. Point at one with the same hand: a beam runs to it and it turns amber. Let the stick go. The view blinks dark for a quarter of a second and you are there, facing the table. Pointing up, or away from them all, jumps nowhere.

- It works the same while racing and building. It uses no trigger or grip, so the throttle, the green pluses and pulling are left alone, and a car or a section in your hand comes with you.
- While the stick is forward it neither turns you nor changes the piece on offer. The spots don't show while the menu is open.
- Each spot is 45 cm from the table, as far as where you start and clear of the parts rack. The arrows stand 1.2 m high so the ones across the table show over it.
- The spot you are on has no arrow, nor has one within 45 cm of your opponent's head.
- Snap turn set to off leaves the jump working. Tracked hands have no stick, so they can't jump.

Each player moves only themselves, so nothing extra goes over the network: the opponent sees your helmet and hands arrive. The sums are in `src/sim/table-jump.ts`, the system in `src/systems/jump-system.ts`, the test hook is `window.__jump`.

## Headset check

1. Squeeze the left grip away from the car and pull towards yourself. You should move forward, stopping at the table's edge.
2. Pull sideways to go round a corner of the table, then flick and let go to glide.
3. Squeeze both grips and twist. You should turn smoothly about the table.
4. Drive with the right hand while pulling with the left, then while snap turning with the left stick. Swap the throttle hand in the menu: the sticks should swap too.
5. On Settings' Moving page try each snap turn angle, the other turning stick, and each walking speed.
6. Push the turning stick forward, point across the table and let go. You should land on the far side facing the table. Try the ends too, once while driving and once while building with a section in your hand.
7. Say whether any of it feels queasy.
