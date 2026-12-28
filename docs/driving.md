# Driving a slot car

One trigger is the whole car. Too slow loses the race, too fast puts you on the table, and the tail sliding out is your warning. When the car comes off, you reach out and put it back in the slot yourself.

## What the player does

- **Throttle:** the right trigger (or the left, a menu setting). Letting go brakes, as a real set does. The controller vibrates more strongly as the tail slides.
- **Crash:** over the limit the tail swings out. Past 45°, or when the guide pin takes too much sideways force, the car leaves the slot with the speed and spin it had and becomes an ordinary physics object.
- **Put it back:** a ring marks where it came off. Pick the car up with either grip (out of reach, point at it and squeeze: a beam and a label show it, [pointing.md](pointing.md)), hold it over a slot near the ring until a green ghost car shows, and let go. The ghost turns the car to face the right way.
- **Change lane:** press A (X when the left hand has the throttle) and the car crosses at the next lane changer ([track-sections.md](track-sections.md)). An arrow over the car shows it will.
- **Over the lip:** a car on the floor comes back to the nearest table edge after two seconds.
- **On a page without a headset:** hold the up arrow to drive and press Backspace to put the car back. The left or right arrow asks for a lane change.

## Numbers

The physics is in `src/sim/slot-car.ts`, putting back in `src/sim/put-back.ts`, the track in `src/sim/track.ts` and the table in `src/sim/play-area.ts`.

| Thing | Value |
| --- | --- |
| Hypercar | 90 g, 156 × 62 mm, 5 m/s top speed, grip 0.9; the others are in [cars-and-magnets.md](cars-and-magnets.md) |
| Magnet pull | none 0 g, standard 40 g, strong 50 g |
| Physics rate | at least 240 steps a second, whatever the frame rate |
| R2 bend's limit, outer lane | about 1.9 m/s with no magnet, 2.3 m/s with the standard one |
| Best lap of the oval, simulated | about 2.5 s with no magnet, 2.4 s with the standard one |
| How far over the limit it can be caught | about 15 % with no magnet; the standard magnet lets go at 5 to 10 % |
| Putting back | pin within 3 cm of the slot, within 30°, at the ring or up to 0.5 m behind it, never ahead |

The motor, grip and slide figures are starting points to tune by feel in the headset.

## Tests

`test/slot-car.test.ts`, `test/track.test.ts`, `test/put-back.test.ts`, and steps 3 to 6 of `scripts/xr-smoke-test.mjs`. The hook is `window.__car`.

## Headset check

1. Choose **Play solo** and enter VR. You stand at the long side of a table with an oval track. Your car waits behind the gantry.
2. Squeeze the right trigger gently, then harder. The car should answer at once and stop within a hand's length or two when you let go.
3. Find the fastest speed through a bend. You should see and feel the tail go before the car comes off.
4. Open the game menu (Y) and set the magnet to **None**. Bends should be slower, with long slides you can catch by easing off.
5. Crash. Pick the car up, hold it over the slot by the ring until the ghost shows, and let go. It should click in and drive.
6. Say whether the car feels too fast, too slow or too grippy, with and without the magnet.
