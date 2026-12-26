# Sparks

Sparks give the game its name, and they show how hard a car is working. They start under the front of the car, where its pickups touch the rails.

| When | What you see |
| --- | --- |
| Pulling away hard | A short blue-white crackle |
| Tail sliding | An orange stream that thickens towards the limit |
| Crossing a gap in the rails | One bright snap, at lane changers, swaps and crossroads |
| Two cars touching | A small burst where they meet |
| Leaving the slot | A big shower that bounces on the table and is gone within a second |

They come from the car's own physics, so nothing about them is sent over the network. All of them are one instanced mesh of small solid streaks: one draw call, at most 300 alive, no lights. A faint glow on the track stands in for their light, and a quiet crackle comes from the same place. The menu offers **Full**, **Reduced** or **Off** for anyone sensitive to flicker. The sums are in `src/sim/sparks.ts`, the drawing in `src/systems/spark-system.ts`, the sound in `src/systems/crackle.ts`, and the test hook is `window.__sparks`.

## Headset check

1. Squeeze the trigger all the way from a standstill. Blue-white sparks should crackle at the nose.
2. Take a bend a little too fast. An orange stream should show the slide, readable from across the table.
3. Crash. The shower should bounce on the table and fade.
4. Listen for the crackle, and check it comes from the car.
5. Set sparks to **Reduced** and **Off** in the game menu and check both.
