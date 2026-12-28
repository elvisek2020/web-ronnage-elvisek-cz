/**
 * H1 (docs/milestones/H1.md §5): points of the castle Strážov on which others hang what changes with the quests of a character: fires, a laid
 * table, banners, armours (`render/castle-life`). World metres; `yaw` turns the front (local +z) of the thing about +y, 0 = it looks south.
 * The masonry, the furniture and the iron they hang on are drawn here (`castle-*.ts`), whatever burns, waves or stands there is not.
 */
import { CASTLE } from '@ronnage/shared';

export interface CastleHook {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

const { x: CX, z: CZ, court, walk, room, halfX, halfZ } = CASTLE;
const [WEST, EAST] = [-Math.PI / 2, Math.PI / 2];

/** Round the middle of the court, heights over it. */
const at = (id: string, x: number, y: number, z: number, yaw = 0): CastleHook => ({
  ...{ id, yaw },
  ...{ x: CX + x, y: court + y, z: CZ + z },
});

/** The long table of the hall: middle, half its width and length, height over the floor (m). */
export const HALL_TABLE = { x: 10, z: -18.2, halfX: 0.8, halfZ: 2.75, high: 0.8 } as const;
/** Middles of the four seats on each long side. */
const SEATS = [-20.25, -18.9, -17.5, -16.1] as const;

/** Top of the poles of the nine banners over the floor of the hall (m). */
const BANNER_M = 6.6;
/** Edge of the merlons at the outer corner of a bastion, on which its fire basket stands (m from its middle). */
const BASKET_M = 3.95;

/** The seventh of the grand stairs, counted from below, on which one always trips: a finger higher than the others. */
export const TRIP_STEP = 7;

const HOOKS = [
  /** Under the crown of the arch, on the side of the bridge: a hook without a lantern. */
  at('gate_lantern', 0, 4.55, halfZ + 1.95),
  /** On the coals of the hearth: the foot of the flames. The opening is 2.3 m wide and 1.7 m high. */
  at('hearth', 10, room + 0.42, -24.35),
  /** Middle of the top of the table, its long side along z. */
  at('table', HALL_TABLE.x, room + HALL_TABLE.high, HALL_TABLE.z),
  // Floor under the seats: 1 to 4 on the western side from the hearth to the door, 5 to 8 on the eastern one, 9 at the head.
  ...SEATS.map((z, i) => at(`chair_${i + 1}`, 8.55, room, z, EAST)),
  ...SEATS.map((z, i) => at(`chair_${i + 5}`, 11.45, room, z, WEST)),
  at('chair_9', 10, room, -21.75),
  /** Where the big armour sits: the ninth chair, its seat is 0.62 m high. */
  at('head_of_table', 10, room, -21.75),
  /** Middle of the pole; the cloth may be 2.2 m wide and 3 m long. */
  at('banner_hearth', 10, 8.1, -23.9),
  // Nine chapters, along the walls from the door of the vestibule to that of the kitchen; 1.3 m wide, 2.9 m long. Poles and hooks are there.
  at('banner_1', 2.34, room + BANNER_M, -17.4, EAST),
  at('banner_2', 2.34, room + BANNER_M, -20, EAST),
  at('banner_3', 2.34, room + BANNER_M, -22.6, EAST),
  at('banner_4', 4, room + BANNER_M, -24.96),
  at('banner_5', 6.4, room + BANNER_M, -24.96),
  at('banner_6', 13.6, room + BANNER_M, -24.96),
  at('banner_7', 16, room + BANNER_M, -24.96),
  at('banner_8', 17.66, room + BANNER_M, -22.6, WEST),
  at('banner_9', 17.66, room + BANNER_M, -20, WEST),
  // In the iron baskets on the corners of the bastions, over the battlements: seen from below and from afar.
  at('fire_nw', -halfX - BASKET_M, walk + 2.35, -halfZ - BASKET_M),
  at('fire_ne', halfX + BASKET_M, walk + 2.35, -halfZ - BASKET_M),
  at('fire_sw', -halfX - BASKET_M, walk + 2.35, halfZ + BASKET_M),
  at('fire_se', halfX + BASKET_M, walk + 2.35, halfZ + BASKET_M),
  // Along the front of the palace, on low plinths: the garrison one sees from the gate.
  ...[-22, -16.5, -11, -6.8, -0.6, 6.7, 13.3, 19.2].map((x, i) =>
    at(`armour_court_${i + 1}`, x, 0.16, -9),
  ),
  /** The tread of `TRIP_STEP`. */
  at('seventh_step', -3.53, room + 1.36, -18, EAST),
  /** Where the bell hangs from the beam of the northern pier of the outer gate. */
  at('bell', -57.2, -3.1, 57.7, 0),
] as const satisfies readonly CastleHook[];

export const CASTLE_HOOKS: ReadonlyMap<string, CastleHook> = new Map(
  HOOKS.map((hook) => [hook.id, hook]),
);

/** The hook, or an error: a misspelt name is found by the first test. */
export function castleHook(id: string): CastleHook {
  const hook = CASTLE_HOOKS.get(id);
  if (!hook) throw new Error(`castle: no hook "${id}"`);
  return hook;
}
