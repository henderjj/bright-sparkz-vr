# Bright Sparkz

Two-player slot car racing in VR, in the browser. Both players stand at the same table-top 1:32 track, build a course from snap-together sections, and race it with a trigger throttle, with or without magnets. When a car flies off, you put it back in the slot by hand. Sparks fly throughout.

It targets 90 Hz on Meta Quest 3 and also runs on PC VR through Meta Horizon Link, from the same URL. It is built with [IWSDK](https://iwsdk.dev) (Immersive Web SDK).

**Where it stands:** two cars race on six ready-made tracks, yours against an opponent's or a computer's. Cars crash, and players put them back by hand. Two players can also build tracks of their own together. There are four cars, in a traditional and a modern style, that drive differently, and a time trial against a ghost of your best lap. It hasn't been tuned on a real headset yet; what is left to check and what comes next are in [docs/progress.md](docs/progress.md).

## What already works

- **Driving**: a trigger throttle, slides you can feel, magnet or no magnet, crashes, and putting the car back by hand ([docs/driving.md](docs/driving.md)), with sparks that show how hard the car is working ([docs/sparks.md](docs/sparks.md)).
- **Moving round the table** by pulling yourself along with a grip ([docs/moving.md](docs/moving.md)).
- **Getting into VR and into a lobby.** An in-VR start screen (play solo, solo with the practice opponent, start a lobby with a four-letter code, join one), a lobby on a Cloudflare Worker that pairs the two browsers, peer-to-peer WebRTC for game data and voice with a TURN relay fallback, the page's own Enter VR and microphone buttons, and handling for an opponent stepping away, reconnecting or leaving. See [docs/start-and-menu.md](docs/start-and-menu.md) and [lobby/README.md](lobby/README.md).
- **Drivers and hands.** Realistic hands posed from the controllers' trigger, grip and touch sensors or from tracked hands, a sixties-style trigger controller in the throttle hand, opponents as a floating racing helmet and hands in the colour each player picks, standing or seated play, and a character height setting. See [docs/hands.md](docs/hands.md).
- **Throwing and catching** that work at 150 ms round trip: the holder owns an object, and the thrower keeps simulating it until the catcher grabs it (`src/net/ownership.ts`, `src/systems/throwables-system.ts`).
- **The main menu and set-up screen** in VR: straight into a race, or choose the track, the car and the rules, or design a track.
- **The game menu** in VR, with what fits the moment: carry on, restart, change the set-up, design a track, the results when a race ends. Alone, the game pauses behind it. Settings has a page each for moving, controls, and sound and look, and a hidden one for developers.
- **The practice opponent**: a PC page that plays the second player, catching what you throw and throwing it back, so one person can test two-player features.
- **Performance tools**: a wrist perf HUD, a per-second perf CSV, a 90 Hz request that falls back to the nearest supported rate, and fixed foveation.
- **Tests and deployment**: unit tests, a geometry test that catches flicker (z-fighting), a one-player emulated-headset test, a two-player network test with simulated lag, and CI that deploys the game to GitHub Pages and the lobby to Cloudflare on every merge to `main`. See [docs/testing.md](docs/testing.md).

## Hosting setup

CI on `main` publishes the game to GitHub Pages, at `https://OWNER.github.io/bright-sparkz-vr/`. To set that up in this repository or a fork:

1. In **Settings → Pages**, set the source to **GitHub Actions**. (Pages on a private repository needs a paid GitHub plan.)
2. For the lobby, which pairs the two players, add the Cloudflare secrets described in [lobby/README.md](lobby/README.md). CI then deploys the lobby and builds the game against its address. Without the secrets the game still plays solo. Never paste these secrets into a chat.

## Run it

```sh
npm install
npm run dev        # IWSDK dev server + managed browser with an emulated Quest 3
npm test           # unit tests
npm run typecheck
npm run lint       # oxlint with the house rules (docs/testing.md)
npm run format     # oxfmt
npm run test:xr    # one player in an emulated headset (screenshots in artifacts/)
npm run build      # static site in dist/
npm run lobby      # local lobby on port 8787 (the dev server proxies /parties to it)
npm run test:net   # two players over the local lobby (run after build)
npm run test:budget # draw calls, triangles and the like against test/perf-budget.json (run after build)
```

To play two-player locally, run `npm run lobby` next to `npm run dev`, then open the game in two browsers (or a browser and a headset). The main menu stands in front of you when VR starts, and shows on the page itself in a browser without a headset. A link with `?room=CODE` joins that lobby straight away.

## Controls

- **Driving:** the right trigger is the throttle (the menu can swap hands). On a PC page, the up arrow drives, left or right changes lane and Backspace puts the car back.
- **Changing lane:** press A before a blue section (X if the throttle is on the left).
- **The car:** squeeze a grip near it to pick it up; over a slot near its ring, let go to drop it in.
- **Building:** Design on the set-up screen, or Design a track in the game menu; then see [docs/course-editor.md](docs/course-editor.md).
- **Moving:** squeeze a grip on empty space and pull; both grips and a twist turn you. The thumbstick on the hand without the throttle (the left, unless you swap) snap turns 45°, and the throttle hand's walks. Settings' Moving page changes the angle, the stick and the walking speed, or turns either off. Push the turning stick forward, point at an arrow and let go to jump round the table.
- **Game menu:** Y on the left controller (or its menu button, where the browser passes it on) opens and closes it in front of you, and B goes back a page. On a PC page, M or the Game menu button. Playing alone, the game pauses while it is open.
- **Perf HUD:** with the Developer page on (press the version in Settings five times, or `?dev=1`), X shows it on the left wrist in VR, and H at the bottom right of a PC page. It shows frame rate against the refresh rate, a frame-time graph, main-thread time, draw calls, triangles, network round trip, both players' browsers and headsets, and what each controller's sensors report. After leaving VR, CSV in the desktop HUD downloads one row per second.
- **When the opponent can't play** (headset off, Meta button, headset asleep, network down, tab closed), a sign in front of you says why. A dropped connection reconnects by itself.

## Settings

Each player's settings are in the game menu's Settings ([docs/start-and-menu.md](docs/start-and-menu.md#settings)) and kept in the browser. Two on its Developer page (voice position, shadows) load the page again. Every setting can also be given in the address bar, which wins over the saved ones, so tests and a headset can try variations without a rebuild. Defaults are in `src/settings.ts`.

| Parameter | Default | Meaning |
| --- | --- | --- |
| `hz` | 90 | Requested refresh rate; the nearest supported rate at or below is used |
| `foveation` | 1 | Fixed foveated rendering, 0 (off) to 1 (maximum) |
| `fbscale` | 1 | WebXR framebuffer scale |
| `shadows` | 0 | `1` adds one shadow-casting light |
| `hud` | 0 | Show the perf HUD from the start |
| `dev` | 0 | The Developer page in Settings, and X for the perf HUD |
| `blocks` | 0 | Loose test blocks on the table (the network test throws them) |
| `magnet` | standard | `none`, `standard` or `strong` |
| `throttleHand` | right | `left` puts the throttle on the left trigger |
| `crunch` | full | How the trigger feels: `full` (crunchy, like an old hand controller), `light` or `off` |
| `turn` | 45 | Degrees one push of the turning stick turns you; `0` for not at all |
| `turnStick` | auto | The stick that turns: `left`, `right`, or `auto` for the hand without the throttle. The other walks |
| `walk` | 1.5 | Stick walking speed, m/s; `0` for not at all |
| `sparks` | full | `full`, `reduced` or `off` |
| `autoReturn` | 0 | `1` puts a crashed car back by itself, after five seconds in a race and two in practice or time trial |
| `track` | 1 | The track on the table: `1` to `6`, or a share code |
| `style` | modern | `traditional` (small sixties cars) or `modern` |
| `car` | hypercar | `hypercar`, `eighties`, `sixties` or `grandprix`; one from the other style means its opposite number |
| `skin` | 1 | Skin tone of your hands, 0 (light) to 4 (dark) |
| `number` | 7 | Race number, 1 to 99 |
| `sounds` | full | `full`, `quiet` or `off` |
| `mode` | free | `race` for lights, laps and a finish; `trial` for a time trial |
| `laneButton` | 1 | `0` leaves lane changes to the track |
| `sameMagnet` | 0 | `1` gives every car the host's magnet |
| `laps` | 10 | Laps in a race |
| `halves` | 0 | `1` swaps lanes halfway |
| `rivals` | 0 | Computer car when you are alone: 0 none, 1 one |
| `skill` | medium | `easy`, `medium` or `hard` computer drivers |
| `seated` | detect | `1` plays seated (eyes raised to a little under standing height), `0` standing; left out, the game goes by how high your eyes are as you start |
| `height` | 0 | Character height in metres; 0 is your own |
| `room` | | Lobby code to join on load, e.g. `room=KXQT` |
| `lobby` | | Lobby URL (`wss://...`); defaults to the build's `VITE_LOBBY_URL`, else the page's own server |
| `name` | | Your name as the opponent sees it |
| `voice` | spatial | Opponent voice: `spatial` (from their head), `plain` (not positioned) or `off` |
| `voiceloop` | 0 | `1` routes spatial voice through a local loopback so echo cancellation can hear it |
| `fist` | 0.6 | Tracked hands grip when the fingers' curl falls below this (1 straight, about 0.4 a fist) |
| `pinch` | 2 | Tracked hands also grip when thumb and index tips are closer than this, cm; `0` turns it off |
| `netlag` | 0 | Testing: extra delay on received packets, ms |
| `netjitter` | 0 | Testing: extra random delay, 0 to this many ms |
| `netloss` | 0 | Testing: fraction of received packets dropped, 0 to 1 |
| `label` | | A tag for the session written into the perf CSV |
| `bot` | 0 | `1` makes this page the practice opponent |

## Testing alone: the practice opponent

Open the game menu's Developer page in the headset ([how](docs/start-and-menu.md#settings)) and press **Test opponent**. It starts a lobby and shows its code and a link: open the link on a PC, or open the game on the PC, choose **Join a game**, press **Join as practice opponent** and type the code (`?bot=1` in the address does the same). The PC page then plays the second player, with no microphone. It stands across the table facing you, races you, puts your car back if you leave it, and adds a section when you build. Keep the PC page showing: a hidden tab counts as an opponent who stepped away.

Teach it its half of each new two-player job, so every feature can be tested by one person. The code is `src/systems/opponent-bot-system.ts`, with its sums in `src/sim/opponent-bot.ts`; `ONLY_BOT=1 npm run test:net` checks it against a scripted player.

## Testing on a headset

On Quest 3: open the GitHub Pages URL in the Quest Browser, press Enter VR, and check the HUD shows 90 Hz. After a deploy, clear the cache with Ctrl+Shift+R if an old build shows. For a local build, run `npm run dev`, connect the headset by USB with developer mode on, run `adb reverse tcp:8081 tcp:8081`, and open `https://localhost:8081/`. On the same Wi-Fi you can instead open the network URL from `npx iwsdk dev status` and accept the certificate warning.

On PC VR: make Meta Horizon Link the active OpenXR runtime, connect the Quest with Link or Air Link, and open the same URL in Chrome or Edge on Windows, with Chrome's "Use graphics acceleration when available" turned on (the game warns when it sees a software renderer). See [docs/spikes/s8-pcvr.md](docs/spikes/s8-pcvr.md).

## How the code is laid out

```
iwsdk.config.json          IWSDK project config (scene, features, physics at 90 Hz)
public/scenes/             scene composition (the race room, start screen, game menu)
public/ui/                 the start screen and game menu panels (UIKitML)
src/index.ts               world creation and system registration, in order
src/settings.ts            URL and saved settings
src/live-settings.ts       settings the game menu changes while playing
src/game-flow.ts           the start screen's and game menu's words (solo or lobby)
src/scene-assets/          models built in code (race room, track, cars, helmet, hands, hand controller, merge helpers)
src/sim/                   engine-free logic, unit-tested: track, slot car physics, putting back, sparks, room sizes, moving, body height, release velocity, hand grip, finger poses, bot sums
src/net/                   lobby protocol, WebRTC session and reconnection, packets, clock sync, jitter buffers, object ownership, lobby presence
src/perf/                  frame statistics and CSV, measured refresh rate, platform report
src/systems/               ECS systems: game, network, driving, sparks, moving, body height, grip, throws, own hands, lobby status sign, start screen, game menu, practice opponent, frame rate, perf HUD, platform report
lobby/                     lobby: Cloudflare Worker (deployed) and Node server (local)
test/                      unit and geometry tests (Vitest)
scripts/xr-smoke-test.mjs  emulated-headset test driven through the IWSDK CLI
scripts/net-test.mjs       two-player test in two browser profiles
docs/                      design notes, testing, progress, and findings from an earlier game's experiments
.claude/skills/            the Claude skill for building features
```

Code in `src/sim/` has no rendering or IWSDK imports, so the host's simulation could later move to a server if a game needs it. Players connect peer to peer over WebRTC after meeting in the lobby ([docs/spikes/s4-networking.md](docs/spikes/s4-networking.md)); voice runs on the same connection ([docs/spikes/s5-voice.md](docs/spikes/s5-voice.md)); loose objects are simulated by whoever last held them ([docs/spikes/s7-throwing.md](docs/spikes/s7-throwing.md)).

IWSDK conventions for this project are in [AGENTS.md](AGENTS.md).

## Contributing

Bug reports and pull requests are welcome. Before opening a pull request, run `npm run typecheck`, `npm test`, `npm run lint` and `npm run format`; CI runs these and the browser tests ([docs/testing.md](docs/testing.md)). Say which headset and browser you tried it on, if any.

## Licence

[MIT](LICENSE). The models and sounds are made in code in this repository. The libraries it uses are installed from npm under their own licences. The menus' typeface is Barlow Condensed by the Barlow Project Authors, under the [SIL Open Font Licence](public/fonts/LICENSE.txt).
