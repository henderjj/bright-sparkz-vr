# Sounds

All the game's sounds are made in code, so there is nothing to download. Each comes from its place in the room.

| Sound | When | From |
| --- | --- | --- |
| Rattle and rumble | A moving car on plastic track: louder, quicker and brighter with speed, with a double tap over each joint | The car |
| Motor | Faintly, under power or moving: higher with speed, louder with throttle | The car |
| Scrub | The tail sliding | The car |
| Crackle | Sparks at the pickups ([sparks.md](sparks.md)) | The car |
| Clatter | A car comes off | The car |
| Knock | Two cars touch, louder for a harder hit | Between them |
| Click | A car goes into a slot | The car |
| Pip, then a higher note | Each start light, then lights out | The gantry |
| Chime | A time trial lap; two notes for a record | The gantry |

## How a car's sound is made

`CarVoice` in `src/systems/car-voice.ts` builds it to match measurements of a recording of two cars on a 1980s home set. The recording isn't in the game or this repository; only what it measured is.

A real car is mostly rattle. The recording is about as noise-like as plain static, with no steady motor note standing out, so the parts are, loudest first:

- **Rattle:** a light plastic car shaken along: rough noise full of small knocks. It has a dip near 1 kHz, a broad hump from 1.6 to 3 kHz, a smaller one at 6.5 kHz and little above 9 kHz. Speed makes it louder, quicker and brighter.
- **Rumble:** the hollow track booming, strongest from 60 to 125 Hz.
- **Taps:** the guide and then the back wheels over each joint in the track. Some joints tap harder than others, and are the same every lap.
- **Motor:** a thread of it, at the notes a small three-pole motor of [18,000 rpm geared 9 to 27 teeth](https://blog.jadlamracingmodels.com/?p=2601) would make, louder with the throttle.

Measured the same way, a rendered lap is within about 5 dB of the recording in every third of an octave from 63 Hz to 12.5 kHz at middling and high speed, with a similar rate of loud taps and a level nearly as uneven.

The menu's More page sets **Sounds** to full, quiet or off. The opponent's voice is separate and always as loud as it was.

`src/systems/audio-bus.ts` holds the one audio output, `src/systems/sound-system.ts` the sounds and `src/systems/crackle.ts` the sparks. The hook `window.__sounds.played` counts what was played.

## Headset check

1. Shut your eyes while a computer car laps. You should be able to point at it.
2. Say whether a car sounds like a real one: too much rattle, or too little motor? Is it pleasant for ten minutes, and can you hear your own car lift and pull?
3. The loudness of the sounds against the other player's voice.
