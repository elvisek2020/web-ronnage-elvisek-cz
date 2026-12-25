/**
 * Test only (M4.20, step R2): the server of the client trace. `sdkDouble` stands in for `@colyseus/sdk`: a room with
 * `emit(type, payload)`, a state the scene fills (players, creatures, drops appear, change and go like in
 * `net/zone-state.test.ts`), drops of the connection and refused joins. Below it the small world the scenes play
 * in: its own numbers and ids, so a change of the game's content never changes a trace.
 */
import {
  GROUND_TYPES,
  encodeGroundRuns,
  type ItemCatalog,
  type ItemCatalogEntry,
  type NpcGuide,
  type NpcGuideEntry,
  type QuestCatalog,
  type SkillCatalog,
  type WorldGuide,
  type ZoneScene,
} from '@ronnage/content-schema';
import {
  PROTOCOL_VERSION,
  type CharacterSummary,
  type HallOfFameResponse,
  type InventoryItemView,
  type InventoryMessage,
  type LootStateView,
  type MetaResponse,
  type MobStateView,
  type PlayerStateView,
  type QuestEntry,
  type QuestLogMessage,
  type ServerMessages,
  type SessionResponse,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import type { RoomLike } from '../net/connection';
import type { ZoneStateCallbacks } from '../net/zone-state';
import { chestPlace } from '../render/npc-kits';
import { TEST_SKILL_CATALOG } from '../skills/catalog';

// --- state ----------------------------------------------------------------------------------------------

interface Views {
  players: PlayerStateView;
  mobs: MobStateView;
  loot: LootStateView;
}
type Kind = keyof Views;
type AnyView = Views[Kind];
type Entry = (view: AnyView, key: string) => void;

/** `state` of a room as the SDK tells it: who comes, changes and goes. */
export class FakeZoneState {
  private readonly views = {
    players: new Map<number, AnyView>(),
    mobs: new Map<number, AnyView>(),
    loot: new Map<number, AnyView>(),
  };
  private readonly added: { kind: Kind; run: Entry }[] = [];
  private readonly removed: { kind: Kind; run: Entry }[] = [];
  private readonly changed: { view: AnyView; run: () => void }[] = [];
  private readonly counts: { property: string; run: (value: number) => void }[] = [];

  add<K extends Kind>(kind: K, view: Views[K]): void {
    this.views[kind].set(view.id, view);
    for (const { run } of this.added.filter((entry) => entry.kind === kind))
      run(view, `${view.id}`);
  }

  change<K extends Kind>(kind: K, id: number, over: Partial<Views[K]>): void {
    const view = this.views[kind].get(id);
    if (!view) throw new Error(`no ${kind} ${id}`);
    Object.assign(view, over);
    for (const { run } of this.changed.filter((entry) => entry.view === view)) run();
  }

  remove(kind: Kind, id: number): void {
    const view = this.views[kind].get(id);
    if (!view) throw new Error(`no ${kind} ${id}`);
    this.views[kind].delete(id);
    for (const { run } of this.removed.filter((entry) => entry.kind === kind)) run(view, `${id}`);
  }

  count(players: number, characters: number): void {
    for (const { property, run } of this.counts)
      run(property === 'playerCount' ? players : characters);
  }

  /** `Callbacks.get(room)`; who is there already is told at once, like the SDK does. */
  callbacks(): ZoneStateCallbacks {
    const on = <T>(list: T[], entry: T) => {
      list.push(entry);
      return () => void list.splice(list.indexOf(entry), 1);
    };
    // Boundary cast: the interface has one overload per collection.
    return {
      onAdd: (kind: Kind, run: Entry) => {
        const off = on(this.added, { kind, run });
        for (const view of [...this.views[kind].values()]) run(view, `${view.id}`);
        return off;
      },
      onRemove: (kind: Kind, run: Entry) => on(this.removed, { kind, run }),
      onChange: (view: AnyView, run: () => void) => on(this.changed, { view, run }),
      listen: (property: string, run: (value: number) => void) =>
        on(this.counts, { property, run }),
    } as unknown as ZoneStateCallbacks;
  }
}

// --- room -----------------------------------------------------------------------------------------------

export class FakeRoom implements RoomLike {
  readonly state = new FakeZoneState();
  private readonly handlers = new Map<string, ((payload: unknown) => void)[]>();
  private readonly ends = { drop: [], leave: [] } as Record<
    'drop' | 'leave',
    ((code: number) => void)[]
  >;
  private readonly reconnected: (() => void)[] = [];

  constructor(
    readonly name: string,
    private readonly log: (line: string) => void,
  ) {}

  onMessage<T>(type: string, callback: (payload: T) => void): () => void {
    const run = callback as (payload: unknown) => void;
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), run]);
    return () => {
      const rest = (this.handlers.get(type) ?? []).filter((other) => other !== run);
      this.handlers.set(type, rest);
    };
  }
  /** Somebody listens to messages of this type. */
  heard(type: string): boolean {
    return (this.handlers.get(type)?.length ?? 0) > 0;
  }
  onDrop(callback: (code: number) => void): void {
    this.ends.drop.push(callback);
  }
  onLeave(callback: (code: number) => void): void {
    this.ends.leave.push(callback);
  }
  onReconnect(callback: () => void): void {
    this.reconnected.push(callback);
  }
  send(type: string, payload?: unknown): void {
    // Metres to three places: what a click on the picture gives has a long tail.
    const short = (_key: string, value: unknown) =>
      typeof value === 'number' ? Math.round(value * 1000) / 1000 : value;
    this.log(`send ${type} ${JSON.stringify(payload, short)}`);
  }
  /** The round trip is always the same; only the monitor of performance asks. */
  ping(answer: (ms: number) => void): void {
    answer(40);
  }
  leave(consented?: boolean): Promise<number> {
    this.log(`${this.name} leave consented=${String(consented)}`);
    return Promise.resolve(1000);
  }

  // --- what the scene does ---

  /** A message of the server; nobody listening is an error of the scene (or of the client). */
  emit<K extends keyof ServerMessages>(type: K, payload: ServerMessages[K]): void {
    const handlers = this.handlers.get(type) ?? [];
    if (handlers.length === 0) this.log(`nobody listens to ${type}`);
    for (const run of [...handlers]) run(payload);
  }
  /** The socket is gone, the SDK tries to come back. */
  drop(code = 1006): void {
    for (const run of this.ends.drop) run(code);
  }
  reconnect(): void {
    for (const run of this.reconnected) run();
  }
  /** The connection is over. */
  close(code = 1000): void {
    for (const run of this.ends.leave) run(code);
  }
}

/** The zone server behind the SDK: one room per join, or a refusal. */
export class FakeServer {
  readonly rooms: FakeRoom[] = [];
  /** Answers of the next joins: error codes; empty = a room. */
  readonly refusals: number[] = [];
  /** The next join is answered only when the scene says so. */
  slow = false;
  private late: (() => void) | null = null;
  answer(): void {
    this.late?.();
    this.late = null;
  }

  constructor(private readonly log: (line: string) => void) {}

  get room(): FakeRoom {
    const room = this.rooms.at(-1);
    if (!room) throw new Error('nobody joined');
    return room;
  }

  join(name: string, options: Readonly<Record<string, unknown>>): Promise<FakeRoom> {
    this.log(`join ${name} ${JSON.stringify(options)}`);
    const code = this.refusals.shift();
    if (code !== undefined) {
      return Promise.reject(Object.assign(new Error(`refused ${code}`), { code }));
    }
    const room = new FakeRoom(`room${this.rooms.length + 1}`, this.log);
    this.rooms.push(room);
    if (!this.slow) return Promise.resolve(room);
    this.slow = false;
    return new Promise((resolve) => (this.late = () => resolve(room)));
  }
}

/** Module `@colyseus/sdk` as far as the client uses it; `server` is asked at every call. */
export function sdkDouble(server: () => FakeServer) {
  return {
    Client: class {
      joinOrCreate(name: string, options: Record<string, unknown>): Promise<FakeRoom> {
        return server().join(name, options);
      }
    },
    Callbacks: { get: (room: FakeRoom) => room.state.callbacks() },
  };
}

// --- the small world -------------------------------------------------------------------------------------

export const ZONE = 'zone.trace';
const CHARACTER_ID = '00000000-0000-4000-8000-0000000000c1';
const ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a1';
export const SELF = 7;
/** Uuid of a thing in the bag. */
const thing = (index: number): string =>
  `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

const person = (id: string, x: number, z: number, sells = false): NpcGuideEntry => ({
  id,
  nameKey: `${id}.name`,
  role: sells ? 'trader' : 'keeper',
  roleKey: `${id}.role`,
  x,
  z,
  heading: 0,
  look: {
    outfit: 'plain',
    color: '#808080',
    legs: null,
    wear: [],
    appearance: {},
    weapon: null,
    offhand: null,
  },
  idle: 'stand',
  kit: 'none',
  sells,
  // M6.5: whoever sells keeps the chests, too; the chest stands beside him (`CHEST`).
  ...(sells && { chest: true as const }),
});

/** Order = pick id: `-1000 - index`. */
export const PEOPLE = [person('npc.reeve', 20, 20), person('npc.smith', 60, 20, true)] as const;
export const NPCS: NpcGuide = {
  rules: { talkRangeM: 2.5, approachMaxM: 40, leaveRangeM: 6, promptRangeM: 5 },
  shop: { maxBuyQty: 99, buybackSlots: 10, confirmPriceShare: 0.5 },
  zones: { [ZONE]: [...PEOPLE] },
};
/** The chest of the smith; pick id -100. */
export const CHEST = chestPlace(PEOPLE[1]);
/** Totems of the hall of fame; pick id `-300 - index`. */
export const TOTEMS = [
  { index: 0, x: 40, z: 20 },
  { index: 1, x: 150, z: 150 },
  // Beside the smith, and beside a herb: somebody else may want the same key.
  { index: 2, x: 63, z: 23 },
  { index: 3, x: 102, z: 24 },
] as const;

export const GUIDE: WorldGuide = {
  conBands: { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 },
  travel: { waystoneUseRadiusM: 5 },
  hazards: { ember: { hpPctPerS: 0.04 } },
  zones: {
    [ZONE]: {
      areas: [
        {
          id: 'town',
          nameKey: 'area.trace.town',
          kind: 'town',
          levelRange: null,
          rect: { x: 0, z: 0, width: 80, depth: 80 },
        },
        {
          id: 'arch',
          nameKey: 'area.trace.arch',
          kind: 'landmark',
          levelRange: null,
          rect: { x: 170, z: 170, width: 20, depth: 20 },
          discover: { xp: 30 },
          vista: { yawDeg: 30, tiltDeg: 10, distanceM: 30 },
        },
        {
          id: 'wood',
          nameKey: 'area.trace.wood',
          kind: 'wild',
          levelRange: { min: 2, max: 4 },
          rect: { x: 0, z: 0, width: 200, depth: 200 },
        },
      ],
      town: { x: 40, z: 40 },
      waystones: [
        { id: 'near', nameKey: 'waystone.near', x: 36, z: 26, knownByDefault: true },
        { id: 'far', nameKey: 'waystone.far', x: 180, z: 60, knownByDefault: false },
      ],
      respawnPoints: [{ id: 'town', area: 'town', x: 37, z: 27, waystone: 'near' }],
    },
  },
};

const REWARD = { xp: 100, sp: 5, currency: 10 };
const DAY = '2026-12-23';
/** Small quests for the tracker, offered to nobody: more of them than it holds. */
export const ERRANDS = [1, 2, 3, 4, 5, 6, 7].map((n) => `quest.errand${n}` as const);
/** A story in two steps and a hunt for a rare creature. */
export const QUESTS: QuestCatalog = {
  rules: {
    max_active: 20,
    credit_min_share: 0.1,
    credit_radius_m: 60,
    use_radius_m: 3,
    use_s: 2,
    trivial_levels: 5,
    soon_levels: 2,
    turn_in_wait_s: 3,
    daily: { timezone: 'Europe/Prague', reset_at: '04:00', max_per_day: 2 },
  },
  chapters: [{ id: 'one', order: 1 }],
  quests: [
    {
      id: 'quest.herbs',
      category: 'main',
      chapter: 'one',
      min_level: 1,
      giver: 'npc.reeve',
      turn_in: 'npc.reeve',
      stages: [{ objectives: [{ id: 'a', kind: 'use', object: 'herb', count: 2 }] }],
      rewards: { ...REWARD, items: [{ item: 'item.draught', qty: 2 }] },
    },
    {
      id: 'quest.wolves',
      category: 'main',
      chapter: 'one',
      min_level: 1,
      giver: 'npc.reeve',
      requires: { quests: ['quest.herbs'] },
      stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.wolf'], count: 3 }] }],
      rewards: REWARD,
    },
    {
      id: 'quest.stag',
      category: 'side',
      min_level: 1,
      giver: 'npc.smith',
      stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.stag'], count: 1 }] }],
      rewards: REWARD,
    },
    // Offered to nobody; one scene has it in the log: an object beside a person.
    {
      id: 'quest.well',
      category: 'side',
      min_level: 1,
      giver: 'npc.smith',
      requires: { quests: ['quest.stag'] },
      stages: [{ objectives: [{ id: 'a', kind: 'use', object: 'well', count: 1 }] }],
      rewards: REWARD,
    },
    // Neither: the merchant must not take what it needs.
    {
      id: 'quest.pelts',
      category: 'side',
      min_level: 1,
      giver: 'npc.smith',
      requires: { quests: ['quest.stag'] },
      stages: [{ objectives: [{ id: 'a', kind: 'deliver', item: 'item.pelt', count: 3 }] }],
      rewards: REWARD,
    },
    ...ERRANDS.map((id): QuestCatalog['quests'][number] => ({
      id,
      category: 'side',
      min_level: 1,
      giver: 'npc.smith',
      requires: { quests: ['quest.stag'] },
      stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.wolf'], count: 2 }] }],
      rewards: REWARD,
    })),
  ],
  boards: [],
  objects: [
    {
      id: 'herb',
      model: 'rune_shard',
      points: [
        { x: 100, z: 20 },
        { x: 120, z: 20 },
      ],
    },
    { id: 'well', model: 'rune_shard', points: [{ x: 57, z: 22 }] },
  ],
  hints: {
    'quest.herbs': {
      a: [100, 120].map((x) => ({ shape: 'point' as const, zone: ZONE, x, z: 20 })),
    },
    'quest.wolves': { a: [{ shape: 'circle', zone: ZONE, x: 130, z: 100, radius: 20 }] },
    'quest.well': { a: [{ shape: 'point', zone: ZONE, x: 57, z: 22 }] },
    'quest.stag': { a: [{ shape: 'circle', zone: ZONE, x: 150, z: 100, radius: 20 }] },
  },
  hunts: { 'quest.stag': { a: { mobId: 'mob.stag', after: 16 } } },
};
export const questEntry = (questId: string, over: Partial<QuestEntry> = {}): QuestEntry => ({
  questId,
  period: '',
  stage: 0,
  counts: {},
  ...over,
});
export const questLog = (over: Partial<QuestLogMessage> = {}): QuestLogMessage => ({
  available: true,
  day: DAY,
  resetInS: 3600,
  acceptedToday: 0,
  active: [],
  done: [],
  doneToday: [],
  ...over,
});

const item = (id: string, over: Partial<ItemCatalogEntry>): ItemCatalogEntry => ({
  id,
  nameKey: `${id}.name`,
  descriptionKey: null,
  type: 'material',
  slot: null,
  rarity: 'common',
  icon: 'junk',
  visual: null,
  classes: null,
  reqLevel: 1,
  stats: null,
  use: null,
  maxStack: 999,
  price: 10,
  sellPrice: 2,
  ...over,
});
const things = [
  item('item.draught', {
    type: 'consumable',
    draught: 'healing',
    use: { kind: 'restore_hp', amount: 60 },
    price: 40,
    sellPrice: 10,
  }),
  item('item.club', { type: 'weapon', slot: 'right_hand', stats: { patk: 8 }, maxStack: 1 }),
  item('item.axe', { type: 'weapon', slot: 'right_hand', stats: { patk: 9 }, maxStack: 1 }),
  item('item.halberd', { type: 'weapon', slot: 'right_hand', reqLevel: 6, maxStack: 1 }),
  item('item.pelt', { sellPrice: 6 }),
];
export const ITEMS: ItemCatalog = {
  ...TEST_ITEM_CATALOG,
  items: Object.fromEntries(things.map((entry) => [entry.id, entry])),
};

const CLASS = 'class.trace';
/** Two skills on an enemy (at hand, a cast from afar), one on oneself, one on a friend. */
export const SKILLS: SkillCatalog = {
  ...TEST_SKILL_CATALOG,
  classes: {
    [CLASS]: ['skill.heavy_blow', 'skill.spark_rune', 'skill.iron_skin', 'skill.ward_rune'],
  },
};

export const CHARACTER: CharacterSummary = {
  id: CHARACTER_ID,
  name: 'Trace',
  classId: CLASS,
  level: 5,
  zoneId: ZONE,
  appearance: {},
};
export const SESSION: SessionResponse = {
  accessToken: 'token',
  expiresInS: 36_000,
  account: { id: ACCOUNT_ID, email: 'trace@example.test', emailVerified: true },
};
export const META: MetaResponse = {
  serverVersion: 'server',
  protocolVersion: PROTOCOL_VERSION,
  classes: [
    {
      id: CLASS,
      nameKey: 'class.trace.name',
      descriptionKey: 'class.trace.desc',
      color: '#aa7744',
      appearanceDefaults: {},
    },
  ],
  character: { maxPerAccount: 3, nameMinLength: 3, nameMaxLength: 16, reservedNames: [] },
  emailVerification: { required: true, resendCooldownS: 60, linkTtlS: 86_400 },
  appearance: { slots: [] },
  passwordReset: { enabled: true, linkTtlS: 3600, resendCooldownS: 60 },
  maintenance: null,
};
const famous = {
  rank: 1,
  name: 'Trace',
  classId: CLASS,
  level: 5,
  xpPct: 20,
  quests: 3,
  discoveries: 2,
};
export const FAME: HallOfFameResponse = {
  ageS: 5,
  total: 1,
  boards: { level: [famous], quests: [famous], discoveries: [famous] },
  own: { level: famous, quests: famous, discoveries: famous },
};

export const WELCOME: WelcomeMessage = {
  protocolVersion: PROTOCOL_VERSION,
  serverVersion: 'server',
  tickRateHz: 10,
  zone: {
    id: ZONE,
    nameKey: 'zone.trace.name',
    width: 200,
    depth: 200,
    spawnX: 30,
    spawnZ: 40,
  },
  playerSpeedMps: 5,
  runFactor: 1.8,
};

export const player = (id: number, over: Partial<PlayerStateView> = {}): PlayerStateView => ({
  id,
  name: id === SELF ? CHARACTER.name : `Player${id}`,
  classId: CLASS,
  x: 30,
  z: 40,
  heading: 0,
  moving: false,
  level: 5,
  hpPct: 100,
  dead: false,
  sitting: false,
  appearance: '',
  weapon: '',
  offhand: '',
  casting: '',
  castMs: 0,
  targetId: 0,
  ...over,
});
export const mob = (id: number, over: Partial<MobStateView> = {}): MobStateView => ({
  id,
  templateId: 'mob.wolf',
  nameKey: 'mob.wolf.name',
  level: 4,
  model: 'wolf',
  color: '#777777',
  scale: 1,
  x: 32,
  z: 40,
  heading: 0,
  moving: false,
  hpPct: 100,
  dead: false,
  aggressive: true,
  targetId: 0,
  rare: false,
  casting: '',
  castMs: 0,
  eventMob: false,
  ...over,
});
export const drop = (id: number, over: Partial<LootStateView> = {}): LootStateView => ({
  id,
  itemId: 'item.pelt',
  nameKey: 'item.pelt.name',
  rarity: 'common',
  qty: 1,
  x: 31,
  z: 41,
  ownerId: SELF,
  isProtected: true,
  expiring: false,
  ...over,
});

export const bagItem = (
  slot: string,
  itemId: string,
  index: number,
  qty = 1,
): InventoryItemView => ({ slot, itemId, instanceId: thing(index), qty });
export const INVENTORY: InventoryMessage = {
  revision: 1,
  bagSlots: 40,
  currency: 500,
  items: [
    bagItem('bag:0', 'item.draught', 1, 3),
    bagItem('bag:1', 'item.pelt', 2, 5),
    bagItem('equip:right_hand', 'item.club', 3),
  ],
};

/** The map of the zone: one meadow. */
const palette = [...GROUND_TYPES];
export const SCENE: ZoneScene = {
  id: 'map.trace',
  source: 'trace.tmj',
  width_m: 200,
  depth_m: 200,
  ground: {
    cell_size_m: 4,
    cols: 50,
    rows: 50,
    palette,
    runs: encodeGroundRuns(new Array<number>(2500).fill(palette.indexOf('grass'))),
  },
  spawns: [{ kind: 'player_spawn', name: 'start', x: 30, z: 40 }],
  areas: [],
  props: [],
};
