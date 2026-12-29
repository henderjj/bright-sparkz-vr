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
| Two low notes | The cars have lined up for a race | The gantry |
| Pip, then a higher note | Each start light, then lights out | The gantry |
| Chime | A time trial lap; two notes for a record | The gantry |
| Two rising notes | A friend has joined your game | The gantry |

## How a car's sound is made

`CarVoice` in `src/systems/car-voice.ts` builds it to match measurements of two recordings: two cars on a 1980s home set, for the rattle, and two on a big modern track, for the motor. The recordings aren't in the game or this repository; only what they measured is.

A real car is mostly rattle, about as noise-like as plain static. The parts are:

- **Rattle:** a light plastic car shaken along: rough noise full of small knocks. It has a dip near 1 kHz, a broad hump from 1.6 to 3 kHz, a smaller one at 6.5 kHz and little above 9 kHz. Speed makes it louder, quicker and brighter.
- **Rumble:** the hollow track booming, strongest from 60 to 125 Hz.
- **Taps:** the guide and then the back wheels over each joint in the track. Some joints tap harder than others, and are the same every lap.
- **Whine:** the pinion's teeth meeting the gear's, on a small three-pole motor of [18,000 rpm geared 9 to 27 teeth](https://blog.jadlamracingmodels.com/?p=2601), with its second and fourth harmonics: about 1.0 to 1.6 kHz, 2 to 3 kHz and 4 to 6 kHz on a lap. Each is a very narrow band of noise, not an oscillator's tone. In the recording the whine is three fuzzy ridges that glide with the car's speed, wander, and fade in and out of the rattle; an oscillator's harmonics stay perfectly in step, which sounds like a synthesiser.

Measured the same way, a rendered lap's whine stands as far out of the noise around it as the recording's, within about 2 dB in each of four bands from 700 Hz to 6.2 kHz.

Settings' Sound and look page sets **Sounds** to full, quiet or off. The opponent's voice is separate and always as loud as it was.

`src/systems/audio-bus.ts` holds the one audio output, `src/systems/sound-system.ts` the sounds and `src/systems/crackle.ts` the sparks. The hook `window.__sounds.played` counts what was played.

## Headset check

1. Shut your eyes while a computer car laps. You should be able to point at it.
2. Say whether a car sounds like a real one: too much rattle, or too little motor? Does the whine still sound electronic? Is it pleasant for ten minutes, and can you hear your own car lift and pull?
3. The loudness of the sounds against the other player's voice.
