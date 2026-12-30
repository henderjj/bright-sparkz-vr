# Pointing, and what each button does

One set of rules for the hands, the same while racing, building and in the menus. Either hand can do everything, and each hand works by itself: what a hand points at or holds, that hand's own trigger, grip and stick act on.

## The rules

| Control | What it always means |
| --- | --- |
| Point | A beam from the hand ends in a dot on what it points at. The beam is blue when there is something to use, white when there isn't |
| Trigger | Use what the beam touches: press a button, add a piece, bank a bend, finish the loop. With nothing pointed at in a race, it is the throttle |
| Grip | Take hold: of a car, a part, a section, or the room itself, to pull yourself along |
| Stick sideways | Change the piece pointed at, or turn the one held. Otherwise it is that stick's own job, snap turning or walking |
| Turning stick forward | Jump round the table ([moving.md](moving.md#jumping-round-the-table)) |
| Throttle hand's lower button (A, or X on the left) | Change lane in a race, undo while building |
| Y | The menu |

Things light up in amber when pointed at or in reach, new pieces show green, or red where they don't fit. A new target gives a light tick.

A label stands over the target, facing the player. It names the thing and says what the buttons do. **Button hints** in Settings takes the instructions off and leaves the names.

## Everything there is to do

| Where | What | With |
| --- | --- | --- |
| Building | Take a part from the rack, or lift a section | Reach, grip |
| Building | Lift everything joined to a section | Reach, trigger and grip |
| Building | Turn, flip or tip what is held | That hand's stick, or turn the hand |
| Building | Bank the bend held | That hand's trigger |
| Building | Add a piece at a plus | Point, trigger |
| Building | Change the piece at a plus | Point, that hand's stick |
| Building | Lay the start gantry on an empty table | Point at the only plus, trigger |
| Building | Bank a bend on the table 10°, then 30°, then lay it flat | Point, trigger |
| Building | Clip barriers on or take them off | Hold a barrier, point, trigger; that hand's stick for a whole side |
| Building | Finish the loop | Point at the sign, trigger |
| Building | Undo | Throttle hand's lower button |
| Racing | Drive, change lane | Throttle hand's trigger and lower button |
| Racing | Pick a car up | Reach, grip |
| Racing | Fetch a car lying out of reach | Point, grip |
| Both | Pull yourself along, turn with both hands | Grip on empty space |
| Both | Jump | Turning stick forward, point, let go |
| Menus | Press a button | Point, trigger |

A squeeze takes the section or part that is lit, so what will happen can be seen first. Within reach of something the beam goes away, and the trigger adds nothing.

Two things look as if they should match and don't:

- **A section out of reach can't be fetched** by pointing and squeezing, as a car can. Hands point at the table nearly all the time, so it would take track apart each time you pulled yourself along.
- **The trigger isn't the throttle while building**, and the hand controller is put down: there is nothing to drive.

## What was wrong before

Found by going through every control in December 2026, after a headset note that pointing was hard to use and hard to discover:

- No beam was drawn while building. Only the menus and the jump had one, so nothing showed that a hand could point, or where.
- What the buttons did was written only on the wall board, 3.7 m away, while the player looked down at the table.
- Both hands pointed but shared one target, the one either was nearest to. A resting hand could take it, and then the other hand's trigger did nothing.
- The piece was always changed with the turning stick, so pointing with the right hand needed the left one too. That stick also stopped turning the player whenever either hand happened to point at a plus.
- Banking used A or X. X on the left also opened the performance display.
- Nothing showed which section a squeeze would take, and near the table's edge it could be track instead of the part on the rack.
- Holding the trigger to lift a group could add a piece at a plus nearby.
- Undo was three steps into the menu.
- Pointing at a car to fetch it, in a race, gave no sign either.

## How it works

- `src/systems/world-pointer.ts` holds what each hand points at in the room this frame. The system that acts on it fills it in: `JumpSystem` first, then `EditorSystem` or `SlotCarSystem`. `MenuPointerSystem` draws it with the menu's beam, dot and buzz, and clears it. A new thing to point at needs only that, so it looks like the rest.
- `src/systems/hand-label.ts` is the label, one for each hand, on a small canvas drawn again only when its words change.
- `src/sim/pointing.ts` has the sums. A plus is picked within 5° of the ray and kept until 7.7° off, so a shaking hand or a squeezed trigger doesn't lose it. The beam bends to the plus it has caught.
- `building.sideways` tells `RoomWalkSystem` which hand's stick is busy. Forward and back still walk.

Nothing goes over the network. It costs up to five draw calls a hand.

## Tests

`test/pointing.test.ts`, and in `npm run test:xr` the pointing, both-hands, undo and reach checks of step 5b and the car to fetch in step 4. `window.__menuPointer.state(side)` says what a hand points at and what its label reads.

## Headset check

1. Menu, **Track**, **New layout**. Without reading anything else, say whether it is clear that you can point, and with which hand. Lay the gantry and a few pieces.
2. Point at a plus with each hand in turn. Change the piece with that hand's stick, and add it with its trigger. Then point both hands at different things at once, and say whether two beams are too many.
3. Say whether the labels can be read across the table, whether they get in the way, and whether you want **Button hints** off once you know the buttons.
4. Reach for a section and a part. The one that lights up should be the one you get.
5. Point at an R2 or R3 bend and pull the trigger to bank it. Press A to undo.
6. Race, crash, and point at the car from where you stand. The beam and label should show, and a squeeze should bring it over.
7. Push the turning stick forward and jump. The beam should be the same blue one.
