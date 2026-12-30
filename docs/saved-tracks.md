# Saved tracks

Players keep as many tracks as they like, each with a name and a picture of its layout, share them by link, and move them in and out as files.

## What the player does

Saved tracks are the cards under **My tracks** on the set-up screen ([start-and-menu.md](start-and-menu.md#setting-up-a-game)): with Race, to pick one to race on, and with **Design**, to change one or look after it.

| To | Do this |
| --- | --- |
| Save the track on the table | **Save this track** in the game menu, or **Save it** beside its picture. Type a name, **Save** |
| Save one while building it | **Save this track** in the game menu, once the loop is closed |
| Save changes to a saved track | The same: its name is already filled in, and the button says **Replace it** |
| Race on one | Pick its card. It is on the table at once |
| Rename or delete it | **Design**, **My tracks**, pick its card. **Delete** asks once more |
| Share it | **Design**, **Copy a link**, for whichever track is on the table. The link opens the game with that track, name and all; **Save it** there keeps it |
| Give it to the opponent | Put it on the table. They see its name, and **Save it** on their own page keeps it |
| Back up | **Design**, **My tracks**: **Export them all** at the top, or **Export** on one track, downloads a file |
| Restore, or move to another device | **Import from a file** at the top, one or several |

Names are up to 24 letters, numbers, spaces and simple punctuation. Capitals don't make a different name. The naming page has a keyboard, which makes the first letter of each word a capital; on a page without a headset the real keyboard works too.

Export and import need the browser's own downloads and file picker, which VR can't show, so those buttons are only on the page outside VR.

Tracks live in one browser: a headset and a PC each have their own, and clearing the browser's data deletes them. Hence the backup files.

## Left half built

The track being built is kept in this browser as you go, so it survives a closed page, a flat battery or joining a friend's game. **Stop building** offers to save it (once its loop is closed), finish it later or throw it away. One kept for later is **Unfinished track** on Design, where it opens as it was left, alone or with a friend. There is room for one: starting another takes its place, and the line beside the red button says so first. When two build together, both browsers keep it.

## Importing never loses anything

- A track already there with the same name and layout is left out.
- A different track whose name is taken comes in with a number after its name, as "Monza 2".
- Tracks that can't be read are counted and said, and the rest still come in.

## The picture

A plan of the track from above, as the table is seen from the near side, sized to fill the picture. Road is darker at table height and bluer the higher it climbs, and a bridge covers what it crosses. Banked bends have an orange edge, deeper for a 30° bank, barriers are red lines, lane changers, swaps and squeezes have green slots, and a red line and arrow show the start and the way round.

## How it works

- `src/saved-tracks.ts`: the list, names, backup files, links and storage. A track is its name, its share code ([course-editor.md](course-editor.md)) and when it was saved, a few hundred bytes, so a browser's usual 5 MB holds thousands. If the browser refuses to keep one, the menu says so and what was there stays. The four numbered places of the first release are read as "Track 1" to "Track 4".
- `src/sim/track-picture.ts` works out the lines of the picture, without the engine; `src/track-picture.ts` draws them on a canvas.
- `src/systems/setup-pages.ts` shows the cards and what can be done with a track, `src/systems/name-page.ts` is the page with the keyboard, and `src/systems/track-files.ts` has the links and files. A picture's texture is made the first time it is shown, and drawn on again for each track.
- The half-built track is one share code of its own in the browser's storage (`draftCode`, `keepDraft`), written by the course editor after each change.
- The track's name goes to the opponent with the track (`course`), or by itself when it is named on the table (`course-name`). In a link it is `title`.

A backup is a JSON file: `{ "game": "Bright Sparkz", "kind": "tracks", "version": 1, "tracks": [{ "name", "code", "saved" }] }`.

## Tests

`test/saved-tracks.test.ts`; naming a track with the ray and finding it on Design in `scripts/xr-smoke-test.mjs`; the name reaching the opponent, export, delete and import, and going on with a half-built track together, in `npm run test:net` (`ONLY_BUILD=1` for just these); the drawing cost of six saved tracks in the `tracks` scene of `npm run test:budget`.

## Headset check

1. **Track designer**, change a ready-made track, and with the loop closed open the menu (Y) and press **Save this track**. Type a name with the ray. Say whether the keys are easy to hit.
2. Press **Race on it**. The set-up screen should come up with your track on it, ready to start.
3. Press **Design**, **My tracks**: say whether the pictures and names are readable, and whether you can tell the tracks apart. Rename one, and delete one.
4. Start building, take a few parts off, and press **Stop building** in the menu: **Finish it later**. Leave the game altogether and come back: **Track designer** should offer your unfinished track, as you left it.
5. Exit VR and open the game on the page: **Track designer**, **My tracks**, **Export them all**. A file should download. On the PC, **Import from a file** should bring the same tracks in.
6. **Copy a link** and open it on another device. The same track should be on the table, with its name.
