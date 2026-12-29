# Saved tracks

Players keep as many tracks as they like, each with a name and a picture of its layout, share them by link, and move them in and out as files.

## What the player does

Everything is under **My tracks** in the game menu (**Save this track** while the one on the table isn't kept), on a panel of its own (`public/ui/tracks.uikitml`).

| To | Do this |
| --- | --- |
| Save the track on the table | **Save it**, type a name, **Save** |
| Save changes to a saved track | The same: its name is already filled in, and the button says **Replace it** |
| See the saved tracks | **Your saved tracks**: six pictures a page, in order of name. The one on the table has an orange ring |
| Race on one | Pick its picture, **Put it on the table** |
| Rename or delete it | Pick its picture. **Delete** asks once more |
| Share it | **Copy a link**, for the track on the table or a saved one. The link opens the game with that track, name and all; **Save it** there keeps it |
| Give it to the opponent | Put it on the table. They see its name, and **Save it** on their own menu keeps it |
| Back up | **Export them all**, or **Export** on one track, downloads a file |
| Restore, or move to another device | **Import from a file**, one or several |

Names are up to 24 letters, numbers, spaces and simple punctuation. Capitals don't make a different name. In VR the panel has a keyboard, which makes the first letter of each word a capital; on a page without a headset the real keyboard works too.

Export and import need the browser's own downloads and file picker, which VR can't show, so those buttons are only on the page outside VR. The library says so in VR.

Tracks live in one browser: a headset and a PC each have their own, and clearing the browser's data deletes them. Hence the backup files.

## Importing never loses anything

- A track already there with the same name and layout is left out.
- A different track whose name is taken comes in with a number after its name, as "Monza 2".
- Tracks that can't be read are counted and said, and the rest still come in.

## The picture

A plan of the track from above, as the table is seen from the near side, sized to fill the picture. Road is darker at table height and bluer the higher it climbs, and a bridge covers what it crosses. Banked bends have an orange edge, lane changers, swaps and squeezes have green slots, and a red line and arrow show the start and the way round.

## How it works

- `src/saved-tracks.ts`: the list, names, backup files, links and storage. A track is its name, its share code ([course-editor.md](course-editor.md)) and when it was saved, a few hundred bytes, so a browser's usual 5 MB holds thousands. If the browser refuses to keep one, the menu says so and what was there stays. The four numbered places of the first release are read as "Track 1" to "Track 4".
- `src/sim/track-picture.ts` works out the lines of the picture, without the engine; `src/track-picture.ts` draws them on a canvas.
- `src/systems/track-pages.ts` is the panel's pages. A picture's texture is made the first time it is shown, and drawn on again for each track, so there are never more than eight.
- The track's name goes to the opponent with the track (`course`), or by itself when it is named on the table (`course-name`). In a link it is `title`.

A backup is a JSON file: `{ "game": "Bright Sparkz", "kind": "tracks", "version": 1, "tracks": [{ "name", "code", "saved" }] }`.

## Tests

`test/saved-tracks.test.ts`; naming a track with the ray in `scripts/xr-smoke-test.mjs`; the name reaching the opponent, and export, delete and import, in `npm run test:net`; the library's drawing cost in the `tracks` scene of `npm run test:budget`.

## Headset check

1. Menu, **My tracks**, **Save it**. Type a name with the ray and save. Say whether the keys are easy to hit.
2. **Your saved tracks**: say whether the pictures and names are readable, and whether you can tell the tracks apart.
3. Pick one, **Put it on the table**. The track should change and the wall board show its name.
4. Exit VR and open the game menu on the page: **My tracks**, **Your saved tracks**, **Export them all**. A file should download. On the PC, **Import from a file** should bring the same tracks in.
5. **Copy a link** and open it on another device. The same track should be on the table, with its name.
