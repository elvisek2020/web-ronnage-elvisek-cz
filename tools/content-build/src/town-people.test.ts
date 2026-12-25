/**
 * M6.5 (docs/milestones/M6.5.md §3.9), the wish of the owner of 24 December: people of a settlement stand at their houses and
 * things all over it, not on one heap, and still nobody has to walk far for the daily round.
 */
import { resolve } from 'node:path';
import type { ContentBundle, ZoneArea } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkContent, formatIssues } from './index';
import { cellIndexAt, decodeNav } from './maps/zone-checks';

const ZONE_ID = 'zone.greenhollow';
/** Two people nearer than this read as one group and their plates touch (default camera, m). */
const APART_M = 8;
/** From the stone or the place of return, whichever is nearer, to a trader on foot (m). */
const WALK_M = 60;
/** The end of the quay is an outing, not the daily round. */
const OUTING = ['npc.fishmonger_alois'];

let bundle: ContentBundle;
let towns: ZoneArea[];
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(formatIssues(result.issues));
  bundle = result.bundle;
  towns = bundle.zones[ZONE_ID]!.areas.filter(({ kind }) => kind === 'town');
}, 60_000);

interface Point {
  x: number;
  z: number;
}
const inside = ({ rect }: ZoneArea, { x, z }: Point) =>
  x >= rect.x && x < rect.x + rect.width && z >= rect.z && z < rect.z + rect.depth;
const standing = () => bundle.zones[ZONE_ID]!.npcs.filter(({ route }) => !route);

describe('people of a settlement', () => {
  it('stand apart from each other', () => {
    const close: string[] = [];
    const people = standing();
    people.forEach((a, i) => {
      for (const b of people.slice(i + 1)) {
        const metres = Math.hypot(a.x - b.x, a.z - b.z);
        if (metres < APART_M) close.push(`${a.npc} and ${b.npc}: ${metres.toFixed(1)} m`);
      }
    });
    expect(close).toEqual([]);
  });

  it('are not crowded by who comes along (M6.5): a stop keeps the same distance to everybody who stands', () => {
    const { npcs } = bundle.zones[ZONE_ID]!;
    const stops = npcs.flatMap(({ npc, route }) =>
      (route?.stops ?? []).map((stop) => ({ who: npc, npc: `${npc} at ${stop.id}`, ...stop })),
    );
    expect(stops.length).toBeGreaterThan(10);
    const close = stops.flatMap((stop) =>
      [...standing(), ...stops.filter(({ who }) => who !== stop.who)]
        .filter(({ x, z }) => Math.hypot(x - stop.x, z - stop.z) < APART_M)
        .map(({ npc }) => `${stop.npc} and ${npc}`),
    );
    expect(close).toEqual([]);
  });

  it('trade within a short walk of the stone or the place of return', () => {
    const zone = bundle.zones[ZONE_ID]!;
    const nav = decodeNav(bundle.maps[zone.map!]!);
    const { cols, blocked, cellSize: cell } = nav;
    const far: string[] = [];
    let traders = 0;
    for (const town of towns) {
      const starts = [
        ...zone
          .waystones!.filter((stone) => inside(town, stone))
          .map(({ x, z }) => ({ x: x + 1.5, z })),
        ...zone.respawn_points!.filter(({ area }) => area === town.id).map(({ point }) => point),
      ];
      if (starts.length === 0) continue;
      // Steps of a cell, straight and across: at most 8 % longer than the way people walk.
      const metres = new Float64Array(blocked.length).fill(Infinity);
      const rings: number[][] = [starts.map(({ x, z }) => cellIndexAt(nav, x, z))];
      for (const start of rings[0]!) metres[start] = 0;
      for (let ring = 0; ring < rings.length; ring++) {
        for (const at of rings[ring] ?? []) {
          for (const [dx, dz] of STEPS) {
            const to = at + dx + dz * cols;
            const next = metres[at]! + Math.hypot(dx, dz) * cell;
            if (blocked[to] || next >= metres[to]! || next > WALK_M + 5) continue;
            metres[to] = next;
            (rings[Math.max(ring, Math.floor(next / cell))] ??= []).push(to);
          }
        }
      }
      for (const { npc, x, z } of standing()) {
        if (!inside(town, { x, z }) || !bundle.npcs[npc]!.shop || OUTING.includes(npc)) continue;
        traders++;
        const walk = metres[cellIndexAt(nav, x, z)]!;
        if (walk > WALK_M) far.push(`${npc}: ${walk.toFixed(0)} m`);
      }
    }
    expect(traders).toBeGreaterThan(18);
    expect(far).toEqual([]);
  });
});

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;
