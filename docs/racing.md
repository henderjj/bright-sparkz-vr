# Racing

Two cars on the same track, yours and an opponent's or a computer's, with start lights, laps and a results board on each end wall.

## What the player does

- **Your car**, its number and its magnet are on the menu's Car page ([cars-and-magnets.md](cars-and-magnets.md)), and its colour on the You page. Two cars race at most, and they always start side by side in different lanes, the host's (or yours, alone) in the outside one. They can share a slot after that, by changing lanes at a crossover.
- **Free running** (the menu's Race page) counts laps and times with nothing at stake. **Race** adds the lights and a finish. **Time trial** is you against your own record ([time-trial.md](time-trial.md)).
- **Start the race** puts everyone on the grid. Five red lights come on a second apart and go out after a moment that differs each time. Move early and your power is cut for one second.
- **Laps:** 5, 10, 25 or 50. **Swap halfway** runs the race as two halves with the lanes swapped, as slot-car clubs do.
- **Contact:** a car hit from behind is pushed on. A hit on the tail in a bend swings it out, and a hard one knocks the car off.
- **Crashes:** anyone may put anyone's car back. A computer car goes back by itself after five seconds.
- **Out of reach:** point at a loose car and squeeze the grip, and it flies to your hand.
- **Someone steps away:** the race holds, with no power to any car, and the clock waits.

## The computer car

Alone, turn on **Computer car** on the Race page. With an opponent there is none, so the row is hidden.

Easy, medium and hard drive it at 72, 86 and 95 % of what the tyres can take, and it makes a mistake now and then. It is the same type of car as yours, in the next colour, with the same physics, with no extra grip and no catching up. It brakes for a slower car ahead and changes lane where the track lets it. The practice opponent drives the same way, and puts your car back if you leave it lying for nine seconds.

## Numbers

| Thing | Value |
| --- | --- |
| Lights | Five, a second apart, out 0.6 to 2.4 s after the last |
| Jump start | Over 2 cm before the lights go out: no power for 1 s from the start |
| Finish | The race ends when everyone is home, or 20 s after the winner |
| Sideways hit that knocks a car off | 1 m/s |
| Car packets | 22 bytes in the slot, 45 a second |

## How the network side works

This is the one planned departure from the template's rule that the host decides everything. Each driver's own page runs their car, so the throttle answers at once and a crash is always one they felt. The host works out contact and runs the race.

- A car packet carries lane, distance, speed, slide and throttle. The other page runs the same physics on from there, so it draws the car where it is now, not where it was.
- The host sends the time the lights go out on the shared clock, so they go out at the same moment for both.
- A crashed car is a loose object owned by whoever picks it up, and goes back to its driver when it is dropped in a slot.
- The race settings belong to the lobby. Either player may change them, and both menus show the same.

`src/sim/race.ts`, `src/sim/contact.ts` and `src/sim/driver.ts` hold the rules, `src/systems/race-system.ts` and `src/systems/slot-car-system.ts` the rest. Hooks: `window.__race`, `window.__car`.

## Tests

`test/race.test.ts`, `test/driver.test.ts`, `test/car-packet.test.ts`, and the car and race checks in `npm run test:net`.

## Headset check

1. Alone, Race page: **Race**, five laps, **Computer car: On**, **Start the race**. Watch the lights and go when they go out. Say whether Easy, Medium and Hard feel right.
2. Go early once. Your car should stop for a second and the board should say you jumped.
3. With a second player, race ten laps. The other car should move smoothly, and bumps should look the same to both of you.
4. Crash, and have the other player put your car back.
5. Lean back and point at a car across the table and squeeze the grip. It should come to your hand.
6. Take the headset off in the middle of a race. The other player's race should wait.
