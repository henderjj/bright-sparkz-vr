# Night racing

The room lights go down and the cars race by their own lamps. It works in every way to play: racing, time trial and practice, alone or with a friend.

Pick **Day** or **Night** at the top right of the rules on the set-up screen ([start-and-menu.md](start-and-menu.md#setting-up-a-game)). The room darkens behind the panel as you pick, over about a second and a half. It is kept for next time. With a friend the host picks, and it changes for both. It can be changed in the middle of a race without ending it: open **Change set-up**, pick, and go **Back**. Building is always done with the lights up; the night comes back when you race.

## What you see

| Thing | At night |
| --- | --- |
| The room | Moonlight, a sixth of the daylight and blue: enough to find your hands, the table's edge and a car that has come off. The lamps over the table are out. The race board, signs and menus keep their own light |
| Headlamps | Two pools of light close to the nose that join further out and fade away by 1.6 m, some 50 m at full size. White for the modern style, yellower for the traditional |
| What they light | The road with its rails and kerbs, the table beside it, banking and bridges, the gantry, the lip of the table, and the car in front |
| Tail lamps | Red, with a glow on the road behind. They are 2.6 times as bright while the trigger is let go at speed, as a slot car's motor is its brake |
| A car in the hand, or off the track | Its lamps stay on and shine where it points, so you can find it, and look for things with it |
| A car without headlamps | Doesn't race at night: that is the two single-seaters. The set-up screen offers only the other five, and whoever had chosen one drives the hypercar, or the sixties coupe in the traditional style, until it is day again |
| The other car | The same, from what is already known about it. Nothing new is sent but the choice itself, with the rest of the host's rules |

## How it is lit

The house limit is one directional light and one ambient, and the number of lights must never change, since three.js then compiles every lit material again. So no light is added. The two in the scene are turned down, and the lamps' light is worked out by the materials it falls on (`src/scene-assets/car-light.ts`). Each pixel of the track, table, room, flags and cars knows where it is in each car's own frame. Smooth curves across, up and along the beam say how much light reaches it. Being worked out for the surface itself, the light bends up a bank, climbs a bridge and shows on the car in front, which a patch drawn on the road would not. Where a pixel is comes from what three.js's shaders have already, so by day each one only checks that the lamps are off.

- **It has no shadows.** A car in front is lit but doesn't darken the road beyond it.
- **A bridge keeps its light.** On the track, a car's light stops a few centimetres below its wheels, so the deck doesn't leak on to the table.
- **The road is almost edge on to the lamps**, and would catch hardly any of their light. Faces not turned away from a lamp get half their light whatever their angle.
- **Lamp faces** glow by themselves. They are the parts of a car model painted `LAMP` or `TAIL_LAMP`, so use those two colours for nothing else.
- **The haze round each lamp** is a small ball, brightest where you look through the most of it: the same thing to both eyes, not a flat picture turned to face you. All of them are one draw call.

`src/sim/car-lamps.ts` has where each car's lamps are, which cars race at night, the brake lamps and the dusk. A new car needs an entry in `CAR_LAMPS`, and one without headlamps a stand-in in `AT_NIGHT` (`src/sim/slot-car.ts`); `test/car-lamps.test.ts` checks that it matches the model. A new material that the lamps should light goes through `litByCars`. `src/systems/night-system.ts` runs it all, and the test hook is `window.__night`. `?night=1` in the address starts at night.

## Headset check

1. On the set-up screen pick **Race**, the **Flyover**, a modern car, then **Rules** and **Night**. The room should go dark behind the panel. Say whether it is too dark or not dark enough: you should still find your hands and the edge of the table.
2. Start the race with the performance display on (**X**, with Developer on). It should hold the same frame rate as by day. If it doesn't, say what it reads by day and by night.
3. Follow your car round. The light should run ahead of it, round the bends and over the bridge. Say whether you can see far enough to drive by, and whether anything shimmers.
4. Let go of the trigger before a bend. The tail lamps should brighten.
5. Bend down and look at a car from in front and from behind, sitting and standing. The haze round its lamps should look like light and not like a ball, with nothing that pulls at your eyes.
6. Knock the car off, pick it up and point it about. Its lamps should light what it points at.
7. By day choose the open-wheeler, then pick **Night**. The line at the bottom should say which car you drive instead, and the Car page should offer five cars. Pick **Day**, and the open-wheeler should be back.
8. With a friend, change it to **Day** and back from the host's side. It should change for both of you.
