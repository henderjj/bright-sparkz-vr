# Barriers

Crash barriers to clip along the edges of a track while building it. They are optional: a track has none until someone adds them, and every edge can have its own. They are saved, shared and sent to the other player with the track.

## What the player does

The rack has a **Barrier** among the sections. Take one with the grip, then:

| To | Do this |
| --- | --- |
| Clip one on | Point at an edge of a section, or hold the barrier near it. A green ghost shows where it goes. Pull the trigger, and carry on to the next: the one in your hand is never used up |
| Clip just one on | Or let go of the grip while the ghost shows, as with a section |
| Do a whole side of the track | Push that hand's stick sideways, then pull the trigger. Sideways again goes back to one at a time |
| Take some off | Point at one that is there, with a barrier in the hand. The ghost is red; pull the trigger |
| Finish | Let go |

The nearer edge of the section is the one that is picked. Undo works as for sections. A barrier belongs to its section: it comes along when the section is moved, and stays on the outside when a bend is flipped. A crossroads can't have any, as they would block its other road.

Without a headset, B puts barriers along every edge, or takes them all off.

## What they do in a race

- **A car that comes off stays on the road.** It slides along the barrier and stops, instead of flying across the table or onto the floor. You still have to put it back. On a [steep 30° bend](track-sections.md#steep-banking) it slides back down the slope afterwards, and in about 1 crash in 30 it tumbles over a barrier and ends on the table within 25 cm of the road.
- **A sliding tail rubs along the barrier** instead of swinging out over the edge. The scraping slows the car a little.
- **They don't make bends easier.** Too fast still brings the car off, at the same speed as without a barrier to within 5 %. Otherwise the outside lane could be driven flat out, leaning on the wall. Driven well, laps are as quick as without.
- A barrier also stops a loose car coming from elsewhere on the table.

## Numbers

| Thing | Value |
| --- | --- |
| Height above the road | 22 mm (0.7 m at full size, about a real guard rail) |
| Thickness | 3.5 mm |
| Rail | 16 mm tall, pressed into two ribs with a valley between, its foot 6 mm above the road |
| Posts | Grey, 5 mm wide, one under the middle of each panel, clipped to the road's side |
| Place | Its inner face 1 mm outside the road's edge, square to the road on a bank |
| Colours | Red and white panels in turn, each about 9 cm (2.8 m at full size), in both styles |
| What the physics engine holds against | 34 mm, taller than it looks, so that a tipping car doesn't roll over it |

They take after Scalextric's classic clip-on Armco barriers (C274), sold in red and in white to be fitted in turn. Armco is the pressed steel rail of real circuits. The two ribs are one rail of one colour, not two thin ones, which would shimmer from across the table ([track-sections.md](track-sections.md#smooth-rails)). Roads that lie side by side can both have one along the shared edge: they stand back to back. Barriers take no room, so the rules for a track that can be raced are the same.

## How it works

- `src/sim/barriers.ts` has the sizes and `heldAngle`, which works out how far a car's tail can swing before it touches. The car's sums (`src/sim/slot-car.ts`) carry on with the angle it would have had, and only what is drawn, hit and launched is held in. That is why a barrier gives no extra grip. The other player's page works out the same from the same track, so nothing more is sent.
- `Section.barriers` in `src/sim/layout.ts` is 1 for the left edge, 2 for the right and 3 for both, along the section's own direction. The share code keeps them in two bits that were spare, so codes and saved tracks from before still work, and a page from before barriers shows the track without them.
- `src/scene-assets/track.scene-asset.ts` draws them in the track's one mesh, and gives the physics engine all of them as one solid.
- The editor's part is `aimBarrier` in `src/systems/editor-system.ts`. `window.__build.fence` is the test hook.

Not covered: a tail sliding in its slot on one road can brush through a barrier that belongs to the road beside it.

## Tests

`test/barriers.test.ts` drives every car flat out in both lanes until it comes off, throws it with the game's own physics engine, and checks that it ends on the road where there are barriers and off it where there are none. It also checks that no car reaches through a barrier and none gains from one. `test/z-fighting.test.ts` has every ready-made track with barriers along every edge. Step 5b of `scripts/xr-smoke-test.mjs` clips them on by hand, and the building checks in `npm run test:net` do it with two players.

## Headset check

1. **Design a track**, **Ready-made**, **Oval**, **Start building**. Take a **Barrier** from the rack, to the left of the quarter straight. Point at the outside edge of a bend and pull the trigger. Say whether it picks the edge you mean.
2. Push the stick sideways and pull the trigger: the whole outside should get barriers. Take one off by pointing at it.
3. **Race on it**, choose Practice and crash in a bend, in each lane. The car should stay on the road.
4. Take the outside lane a little too fast. The tail should rub along the barrier without going through it. Say whether it feels right.
5. On **Speed Bowl** with barriers along the outside, come off on the steep bend. The car should stop at the outer barrier and slide back down, and hardly ever tumble over it. While building, point at the steep bend's outer edge: the ghost should be on the edge you mean.
6. Sit and stand. Say whether the barriers on the near side hide too much of the cars, and whether their panels and ribs look steady from across the table, without sparkling.
7. Switch between the modern and traditional styles. The barriers should be red and white Armco in both.
