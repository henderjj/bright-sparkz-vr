/**
 * The race room's main dimensions, shared by the models, the systems, the
 * practice opponent and the tests. Room space: floor at y = 0, +X to the
 * player's right, the table ahead of them towards -Z. The player starts at
 * the origin, 45 cm from the table's near edge.
 */

/** The table the track stands on: its middle (x, z), top height, length along X and depth along Z, m. */
export const TABLE = { x: 0, z: -1.25, height: 0.8, width: 3.2, depth: 1.6 } as const;
/** The raised lip round the table that catches most flying cars: how far it stands above the top, and its thickness (inside the table's size), m. */
export const LIP = { height: 0.05, thickness: 0.03 } as const;

/** The room, centred on the table: width along X, length along Z, ceiling height, m. */
export const ROOM = { x: TABLE.x, z: TABLE.z, width: 6, length: 5, height: 2.8 } as const;

/** Where the practice opponent stands (x, z): across the table, facing the player. */
export const OPPONENT_SPOT = [0.5, -2.4] as const;
