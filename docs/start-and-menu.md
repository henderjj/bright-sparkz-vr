# Start screen and game menu

How players get into a game and change settings without leaving VR. The rules here came from headset playtests of the game this template was built from: choosing how to play happens in VR, nothing stands in front of the player once a game has started, and settings live in a menu on a button press.

## Getting into a game

The browser page keeps only what has to happen in the browser: **Enter VR** with a line under it saying how a start is going (the PC VR hints from [spikes/s8-pcvr.md](spikes/s8-pcvr.md)), **Allow microphone** (a permission prompt inside VR is easy to miss), a line saying how the lobby is doing, a **Game menu** button and the **Start-up settings** that reload the page. Keep the page's own Enter VR button: Quest Browser's own offer goes away once a lobby connects.

When VR starts, the main menu (`public/ui/start.uikitml`, `src/systems/start-screen-system.ts`) stands 1.3 m in front of the player, a little below eye level, and is picked with either controller's ray and trigger (the beam, the reticle and how a press counts are in [menu-pointer.md](menu-pointer.md)). It is drawn over the world, so nothing in the scene cuts through it, and if the player turns well away from it, it moves back in front of them. On a browser without a headset it shows on the page and takes the mouse, so a desktop opponent or the practice opponent's PC page uses the same screen. While the game menu is open it stands aside.

- **The big button** is one press from racing. On a device that has never raced it is **Quick race**: the Oval, five laps, an easy driver. After that it is the last game again, with a picture of its track and car: **Race again**, **Beat the clock** or **Keep practising**. With a track half built on the table it is **Keep building**.
- **Single player** opens the set-up screen; **Track designer** opens the same screen on its Design tab.
- **Host a game** makes a four-letter code to give a friend.
- **Join a game** shows a keypad of the 23 letters codes use; on a PC the keyboard types too. On a page without a headset, **Join as practice opponent** reloads the page as the bot in that game.
- **Settings** opens the game menu.

Host and Join lead to a page that says what is happening (joining, waiting, connecting, full, or the lobby's error). Once the opponent has joined it says so for a moment and closes by itself; **Play while waiting** closes it without waiting, and **Leave this game** goes back. A page opened from a link with a code goes straight there, one opened from a link to a friend's track goes to the set-up screen, and the practice opponent's page never shows any of it.

## Setting up a game

John chose this layout, "Garage", from four on 29 December 2026. One panel, always the same size, whichever way to play and whatever is being chosen:

- **Tabs** along the top for the ways to play: **Race**, **Time trial**, **Practice** and **Design**.
- **A rail** on the left with a slot for each thing to choose, showing what is chosen now. For driving they are Track, Car and Rules; for Design they are what to start from: an empty table, one of my tracks, or a ready-made one.
- **A stage** that shows the picked slot large, with the choices as cards below it.
- **A line** saying all of what is about to happen, and one red button that does it: **Start the race**, **Start the clock**, **Start driving** or **Start building**.

| Slot | On the stage |
| --- | --- |
| Track | Its plan, name, length and what it is like; cards for the six ready-made tracks, or for the player's own ([saved-tracks.md](saved-tracks.md)), with arrows when there are more than six |
| Car | The car turning, its name, what it is like, bars for grip, pull and top speed, the eight colours; cards for the four cars, the race number, the magnet ([cars-and-magnets.md](cars-and-magnets.md)) |
| Rules | Only the rows the game has. Race: Opponent (None, Easy, Medium, Hard), Laps, Lanes (with an even number of laps, as two halves need one), Lane button (on a track that has lane changers worked by it). Time trial: the record, and **Forget it**. Practice: Opponent |

Everything picked is on the table at once, behind the panel. Picking a car also picks its style, so the track changes to suit. A track left half built is put away when another is picked or a game is started.

The first time, Single player opens as Quick race's race. After that it opens as it was left. The setting `raced` remembers which it is.

### Its look

Dark petrol panels, yellow for what is chosen, red for the one button that starts things (`src/systems/panel-look.ts`), and Barlow Condensed, upright for reading and slanted for names and buttons. Text is at least 18 px on a panel 1,000 px and 1.35 m wide, which at 1.3 m is about 19 thousandths of the distance high; buttons are at least 44 px. The font's two atlases in `public/fonts/` hold only the characters the game writes: add to them (`msdf-bmfont-xml`, 512 × 256) before writing a new one.

The cars are the game's own models (`src/systems/panel-car.ts`), squashed to three tenths of their depth like a coin's relief, so one can turn without reaching out at the player or sinking through the panel. They are lit from the panel's upper left as if they weren't squashed. The panel is drawn over the world, so the depth buffer is cleared before its cars are drawn, and anything drawn after them that tests depth would show through walls: keep the pointer's beam, which doesn't, last.

In code, what is offered and said is `src/setup.ts` (no engine, unit-tested), and the screen is `src/systems/setup-pages.ts`.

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
| Race, Practice | A second player | Hosts a game and shows its code with a link (`?room=CODE&bot=1`) to open on a PC, which then plays the second player |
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

Below them, **Back to the main menu** leaves any game with a friend and shows the main menu, and **Exit VR** ends the session.

Add a Practice button for each feature that jumps straight to the situation its headset check needs. In a lobby, a guest's Practice button asks the host, who sets it up for both.

In code, the lobby, Playing and live-setting rows are `CHOICE_ROWS` in the menu system; the live settings come from `LIVE_ITEMS` in `src/live-settings.ts`, applied by the system that owns each from `onSettingChange`. A new live setting is one `LIVE_ITEMS` entry (up to four choices) plus a `row-<key>` row in the panel. Start-up settings are `MENU_ITEMS` in `src/settings-menu.ts`.

## Sitting or standing

Seated lifts your view to an eye height of 1.45 m, so the table is where it would be if you stood. Until you choose, the game detects it: you are taken to be sitting, unless your eyes are more than 1.4 m up as you start. It keeps watching while the start screen is up (and for three seconds after VR starts), so you can sit down or get up before you play; after that it leaves your view alone. A short player whose standing eyes are lower than 1.4 m is taken as sitting, which lifts them by a few centimetres. A headset whose floor is set wrong will be wrong here too: choose Seated or Standing in the menu, and the choice is kept for next time. The sums are `Posture` in `src/sim/body-height.ts`.

## Checks

Unit tests cover the words on the main menu, set-up screen, lobby page and game menu, which rules each way to play shows, typing a code, the height steps, and saving the settings. The emulated-headset test (`npm run test:xr`) checks the start screen stands in front of the player when VR starts, the ray picks a car, Practice and no opponent on the set-up screen and **Start driving** closes it, Y opens the menu in front of the player, the ray turns the HUD off and on, picks seated and standing play, steps the height and picks a colour, and Y and B close it. The two-player test (`npm run test:net`) checks a lobby link's start screen closes once the opponent has joined, joining a lobby from the keypad, muting yourself and the opponent, the colour reaching the opponent, the HUD and height settings saving at once, and the start-up settings keeping the menu's choices when they reload the page.

## Headset check

1. Open the game in Quest Browser and press **Enter VR** on the page. The main menu should stand in front of you, all of it in view without turning your head. Say whether the smallest words are easy to read.
2. Press **Quick race**. You should be on the grid of the Oval with one other car and the lights about to start. Press **Y**, then **Back to the main menu**: the big button now says **Race again**.
3. Press **Single player** and go through the tabs and the three slots. The panel should never change size or move. Look at the turning car from the front and from either side: it should look like a model standing on the panel, with no flicker and nothing poking out at you.
4. Pick a car, a colour and a number, then a track and some rules, and press the red button. What you raced should be what you picked. Say whether anything took more presses than you expected.
5. Press **Track designer**, start from a ready-made track, and check you are building on it. Go back to the main menu: **Keep building** should take you back to it.
6. Press **Y**. Pick a colour (your hand controller and car change), **Seated**, **Standing** and **Detect**, **+** and **−** on the height, and the frame rate (the wrist HUD shows the new Hz). Say whether anything is hard to hit with the ray or hard to read. Press Y again to close it.
7. Start once from a chair and once standing, without touching the setting. Each time the table should be at a natural height. Then get up or sit down while the start screen is showing: your view should glide to match.
8. With a second player or the practice opponent, try **My microphone: Muted** and **Opponent's voice: Muted**.
