# Start screen and game menu

How players get into a game and change settings without leaving VR. The rules here came from headset playtests of the game this template was built from: choosing how to play happens in VR, nothing stands in front of the player once a game has started, and settings live in a menu on a button press.

## Getting into a game

The browser page keeps only what has to happen in the browser: **Enter VR** with a line under it saying how a start is going (the PC VR hints from [spikes/s8-pcvr.md](spikes/s8-pcvr.md)), **Allow microphone** (a permission prompt inside VR is easy to miss), a line saying how the lobby is doing, a **Game menu** button and the **Start-up settings** that reload the page. Keep the page's own Enter VR button: Quest Browser's own offer goes away once a lobby connects.

When VR starts, the start screen (`public/ui/start.uikitml`, `src/systems/start-screen-system.ts`) stands a metre in front of the player, a little below eye level, and is picked with either controller's ray and trigger (the beam, the reticle and how a press counts are in [menu-pointer.md](menu-pointer.md)). It is drawn over the world, so nothing in the scene cuts through it, and if the player turns well away from it, it moves back in front of them. On a browser without a headset it shows on the page and takes the mouse, so a desktop opponent or the practice opponent's PC page uses the same screen.

- **Play solo** closes it and the game is on.
- **Solo with the practice opponent** starts a lobby and shows its code with a link (`?room=CODE&bot=1`) to open on a PC, which then plays the second player.
- **Start a lobby** makes a four-letter code to give a friend.
- **Join a lobby** shows a keypad of the 23 letters codes use; on a PC the keyboard types too. On a page without a headset, **Join as practice opponent** reloads the page as the bot in that lobby.

In a lobby the lobby page says what is happening (joining, waiting, connecting, full, or the lobby's error). Once the opponent has joined it says so for a moment and closes by itself; **Play while waiting** closes it without waiting, and **Leave lobby** goes back. A page opened from a link with a lobby code goes straight to the lobby page, and the practice opponent's page never shows the screen.

## The game menu

**Y** on the left controller opens and closes the game menu (`public/ui/menu.uikitml`, `src/systems/game-menu-system.ts`) in front of the player. The menu button (≡) does too where the browser passes it on, but SteamVR and others often keep that button, so Y is the one to rely on. **B** on the right controller also closes it. On a PC page, **M** or the **Game menu** button opens it and **Escape** closes it. Nothing pauses while it is open.

How it should look and work (each rule fixed something a headset playtest found hard):

- **See every choice, pick it in one press.** A controller ray is less precise than a mouse. Every setting with up to four choices shows them all as a row of buttons with the one in effect filled in. No drop-down lists: they need two accurate presses and open over the rows below.
- **Show things as what they are.** Your colours are round swatches with a ring round the one you wear. No hover styles: under an XR ray a hover outline stays on everything the ray touched.
- **Numbers step.** Character height is **−** and **+** in 5 cm steps (1.40 to 2.00 m) with a **Your own** button.
- **Changes apply at once and are kept** in the browser. Settings that need a reload stay on the page's Start-up settings.
- **Far enough to take in at a glance:** 1.3 m in front, 0.2 m below eye level. One panel, with its rows on five pages picked by tabs along the top: Race, Track, Car, You and View.

| Group | Row | Choices |
| --- | --- | --- |
| Lobby (only in a lobby) | My microphone | On, Muted |
| Lobby | Opponent's voice | On, Muted (for you only) |
| Race | Driving | Free running, Race, Time trial ([time-trial.md](time-trial.md)) |
| Race | Laps, Lanes, Computer car, It drives | see [racing.md](racing.md); shown when they apply |
| Race | Start the race (or Back to the grid), Stop the race | For everyone |
| Race | Lane button, Magnets | On or classic; own choice or all the host's ([cars-and-magnets.md](cars-and-magnets.md)) |
| Race | Forget the record | In a time trial |
| Race, Practice | Your car | Knock it off, Put it back |
| Track | Ready-made tracks | Six, see [track-sections.md](track-sections.md) |
| Track | Change it, New layout | see [course-editor.md](course-editor.md); while building, the page has its buttons instead |
| Track | Save it, Copy a link, Your saved tracks | Named tracks with pictures, export and import: [saved-tracks.md](saved-tracks.md) |
| Car | Style, car, race number | Traditional or modern (shared), two cars in each, 1 to 99 ([cars-and-magnets.md](cars-and-magnets.md)) |
| More | Sounds | Full, Quiet, Off ([sounds.md](sounds.md)) |
| Car | Magnet, throttle hand, put back by itself, sparks | see [driving.md](driving.md) and [sparks.md](sparks.md) |
| You | Your colour, your hands | Eight colours for your car, helmet and controller; five skin tones |
| You | Playing | Detect, Seated, Standing ([below](#sitting-or-standing)) |
| You | Snap turn, turning stick, stick walking | Angle or off; which hand; speed or off ([moving.md](moving.md)) |
| You | Character height | − and + in 5 cm steps, Your own |
| More | Button hints | On, Off: what the buttons do, on the labels over what you point at ([pointing.md](pointing.md)) |
| More | Perf HUD (X) | On, Off |
| More | Frame rate (Hz) | 72, 80, 90, 120 |
| More | Foveation | Off, Half, Full |

Below them, **Back to start screen** leaves any lobby and shows the start screen, and **Exit VR** ends the session.

Add a Practice button for each feature that jumps straight to the situation its headset check needs. In a lobby, a guest's Practice button asks the host, who sets it up for both.

In code, the lobby, Playing and live-setting rows are `CHOICE_ROWS` in the menu system; the live settings come from `LIVE_ITEMS` in `src/live-settings.ts`, applied by the system that owns each from `onSettingChange`. A new live setting is one `LIVE_ITEMS` entry (up to four choices) plus a `row-<key>` row in the panel. Start-up settings are `MENU_ITEMS` in `src/settings-menu.ts`.

## Sitting or standing

Seated lifts your view to an eye height of 1.45 m, so the table is where it would be if you stood. Until you choose, the game detects it: you are taken to be sitting, unless your eyes are more than 1.4 m up as you start. It keeps watching while the start screen is up (and for three seconds after VR starts), so you can sit down or get up before you play; after that it leaves your view alone. A short player whose standing eyes are lower than 1.4 m is taken as sitting, which lifts them by a few centimetres. A headset whose floor is set wrong will be wrong here too: choose Seated or Standing in the menu, and the choice is kept for next time. The sums are `Posture` in `src/sim/body-height.ts`.

## Checks

Unit tests cover the words on the lobby page and the menu, typing a code, the height steps, and saving the settings. The emulated-headset test (`npm run test:xr`) checks the start screen stands in front of the player when VR starts, a ray click on **Play solo** closes it, Y opens the menu in front of the player, the ray turns the HUD off and on, picks seated and standing play, steps the height and picks a colour, and Y and B close it. The two-player test (`npm run test:net`) checks a lobby link's start screen closes once the opponent has joined, joining a lobby from the keypad, muting yourself and the opponent, the colour reaching the opponent, the HUD and height settings saving at once, and the start-up settings keeping the menu's choices when they reload the page.

## Headset check

1. Open the game in Quest Browser and press **Enter VR** on the page. The start screen should stand in front of you.
2. Point at **Play solo** and pull the trigger: nothing should be left in front of you.
3. Press **Y**. Pick a colour (your hand controller and car change), **Seated**, **Standing** and **Detect**, **+** and **−** on the height, and the frame rate (the wrist HUD shows the new Hz). Say whether anything is hard to hit with the ray or hard to read. Press Y again to close it.
4. Start once from a chair and once standing, without touching the setting. Each time the table should be at a natural height. Then get up or sit down while the start screen is showing: your view should glide to match.
5. With a second player or the practice opponent, try **My microphone: Muted** and **Opponent's voice: Muted**.
