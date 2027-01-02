# Racing

Two cars on the same track, yours and an opponent's or a computer's, with start lights, laps and a results board on each end wall.

## What the player does

- **Your car**, its number and its magnet and its colour are on the set-up screen's Car slot ([cars-and-magnets.md](cars-and-magnets.md)). Two cars race at most, and they always start side by side in different lanes, the host's (or yours, alone) in the outside one. They can share a slot after that, by changing lanes at a crossover.
- **Practice** counts laps and times with nothing at stake. **Race** adds the lights and a finish. **Time trial** is you against your own record ([time-trial.md](time-trial.md)).
- **Start the race** puts everyone on the grid. For three seconds no light is on and no car has power, whatever the trigger does: a sign over the gantry says **Get ready** and two low notes sound. Power comes on with the first light. Five red lights come on a second apart and go out after a moment that differs each time. Move once they are coming on but before they go out, and your power is cut for one second.
- **Laps:** 5, 10, 25 or 50. **Swap halfway** runs the race as two halves with the lanes swapped, and the same wait before the second, as slot-car clubs do.
- **The finish:** when a car has done its laps, chequered flags come up on the start gantry and the board gets a chequered band. The throttle hand feels a tap, and the game takes that car: it drives slowly round to its own place at the start and stops, whatever the trigger does ([below](#the-slow-lap)).
- **Contact:** a car hit from behind is pushed on. A hit on the tail in a bend swings it out, and a hard one knocks the car off. A car that reaches another between two frames, when the page stutters, still hits it.
- **Crashes:** anyone may put anyone's car back. A computer car goes back by itself after five seconds in a race and two in practice; so does yours with **After a crash** set to **By itself** in Settings.
- **Out of reach:** point at a loose car and squeeze the grip, and it flies to your hand.
- **Someone steps away:** the race holds, with no power to any car, and the clock waits.

## The computer car

Alone, choose an **Opponent** among the set-up screen's rules. With a friend there is none, so the row is hidden.

Easy, medium and hard drive it at 72, 86 and 95 % of what the tyres can take, and it makes a mistake now and then. It is the same type of car as yours, in the next colour, with the same physics, with no extra grip and no catching up. It brakes for a slower car ahead and changes lane where the track lets it. The practice opponent drives the same way, and puts your car back if you leave it lying for nine seconds.

## The slow lap

- **Each car starts it as it finishes.** The others race on until they finish, or until the 20 seconds are up. Then every car still going does the same.
- **A car on its slow lap can't spoil another's race:** until both have finished, the two pass through each other. After that they touch as usual, and one queues behind the other if they share a lane.
- **It goes back to its own lane** at a lane changer, if the track has one that leads there and the lane button is on.
- **A car that is off the track** when the flag comes out does the rest of its slow lap once someone puts it back.
- **Nobody can drive once their race is over.** The trigger and the lane button do nothing from the moment a car finishes, on its slow lap and after it has parked. Everyone drives again when the next race starts, or another way to play is chosen in **Change set-up**. The results come up by themselves with **Race again** on them ([start-and-menu.md](start-and-menu.md#results)). A parked car that someone lifts out and puts down elsewhere drives itself back.
- The flags turn to face you as they come up and then keep still, but for the wind.

## Numbers

| Thing | Value |
| --- | --- |
| Before the first light | 3 s with no power and no lane changes |
| Lights | Five, a second apart, out 0.6 to 2.4 s after the last |
| Jump start | Over 2 cm before the lights go out: no power for 1 s from the start |
| Finish | The race ends when everyone has done their laps, or 20 s after the winner |
| Slow lap | 0.9 m/s, about a third of racing speed |
| Flags | Two, 13 by 10 cm, up in 0.4 s and out until the next start |
| Sideways hit that knocks a car off | 1 m/s |
| Car packets | 22 bytes in the slot, 45 a second |

## How the network side works

This is the one planned departure from the template's rule that the host decides everything. Each driver's own page runs their car, so the throttle answers at once and a crash is always one they felt. The host works out contact and runs the race.

- A car packet carries lane, distance, speed, slide and throttle. The other page runs the same physics on from there, so it draws the car where it is now, not where it was.
- The host sends the time the lights go out on the shared clock, so they go out at the same moment for both.
- The host says who has finished, in the news it sends for the board. Each page then drives its own car on its slow lap.
- A crashed car is a loose object owned by whoever picks it up, and goes back to its driver when it is dropped in a slot.
- The race settings belong to the lobby. The host chooses them on the set-up screen and the friend's shows the same; either player may start the race again.

`src/sim/race.ts`, `src/sim/slow-lap.ts`, `src/sim/contact.ts` and `src/sim/driver.ts` hold the rules, `src/systems/race-system.ts` and `src/systems/slot-car-system.ts` the rest. Hooks: `window.__race`, `window.__car`.

## Tests

`test/race.test.ts`, `test/slow-lap.test.ts`, `test/driver.test.ts`, `test/car-packet.test.ts`, and the car and race checks in `npm run test:net` and `npm run test:xr`.

## Headset check

1. Single player, **Race**, five laps, an opponent, **Start the race**. Watch the lights and go when they go out. Say whether Easy, Medium and Hard feel right.
2. Squeeze the trigger as soon as you press **Start the race**, and let go before the first light. The car should not move, and you should see the **Get ready** sign and hear two low notes. Say whether three seconds is the right length. Then go early once, with some of the lights on. Your car should stop for a second and the board should say you jumped.
3. With a second player, race ten laps. The other car should move smoothly, and bumps should look the same to both of you.
4. Crash, and have the other player put your car back.
5. Lean back and point at a car across the table and squeeze the grip. It should come to your hand.
6. Take the headset off in the middle of a race. The other player's race should wait.
7. In a race, open the menu's Developer page ([how](start-and-menu.md#settings)) and press **Last lap**. Cross the line with the trigger held. The flags should come up, your hand should feel a tap, and your car should slow down and drive itself round to the start. Say whether the pace is right, and whether the flags are easy to see and not in your way.
8. Let go of the trigger and pull it again, both on the slow lap and once the car has stopped. Nothing should happen. Then choose **Practice** in Change set-up: you should be driving.
