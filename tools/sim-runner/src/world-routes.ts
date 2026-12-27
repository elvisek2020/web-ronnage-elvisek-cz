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

/** The road graph of `zone.greenhollow` (1024 × 2048 m; since M6.3 with the coast of Kotvín, since M6.4 with both regions beside it, since P1 with the shoals). */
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
  { id: 'alder_path', points: [p(150, 600), p(135, 665), p(120, 730), p(80, 816), p(46, 890)] },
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
  // M4.17: down the ramp and once round the open floor of the crater.
  {
    id: 'cauldron_path',
    points: [
      p(830, 750),
      p(870, 840),
      p(890, 880),
      p(925, 900),
      p(900, 926),
      p(874, 900),
      p(890, 880),
      p(870, 840),
    ],
  },
  {
    // M4.17: over Kamenná lávka to the statue on the islet.
    id: 'stag_ford',
    points: [p(640, 400), p(608, 402), p(596, 412), p(572, 430), p(546, 453), p(543, 452)],
  },
  {
    // M4.17: the plateau north of the massif to Orlí římsa.
    id: 'eagle_path',
    points: [p(780, 345), p(816, 330), p(890, 318), p(965, 318), p(994, 338), p(1000, 350)],
  },
  {
    // M4.17: from the camp through the alder wood to its south-east.
    id: 'alder_wood',
    points: [p(80, 816), p(110, 860), p(130, 900), p(150, 950), p(240, 960), p(300, 920)],
  },
  {
    // M6.3: Mohyly → Kupecká soutěska → Horní brána → square → quay → middle pier.
    id: 'harbor_road',
    points: [
      p(466, 766),
      p(486, 850),
      p(486, 920),
      p(494, 980),
      p(500, 1024),
      p(500, 1070),
      p(512, 1120),
      p(524, 1170),
      p(520, 1232),
      p(520, 1285),
      p(514, 1303),
      p(520, 1335),
      p(520, 1395),
      p(516, 1434),
    ],
  },
  {
    // M6.3: square → Říční brána → stone bridge → Zářečí → lighthouse Vraní oko.
    id: 'beacon_path',
    points: [
      p(514, 1303),
      p(545, 1308),
      p(616, 1308),
      p(664, 1308),
      p(700, 1300),
      p(706, 1340),
      p(702, 1385),
      p(706, 1416),
    ],
  },
  {
    // M6.3, since M6.4 on to Solničky.
    id: 'salt_road',
    points: [
      p(514, 1303),
      p(490, 1308),
      p(436, 1308),
      p(400, 1306),
      p(352, 1292),
      p(300, 1273),
      p(262, 1262),
      p(220, 1256),
      p(190, 1249),
      p(172, 1246),
    ],
  },
  {
    // M6.4: on from Zářečí to Podmajáčí.
    id: 'cliff_road',
    points: [p(664, 1308), p(700, 1300), p(736, 1304), p(772, 1322), p(784, 1340), p(784, 1354)],
  },
  {
    // M6.4: camp in the alder wood → Olšový průlaz → Solničky.
    id: 'alder_gap_road',
    points: [
      p(92, 800),
      p(106, 826),
      p(118, 856),
      p(130, 882),
      p(139, 906),
      p(138, 940),
      p(134, 976),
      p(133, 1024),
      p(136, 1072),
      p(148, 1120),
      p(160, 1174),
      p(168, 1226),
    ],
  },
  {
    // M6.4: Solničky → past the salt works → the wreck of the Bludice.
    id: 'wreck_path',
    points: [
      p(173.5, 1252),
      p(173.5, 1270),
      p(176, 1312),
      p(186, 1358),
      p(200, 1404),
      p(209, 1434),
    ],
  },
  {
    // M6.4: camp under Černá Hláska → Popelný průsmyk → Podmajáčí.
    id: 'cinder_gap_road',
    points: [
      p(830, 750),
      p(843, 778),
      p(824, 793),
      p(806, 818),
      p(790, 842),
      p(783, 868),
      p(783, 896),
      p(803, 918),
      p(824, 944),
      p(830, 984),
      p(831, 1024),
      p(838, 1086),
      p(826, 1140),
      p(812, 1190),
      p(800, 1250),
      p(790, 1300),
      p(784, 1340),
      p(784, 1354),
    ],
  },
  {
    // M6.4: Podmajáčí → Vraní kruh.
    id: 'raven_path',
    points: [p(784, 1354), p(804, 1364), p(850, 1392), p(900, 1396), p(936, 1398)],
  },
  {
    // M6.4: from the road of the pass to the stone of the cliffs.
    id: 'ridge_path',
    points: [p(812, 1190), p(860, 1216), p(904, 1238)],
  },
  { id: 'mill_lane', points: [p(524, 1170), p(470, 1180), p(424, 1191)] },
  {
    // P1: from the wreck of the Bludice beside the chain to Brodec.
    id: 'tide_in',
    points: [
      p(209, 1434),
      p(240, 1449),
      p(262, 1470),
      p(276, 1510),
      p(304, 1552),
      p(340, 1604),
      p(382, 1646),
      p(396, 1690),
    ],
  },
  {
    // P1: on beside the chain, over the ridge behind Nádech to Konec světa.
    id: 'tide_chain',
    points: [
      p(396, 1690),
      p(394, 1730),
      p(374, 1770),
      p(346, 1826),
      p(360, 1900),
      p(356, 1950),
      p(334, 1966),
    ],
  },
  {
    // P1: through Brodec and over the ridge to Východní lavice.
    id: 'tide_east',
    points: [
      p(396, 1690),
      p(420, 1690),
      p(446, 1670),
      p(446, 1692),
      p(506, 1746),
      p(560, 1764),
      p(612, 1752),
      p(650, 1738),
    ],
  },
  {
    // P1: over the ridge to Dlouhá kosa.
    id: 'tide_west',
    points: [p(396, 1690), p(344, 1716), p(286, 1744), p(212, 1766), p(150, 1762), p(104, 1740)],
  },
];
