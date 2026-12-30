# Start screen and game menu

How players get into a game and change settings without leaving VR. The rules here came from headset playtests of the game this template was built from: choosing how to play happens in VR, nothing stands in front of the player once a game has started, and settings live in a menu on a button press.

## Getting into a game

The browser page keeps only what has to happen in the browser: **Enter VR** with a line under it saying how a start is going (the PC VR hints from [spikes/s8-pcvr.md](spikes/s8-pcvr.md)), **Allow microphone** (a permission prompt inside VR is easy to miss), a line saying how the lobby is doing, and a **Game menu** button. Keep the page's own Enter VR button: Quest Browser's own offer goes away once a lobby connects.

When VR starts, the main menu (`public/ui/start.uikitml`, `src/systems/start-screen-system.ts`) stands over the table in front of the player ([below](#where-the-menus-stand)), and is picked with either controller's ray and trigger (the beam, the reticle and how a press counts are in [menu-pointer.md](menu-pointer.md)). On a browser without a headset it shows on the page and takes the mouse, so a desktop opponent or the practice opponent's PC page uses the same screen. While the game menu is open it stands aside.

- **The big button** is one press from racing. On a device that has never raced it is **Quick race**: the Oval, five laps, an easy driver. After that it is the last game again, with a picture of its track and car: **Race again**, **Beat the clock** or **Keep practising**. With a track half built on the table it is **Keep building**.
- **Single player** opens the set-up screen; **Track designer** opens the same screen on its Design tab.
- **Host a game** opens the set-up screen with a four-letter code at the top to give a friend ([below](#playing-a-friend)).
- **Join a game** shows a keypad of the 23 letters codes use; on a PC the keyboard types too. The fourth letter joins. On a page without a headset, press **Join as practice opponent** before typing to make the page the bot in that game.
- **Settings** opens the game menu's [Settings](#settings).

Joining leads to a page that says what is happening (joining, connecting, nobody there yet, full, or the lobby's error) until the two of you are connected. **Play while waiting** closes it, and **Back** returns to the keypad with the code still typed, to put a letter right. A page opened from a link with a code goes straight there, one opened from a link to a friend's track goes to the set-up screen, and the practice opponent's page never shows any of it.

## Setting up a game

John chose this layout, "Garage", from four on 29 December 2026. One panel, always the same size, whichever way to play and whatever is being chosen:

- **Tabs** along the top for the ways to play: **Race**, **Time trial**, **Practice** and **Design**.
- **A rail** on the left with a slot for each thing to choose, showing what is chosen now. For driving they are Track, Car and Rules; for Design they are what to start from: an empty table, the track left half built if there is one, one of my tracks, or a ready-made one. Beside the picture of one of my tracks is what can be done with it: rename, delete, copy a link ([saved-tracks.md](saved-tracks.md)).
- **A stage** that shows the picked slot large, with the choices as cards below it.
- **A line** saying all of what is about to happen, and one red button that does it: **Start the race**, **Start the clock**, **Start driving** or **Start building**.

| Slot | On the stage |
| --- | --- |
| Track | Its plan, name, length and what it is like; cards for the six ready-made tracks, or for the player's own ([saved-tracks.md](saved-tracks.md)), with arrows when there are more than six. **Save it** if it is your own and not kept yet |
| Car | The car turning, its name, what it is like, bars for grip, pull and top speed, the eight colours; cards for the seven cars, or at night the five with headlamps, four to a page with arrows, the race number, the magnet ([cars-and-magnets.md](cars-and-magnets.md)) |
| Rules | Only the rows the game has. Race: Opponent (None, Easy, Medium, Hard), Laps, Lanes (with an even number of laps, as two halves need one), Lane button (on a track that has lane changers worked by it). Time trial: the record, and **Forget it**. Practice: Opponent |

**Day** and **Night** are at the top right of the rules for every way to play, and the room lights go down as you pick ([night.md](night.md)).

Everything picked is on the table at once, behind the panel. Picking a car also picks its style, so the track changes to suit. A track left half built is put away when another is picked or a game is started.

The first time, Single player opens as Quick race's race. After that it opens as it was left. The setting `raced` remembers which it is.

### Playing a friend

The same screen sets up a game with a friend, and you stay in that game, with its code, until one of you presses **Leave this game**: racing, changing the set-up and designing a track together all happen inside it. `setupHead` and `setupRole` in `src/game-flow.ts` have the words and who may do what.

| When | What happens |
| --- | --- |
| You host | Set-up comes straight up with the code large at the top. Choose the race while you wait, or **Drive while you wait**. **Back** gives the game up |
| Your friend arrives | A chime, and Set-up comes up for both of you, over whatever the host was doing. **Back** goes to the table |
| The host | Has everything single player has except the computer driver, with whose magnets count as well, and **Start the race** |
| The friend | Starts on their own car: those of the host's style, a colour, a number and a magnet. The track, the way to play and the rules show what the host has chosen, as it changes. **Go to the table** closes the screen without waiting |
| The host starts | Both screens close and both cars are on the grid |
| Either of you picks **Design** and starts building | Both screens close and you both get the parts. **Race on it** brings both screens back with the new track. If a race is on, the line by the red button says first that this ends it |
| After a race | Either of you can press **Race again** or **Design a track** |
| One of you leaves | It asks first. The other is told, keeps the table and becomes the host, and the code still works: a sign says so for a few seconds, and then the table is theirs to play on |
| Someone drops out and is back within 20 seconds | The game goes on where it was, with no Set-up over it for the one who stayed |

A friend who arrives while the host is building joins in the building instead.

### Its look

Dark petrol panels, yellow for what is chosen, red for the one button that starts things (`src/systems/panel-look.ts`), and Barlow Condensed, upright for reading and slanted for names and buttons. Text is at least 18 px on a panel 1,000 px and 1.35 m wide, which at 1.3 m is about 19 thousandths of the distance high; buttons are at least 44 px. The font's two atlases in `public/fonts/` hold only the characters the game writes: add to them (`msdf-bmfont-xml`, 512 × 256) before writing a new one.

The cars are the game's own models (`src/systems/panel-car.ts`), squashed to three tenths of their depth like a coin's relief, so one can turn without reaching out at the player or sinking through the panel. They are lit from the panel's upper left as if they weren't squashed. The panel is drawn over the world, so the depth buffer is cleared before its cars are drawn, and anything drawn after them that tests depth would show through walls: keep the pointer's beam, which doesn't, last.

In code, what is offered and said is `src/setup.ts` (no engine, unit-tested), and the screen is `src/systems/setup-pages.ts`.

### Where the menus stand

In VR every menu stands in the same place: upright over the table, its middle 1.38 m up and 1.25 m in front of the player, turned to them (`src/sim/menu-place.ts`). That air is empty. Its lower edge clears the start gantry by a few centimetres, and the lamps hang well above it.

It used to stand a set way ahead of the player's head and be drawn over everything. Sitting down, its lower part went through the table and still showed on top, and a hand held in front of it was hidden by it. The eyes then see something further away in front of something nearer, which is uncomfortable to look at. Now it is a thing in the room like any other: what is nearer hides it, and nothing it covers is nearer.

- **It stays put.** It doesn't follow the head. Going from one menu to another, or closing one and opening it again within about 30 cm of the same spot, moves nothing.
- **It is on your side.** Opened from another side of the table it stands over the table in front of you there, and it turns to you if you go round with it open.
- **In the table**, while building, it opens 1.25 m straight ahead of you, or a little nearer by a wall, and stays there while you look about.
- **Facing away** from an open menu, the left hand has a label: **The menu is behind you**.

On a PC page the menus are still drawn over the picture.

## The game menu

**Y** on the left controller opens and closes the game menu (`public/ui/menu.uikitml`, `src/systems/game-menu-system.ts`) over the table, where the main menu stands. The menu button (≡) does too where the browser passes it on, but SteamVR and others often keep that button, so Y is the one to rely on. **B** on the right controller goes one page back, and closes the menu from its first page; it goes back on the main menu's pages too. On a PC page, **M** or the **Game menu** button opens it and **Escape** goes back.

It is one panel in the main menu's look that never changes size. Its first page says what is going on and has only the buttons that fit it (`src/game-menu.ts`, no engine, unit-tested):

| While | Buttons |
| --- | --- |
| Playing alone | Carry on, Restart the race (or Back to the grid), Change set-up, Design a track, Settings, Main menu |
| Playing with a friend | The same, with **Mute me** and **Leave this game** instead of Main menu |
| Your car is off the track | **Put my car back** as well |
| Building | Carry on building, Undo, Redo, Finish the loop, Clear the table, Race on it (red once the track can be raced), Save this track (once it can be), Stop building, Settings, Main menu. Above them, what is wrong with the track, or its length and how its lanes compare |
| The race is over | Who won, everyone's time and best lap, over **Race again**, Change set-up, Design a track, Main menu |

- **Change set-up** and **Design a track** open the set-up screen over the game, on what is being played. **Back**, B or Y returns to the game. With a friend it leaves out the computer opponent, adds whose magnets count; the friend's button says **Change my car**, as the race is the host's to choose.
- **Save this track** is there while the one on the table isn't kept yet, and goes straight to its name ([saved-tracks.md](saved-tracks.md)).
- **Race on it** takes you to the set-up screen with the new track chosen, and a friend with you.
- **Leaving a friend** asks first: the button turns red and says so, and a second press does it.
- **Stop building**, with changes that aren't saved, offers **Save it**, **Finish it later** and **Throw it away** ([saved-tracks.md](saved-tracks.md#left-half-built)). Leaving for the main menu keeps the track on the table, and the big button there says **Keep building**.

### Pausing

Playing alone, everything stands still while a menu is open: the cars, the race and lap clocks, the sparks and the motors (`src/sim/pause.ts`, `src/systems/pause-system.ts`). When it closes and a car was moving, **3, 2, 1** counts down first, so nobody drives off a bend with the menu still in their eyes. Lining up for a race gives its own warning, so then it goes straight on. The headset's own menu, or taking the headset off, opens the menu by itself while you play alone.

A game with a friend never pauses for a menu. It does wait when one of you steps away ([racing.md](racing.md)).

### Results

A second after the race is over and your car has driven itself home, the results come up by themselves, for both players. Either player can press **Race again**, which closes them for both. Closed with Y or B, they stay away until you open the menu.

### Settings

What each player has for themselves, whatever they play. From the main menu, **Settings** opens these pages straight away.

| Page | Row | Choices |
| --- | --- | --- |
| Moving | Playing | Detect, Seated, Standing ([below](#sitting-or-standing)) |
| Moving | Character height | − and + in 5 cm steps, Your own |
| Moving | Snap turn, turning stick, stick walking | Angle or off; which hand; speed or off ([moving.md](moving.md)) |
| Controls | Throttle hand, trigger feel, after a crash | see [driving.md](driving.md) |
| Controls | Button hints | On, Off: what the buttons do, on the labels over what you point at ([pointing.md](pointing.md)) |
| Sound and look | Sounds, sparks | [sounds.md](sounds.md), [sparks.md](sparks.md) |
| Sound and look | Your hands | Five skin tones |
| Sound and look | My microphone, opponent's voice | On, Muted (their voice for you only) |
| Developer | Performance (X), frame rate, foveation, voice position, shadows | The last two load the page again, which leaves VR and the game |
| Developer | Knock it off, Last lap, Test opponent | Straight to a crash, the flag, or a game for the practice opponent |

**Developer** is for testing and is hidden. Press the version, at the top right of Settings, five times to show it, and five times to put it away; or open the game with `?dev=1`. The wrist's performance display is off until it is turned on there, and **X** (H on a PC page) shows and hides it only while Developer is on.

How a page of settings should look and work (each rule fixed something a headset playtest found hard):

- **See every choice, pick it in one press.** A controller ray is less precise than a mouse. Every setting with up to four choices shows them all as a row of buttons with the one in effect filled in. No drop-down lists: they need two accurate presses and open over the rows below.
- **Show things as what they are.** Colours and skin tones are round swatches with a ring round the one in effect. No hover styles: under an XR ray a hover outline stays on everything the ray touched.
- **Numbers step.** Character height is **−** and **+** with a **Your own** button.
- **Changes apply at once and are kept** in the browser.
- **Far enough to take in at a glance:** 1.25 m in front, at eye level or a little below.

Add a Developer button for each feature whose headset check would otherwise mean playing your way there. In a lobby, a guest's button asks the host, who sets it up for both.

In code, the voices, Playing and live-setting rows are `CHOICE_ROWS` in the menu system; the live settings come from `LIVE_ITEMS` in `src/live-settings.ts`, applied by the system that owns each from `onSettingChange`. A new one is a `LIVE_ITEMS` entry (up to four choices), its place in `SETTINGS_PAGES`, and a `row-<key>` row in the panel. What a game is made of (the way to play, the rules, the track, the car) belongs on the set-up screen instead.

## Sitting or standing

Seated lifts your view to an eye height of 1.45 m, so the table is where it would be if you stood. Until you choose, the game detects it: you are taken to be sitting, unless your eyes are more than 1.4 m up as you start. It keeps watching while the start screen is up (and for three seconds after VR starts), so you can sit down or get up before you play; after that it leaves your view alone. A short player whose standing eyes are lower than 1.4 m is taken as sitting, which lifts them by a few centimetres. A headset whose floor is set wrong will be wrong here too: choose Seated or Standing in the menu, and the choice is kept for next time. The sums are `Posture` in `src/sim/body-height.ts`.

## Checks

Unit tests cover the words on the main menu, set-up screen, lobby page and game menu, which rules each way to play shows, typing a code, the height steps, and saving the settings. The emulated-headset test (`npm run test:xr`) checks the start screen stands in front of the player when VR starts, the ray picks a car, Practice and no opponent on the set-up screen and **Start driving** closes it, Y opens the menu in front of the player and stops the game, the ray changes the sparks, picks seated and standing play, steps the height and picks a skin tone, Y closes it and B goes back a page at a time. Later it changes the magnet, the track and the car from Change set-up over the game, checks a race stands still behind the menu and is counted back in, turns the Developer page on, and waits for the results. The two-player test (`npm run test:net`) checks that hosting goes straight to the set-up screen with its code, joining a lobby from the keypad, the set-up screen coming up for both when a friend arrives, Change set-up over a shared game, that the guest sees the host's race and can't change it, that starting it closes the guest's screen, the results coming up for both and closing for both, muting yourself and the opponent, the colour reaching the opponent, settings saving at once, and one that loads the page again keeping the others.

## Headset check

1. Open the game in Quest Browser and press **Enter VR** on the page. The main menu should stand over the table in front of you, all of it in view without turning your head. Say whether the smallest words are easy to read.
   Look from the menu to the track and back, then hold a hand up in front of the menu: the hand should cover it, and nothing should pull at your eyes. Say whether the menu is too high, too low, too near or too far. Try it sitting and standing, and from an end of the table.
2. Press **Quick race**. You should be on the grid of the Oval with one other car and the lights about to start. Press **Y**, then **Main menu**: the big button now says **Race again**.
3. Press **Single player** and go through the tabs and the three slots. The panel should never change size or move. Look at the turning car from the front and from either side: it should look like a model standing on the panel, with no flicker and nothing poking out at you.
4. Pick a car, a colour and a number, then a track and some rules, and press the red button. What you raced should be what you picked. Say whether anything took more presses than you expected.
5. Press **Track designer**, start from a ready-made track, and check you are building on it. Go back to the main menu: **Keep building** should take you back to it.
6. In a race against the computer, press **Y** in the middle of a bend. Everything should stop, cars and sound. Press **Y** again: 3, 2, 1, and you are off again. Say whether three seconds is right. Then do the same with the headset's own menu button.
   Finish the race. The results should come up once your car has driven home. Say whether that is too soon or too late, and press **Race again**.
   Press **Y**, **Settings**, and go through the pages. Say whether anything is hard to hit with the ray or hard to read, and whether anything you want is missing. Press the version five times: a **Developer** page should appear, and with it X shows the wrist display.
7. Start once from a chair and once standing, without touching the setting. Each time the table should be at a natural height. Then get up or sit down while the start screen is showing: your view should glide to match.
8. With a second player, or the practice opponent on a PC, press **Host a game** and read out the code. Set up a race while you wait, then press **Drive while you wait**. When they arrive you should hear a chime and see Set-up again with **Start the race** ready. Say whether it comes up at a bad moment.
9. On the friend's side, pick a car while the host changes the track and the laps: the friend's screen should follow. When the host starts, both screens should go and both cars be on the grid. After the flag, press **Race again** on the friend's side.
10. Press **Y**, **Design a track** and start building from either side: you should both be building. Then leave from one side: it should ask first, and the other should keep the table.
11. Try **Mute me** and, in Settings, **Opponent's voice: Muted**.
