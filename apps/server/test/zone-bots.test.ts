/**
 * M4.19 (docs/milestones/M4.19.md §4): the zone's side of the bots without a room: places of a load step,
 * who is put back, who has to go and what watching staff hears.
 */
import type { GmBotsMessage } from '@ronnage/protocol';
import type { BotsPlan } from '@ronnage/protocol/bots-service';
import type { EntityId } from '@ronnage/sim';
import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMetrics } from '../src/metrics';
import type { AccountRole } from '../src/moderation/types';
import { sunflowerPoint, ZoneBots } from '../src/rooms/zone-bots';
import type { SocialMember } from '../src/rooms/zone-social';
import { combatContent, COMBAT_ZONE, compiledTestMap } from './fixtures';
import { FakeBotsDirector, TEST_BOTS } from './support-bots';

const ADMIN_AT = { x: 150, z: 150 };
const WILD = [
  { x: 0, z: 0, width: 40, depth: 40 },
  { x: 200, z: 100, width: 60, depth: 30 },
];

/** One in either region, one outside of both. */
const STONES = [
  { id: 'low', name_key: 'waystone.low', x: 20, z: 20 },
  { id: 'high', name_key: 'waystone.high', x: 230, z: 115 },
  { id: 'road', name_key: 'waystone.road', x: 100, z: 200 },
];

/** R2.4: ground behind walls 4 m thick, inside the second region; only the portals lead there and back. */
const APART = { x0: 220, x1: 250, z0: 104, z1: 126 };
const isApart = ({ x, z }: { x: number; z: number }) =>
  x >= APART.x0 && x < APART.x1 && z >= APART.z0 && z < APART.z1;
const APART_MAP = compiledTestMap('map.test_apart', 300, 300, [
  { x0: APART.x0 - 4, x1: APART.x1 + 4, z0: APART.z0 - 4, z1: APART.z0 },
  { x0: APART.x0 - 4, x1: APART.x1 + 4, z0: APART.z1, z1: APART.z1 + 4 },
  { x0: APART.x0 - 4, x1: APART.x0, z0: APART.z0, z1: APART.z1 },
  { x0: APART.x1, x1: APART.x1 + 4, z0: APART.z0, z1: APART.z1 },
]);
/** H1: a landmark with a floor of its own around the first stone. */
const CASTLE = {
  ...{ id: 'castle', name_key: 'area.castle', kind: 'landmark' as const },
  rect: { x: 10, z: 10, width: 20, depth: 20 },
};
const CASTLE_MAP = {
  ...compiledTestMap('map.test_castle', 300, 300, []),
  floors: [{ x: 12, z: 12, width: 4, depth: 4, y: 5 }],
};
const FOOT = { x: 180, z: 115 };
const PORTALS = [
  { id: 'up', at: { x: 184, z: 115 }, arrive: { x: 235, z: 115 } },
  { id: 'down', at: { x: 240, z: 115 }, arrive: FOOT },
].map((portal) => ({
  ...portal,
  name_key: `portal.${portal.id}.name`,
  use_radius_m: 3,
  channel_s: 3,
}));

let director: FakeBotsDirector;
let bots: ZoneBots;
let positions: Map<EntityId, { x: number; z: number }>;
let placed: Array<{ entity: EntityId; x: number; z: number }>;
let dismissed: string[];
let members: SocialMember[];
let nowMs: number;
let level: number;
let sent: Array<[string, string, unknown]>;

function member(name: string, entity: EntityId, role: AccountRole = 'admin'): SocialMember {
  return {
    record: { id: `char-${name}`, name },
    entity,
    social: { role },
    client: { send: (type: string, message: unknown) => sent.push([name, type, message]) },
  } as unknown as SocialMember;
}

beforeEach(() => {
  director = new FakeBotsDirector();
  positions = new Map([[1, ADMIN_AT]]);
  placed = [];
  dismissed = [];
  sent = [];
  nowMs = 1_000_000;
  level = 1;
  members = [member('Admin', 1)];
  create();
});

/** `apart` = with the walled ground that only the portal leads to, `castle` = the stone `low` stands in one. */
function create(apart = false, castle = false): void {
  const content = combatContent();
  const zone = {
    ...COMBAT_ZONE,
    areas: [
      ...(castle ? [CASTLE] : []),
      ...WILD.map((rect, i) => ({
        id: `wild_${i}`,
        name_key: `area.wild_${i}`,
        kind: 'wild' as const,
        level_range: { min: 1 + 5 * i, max: 4 + 5 * i },
        rect,
      })),
    ],
    waystones: STONES,
    ...(apart ? { map: APART_MAP.id, portals: PORTALS } : {}),
    ...(castle ? { map: CASTLE_MAP.id } : {}),
  } as typeof COMBAT_ZONE;
  bots = new ZoneBots(
    {
      zoneId: COMBAT_ZONE.id,
      content: {
        ...content,
        maps: { [APART_MAP.id]: APART_MAP, [CASTLE_MAP.id]: CASTLE_MAP },
        zones: { [COMBAT_ZONE.id]: zone },
        bots: TEST_BOTS,
      },
      director,
      metrics: createMetrics(),
      log: pino({ level: 'silent' }),
      now: () => nowMs,
    },
    {
      members: () => members,
      isLive: (who) => members.includes(who),
      players: () => members.length,
      positionOf: (entity) => positions.get(entity),
      levelOf: () => level,
      // Like `gm.teleport` when the place is free.
      place: (entity, x, z) => {
        placed.push({ entity, x, z });
        positions.set(entity, { x, z });
      },
      dismiss: (characterId) => dismissed.push(characterId),
      isClosed: () => false,
    },
  );
}

/** Bot of the next slot walks in at (10, 10) or where it was stored. */
function enter(at = { x: 10, z: 10 }): EntityId {
  const entity = 100 + director.roster.length;
  const id = `bot-${director.roster.length}`;
  director.roster.push(id);
  positions.set(entity, at);
  bots.entered(entity, id);
  return entity;
}
const tick = (seconds = 1) => {
  for (let i = 0; i < seconds; i++) {
    nowMs += 1000;
    bots.stepped(5, nowMs);
  }
};
const load = (place: 'gathered' | 'spread', count: number): BotsPlan => ({
  mode: 'load',
  count,
  place,
  anchor: null,
});
const fromAdmin = ({ x, z }: { x: number; z: number }) =>
  Math.hypot(x - ADMIN_AT.x, z - ADMIN_AT.z);

it('sunflowerPoint fills the disc evenly and moves inwards with every try', () => {
  const points = Array.from({ length: 50 }, (_, i) => sunflowerPoint(ADMIN_AT, 22, i, 50));
  expect(Math.max(...points.map(fromAdmin))).toBeLessThanOrEqual(22);
  let nearest = Infinity;
  points.forEach((a, i) => {
    for (const b of points.slice(i + 1)) {
      nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.z - b.z));
    }
  });
  expect(nearest).toBeGreaterThan(2);
  const tries = [0, 1, 2].map((attempt) =>
    fromAdmin(sunflowerPoint(ADMIN_AT, 22, 49, 50, attempt)),
  );
  expect(tries).toEqual([...tries].sort((a, b) => b - a));
});

describe('places of a load test', () => {
  beforeEach(() => {
    director.chosen = { characterId: 'char-Admin', name: 'Admin' };
  });

  it('gathers around the chosen character: who is here, who comes later, who ran away', () => {
    director.want(load('gathered', 3));
    const [first, second] = [enter(), enter()];
    expect(placed.map((entry) => entry.entity)).toEqual([first, second]);
    for (const entry of placed) expect(fromAdmin(entry)).toBeLessThanOrEqual(22);
    tick(3);
    // The next step with more bots around the same place moves nobody.
    director.want(load('gathered', 4));
    expect(placed).toHaveLength(2);
    // Died and woke up in the town.
    positions.set(first, { x: 10, z: 10 });
    tick();
    expect(placed.at(-1)?.entity).toBe(first);
    expect(placed).toHaveLength(3);
    // The admin travels: they follow.
    positions.set(1, { x: 250, z: 250 });
    tick();
    expect(placed).toHaveLength(5);
  });

  it('tries other points when a place is blocked, then only now and then', () => {
    director.want(load('gathered', 1));
    const entity = enter();
    const blocked = { x: 10, z: 10 };
    const points: string[] = [];
    for (let second = 0; second < 25; second++) {
      positions.set(entity, blocked);
      tick();
    }
    for (const { x, z } of placed) points.push(`${x.toFixed(2)}:${z.toFixed(2)}`);
    expect(placed).toHaveLength(7);
    expect(new Set(points).size).toBe(7);
  });

  it('spreads over all regions and does not move them again', () => {
    director.want(load('spread', 4));
    for (let i = 0; i < 4; i++) enter();
    placed.forEach(({ x, z }, i) => {
      const area = WILD[i % 2]!;
      expect(x).toBeGreaterThanOrEqual(area.x);
      expect(x).toBeLessThanOrEqual(area.x + area.width);
      expect(z).toBeGreaterThanOrEqual(area.z);
      expect(z).toBeLessThanOrEqual(area.z + area.depth);
    });
    tick(5);
    director.want(load('spread', 2));
    expect(placed).toHaveLength(4);
    director.want(load('gathered', 2));
    expect(placed).toHaveLength(6);
  });

  it('waits while the character is away, and places nobody in the life', () => {
    members = [];
    director.want(load('gathered', 1));
    enter();
    tick(2);
    director.want({ mode: 'life', count: 1, regions: [] });
    tick(2);
    expect(placed).toEqual([]);
  });

  it('tells the director once per second who is here', () => {
    director.want(load('gathered', 1));
    enter();
    tick(3);
    expect(director.views).toHaveLength(3);
    expect(director.views[0]).toEqual({ online: 1, players: 1, anchor: ADMIN_AT, closed: false });
    expect(director.steps).toBe(3);
  });
});

describe('the life after a load test', () => {
  /** Where the spread step left it: a region from level 6. */
  const FAR = { x: 250, z: 120 };
  const life = (regions: string[] = []): BotsPlan => ({ mode: 'life', count: 9, regions });
  const nearest = (at: { x: number; z: number }) =>
    STONES.map((stone) => ({ id: stone.id, m: Math.hypot(stone.x - at.x, stone.z - at.z) })).sort(
      (a, b) => a.m - b.m,
    )[0]!;

  it('begins beside a stone of a region the bot may walk in, spread and never on the stone', () => {
    director.want(life());
    for (let i = 0; i < 9; i++) enter(FAR);
    expect(placed).toHaveLength(9);
    const homes = placed.map(nearest);
    expect(new Set(homes.map(({ id }) => id))).toEqual(new Set(['low', 'road']));
    for (const { m } of homes) {
      expect(m).toBeGreaterThanOrEqual(5.9);
      expect(m).toBeLessThan(15);
    }
    placed.forEach((a, i) => {
      for (const b of placed.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2);
    });
  });

  it('never begins in a castle: that one belongs to the players (H1)', () => {
    create(false, true);
    director.want(life());
    for (let i = 0; i < 9; i++) enter(FAR);
    expect(new Set(placed.map((at) => nearest(at).id))).toEqual(new Set(['road']));
  });

  it('prefers the regions the admin chose', () => {
    director.want(life(['wild_0']));
    enter(FAR);
    enter(FAR);
    expect(placed.map((at) => nearest(at).id)).toEqual(['low', 'low']);
  });

  it('leaves alone who may be there, and everybody during a test', () => {
    director.want(life());
    enter();
    level = 5;
    enter(FAR);
    expect(placed).toEqual([]);
    level = 1;
    director.want({ mode: 'load', count: 9, place: 'none', anchor: null });
    enter(FAR);
    expect(placed).toEqual([]);
  });
});

describe('ground only a portal leads to (R2.4)', () => {
  const FAR_UP = { x: 235, z: 112 };
  beforeEach(() => {
    create(true);
    director.chosen = { characterId: 'char-Admin', name: 'Admin' };
  });

  it('gets no bot from a load test, whether it spreads them or gathers them beside it', () => {
    director.want(load('spread', 50));
    for (let i = 0; i < 50; i++) enter();
    expect(placed.length).toBeGreaterThan(45);
    expect(placed.filter(isApart)).toEqual([]);
    placed = [];
    positions.set(1, FOOT);
    director.want(load('gathered', 50));
    positions.set(1, { x: 212, z: 115 });
    tick(3);
    expect(placed.length).toBeGreaterThan(45);
    expect(placed.filter(isApart)).toEqual([]);
  });

  it('is no place to gather: with the character up there they wait where the way down ends', () => {
    positions.set(1, FAR_UP);
    director.want(load('gathered', 3));
    enter();
    tick();
    expect(director.views.at(-1)?.anchor).toEqual(FOOT);
    const [bot] = placed;
    expect(Math.hypot(bot!.x - FOOT.x, bot!.z - FOOT.z)).toBeLessThanOrEqual(22);
  });

  it('lets no bot stay, whoever brought it there', () => {
    level = 20;
    director.want({ mode: 'life', count: 9, regions: [] });
    const stored = enter(FAR_UP);
    expect(placed).toEqual([{ entity: stored, ...FOOT }]);
    positions.set(stored, FAR_UP);
    tick(2);
    expect(placed).toHaveLength(2);
    expect(positions.get(stored)).toEqual(FOOT);
  });
});

describe('bots nobody wants', () => {
  it('go in the moment the plan changes, unless they may leave slowly', () => {
    director.want({ mode: 'life', count: 3, regions: [] });
    for (let i = 0; i < 3; i++) enter();
    director.grace.add('bot-2');
    director.want({ mode: 'life', count: 1, regions: [] });
    expect(dismissed).toEqual(['bot-1']);
    director.grace.clear();
    dismissed = [];
    bots.left(101);
    tick();
    expect(dismissed).toEqual(['bot-2']);
  });
});

describe('gm_bots', () => {
  const statuses = (name: string) =>
    sent
      .filter(([who, type]) => who === name && type === 'gm_bots')
      .map(([, , m]) => m as GmBotsMessage);

  it('goes to who watches every two seconds and at once after a change', async () => {
    const [admin] = members;
    const gm = member('Gm', 2, 'gm');
    members.push(gm);
    await bots.execute(admin!, { cmd: 'bots_watch', on: true }, 'gm:Admin');
    expect(statuses('Admin')).toHaveLength(1);
    expect(statuses('Admin')[0]).toMatchObject({
      enabled: true,
      online: 0,
      regions: [
        { id: 'wild_0', minLevel: 1, maxLevel: 4 },
        { id: 'wild_1', minLevel: 6, maxLevel: 9 },
      ],
    });
    tick(4);
    expect(statuses('Admin')).toHaveLength(3);
    director.want({ mode: 'life', count: 3, regions: [] });
    expect(statuses('Admin').at(-1)?.wanted).toBe(3);
    expect(statuses('Gm')).toEqual([]);

    await bots.execute(gm, { cmd: 'bots_watch', on: true }, 'gm:Gm');
    gm.social.role = 'player';
    const before = statuses('Gm').length;
    tick(4);
    expect(statuses('Gm')).toHaveLength(before);
    await bots.execute(admin!, { cmd: 'bots_watch', on: false }, 'gm:Admin');
    const count = statuses('Admin').length;
    tick(4);
    expect(statuses('Admin')).toHaveLength(count);
  });

  it('says how long the bots of the life still come or go', async () => {
    const [admin] = members;
    await bots.execute(admin!, { cmd: 'bots_watch', on: true }, 'gm:Admin');
    const moving = () => statuses('Admin').at(-1)?.moving;
    expect(moving()).toBeNull();
    director.want({ mode: 'life', count: 4, regions: [] });
    expect(moving()).toEqual({ to: 'in', etaMs: 40_000 }); // One per 10 s on average.
    for (let i = 0; i < 4; i++) enter();
    tick(2);
    expect(moving()).toBeNull();
    for (let i = 0; i < 4; i++) director.grace.add(`bot-${i}`);
    director.want({ mode: 'life', count: 1, regions: [] });
    expect(moving()).toEqual({ to: 'out', etaMs: 30_000 });
  });

  it('passes the commands on with who gave them', async () => {
    const [admin] = members;
    const life = {
      cmd: 'bots_life' as const,
      on: true,
      count: 5,
      hours: null,
      regions: ['wild_0'],
      minutes: 60,
    };
    expect(bots.precheck(admin!, { ...life, regions: ['wild_0', 'nowhere'] })).toEqual({
      ok: false,
      reason: 'bots_unknown_region',
      params: { name: 'nowhere' },
    });
    expect(bots.precheck(admin!, life)).toEqual({ ok: true });
    expect(await bots.execute(admin!, life, 'gm:Admin')).toEqual({
      ok: true,
      params: { count: 5 },
    });
    expect(director.calls.at(-1)).toEqual([
      'setLife',
      { on: true, count: 5, hours: null, regions: ['wild_0'], endsAt: new Date(nowMs + 3_600_000) },
      'gm:Admin',
    ]);
    const start = { cmd: 'bots_load_start', count: 50, minutes: 15 } as const;
    expect(bots.precheck(admin!, start)).toEqual({ ok: true });
    expect(await bots.execute(admin!, start, 'gm:Admin')).toEqual({
      ok: true,
      params: { count: 50, minutes: 15 },
    });
    expect(director.calls.at(-1)).toEqual([
      'startLoad',
      { count: 50, minutes: 15 },
      { characterId: 'char-Admin', name: 'Admin' },
      'gm:Admin',
    ]);
    positions.delete(1);
    expect(bots.precheck(admin!, start)).toEqual({ ok: false, reason: 'bots_no_anchor' });
    await bots.execute(admin!, { cmd: 'bots_stop', what: 'all' }, 'gm:Admin');
    expect(director.calls.at(-1)).toEqual(['halt', 'all', 'gm:Admin']);
  });
});
