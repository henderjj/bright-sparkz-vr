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
| Banked bends | Any R2 or R3 bend, leaning in by 10°, eased in over the first 22.5° |

Bridges need two sections of height to pass over another road (88 mm of room). Brass pillars stand wherever they aren't in another road's way.

## The ready-made tracks

| Track | Made to show |
| --- | --- |
| Oval | Learning the car |
| Speed Bowl | A banked end and modern lane changers |
| Peanut | The classic lane swap and the squeeze |
| Crossroads | A flat figure of eight with a crossing |
| Grand Tour | A long sweeper, then three hairpins |
| Flyover | Ramps, a bridge and a banked end |

Pick one on the set-up screen. In a game with a friend the host picks the track to race; either player may pick one to build from. The host's page lays it, and both get it.

## How it works

- `src/sim/layout.ts` holds a layout as a list of sections (kind, place, one of 16 directions, level, banked or not) and checks it: loops that close, sections that overlap, bridges with too little room, a start with enough straight for the grid. It also packs a layout into a short share code.
- `src/sim/track.ts` turns the layout into the paths cars follow: two lanes and the crossings between them, with height, climb, lean and curvature at every point.
- `src/scene-assets/track.scene-asset.ts` builds the road from the same paths as one mesh, so the slots are always where the pins go.
- `src/systems/track-system.ts` lays it on the table. The test hook is `window.__track`; `?track=1` to `6`, or a share code, picks one from the address.

A closing gap of up to 10 mm is allowed, as with real track, and is spread along the lap.

## Tests

`test/layout.test.ts`, `test/track.test.ts`, `test/driver.test.ts` (a computer driver laps every ready-made track in both lanes with each magnet), `test/z-fighting.test.ts`, and the track check in each browser test.

## Headset check

1. Menu, **Track**: lay each of the six and drive a lap of each.
2. On **Speed Bowl**, press A before a blue section. A yellow arrow should show over your car and it should cross over there. Press A twice and it should stay in its lane.
3. Compare a banked bend with a flat one. The banked one should feel faster and look like it leans in.
4. On **Flyover**, watch the car climb, cross the bridge and come down. It should never sink into the road or float.
5. Crash on the bridge. The car should fall to the table, and the ring should be up on the bridge.
