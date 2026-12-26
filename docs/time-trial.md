# Time trial

You against the clock, with a see-through copy of your own best lap to chase.

## What the player does

- On the game menu's Race page choose **Time trial**, then **Back to the grid**. The first crossing of the line starts the clock.
- Each lap's time shows on the wall boards, with your record. A chime tells you a lap is done, and a double one that it is a record.
- From then on a pale blue ghost drives your record lap beside you. It starts each lap when you do.
- A crash costs the time it takes to put the car back. The lap still counts.
- **Forget the record** starts again.

A record belongs to one track, one car and one magnet, and is kept in this browser. The computer car stays away. In a lobby both players run their own time trial at once.

## How it works

`src/sim/ghost-lap.ts` times laps to between two frames, and records the lane, the distance and the car's angle 20 times a second. `src/systems/trial-system.ts` draws the ghost and keeps the record. Nothing is sent to the other player. The hook is `window.__trial`.

## Tests

`test/ghost-lap.test.ts`, and step 5c of `scripts/xr-smoke-test.mjs`.

## Headset check

1. Drive a slow lap, then a quick one. The ghost should show on the next lap and be where you were.
2. Say whether the ghost is easy to see and never mistaken for a real car.
3. Leave the game and come back: the record should still be there.
