# Cars and magnets

Four made-up racing cars in two styles, each in your colour with your number on it.

## Two styles

Slot racing began with small sixties cars, and today's sets have bigger ones. The game menu's Car page has a **Style** for each, and picking a car on the set-up screen picks its style. It is shared, so everyone at the table races the same style, and either player may change it:

- **Traditional:** the sixties grand prix car and the sixties coupe, on plain dark track.
- **Modern** (the default): the hypercar and the eighties prototype, on track with red and white kerbs and edge lines.

Changing style swaps each player's car for its opposite number (grand prix car and hypercar, coupe and prototype) and stops a race that is on. The track itself is the same size in both.

### Sizes

Everything is a true 1:32 of a real car of the kind, in mm:

| Car | Ours | Real car it was checked against | That at 1:32 |
| --- | --- | --- | --- |
| Hypercar, eighties prototype | 156 × 62 | [Porsche 963](https://en.wikipedia.org/wiki/Porsche_963), 5,100 × 2,000 | 159 × 63 |
| Sixties coupe | 127 × 56 | [Ford GT40](https://en.wikipedia.org/wiki/Ford_GT40), 4,064 × 1,778 | 127 × 56 |
| Sixties grand prix car | 111 × 48 | [Lotus 25](https://www.conceptcarz.com/s21644/lotus-25.aspx), 3,553 × 1,548 | 111 × 48 |

The track is 156 mm wide with its slots 78 mm apart, as [modern Scalextric track](https://www.slotcartrackbuilder.com/guides/track-sizes-compared) is. No measured width was found for the older Classic track, but the two [join with an adaptor piece and take the same cars](https://www.actionslotracing.co.uk/blogs/action-slot-racing-blog/scalextric-track-comparison).

## The cars

| Car | Drives | Mass | Grip | Pull | Top speed |
| --- | --- | --- | --- | --- | --- |
| Hypercar | Balanced. A good first car. | 90 g | 0.90 | 0.95 | 5.0 m/s |
| Eighties prototype | The fastest on a straight, and slower to change direction. | 85 g | 0.87 | 0.98 | 5.7 m/s |
| Sixties grand prix car | Small and light. Quick away, and lively in a bend. | 62 g | 0.79 | 0.76 | 4.7 m/s |
| Sixties coupe | Slides early, and is easy to catch. | 75 g | 0.76 | 0.84 | 4.8 m/s |

The numbers are in `CARS` in `src/sim/slot-car.ts`, with each car's size, guide pin, rear axle and centre of gravity; the driving, contact, collider, grid and putting back all work from the size. The bodies are in `src/scene-assets/slot-car.scene-asset.ts`. None copies a real car.

The race number is painted on both doors and the bonnet: a number board on the modern cars and a round one on the traditional. `src/scene-assets/markings.ts` throws its outline onto the bodywork like a stencil, so it follows every curve. The bonnet's number has its feet to the nose, so you read it as the car comes towards you. The same file cuts the wheel arches in the closed cars; `test/car-body.test.ts` checks that no tyre shows through the bodywork.

## Choosing

The set-up screen shows all four cars with their numbers, colours and magnets ([start-and-menu.md](start-and-menu.md#setting-up-a-game)). While playing, the game menu's Car page has the style, the car, its number (1 to 99) and the magnet. You can change any of them at any time. Your colour is on the You page. The computer car is the same type as yours, in the next colour, with number 27.

The magnet is a block under the floor that you can see when you turn the car over: none, a short one or a long one.

In a lobby, **Magnets: All the host's** on the Race page gives every car the host's magnet. **Lane button: Off (classic)** stops the button from changing lanes, for racing where only crossovers in the track move you across. Both are shared settings: either player may change them.

## Headset check

1. Switch between Traditional and Modern. Say whether each looks and feels like its kind of set, and which should be the default.
2. On the Car page pick each car in turn and drive a few laps with no magnet. Say whether you can tell them apart with your eyes shut to the bodywork.
3. Pick up each car and look at it close to: shape, wheels in their arches, magnet underneath. The numbers should look painted on, and read the right way up as the car comes towards you.
