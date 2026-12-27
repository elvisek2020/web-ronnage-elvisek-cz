/**
 * P2 to P5 (docs/milestones/T2.md §3): who lives and what lies on Odlivové mělčiny, as the zone and the quests place it. The generator paints nothing of it, it
 * only makes sure that everybody stands on open ground one can reach (./tide `verifyTide`); ./south-people.test compares both lists.
 */
import type { Point } from './layout';
import type { SouthSpawnCircle } from './south-types';
import { TIDE_STONE } from './tide-layout';

/** Kašpar after `quest.last_row`: beside his brother on the fish market of Kotvín. Until the second word he sits at `TIDE_NPC_POINTS`. */
export const KASPAR_HOME: Point = { x: 571.5, z: 1402 };

export const TIDE_QUEST_POINTS: Readonly<Record<string, readonly Point[]>> = {
  brodec_lookout: [
    { x: 410, z: 1676 },
    { x: 450, z: 1694 },
    { x: 482, z: 1674 },
  ],
  tide_survey: [
    { x: 408, z: 1756 },
    { x: 286, z: 1746 },
    { x: 338, z: 1868 },
  ],
  kaspar_lantern: [{ x: 466.5, z: 1296.5 }],
  pearl_oyster: [
    { x: 433, z: 1698 },
    { x: 301, z: 1659 },
    { x: 385, z: 1545 },
    { x: 367, z: 1896 },
    { x: 553, z: 1884 },
    { x: 223, z: 1773 },
    { x: 688, z: 1710 },
    { x: 223, z: 1548 },
  ],
  fish_traps: [
    { x: 366, z: 1646 },
    { x: 306, z: 1536 },
    { x: 420, z: 1622 },
  ],
  shore_sticks: [
    { x: 282, z: 1504 },
    { x: 326, z: 1576 },
    { x: 330, z: 1510 },
  ],
  dam_places: [
    { x: 260, z: 1600 },
    { x: 268, z: 1606 },
    { x: 276, z: 1612 },
    { x: 284, z: 1618 },
  ],
  sunk_coach: [{ x: 216, z: 1602 }],
  patrol_boat: [{ x: 138, z: 1962 }],
  oil_jars: [
    { x: 224, z: 1838 },
    { x: 216, z: 1824 },
    { x: 160, z: 1812 },
  ],
};
/** The stone itself is closed ground: one stands beside it. */
export const TIDE_STONE_POINTS: Readonly<Record<string, readonly Point[]>> = {
  stone_listen: [{ x: TIDE_STONE.x, z: TIDE_STONE.z }],
  stone_word: [{ x: TIDE_STONE.x, z: TIDE_STONE.z }],
};

export const TIDE_SPAWN_CIRCLES: readonly SouthSpawnCircle[] = [
  { mob: 'bilge_rat', at: { x: 172, z: 1822 }, radius: 8 },
  { mob: 'bilge_rat', at: { x: 198, z: 1848 }, radius: 8 },
  { mob: 'dune_bull', at: { x: 440, z: 1910 }, radius: 9 },
  { mob: 'dune_bull', at: { x: 668, z: 1786 }, radius: 8 },
  { mob: 'dune_bull', at: { x: 580, z: 1838 }, radius: 8 },
  { mob: 'dune_bull', at: { x: 228, z: 1960 }, radius: 8 },
  { mob: 'mud_toad', at: { x: 222, z: 1548 }, radius: 12 },
  { mob: 'bucket_crab', at: { x: 300, z: 1578 }, radius: 11 },
  { mob: 'bucket_crab', at: { x: 240, z: 1638 }, radius: 12 },
  { mob: 'tenant_crab', at: { x: 330, z: 1656 }, radius: 9 },
  { mob: 'tenant_crab', at: { x: 180, z: 1698 }, radius: 9 },
  { mob: 'salt_adder', at: { x: 270, z: 1716 }, radius: 9 },
  { mob: 'mud_toad', at: { x: 372, z: 1716 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 512, z: 1736 }, radius: 12 },
  { mob: 'salt_adder', at: { x: 300, z: 1794 }, radius: 9 },
  { mob: 'mud_toad', at: { x: 372, z: 1836 }, radius: 12 },
  { mob: 'tenant_crab', at: { x: 390, z: 1974 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 378, z: 1578 }, radius: 12 },
  { mob: 'mud_toad', at: { x: 294, z: 1872 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 606, z: 1740 }, radius: 12 },
  { mob: 'bucket_crab', at: { x: 504, z: 1806 }, radius: 12 },
  { mob: 'tenant_crab', at: { x: 126, z: 1890 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 216, z: 1782 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 144, z: 1746 }, radius: 9 },
  { mob: 'mud_toad', at: { x: 378, z: 1896 }, radius: 9 },
  { mob: 'tenant_crab', at: { x: 288, z: 1992 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 216, z: 1890 }, radius: 12 },
  { mob: 'tenant_crab', at: { x: 474, z: 1938 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 432, z: 1830 }, radius: 12 },
  { mob: 'bucket_crab', at: { x: 672, z: 1728 }, radius: 11 },
  { mob: 'tenant_crab', at: { x: 192, z: 1608 }, radius: 9 },
  { mob: 'tenant_crab', at: { x: 444, z: 1746 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 596, z: 1804 }, radius: 11 },
  { mob: 'mud_toad', at: { x: 282, z: 1548 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 370, z: 1774 }, radius: 11 },
  { mob: 'salt_adder', at: { x: 120, z: 1698 }, radius: 9 },
  { mob: 'mud_toad', at: { x: 240, z: 1836 }, radius: 9 },
  { mob: 'tenant_crab', at: { x: 360, z: 2008 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 540, z: 1704 }, radius: 9 },
  { mob: 'tenant_crab', at: { x: 132, z: 1944 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 234, z: 1708 }, radius: 9 },
  { mob: 'bucket_crab', at: { x: 372, z: 1652 }, radius: 12 },
  { mob: 'mud_toad', at: { x: 316, z: 1956 }, radius: 12 },
  { mob: 'bucket_crab', at: { x: 436, z: 1604 }, radius: 12 },
  { mob: 'mud_toad', at: { x: 316, z: 1724 }, radius: 12 },
  { mob: 'bucket_crab', at: { x: 284, z: 1644 }, radius: 12 },
  { mob: 'mud_toad', at: { x: 556, z: 1788 }, radius: 12 },
  { mob: 'mud_toad', at: { x: 332, z: 1884 }, radius: 12 },
  { mob: 'bucket_crab', at: { x: 252, z: 1916 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 308, z: 1476 }, radius: 9 },
  { mob: 'brine_crab', at: { x: 236, z: 1492 }, radius: 9 },
  { mob: 'vigil_lamplighter', at: { x: 88, z: 1741.5 }, radius: 1 },
  { mob: 'vigil_poler', at: { x: 88, z: 1741.5 }, radius: 1 },
  { mob: 'vigil_salter', at: { x: 88, z: 1754.5 }, radius: 1 },
  { mob: 'vigil_singer', at: { x: 88, z: 1754.5 }, radius: 1 },
  { mob: 'vigil_poler', at: { x: 92, z: 1793.5 }, radius: 1 },
  { mob: 'vigil_singer', at: { x: 92, z: 1793.5 }, radius: 1 },
  { mob: 'vigil_lamplighter', at: { x: 92, z: 1806.5 }, radius: 1 },
  { mob: 'vigil_salter', at: { x: 92, z: 1806.5 }, radius: 1 },
  { mob: 'vigil_lamplighter', at: { x: 98, z: 1845.5 }, radius: 1 },
  { mob: 'vigil_singer', at: { x: 98, z: 1845.5 }, radius: 1 },
  { mob: 'vigil_poler', at: { x: 98, z: 1858.5 }, radius: 1 },
  { mob: 'vigil_salter', at: { x: 98, z: 1858.5 }, radius: 1 },
  { mob: 'landlord', at: { x: 436, z: 1782 }, radius: 3 },
];
