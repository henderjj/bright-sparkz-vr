# Cars and magnets

Three made-up racing cars that drive differently, each in your colour with your number on the doors and bonnet.

## The cars

| Car | Drives | Mass | Grip | Pull | Top speed |
| --- | --- | --- | --- | --- | --- |
| Hypercar | Balanced. A good first car. | 90 g | 0.90 | 0.95 | 5.0 m/s |
| Eighties prototype | The fastest on a straight, and slower to change direction. | 85 g | 0.87 | 0.98 | 5.7 m/s |
| Sixties coupe | Slides early, and is easy to catch. | 80 g | 0.76 | 0.88 | 4.8 m/s |

All three take up the same space on the track (156 × 62 mm), so contact, putting back and the ghost work the same for each. The numbers are in `CARS` in `src/sim/slot-car.ts`, and the bodies in `src/scene-assets/slot-car.scene-asset.ts`. None copies a real car.

## Choosing

The game menu's Car page has the car, its number (1 to 99) and the magnet. You can change any of them at any time, even in the middle of a race. Your colour is on the You page. The computer cars are always the eighties prototype, 27, and the sixties coupe, 51.

The magnet is a block under the floor that you can see when you turn the car over: none, a short one or a long one.

In a lobby, **Magnets: All the host's** on the Race page gives every car the host's magnet. **Lane button: Off (classic)** stops the button from changing lanes, for racing where only crossovers in the track move you across. Both are shared settings: either player may change them.

## Headset check

1. On the Car page pick each car in turn and drive a few laps with no magnet. Say whether you can tell them apart with your eyes shut to the bodywork.
2. Pick up each car and look at it close to: shape, number, magnet underneath.
