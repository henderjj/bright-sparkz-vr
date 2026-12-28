# Building a track

Players build on the same table they race on, at real size, both at once. **Change it** on the menu's Track page puts the cars away and brings out a rack of parts along each long side of the table.

## What the player does

| To | Do this |
| --- | --- |
| Take a part | Squeeze the grip at a model on the rack. It comes out full size |
| Join it on | Hold it near an open end. A green ghost shows how it will click on; let go |
| Move a section | Squeeze the grip on it and pull it off. The rest stays put |
| Move everything joined to it | The same, with the trigger held as well |
| Turn it | Turn your hand, or push the stick that snap turns you (the left, unless your throttle is on that hand). A bend flips from left to right, a ramp from up to down |
| Throw it away | Let go anywhere off the table |
| Add quickly | Point at a green plus. The same stick changes the piece, the trigger adds it |
| Bank a bend | Point at an R2 or R3 bend and press A (X on the left) |
| Get to the other side | Push the turning stick forward, point at a blue arrow and let go ([moving.md](moving.md#jumping-round-the-table)). What you hold comes too |
| Close the loop, undo, redo, clear | Buttons on the menu's Track page |
| Finish | **Race on it**, or **Put the old track back** |

A red ghost would lie on something else. Sections that are wrong glow red, and the wall boards say why. Once the loop is ready to race the boards show its length, a lap time and how much longer one lane is.

Without a headset, Tab picks an open end, left and right change the piece, Enter adds it, Backspace undoes and C closes the loop.

## Keeping and sharing

**Save it** on the menu's Track page keeps the finished track in this browser under a name, on either player's page. Sharing, backups and the library of saved tracks are in [saved-tracks.md](saved-tracks.md).

## Rules for a track that can be raced

- One closed loop with exactly one start gantry
- No sections on top of one another, and 88 mm from road to road under a bridge
- All of it on the table, with at most 80 sections
- At least 700 mm of straight at the grid

## How it works

`src/sim/builder.ts` treats every change as "take these sections away, put these down", with undo. The host's layout is the one that counts. A guest's change shows at once on their page and goes to the host. If the opponent got there first the host refuses it, and either way it sends the whole layout back. Picking up and putting down count as one step for undo. A held section is drawn in the opponent's hand from packets sent 30 times a second.

`src/systems/editor-system.ts` has the hands, pointing and network, `src/scene-assets/parts-rack.scene-asset.ts` the rack. The test hook is `window.__build`.

The practice opponent adds one piece about eight seconds after each change you make, if something is open.

## Differences from the design document

- Ramps are parts on the rack, rather than appearing when an open end is lifted.
- The models on the rack are about a third of full size, so all 16 fit within reach.

## Tests

`test/builder.test.ts`, step 5b of `scripts/xr-smoke-test.mjs` and the building checks in `npm run test:net`.

## Headset check

1. Menu, **Track**, **Change it**. The cars should go and the rack appear in front of you. Say whether you can read the labels and reach the ends of the rack.
2. Pull a section off and click it back on. Then move the whole track with grip and trigger together.
3. **Clear the table** and build a loop by pointing at green pluses. Time it: the aim is under five minutes with two of you.
4. Bank a bend, build a bridge, and use **Close the loop**.
5. **Race on it**, then **Save it** under a name.
6. With a second player, both pull at the same section. One of you should get it.
