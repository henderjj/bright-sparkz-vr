# Moving round the table

You pull yourself along, as in Brass Tactics. Moving by hand like this is easier on the stomach than a thumbstick, because the world moves only as your hand does.

| Control | What it does |
| --- | --- |
| Either grip on empty space, then pull | You slide the opposite way. A flick as you let go glides a little further |
| Both grips, then twist | You turn |
| Stick on the hand without the throttle (left, unless you swap in the menu) | Snap turn 45° about your head |
| Stick on the throttle hand | Walk |

The menu's You page sets the sticks up:

| Choice | Options |
| --- | --- |
| Snap turn | Off, 30°, **45°**, 90° |
| Turning stick | **Free hand** (the one without the throttle), Left, Right. The other stick walks, and the course editor turns pieces with the turning one |
| Stick walking | Off, Slow (0.75 m/s), **Normal** (1.5), Fast (2.5) |

Pulling yourself along with the grips works whatever these say.

Your height never changes, and your head stops 20 cm from the table and 30 cm from the walls, sliding along them. A grip near the car always picks it up instead, and the other hand can keep driving while one pulls. The sums are in `src/sim/room-walk.ts`, the system in `src/systems/room-walk-system.ts`, the test hook is `window.__walk`.

## Headset check

1. Squeeze the left grip away from the car and pull towards yourself. You should move forward, stopping at the table's edge.
2. Pull sideways to go round a corner of the table, then flick and let go to glide.
3. Squeeze both grips and twist. You should turn smoothly about the table.
4. Drive with the right hand while pulling with the left, then while snap turning with the left stick. Swap the throttle hand in the menu: the sticks should swap too.
5. On the menu's You page try each snap turn angle, the other turning stick, and each walking speed.
6. Say whether any of it feels queasy.
