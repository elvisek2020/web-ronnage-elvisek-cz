/**
 * M6.2 (docs/milestones/M6.2.md §13.1): road waypoints of the `world` scenario, taken from the
 * world bible's road table (docs/world/greenhollow-world.md §7). Walkers follow them hop by hop
 * with `movement.move_to`; map-gen paints the roads along the same polylines, so consecutive
 * waypoints are connected by walkable ground (bridges over every river). Points that are not
 * walkable on the scenario's map (an older 256 m map, a test map) are snapped or dropped by the
 * scenario, and a route with fewer than two usable points is not used.
 */

export interface RoutePoint {
  readonly x: number;
  readonly z: number;
}

export interface WorldRoute {
  /** Road id (bible §7). */
  readonly id: string;
  readonly points: readonly RoutePoint[];
}

const p = (x: number, z: number): RoutePoint => ({ x, z });

/** The road graph of `zone.greenhollow` (1024 × 1024 m). */
export const GREENHOLLOW_ROUTES: readonly WorldRoute[] = [
  {
    id: 'old_trade_road',
    points: [
      p(96, 136),
      p(150, 136),
      p(205, 136),
      p(256, 136),
      p(320, 134),
      p(400, 132),
      p(470, 130),
      p(520, 136),
      p(568, 140),
      p(630, 155),
      p(700, 170),
      p(735, 215),
      p(760, 260),
      p(780, 345),
      p(800, 430),
      p(790, 470),
      p(820, 535),
      p(850, 600),
      p(840, 675),
      p(830, 750),
    ],
  },
  { id: 'forest_cut', points: [p(190, 60), p(256, 64), p(330, 80), p(400, 105), p(470, 130)] },
  {
    id: 'linden_path',
    points: [
      p(100, 140),
      p(104, 200),
      p(108, 256),
      p(130, 292),
      p(200, 312),
      p(300, 360),
      p(395, 405),
    ],
  },
  {
    id: 'shore_road',
    points: [p(395, 405), p(460, 380), p(520, 368), p(640, 400), p(720, 420), p(800, 430)],
  },
  {
    id: 'marsh_causeway',
    points: [p(200, 312), p(170, 350), p(160, 420), p(155, 510), p(150, 600)],
  },
  { id: 'alder_path', points: [p(150, 600), p(135, 665), p(120, 730), p(80, 810), p(40, 890)] },
  {
    id: 'barrow_road',
    points: [
      p(395, 405),
      p(430, 470),
      p(440, 535),
      p(470, 592),
      p(480, 650),
      p(480, 720),
      p(480, 760),
      p(560, 780),
      p(640, 800),
      p(735, 775),
      p(830, 750),
    ],
  },
  { id: 'cauldron_path', points: [p(830, 750), p(870, 840), p(890, 880)] },
];
