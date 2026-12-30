# Progress and plans

The running record of where the game is and what comes next, so anyone (or any Claude session) can pick up the work. Update it with every feature: what shipped, what the headset check found, and what is next.

## Where things stand

- Named Bright Sparkz, and renamed throughout from the template. Build step 1 is in: one car on an oval ([driving.md](driving.md)), pulling yourself round the table ([moving.md](moving.md)) and sparks ([sparks.md](sparks.md)).
- Build steps 2 and 3 are in: racing with an opponent or a computer car ([racing.md](racing.md)), and every track section with six ready-made tracks ([track-sections.md](track-sections.md)).
- Build step 4 is in: building a track together ([course-editor.md](course-editor.md)).
- Build step 5 is in, which completes the first release: three cars with race numbers ([cars-and-magnets.md](cars-and-magnets.md)), time trial with a ghost ([time-trial.md](time-trial.md)), sounds ([sounds.md](sounds.md)), and lamps, pennants and cups in the room.
- Traditional and modern styles, with true-size sixties cars and a computer car of the player's own type ([cars-and-magnets.md](cars-and-magnets.md)); realistic hands, a trigger controller and racing helmets ([hands.md](hands.md)).
- Any number of saved tracks, with names, layout pictures, links and backup files ([saved-tracks.md](saved-tracks.md)).
- Two cars race at most, starting in different lanes. The first plan had four, with two computer cars.
- After the first headset test: race numbers painted on the bodywork, wheel arches, sitting or standing detected as you start ([start-and-menu.md](start-and-menu.md#sitting-or-standing)), snap turn on the hand without the throttle ([moving.md](moving.md)), and a car sound matched to recordings of real sets ([sounds.md](sounds.md)).
- Help building a track: ends that nearly meet click together, a sign on the table finishes the loop, and the rack has the common parts in the middle ([course-editor.md](course-editor.md#getting-the-ends-to-meet)).
- While building, the length of each lane and whether either has an advantage over a race ([course-editor.md](course-editor.md#is-one-lane-better)).
- Jumping to preset spots round the table by pointing, while racing or building ([moving.md](moving.md#jumping-round-the-table)).
- One pointer everywhere: either hand shows a beam while building, jumping and fetching a car as well as in the menus, with a label at the target saying what the buttons do ([pointing.md](pointing.md)).
- A finish to the race: chequered flags on the gantry, and each car drives itself slowly round to the start ([racing.md](racing.md#the-slow-lap)).
- A trigger that crunches like an old hand controller's, through the controller's vibration ([driving.md](driving.md#the-triggers-crunch)).
- Three seconds on the grid with no power before the first start light, with a **Get ready** sign and sound ([racing.md](racing.md)).
- A car that goes back by itself does so after two seconds in practice and time trial, not five, and coming off spoils a time trial lap ([time-trial.md](time-trial.md)).
- New menus: a main menu with one big button into a race, and one set-up screen for the track, the car and the rules with Design as its fourth tab, in a new look ([start-and-menu.md](start-and-menu.md#setting-up-a-game)); then a game menu that offers what fits the moment, pausing when alone, results that come up by themselves, and Settings with a hidden Developer page ([start-and-menu.md](start-and-menu.md#the-game-menu)). Playing a friend is on the same set-up screen, with the code on it, for as long as you are together ([start-and-menu.md](start-and-menu.md#playing-a-friend)). Design has the player's saved tracks and what can be done with them, tracks can be saved while they are being built, and one left half built is kept ([saved-tracks.md](saved-tracks.md#left-half-built)).
- Rails, slots and edge lines smoothed in the track's own material, so they no longer shimmer from across the table ([track-sections.md](track-sections.md#smooth-rails)).
- The menus stand in a fixed place over the table, clear of everything, after a playtest found them hard on the eyes ([start-and-menu.md](start-and-menu.md#where-the-menus-stand)).
- A steep 30° bank for R2 and R3 bends beside the 10° one, and Speed Bowl rebuilt with it ([track-sections.md](track-sections.md#steep-banking)).
- Three more modern cars: a GT car, a rally car and an open-wheeler, each with its own handling ([cars-and-magnets.md](cars-and-magnets.md)).
- Players can move into the table while building, and are put back beside it when building ends ([moving.md](moving.md#into-the-table-while-building)).
- Started from a co-op VR game template (`coop-vr-template`, not public): the start screen and game menu, hands, throwing and catching, the practice opponent, the lobby, the browser tests and CI.
- The template carries the lessons of Track & Barrel VR (December 2026): systems timed by `frameDelta()`, one-press panel buttons and a visible menu pointer ([menu-pointer.md](menu-pointer.md)), two IWSDK per-frame patches, browser tests that hold on slow runners, lint, formatting and a performance budget on CI ([testing.md](testing.md)), and the rules in the feature skill.

## Next

The first headset test (28 December 2026, the simple loop with one car) found the trigger, pulling yourself about, and the sparks' look and sound good, and a solid 90 and 120 frames a second. Two cars, the bigger tracks and racing an opponent are still to be tried: work through the lists under "Waiting on a headset check", then tune from the notes. Holding 90 frames a second on a Quest 3 with two cars can only be measured there. After that the design's second and later stages.

### Ideas for later

- **Night mode:** the room lights go down and the Le Mans style cars' headlamps light up the track ahead of them, with glowing tail lamps. It needs a cheap way to light the track from two moving cars, such as a patch of light drawn on the track ahead of each car as the sparks' glow is, to hold the frame rate.
- **A bigger room, with you in the middle of the table:** the table goes all round you, so every part of the track is within reach by turning rather than walking. It needs a table with a hole to stand in, a larger room, and a second look at the jump spots, the parts rack and where the opponent stands.
- **Large four-lane courses for four players:** two cars race at most today. It needs four-lane track parts and lane changers between them, a lobby and voice for four (it connects two players now), a colour and place at the table for each, and new limits for the frame rate.
- **Barriers on track sections:** crash barriers to add to the edge of any piece while building, saved and shared with the track. Decide whether they are only for looks or also keep a sliding car on the table.

### How the first release was built

It was built in this order:

1. **One car on an oval:** room, table, throttle, magnet, sparks, crash, put back by hand. Move on when driving is fun alone, and magnet and no magnet feel different.
2. **Two players racing:** networked cars, contact, laps, start lights. Move on when a ten-lap race is fair and smooth at 150 ms round trip.
3. **All the track sections:** modern and classic lane changers, banking, bridges, six ready-made tracks. Move on when every section drives cleanly in both lanes.
4. **Course editor:** rack, snapping, checks, saving, building together. Move on when two people can build and race a new track in five minutes.
5. **Full first release:** three cars, computer drivers, time trial, sound, polish. Done when it holds 90 frames a second on Quest 3 with four cars.

Planned departure from the house networking rule: each driver's own page simulates its car, so the throttle answers at once; the host decides contact, laps and race state.

## Waiting on a headset check

- Driving, moving and sparks: the lists at the end of [driving.md](driving.md#headset-check), [moving.md](moving.md#headset-check) and [sparks.md](sparks.md#headset-check).
- Racing and track sections: [racing.md](racing.md#headset-check), [track-sections.md](track-sections.md#headset-check) and [course-editor.md](course-editor.md#headset-check).
- Cars, time trial and sounds: [cars-and-magnets.md](cars-and-magnets.md#headset-check), [time-trial.md](time-trial.md#headset-check) and [sounds.md](sounds.md#headset-check).
- The main menu and set-up screen: [start-and-menu.md](start-and-menu.md#headset-check).
- Saved tracks: [saved-tracks.md](saved-tracks.md#headset-check).
- Pointing and the button labels: [pointing.md](pointing.md#headset-check).
- Hands, the hand controller and helmets: [hands.md](hands.md#headset-check).
- The menu pointer and one-press buttons ([menu-pointer.md](menu-pointer.md#headset-check)): checked in Track & Barrel VR, not yet in the template's own scene.
