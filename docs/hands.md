# Hands

Each player sees their own bare hands, realistic and posed from the controllers or tracked hands, with a trigger controller in the throttle hand. They see the opponent as a floating racing helmet with the same kind of hands. No arms are drawn: elbow angles worked out from the hands never looked right in the headset. While a hand grips a handle it is drawn closed on the handle (grip locking). This note is how it was built in the game this template came from; the numbers are the ones in the code.

## Controller models are never loaded

IWSDK draws the WebXR input-profile model of each controller (and a generic hand model for tracked hands) at its grip pose, fetched from a CDN. Hiding them isn't enough: IWSDK 1.0.1's input manager sets the model visible again every frame (`visualAdapter.visual.model.visible = isPrimary` in `XRInputManager.updateControllersAndHands`), so they showed inside the drawn hands. `OwnHandsSystem` stops the adapters loading a model at all. On Quest 3 that saves two models of 4,470 triangles in six draw calls each, a 430 KB download and their per-frame button animation. The emulated-headset test checks the models stay unloaded.

In WebXR the grip space's origin is the middle of the fist, −Z runs along the controller's handle towards the thumb and +X points out of the back of a right hand ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/XRInputSource/gripSpace)). The hand is modelled in its own wrist frame and placed in grip space with IWSDK's wrist pose for a hand squeezing a controller (`AnimatedControllerHand.pressedPose`). Left hands are the right one mirrored, as the grip spaces are.

## Posing them

A fist, pointing, a flat hand and a thumbs-up, from what the controllers report.

### What the controllers report

Quest Touch Plus controllers (Quest 3) use the `meta-quest-touch-plus` input profile ([registry](https://github.com/immersive-web/webxr-input-profiles/blob/main/packages/registry/profiles/meta/meta-quest-touch-plus.json)) with the `xr-standard` gamepad mapping:

| Index | Control | Gives |
| --- | --- | --- |
| 0 | Trigger | value 0–1, touched |
| 1 | Grip (squeeze) | value 0–1 |
| 3 | Thumbstick | pressed, touched, axes 2–3 |
| 4, 5 | A/B (right) or X/Y (left) | pressed, touched |
| 6 | Thumb rest | touched |

IWSDK exposes these as `getButtonValue(id)` and `getButtonTouched(id)` on `this.input.xr.gamepads[side]`. The trigger, thumbstick, face buttons and thumb rest have capacitive sensors, which is what Meta's own apps use to pose hands on controllers. The grip has only its pull value. The wrist perf HUD (X button) shows two lines for it, one per controller: the trigger and grip values, then `*` for each sensor that reports a touch (`trig`, `st` thumbstick, `lo` and `up` the lower and upper face buttons, `rest` the thumb rest), and the pose they give. Until a controller has reported a touch at all, its sensors count as unknown and its hand rests on the controller (index on the trigger, thumb down), so a browser that never reports touches gives fists and relaxed hands rather than pointing with its thumb up.

### Poses from the inputs

Each hand has three finger groups, each with a curl from 0 (open) to 1 (closed), eased towards its target with a 25 ms time constant (most of the way in about 50 ms) so they don't snap (`src/sim/hand-pose.ts`, read each frame in `GripSystem`):

- **Index finger:** 0.12 when the trigger is not touched (lifted off, so it points), 0.4 when resting on it, rising to 1 with the trigger's pull. A pulled trigger counts as touched.
- **Middle, ring and little fingers:** the grip's pull, from a relaxed 0.1 to 1.
- **Thumb:** down on the controller when the thumbstick, either face button or the thumb rest is touched; lifted and straight when none is. Down, it rests beside open fingers and lies across the outside of closed ones, and it lifts a little to let the index fingertip pass under it. `test/hand-pose.test.ts` measures that no pose puts thumb and fingers more than 1 mm into each other.

That gives the named poses for free: a flat hand (nothing held), a fist (grip and trigger pulled, thumb down), pointing (grip pulled, finger off the trigger) and a thumbs-up (grip pulled, thumb lifted). With tracked hands, the same three curls come from the joints: each finger's straightness as `src/sim/hand-grip.ts` measures it for fist grips (spike S9; 0.97 straight to 0.45 curled), and the thumb from its tip's distance to the index knuckle (7 cm lifted to 3.5 cm tucked in), so one hand model serves both.

### The model

The mesh is the generic hand from the [WebXR input profiles](https://github.com/immersive-web/webxr-input-profiles) (MIT licence, copyright Amazon, kept beside it in `scripts/hand-model/`): 1,360 vertices, 2,314 triangles, with weights painted so the skin stretches smoothly over each joint. It comes in plain grey, so `scripts/hand-model/bake.py` paints it: nails with their half-moons and free edges, knuckle wrinkles, the creases inside the fingers and palm, veins and tendons on the back, pores, and redder palms and fingertips. It makes three files:

- `src/scene-assets/hand-model.ts`: the mesh as base64, with its 25 joints joined into the 16 bones the game poses. It is in the code, so hands can't fail to arrive.
- `public/textures/hand-skin.jpg` and `hand-normal.png`: colours and bumps, 1024 × 1024, shared by all four hands. They load in the background; until then hands are plain.

Run it again after changing it: `python3 scripts/hand-model/bake.py` (about a minute; needs numpy and Pillow).

One draw call a hand, with a standard (lit per pixel) material. The left hand is the right one mirrored. The CPU cost is setting 15 bone rotations per hand per frame from three numbers; skinning runs on the GPU. No two fingers close quite alike, and an open hand is never quite flat.

Settings' Sound and look page has five skin tones under **Your hands**, kept in the browser and sent to the opponent with the colour, car and number.

The opponent's hands take the three curls too: three bytes per hand at the end of the pose packet. A packet without them draws fists.

Pictures of each pose in the emulated headset: the XR test saves `artifacts/xr-hands-flat.png`, `-fist`, `-point` and `-thumbs-up` (CI uploads them with the test artifacts).

## The hand controller

The throttle hand holds a controller like those of the Sixties: a plastic pistol grip with a yellow trigger and a lead ([the real one](https://brightontoymuseum.co.uk/index/Hand_Throttle,_blue_(Scalextric_A265))). The grip is in the player's colour rather than always blue, to match their car and helmet. `src/scene-assets/throttle.scene-asset.ts` has the model and `src/systems/held-throttle.ts` who holds it.

- **The trigger** swings with the real one, and the index finger with it. The rest of the hand stays closed round the handle, whatever the grip button does.
- **Its angle** matches the real VR controller in the player's hand: it points within 6° of where a Quest 3 controller points, with its middle within 2 cm of the real grip's. The real handle slopes 45° to the way the controller points. The drawn one slopes 25° back, and lies within about 15° of the real one. A test checks both angles.
- **The hold** is a [one-handed pistol hold](https://outdoorlife.com/guns/how-to-hold-a-pistol), which is how these are meant to be held (some racers [turn theirs over and use the thumb](https://slotracer.online/community/showthread.php?pid=16862)): the handle against the palm with the web of the thumb behind it, three fingers wrapped round the front under the trigger, and the thumb over the back and forwards along the far side. Its joint angles (`ROUND_CONTROLLER`) and the controller's place in the hand (`IN_HAND`) were fitted together to the controller's shape. `test/hand-pose.test.ts` measures the gap from the skin to the plastic through the whole pull, in both hands: nothing may sink in more than 1.5 mm, about what skin gives, and the palm, thumb and every finger must touch.
- **The lead** hangs from the handle to a red plug at the nearest of ten places round the table's edge, 1.7 m of it, lying on the floor or table if it reaches. It only bends in the drawing: it never pulls or snags.
- **Put down** while that hand holds a car or a piece of track, and while the track is being built. The other hand is always free.
- **The opponent's** is drawn the same way: what each hand holds goes in the pose packet (`HoldKind.Throttle`), and the trigger's pull is their index finger's curl.

## The helmet

The opponent's head is a full-face racing helmet in their colour, with two white bands and a dark visor (`src/scene-assets/avatar.scene-asset.ts`). There is no body: nothing below the neck is tracked.

## Locking hands to what they hold

While a hand grips a handle (a crank, a rope, a lever, a wheel: whatever the game adds), the hand is drawn on the handle instead of at the controller, closed round it. Built in `src/systems/hand-lock.ts`:

- **Where each control is held.** The system that owns each control registers a resolver for its `HoldKind`: the point on the handle's centre line the palm closes round, and which way the handle runs. In the airship, a crank was held along its rod, a rope at the point level with the real hand along the rope, a tiller at the middle of its grip.
- **How the hand sits on it.** The drawn hand goes so the handle runs through the middle of the closed fist (the hole the curled fingers make, which lies 47° off the controller's grip axis: `FIST_AXIS`), turned only as far as that takes, so it keeps the twist the player's real hand has about the handle. Which way round the hand holds a handle follows the controller, fixed when it takes hold. The fingers close.
- **Easing.** Taking hold and letting go ease the drawn hand between the controller and the handle over 80 ms (smoothstep).
- **Letting go.** A grip ends when the grip button is let go, and also when the real hand is more than 25 cm from what it holds: the grip then reads as released until the button is let go (`forcedRelease` in GripSystem), so the drawn hand never stretches far from the real one.
- **The opponent.** Each pose packet ends with one byte saying what each hand holds (four bits per hand, so up to fifteen kinds), and the opponent's hands are locked the same way to the controls as drawn on this page; otherwise their hand would be drawn where the handle was a network delay ago. Map each system's `handUse` name to its kind in `holdKindOf` (`src/systems/net-system.ts`).
- **Order.** OwnHandsSystem runs after the systems that move controls, so a locked hand sits on its handle in the same frame the handle moves; it also locks the opponent's hands (through NetSystem).

Checks: unit tests for the easing, the turn onto the handle and the kept twist (`test/hand-lock.test.ts`). When you add a handle, add an XR step that the drawn hand sits on it while it is worked and that pulling the hand 40 cm off lets go, and a net check that the opponent's hand is drawn on it.

## Headset check

1. Hold your hands up and turn them over. Say whether they look and move like yours, and whether the size is right.
2. Pick your skin tone in Settings.
3. Race with the controller in your hand. The drawn trigger should move with the real one, and the handle should lie where the real controller's does. Try it in each hand (Car page, **Throttle hand**).
4. Walk round the table. The lead should trail behind you without getting in the way.
5. With an opponent, look at their helmet and hands as they race.
