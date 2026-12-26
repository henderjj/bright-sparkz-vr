# Sounds

All the game's sounds are made in code, so there is nothing to download. Each comes from its place in the room.

| Sound | When | From |
| --- | --- | --- |
| Motor | A car under power or moving: higher with speed, louder with throttle | The car |
| Crackle | Sparks at the pickups ([sparks.md](sparks.md)) | The car |
| Clatter | A car comes off | The car |
| Knock | Two cars touch, louder for a harder hit | Between them |
| Click | A car goes into a slot | The car |
| Pip, then a higher note | Each start light, then lights out | The gantry |
| Chime | A time trial lap; two notes for a record | The gantry |

The menu's More page sets **Sounds** to full, quiet or off. The opponent's voice is separate and always as loud as it was.

`src/systems/audio-bus.ts` holds the one audio output, `src/systems/sound-system.ts` the sounds and `src/systems/crackle.ts` the sparks. The hook `window.__sounds.played` counts what was played.

## Headset check

1. Shut your eyes while a computer car laps. You should be able to point at it.
2. Say whether the motors are pleasant for ten minutes, and whether you can hear your own car lift and pull.
3. The loudness of the sounds against the other player's voice.
