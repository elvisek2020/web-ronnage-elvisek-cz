import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distance, type Point } from './movement';
import {
  WORLD_CONTENT,
  WORLD_LIMITS,
  WORLD_ROUTES,
  arrivalProblem,
  channelProblem,
  densifyRoute,
  discoveriesProblem,
  freshWorldPlayer,
  inRect,
  nudges,
  standPoint,
} from './world-scenario';
import { WILDS_CONTENT } from './world-wilds-scenario';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');

/** `<key>: <number>` inside the top-level `world:` block of content/balance.yaml. */
function worldNumber(yaml: string, key: string): number {
  const block = /^world:\n((?:[ \t]+.*\n|\s*\n)+)/m.exec(yaml)?.[1] ?? '';
  const match = new RegExp(`^\\s+${key}:\\s*([0-9.]+)`, 'm').exec(block);
  if (!match) throw new Error(`world.${key} not found`);
  return Number(match[1]);
}

const zoneYaml = read('content/zones/greenhollow.yaml');
const hasWorld = /^waystones:/m.test(zoneYaml);

describe('world scenario constants', () => {
  it('match content/balance.yaml world', () => {
    const yaml = read('content/balance.yaml');
    expect(worldNumber(yaml, 'waystone_discover_radius_m')).toBe(WORLD_CONTENT.discoverRadiusM);
    expect(worldNumber(yaml, 'waystone_use_radius_m')).toBe(WORLD_CONTENT.useRadiusM);
    expect(worldNumber(yaml, 'waystone_channel_s')).toBe(WORLD_CONTENT.channelS);
    expect(worldNumber(yaml, 'waystone_cooldown_s')).toBe(WORLD_CONTENT.cooldownS);
    const ring = /waystone_arrival_ring_m:\s*\{\s*min:\s*([0-9.]+),\s*max:\s*([0-9.]+)\s*\}/.exec(
      yaml,
    );
    expect(ring && [Number(ring[1]), Number(ring[2])]).toEqual([
      WORLD_CONTENT.arrivalRing.min,
      WORLD_CONTENT.arrivalRing.max,
    ]);
  });

  // The zone YAML gains its waystones and regions with the 1 km map (M6.2 W1).
  it.skipIf(!hasWorld)('match the waystones and the highland region of the zone YAML', () => {
    // The `waystones:` section up to the next top-level key; entries in flow or block style.
    const section = /^waystones:\n((?:[ \t-].*\n)+)/m.exec(zoneYaml)?.[1] ?? '';
    const entries = section.split(/\n\s*- /).map((entry) => entry.replace(/^\s*-?\s*/, ''));
    const entryOf = (id: string) =>
      entries.find((entry) => new RegExp(`\\bid: ${id}\\b`).test(entry));
    for (const [id, point] of Object.entries(WORLD_CONTENT.waystones)) {
      const entry = entryOf(id);
      expect(entry, `waystone ${id}`).toBeDefined();
      const x = /\bx: ([0-9.]+)/.exec(entry ?? '')?.[1];
      const z = /\bz: ([0-9.]+)/.exec(entry ?? '')?.[1];
      expect([Number(x), Number(z)]).toEqual([point.x, point.z]);
    }
    for (const id of WORLD_CONTENT.knownByDefault) {
      expect(entryOf(id)).toMatch(/known_by_default: true/);
    }
    const highland =
      /- id: highland\n(?:\s+.*\n)*?\s+rect: \{ x: (\d+), z: (\d+), width: (\d+), depth: (\d+) \}/.exec(
        zoneYaml,
      );
    expect(highland?.slice(1).map(Number)).toEqual([
      WORLD_CONTENT.highland.x,
      WORLD_CONTENT.highland.z,
      WORLD_CONTENT.highland.width,
      WORLD_CONTENT.highland.depth,
    ]);
    expect(zoneYaml).toMatch(
      new RegExp(
        `size: \\{ width: ${WORLD_CONTENT.zoneSizeM.width}, depth: ${WORLD_CONTENT.zoneSizeM.depth} \\}`,
      ),
    );
    expect(zoneYaml).toMatch(/spawn_point: \{ x: 60, z: 140 \}/);
  });

  it('ends the walk inside the highland region and keeps every stand point in the use radius', () => {
    const last = WORLD_ROUTES.toSedlo[WORLD_ROUTES.toSedlo.length - 1];
    expect(last && inRect(last, WORLD_CONTENT.highland)).toBe(true);
    expect(inRect(standPoint(WORLD_CONTENT.waystones.sedlo), WORLD_CONTENT.highland)).toBe(true);
    for (const stone of Object.values(WORLD_CONTENT.waystones)) {
      const stand = standPoint(stone);
      expect(distance(stand, stone)).toBeLessThan(WORLD_CONTENT.useRadiusM);
      expect(distance(stand, stone)).toBeGreaterThan(0.6 + 0.5);
    }
  });

  it('never asks for a hop longer than the server allows (80 m)', () => {
    let from: Point = WORLD_CONTENT.spawn;
    for (const route of [
      WORLD_ROUTES.toNavrsi,
      WORLD_ROUTES.toRakosna,
      WORLD_ROUTES.toRakosnaSouth,
      WORLD_ROUTES.toSedlo,
    ]) {
      const hops = densifyRoute(from, route, WORLD_LIMITS.hopM);
      let prev: Point = from;
      for (const hop of hops) {
        expect(distance(prev, hop)).toBeLessThanOrEqual(WORLD_LIMITS.hopM + 0.01);
        prev = hop;
      }
      from = route[route.length - 1] ?? from;
    }
    expect(WORLD_LIMITS.hopM).toBeLessThan(80);
  });

  it('generates a letters-only warden on the .test domain', () => {
    const player = freshWorldPlayer(() => 2);
    expect(player.characterName).toBe('Poutcccccccc');
    expect(player.characterName).toMatch(/^[A-Za-z]{3,16}$/);
    expect(player.email).toMatch(/^e2e-world-[0-9a-f]{12}@ronnage\.test$/);
    expect(player.classId).toBe('class.warden');
  });
});

describe('world helpers', () => {
  it('densifies long segments and keeps short ones', () => {
    const hops = densifyRoute(
      { x: 0, z: 0 },
      [
        { x: 150, z: 0 },
        { x: 160, z: 0 },
      ],
      60,
    );
    expect(hops).toEqual([
      { x: 50, z: 0 },
      { x: 100, z: 0 },
      { x: 150, z: 0 },
      { x: 160, z: 0 },
    ]);
  });

  it('nudges around a point, nearest ring first', () => {
    const around = nudges({ x: 10, z: 10 }, [2, 4]);
    expect(around).toHaveLength(16);
    expect(around[0]).toEqual({ x: 12, z: 10 });
    expect(distance(around[15] ?? { x: 0, z: 0 }, { x: 10, z: 10 })).toBeCloseTo(4, 1);
  });

  it('checks discoveries exactly (each once, sorted, nothing else)', () => {
    expect(discoveriesProblem({ waystones: ['lipovec'], landmarks: [] }, ['lipovec'])).toBeNull();
    expect(
      discoveriesProblem(
        { waystones: ['lipovec', 'navrsi', 'rakosna', 'sedlo'], landmarks: ['stone_table'] },
        ['sedlo', 'rakosna', 'navrsi', 'lipovec'],
      ),
    ).toBeNull();
    expect(discoveriesProblem(undefined, ['lipovec'])).toMatch(/no discoveries/);
    expect(
      discoveriesProblem({ waystones: ['lipovec', 'lipovec'], landmarks: [] }, ['lipovec']),
    ).toMatch(/duplicate/);
    expect(
      discoveriesProblem({ waystones: ['navrsi', 'lipovec'], landmarks: [] }, [
        'lipovec',
        'navrsi',
      ]),
    ).toMatch(/not sorted/);
    expect(
      discoveriesProblem({ waystones: ['lipovec'], landmarks: [] }, ['lipovec', 'navrsi']),
    ).toMatch(/expected/);
  });

  it('checks a channel start and an arrival', () => {
    expect(
      channelProblem(
        { to: 'rakosna', castMs: 4000, remainingMs: 3950, cooldownMs: 0 },
        'rakosna',
        4,
      ),
    ).toBeNull();
    expect(
      channelProblem({ to: 'sedlo', castMs: 4000, remainingMs: 3950, cooldownMs: 0 }, 'rakosna', 4),
    ).toMatch(/expected rakosna/);
    expect(
      channelProblem(
        { to: 'rakosna', castMs: 2000, remainingMs: 100, cooldownMs: 0 },
        'rakosna',
        4,
      ),
    ).toMatch(/castMs/);
    expect(channelProblem(undefined, 'rakosna', 4)).toMatch(/no travel_state/);
    const stone = { x: 400, z: 416 };
    expect(arrivalProblem({ x: 403, z: 416 }, stone, 4, 0.6)).toBeNull();
    expect(arrivalProblem({ x: 405, z: 416 }, stone, 4, 0.6)).toMatch(/5\.00 m/);
    expect(arrivalProblem(undefined, stone, 4, 0.6)).toMatch(/missing/);
  });
});

describe('wilds scenario constants (M4.18)', () => {
  it('match the balance, the quest and its ground', () => {
    const balance = read('content/balance.yaml');
    const share = Number(/ember: \{ hp_pct_per_s: ([0-9.]+)/.exec(balance)?.[1]);
    const interval = Number(/^hazards:\n\s+interval_ms: (\d+)/m.exec(balance)?.[1]);
    expect(interval).toBe(WILDS_CONTENT.intervalMs);
    expect((share * interval) / 1000).toBeCloseTo(WILDS_CONTENT.burnShare);
    const { hunt } = WILDS_CONTENT;
    expect(zoneYaml).toContain(`rare: { mob: ${hunt.mob}, chance: 0.06, after: ${hunt.after} }`);
    expect(zoneYaml).toContain(`{ npc: ${hunt.giver.id}, x: ${hunt.giver.x}, z: ${hunt.giver.z},`);
    const quest = read('content/quests/side_1.yaml').split(`- id: ${hunt.quest}\n`)[1];
    expect(quest).toMatch(new RegExp(`^\\s+category: side\\n[^-]*min_level: ${hunt.level}\\n`));
  });
});
