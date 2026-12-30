# Cars and magnets

Seven made-up racing cars in two styles, each in your colour with your number on it.

## Two styles

Slot racing began with small sixties cars, and today's sets have bigger ones. Picking a car on the set-up screen picks its style. It is shared, so everyone at the table races the same style. With a friend it is the host's car that picks it, and the friend chooses among the cars of that style:

- **Traditional:** the sixties grand prix car and the sixties coupe, on plain dark track.
- **Modern** (the default): the hypercar, the eighties prototype, the GT car, the rally car and the open-wheeler, on track with red and white kerbs and edge lines.

Changing style swaps each player's car for its opposite number (a single-seater for a single-seater, the coupe for a GT car, `OPPOSITE` in `src/sim/slot-car.ts`) and stops a race that is on. The track itself is the same size in both.

### Sizes

Everything is a true 1:32 of a real car of the kind, in mm:

| Car | Ours | Real car it was checked against | That at 1:32 |
| --- | --- | --- | --- |
| Hypercar, eighties prototype | 156 × 62 | [Porsche 963](https://en.wikipedia.org/wiki/Porsche_963), 5,100 × 2,000 | 159 × 63 |
| GT car | 144 × 64 | [Porsche 911 GT3 R](https://www.ultimatecarpage.com/spec/8340/Porsche-911-GT3-R.html), 4,619 × 2,050 | 144 × 64 |
| Rally car | 132 × 59 | [Toyota GR Yaris Rally1](https://en.wikipedia.org/wiki/Toyota_GR_Yaris_Rally1), 4,225 × 1,875 | 132 × 59 |
| Open-wheeler | 166 × 59 | [2026 Formula 1 rules](https://www.gpblog.com/nl/achtergrond/hoe-groot-is-een-f1-auto-in-2026), about 5,300 to 5,600 × 1,900 | 166 to 175 × 59 |
| Sixties coupe | 127 × 56 | [Ford GT40](https://en.wikipedia.org/wiki/Ford_GT40), 4,064 × 1,778 | 127 × 56 |
| Sixties grand prix car | 111 × 48 | [Lotus 25](https://www.conceptcarz.com/s21644/lotus-25.aspx), 3,553 × 1,548 | 111 × 48 |

The track is 156 mm wide with its slots 78 mm apart, as [modern Scalextric track](https://www.slotcartrackbuilder.com/guides/track-sizes-compared) is. No measured width was found for the older Classic track, but the two [join with an adaptor piece and take the same cars](https://www.actionslotracing.co.uk/blogs/action-slot-racing-blog/scalextric-track-comparison).

## The cars

| Car | Drives | Mass | Grip | Pull | Top speed |
| --- | --- | --- | --- | --- | --- |
| Hypercar | Balanced. A good first car. | 90 g | 0.90 | 0.95 | 5.0 m/s |
| Eighties prototype | The fastest on a straight, and slower to change direction. | 85 g | 0.87 | 0.98 | 5.7 m/s |
| GT car | Heavy and steady, but quick to go once it slides. | 95 g | 0.88 | 1.02 | 5.1 m/s |
| Rally car | Loose and slidy. Big slides you can hold. | 80 g | 0.74 | 1.04 | 4.7 m/s |
| Open-wheeler | Light and quick, above all with a magnet. | 70 g | 0.86 | 0.90 | 5.3 m/s |
| Sixties grand prix car | Small and light. Quick away, and lively in a bend. | 62 g | 0.79 | 0.76 | 4.7 m/s |
| Sixties coupe | Slides early, and is easy to catch. | 75 g | 0.76 | 0.84 | 4.8 m/s |

The numbers are in `CARS` in `src/sim/slot-car.ts`, with each car's size, guide pin, rear axle and centre of gravity; the driving, contact, collider, grid and putting back all work from the size. The bodies are in `src/scene-assets/slot-car.scene-asset.ts`. None copies a real car. Where each one's lamps are is in `src/sim/car-lamps.ts`; the two single-seaters have no headlamps, as real ones haven't.

They are not equally quick, as real classes aren't. The computer driver's estimated laps of the six ready-made tracks, against the hypercar's:

| Car | No magnet | Standard magnet |
| --- | --- | --- |
| Eighties prototype | 1% slower | level |
| GT car | 1% slower | 1% slower |
| Open-wheeler | 1% slower | 2% quicker |
| Rally car | 7% slower | 5% slower |

The open-wheeler gains most from a magnet because the pull is the same for every car and it has less to hold down. The rally car is for sliding: pick it on both sides for a close race. The computer car is always the same type as yours, so it is never at an advantage.

The race number is painted on both doors and the bonnet: a number board on the modern cars and a round one on the traditional. `src/scene-assets/markings.ts` throws its outline onto the bodywork like a stencil, so it follows every curve. The bonnet's number has its feet to the nose, so you read it as the car comes towards you. The same file cuts the wheel arches in the closed cars; `test/car-body.test.ts` checks that no tyre shows through the bodywork.

## Choosing

The set-up screen shows the cars, four to a page, with their numbers, colours and magnets ([start-and-menu.md](start-and-menu.md#setting-up-a-game)). You can change any of them at any time: **Change set-up** in the game menu opens it over the game. The computer car is the same type as yours, in the next colour, with number 27.

The magnet is a block under the floor that you can see when you turn the car over: none, a short one or a long one.

With a friend, **Magnets: The host's for both** among the set-up screen's rules gives every car the host's magnet. **Lane button: Off (classic)** stops the button from changing lanes, for racing where only crossovers in the track move you across. Both are shared settings: either player may change them.

## Headset check

1. Switch between Traditional and Modern. Say whether each looks and feels like its kind of set, and which should be the default.
2. On the set-up screen pick each car in turn and drive a few laps with no magnet. Say whether you can tell them apart with your eyes shut to the bodywork.
3. Drive the GT car, the rally car and the open-wheeler with no magnet and then with a standard one. The GT car should feel planted until it lets go, the rally car should hang its tail out and be easy to catch, and the open-wheeler should leap away. Say if any is no fun, or too quick or slow against the others.
4. Pick up each car and look at it close to: shape, wheels in their arches, magnet underneath. The numbers should look painted on, and read the right way up as the car comes towards you.
