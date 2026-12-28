# Sounds

All the game's sounds are made in code, so there is nothing to download. Each comes from its place in the room.

| Sound | When | From |
| --- | --- | --- |
| Motor and gears | A car under power or moving: higher with speed, louder with throttle | The car |
| Tyres, pickups and guide on plastic | A moving car: a hollow rumble and a hiss, louder with speed, and a double click over each joint in the track | The car |
| Scrub | The tail sliding | The car |
| Crackle | Sparks at the pickups ([sparks.md](sparks.md)) | The car |
| Clatter | A car comes off | The car |
| Knock | Two cars touch, louder for a harder hit | Between them |
| Click | A car goes into a slot | The car |
| Pip, then a higher note | Each start light, then lights out | The gantry |
| Chime | A time trial lap; two notes for a record | The gantry |

## How a car's sound is made

`CarVoice` in `src/systems/car-voice.ts` builds it from what makes the noise in a real car, all turning with the wheels, so the pitch is the speed:

- **Motor and gears.** Home-set cars have a small three-pole motor of [18,000 rpm at 12 volts, geared 9 to 27 teeth](https://blog.jadlamracingmodels.com/?p=2601). With 21.6 mm tyres that is 44 motor turns a second for each m/s. The loudest notes are the pinion's nine teeth and the brushes' six contacts a turn, with weaker ones either side. The pitch wavers once a wheel turn and shakes a little, as loose plastic gears do, and noise rasps with each tooth.
- **Plastic on plastic.** Noise through filters: tyres, a low rumble from the hollow track, and a hiss from the braids. At speed they are about as loud as the motor.
- **Joints.** The guide and then the back wheels click over every joint, closer together the faster you go.

The balance was set by measuring a rendered lap, not against a recording. A recording of a real set would be a good reference to compare it with; it would not go in the game.

The menu's More page sets **Sounds** to full, quiet or off. The opponent's voice is separate and always as loud as it was.

`src/systems/audio-bus.ts` holds the one audio output, `src/systems/sound-system.ts` the sounds and `src/systems/crackle.ts` the sparks. The hook `window.__sounds.played` counts what was played.

## Headset check

1. Shut your eyes while a computer car laps. You should be able to point at it.
2. Say whether a car sounds like a real one: too much motor, or too much rattle? Is it pleasant for ten minutes, and can you hear your own car lift and pull?
3. The loudness of the sounds against the other player's voice.
