# Driving a slot car

One trigger is the whole car. Too slow loses the race, too fast puts you on the table, and the tail sliding out is your warning. When the car comes off, you reach out and put it back in the slot yourself.

## What the player does

- **Throttle:** the right trigger (or the left, a menu setting). Letting go brakes, as a real set does. The controller vibrates more strongly as the tail slides, and the trigger crunches ([below](#the-triggers-crunch)).
- **Crash:** over the limit the tail swings out. Past 45°, or when the guide pin takes too much sideways force, the car leaves the slot with the speed and spin it had and becomes an ordinary physics object.
- **Put it back:** a ring marks where it came off. Pick the car up with either grip (out of reach, point at it and squeeze: a beam and a label show it, [pointing.md](pointing.md)), hold it over a slot near the ring until a green ghost car shows, and let go. The ghost turns the car to face the right way.
- **Change lane:** press A (X when the left hand has the throttle) and the car crosses at the next lane changer ([track-sections.md](track-sections.md)). An arrow over the car shows it will.
- **Over the lip:** a car on the floor comes back to the nearest table edge after two seconds.
- **On a page without a headset:** hold the up arrow to drive and press Backspace to put the car back. The left or right arrow asks for a lane change.

## The trigger's crunch

In an old hand controller the trigger drags a contact over a [coil of resistance wire](https://slotcarracing.org.uk/control/resitance.htm), and you feel it grate over the turns. A VR trigger is smooth, so the controller's vibration stands in for it (`src/sim/throttle-feel.ts`):

- **A tick for each turn of wire**, 24 from rest to flat out, 14 ms each. No two are the same strength, but each turn always feels the same. A slow squeeze gives separate ticks; a quick one runs them together into a rasp.
- **A knock at each end:** a firm one as the trigger meets its stop flat out, a softer one as the spring puts it back.
- **A still finger is quiet:** the trigger has to move a whole turn from the last tick to make another.
- **The slide warning comes first.** A controller plays one buzz at a time, so a tick in a slide is added on top of the rumble, which carries straight on. A crash's buzz is never cut short.
- **Only while the hand controller is in the hand**, so not while building, holding a car or using a menu. It works before the start lights too, as a real one would.

The number of turns and the strengths are guesses to tune by feel. Settings' Controls page has **Trigger feel**: Crunchy, Light or Smooth (the slide rumble stays). It can only be felt where the browser lets a page vibrate the controllers: Chrome on a PC may not, and the perf HUD's `buzz` entry says.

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

`test/slot-car.test.ts`, `test/track.test.ts`, `test/put-back.test.ts`, `test/throttle-feel.test.ts`, and steps 3 to 6 of `scripts/xr-smoke-test.mjs`. The hook is `window.__car`.

## Headset check

1. Enter VR, choose **Single player**, then **Practice**, and press **Start driving**. You stand at the long side of a table with an oval track. Your car waits behind the gantry.
2. Squeeze the right trigger gently, then harder. The car should answer at once and stop within a hand's length or two when you let go.
3. Find the fastest speed through a bend. You should see and feel the tail go before the car comes off.
4. Open the game menu (Y), then **Change set-up**, and set the magnet to **None**. Bends should be slower, with long slides you can catch by easing off.
5. Crash. Pick the car up, hold it over the slot by the ring until the ghost shows, and let go. It should click in and drive.
6. Say whether the car feels too fast, too slow or too grippy, with and without the magnet.
7. With the car off the track or the start lights still red, squeeze the trigger slowly, then quickly, then let it snap back. You should feel separate ticks, a rasp, and a knock at each end. Hold it still half way: nothing. Say whether the ticks are too strong, too weak, too many or too few, and whether you can still feel the tail slide through them.
