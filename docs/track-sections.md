# Track sections and ready-made tracks

A track is a list of real-size slot-car sections that click together end to end. Six ready-made tracks use them; the course editor ([course-editor.md](course-editor.md)) uses the same list.

## The sections

| Section | What it does |
| --- | --- |
| Straight, half and quarter | 350, 175 and 87.5 mm |
| Start | A straight with the line, the gantry and its lights |
| R1 to R4 bends | 214, 370, 526 and 682 mm to the middle of the road; nested bends sit side by side. R2 and R3 also come as halves |
| Lane changer, curved lane changer | Blue road. Press the change button first and the car crosses at the next one |
| Lane swap | Classic style: every car changes lane, always |
| Squeeze | The slots come so close that two cars can't pass side by side |
| Crossroads | Two roads cross on the flat, and cars can hit each other |
| Ramp | One level (30 mm) up or down; three levels at most |
| Banked bends | Any R2 or R3 bend, leaning in by 10°, eased in over the first 22.5°, or by a [steep 30°](#steep-banking), eased in over 45° |

Bridges need two sections of height to pass over another road (88 mm of room). Brass pillars stand wherever they aren't in another road's way.

## The ready-made tracks

| Track | Made to show |
| --- | --- |
| Oval | Learning the car |
| Speed Bowl | A steep 30° banked end and modern lane changers |
| Peanut | The classic lane swap and the squeeze |
| Crossroads | A flat figure of eight with a crossing |
| Grand Tour | A long sweeper, then three hairpins |
| Flyover | Ramps, a bridge and a banked end |

Pick one on the set-up screen. In a game with a friend the host picks the track to race; either player may pick one to build from. The host's page lays it, and both get it.

## Steep banking

Real sets bank their bends 10°. The 30° bank is a speed bowl's: its outer edge stands 78 mm above its inner edge, and brass props hold its outer side.

The fastest the hypercar can take a bend, with no magnet and with the standard one, m/s:

| Bend | Flat | 10° | 30° |
| --- | --- | --- | --- |
| R2 | 1.8 / 2.2 | 2.1 / 2.5 | 3.3 / 3.8 |
| R3 | 2.2 / 2.6 | 2.6 / 3.0 | 4.0 / 4.6 |

- The road needs 45° of bend to reach its full lean without twisting too sharply for a car. So one 45° section leans 15° at its middle, two reach 30° for a moment, and four hold it for a quarter turn.
- A car creeping round, or stopped, stays put: its tyres hold it. That needs a grip of more than 0.6, so give no new car less.
- A slot's distance from the middle of the road is measured on the slope, so from above the slots of a bank lie closer together. Whether two cars touch is worked out on the slope too, as the lanes differ in height by more than a car does.
- A car that comes off runs up the slope, and at speed can fly over the edge of the table.
- Nothing can pass over a 30° bend: the highest bridge would clear its outer edge by only 12 mm. The bend itself may stand on a bridge.
- In a share code or link it is a bit of its own beside the one for 10°, so a page from before it lays the bend at 10°.
- In the track pictures a 10° bend has a yellow or orange edge, and a 30° one a deeper orange.

## How it works

- `src/sim/layout.ts` holds a layout as a list of sections (kind, place, one of 16 directions, level, and how it is banked) and checks it: loops that close, sections that overlap, bridges with too little room, a start with enough straight for the grid. It also packs a layout into a short share code.
- `src/sim/track.ts` turns the layout into the paths cars follow: two lanes and the crossings between them, with height, climb, lean and curvature at every point.
- `src/scene-assets/track.scene-asset.ts` builds the road from the same paths as one mesh, so the slots are always where the pins go.
- `src/systems/track-system.ts` lays it on the table. The test hook is `window.__track`; `?track=1` to `6`, or a share code, picks one from the address.

### Smooth rails

The slots, rails and edge lines are 2.5 to 3.6 mm wide, about a pixel or less from across the table. As faces of their own they shimmered: the headset takes four samples in each pixel, and a line that thin hits or misses them by chance as the head moves. So they are painted on the road by its material instead (`src/scene-assets/track-material.ts`). The road's corners carry how far they are from each slot and from the middle of the road; each pixel works out how much of itself a line covers and mixes in that much of its colour. A line too thin to see fades evenly instead of breaking into dashes.

- It costs a few sums a pixel, on the track only: no extra draw calls, textures or blending, and a third to two thirds fewer triangles in the track.
- The slot is painted flat rather than sunk 7 mm. It is black all through, so it looks the same.
- Measured in a render at a headset's sharpness (20 pixels a degree) with the head drifting a fraction of a millimetre a frame, the share of the track's pixels that flicker fell from 18 % to 4 % on Flyover from across the table, and from 7 % to under 1 % on the Oval.
- Anything else thin that is laid along the road (a new line or marking) belongs in this material, not in the geometry.

A closing gap of up to 10 mm is allowed, as with real track, and is spread along the lap.

## Tests

`test/layout.test.ts`, `test/track.test.ts`, `test/driver.test.ts` (a computer driver laps every ready-made track in both lanes with each magnet), `test/track-model.test.ts` (the slots are painted where the cars drive), `test/z-fighting.test.ts`, and the track check in each browser test.

## Headset check

1. Menu, **Track**: lay each of the six and drive a lap of each.
2. On **Speed Bowl**, press A before a blue section. A yellow arrow should show over your car and it should cross over there. Press A twice and it should stay in its lane.
3. Compare a banked bend with a flat one. The banked one should feel faster and look like it leans in.
4. On **Flyover**, watch the car climb, cross the bridge and come down. It should never sink into the road or float.
5. Crash on the bridge. The car should fall to the table, and the ring should be up on the bridge.
6. On **Flyover**, stand at one end of the table and look along to the far end, moving your head slowly. The rails and white lines should stay steady, without sparkling or breaking into dashes. Then lean in close to a lane changer: the slots and rails should be sharp, with no gaps where they cross.
7. On **Speed Bowl**, flat out into the 30° bend: it should take far more speed than Flyover's 10° one. Say whether it is fun or too easy, and whether the car sits flat on the road all the way in and out. Then creep round it slowly, and stop on it: the car should stay in its slot.
8. Come off on that bend and put the car back by hand. The ring should lie on the slope, and the car should drop in as easily as on the flat.
9. If the edges of your view still shimmer, set **Settings, Developer, Foveation** to Half, then Off, and watch the frame rate (X).
