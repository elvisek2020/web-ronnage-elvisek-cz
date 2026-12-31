/**
 * M4.20, step R2 (docs/milestones/M4.20.md): the client trace. The real client (`main.ts`: App, HUD, windows, keys,
 * connection) runs in Node against a page, a server, a world and a sound that only write down what happens
 * (`fake-browser.ts`, `fake-room.ts`, `recorder.ts`). Every scene is a list of actions of a player or the server; the
 * files in `__traces__` say what the client did after each. A step of the rebuild must not change a line.
 *
 * It proves the order of messages, intents and windows. It does not see layout, CSS, dragging, drawing (canvas and
 * WebGL) and the numbers of the combat HUD: those need the walk by hand.
 *
 * A changed file is reviewed line by line (`vitest -u` writes it, `CI=true` never does).
 */
import { readFileSync } from 'node:fs';
import { CASTLE, CASTLE_FLOORS, openCollisionGrid } from '@ronnage/shared';
import type {
  AccountView,
  CharacterSummary,
  CombatEventMessage,
  HotbarEntry,
  ServerMessages,
  SteerAckMessage,
} from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CREATURE_KINDS,
  CreatureSoundsSchema,
  type FxGround,
  type GearSet,
  type MobPerson,
  type NpcGuideWalk,
  type QuestCatalog,
  type SkillCatalog,
  type Tutorial,
  type VoiceCatalog,
  type ZoneScene,
} from '@ronnage/content-schema';
import type { GameAudio } from '../audio';
import { testBranchGuide, withDeeper } from '../answers/answers-fixture';
import { testBuckles } from '../buckles/buckles-fixture';
import {
  companionPerson,
  TEST_COMPANION,
  TEST_COMPANION_PERSON,
  TEST_COMPANIONS,
} from '../companions/companion-fixture';
import { chainState, TEST_FIRE, TEST_GUIDE } from '../events/chain-fixture';
import { shoalScene, TEST_TIDE_GUIDE, TEST_TIDE_ZONE } from '../tide/tide-fixture';
import {
  encounterState,
  TEST_ENCOUNTER,
  TEST_ENCOUNTERS,
  TEST_GUARDIAN,
  TEST_LAST_QUEST,
  TEST_PORTALS,
} from '../encounters/summit-fixture';
import { TEST_ARMOUR, TEST_STAG } from '../encounters/trials-fixture';
import type * as Features from '../features';
import { NPC_TALK } from '../features/npc/public';
import { WALKERS } from '../features/walkers/public';
import type { ClientFeature, WorldContext } from '../host/context';
import { on } from '../host/messages';
import { DROPS, PLAYER_ACTIONS, QUEST_GUIDE } from '../host/tokens';
import type { MessageParams } from '../i18n/translator';
import { ANEZKA, MIKI, TEST_PARTY_RULES, together } from '../party/party-fixture';
import type { RenderCatalog } from '../render/assets/catalog';
import type { CharacterPreviewOptions } from '../render/character-preview';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  SETTINGS_VERSION,
} from '../settings/settings-schema';
import type * as AtlasPaint from '../ui/atlas/atlas-paint';
import { withoutPlace } from '../ui/touch/phone/parts';
import {
  closePage,
  dispatch,
  openPage,
  settle,
  type Page,
  type TraceElement,
} from './fake-browser';
import {
  CHARACTER,
  CHEST,
  ERRANDS,
  FAME,
  FakeServer,
  GUIDE,
  INVENTORY,
  ITEMS,
  META,
  NPCS,
  PEOPLE,
  QUESTS,
  SCENE,
  SELF,
  SESSION,
  SKILLS,
  WELCOME,
  ZONE,
  bagItem,
  drop,
  mob,
  player,
  questEntry,
  questLog,
  sdkDouble,
  type FakeRoom,
} from './fake-room';
import {
  ApiDouble,
  HudReader,
  Trace,
  createAudioDouble,
  createPreviewDouble,
  barWords,
  createWorldDouble,
  words,
  type WorldDouble,
} from './recorder';

/** Parts of the screen of the world that no scene of any file may show without a place on a phone (ui/touch/phone/parts.ts). */
const homeless = new Set<string>();

/** What the replaced modules reach for; every page puts its own things in. */
const seam: {
  server: FakeServer;
  trace: Trace;
  world: WorldDouble;
  audio: GameAudio;
  /** R2.1: how marks on the ground look, null = they are not drawn. */
  marks: FxGround | null;
  /** R2.4: more quests of the content. */
  quests: QuestCatalog['quests'];
  /** P1: the land of the zone, `SCENE` or the bottom of the sea. */
  scene: ZoneScene | null;
} = vi.hoisted(() => ({}) as never);

vi.mock('@colyseus/sdk', () => sdkDouble(() => seam.server));
vi.mock('../render', () => ({
  WorldView: class {
    constructor() {
      return seam.world.view;
    }
  },
}));
vi.mock('../audio', async (original) => ({
  ...(await original<object>()),
  createGameAudio: () => seam.audio,
}));
/** Texts are their keys and parameters, so no wording is in a trace. */
vi.mock('../i18n', () => {
  const t = (key: string, params?: MessageParams) =>
    params ? `${key}(${Object.values(params).join(',')})` : key;
  return { t, LOCALE: 'cs', i18nKeys: () => [], createTranslator: () => t };
});
vi.mock('../render/character-preview', async (original) => ({
  ...(await original<object>()),
  createCharacterPreview: (options: CharacterPreviewOptions) =>
    createPreviewDouble(seam.trace, options),
}));
vi.mock('../render/zone-scenes', () => ({
  loadZoneScene: () => Promise.resolve(seam.scene ?? SCENE),
}));
vi.mock('../render/zone-collision', () => {
  const grid = () => {
    const open = openCollisionGrid(200, 200);
    // A rock where one would stop at the totem beside the smith.
    for (let z = 46; z < 49; z++)
      for (let x = 122; x < 125; x++) open.blocked[z * open.cols + x] = 1;
    return Promise.resolve(open);
  };
  return {
    loadZoneCollision: grid,
    loadMapCollision: grid,
    preloadZoneCollision: () => Promise.resolve(),
  };
});
vi.mock('../render/ground-marks/look', () => ({ markLook: () => seam.marks }));
/** The atlas opens and works, only its paper stays white: painting it is slow and nobody looks. */
vi.mock('../ui/atlas/atlas-paint', async (original) => ({
  ...(await original<typeof AtlasPaint>()),
  createAtlasPainter: ({
    width_m: width,
    depth_m: height,
  }: ZoneScene): AtlasPaint.AtlasPainter => ({
    raster: { width, height, pxPerM: 1, data: new Uint8ClampedArray(width * height * 4) },
    rowsDone: height,
    done: true,
    step: () => true,
  }),
}));
vi.mock('../quests/quest-catalog', () => ({
  loadQuestCatalog: () =>
    Promise.resolve(
      seam.quests.length === 0 ? QUESTS : { ...QUESTS, quests: [...QUESTS.quests, ...seam.quests] },
    ),
}));

/** A Wednesday noon; the client must not care. */
const NOON = new Date('2026-12-23T11:00:00Z');
/** One frame of the page (ms). */
const FRAME_MS = 50;

const KEYS: Readonly<Record<string, string>> = {
  Escape: 'Escape',
  Enter: 'Enter',
  Space: ' ',
  Tab: 'Tab',
  F10: 'F10',
  Equal: '=',
  ShiftLeft: 'Shift',
};
const keyOf = (code: string) =>
  KEYS[code] ??
  (code.startsWith('Arrow') ? code : code.replace(/^(?:Key|Digit)/u, '').toLowerCase());

/** How long a finger that taps stays down; the clock of the scenes stands still meanwhile. */
const TAP_MS = 60;
/** The left button of a mouse, held. */
const MOUSE = { isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 };

interface At {
  readonly x: number;
  readonly z: number;
}
/** Places of the small world. */
const MEADOW = { x: 30, z: 40 };
/** At the totem of the town, and at the known waystone a few steps from it (still in sight of the totem). */
const SQUARE = { x: 39, z: 21.5 };
const STONE = { x: 38, z: 23 };
const REEVE = { x: 20, z: 20 };
const SMITH = { x: 60, z: 20 };
const TOTEM = { x: 40, z: 20 };
const HERB = { x: 100, z: 20 };
const HERB2 = { x: 120, z: 20 };
/** Creatures: one a step away, one that has to be walked to. */
const WOLF = 21;
const FAR_WOLF = 22;
const FRIEND = 8;
const DROP = 31;

/** One step of the guide per thing the app tells it. */
const step = (id: string, trigger: Tutorial['steps'][number]['trigger']) => ({
  id,
  title_key: `guide.${id}`,
  text_key: `guide.${id}.text`,
  keys: {},
  trigger,
});
const FIRST_STEPS: Tutorial = {
  version: 1,
  auto_start_max_level: 5,
  steps: [
    step('move', { type: 'move', distance_m: 1 }),
    step('run', { type: 'run', distance_m: 1 }),
    step('target', { type: 'target' }),
    step('attack', { type: 'auto_attack' }),
    step('map', { type: 'open_panel', panel: 'map' }),
    step('character', { type: 'open_panel', panel: 'character' }),
    step('talk', { type: 'talk' }),
  ],
};

/** R2.1: what an announced attack needs. */
const BLOW = SKILLS.skills['skill.heavy_blow']!;
const FIGHT_SKILLS: SkillCatalog = {
  ...SKILLS,
  skills: {
    ...SKILLS.skills,
    'skill.ring': { ...BLOW, id: 'skill.ring', castTimeS: 2, interruptible: true },
    'skill.stomp': { ...BLOW, id: 'skill.stomp', castTimeS: 2 },
    // The own blow on the first place of the bar breaks casts here.
    'skill.heavy_blow': { ...BLOW, effects: [...BLOW.effects, { kind: 'interrupt', staggerS: 2 }] },
    // And another one of the class gives a shield.
    'skill.iron_skin': {
      ...SKILLS.skills['skill.iron_skin']!,
      effects: [{ kind: 'shield', power: 20, scaling: 1, stat: 'pdef', durationS: 8 }],
    },
  },
};
/** R2.2: the last skills: one only for the end of a fight, a run, a step through the air, a mark that strikes again. */
const LATE_SKILLS: SkillCatalog = {
  ...SKILLS,
  skills: {
    ...SKILLS.skills,
    'skill.heavy_blow': { ...BLOW, onlyIf: { hpBelow: 0.35, orStaggered: true } },
    'skill.spark_rune': {
      ...BLOW,
      id: 'skill.spark_rune',
      rangeM: 12,
      effects: [{ kind: 'dash', minM: 4 }, ...BLOW.effects],
    },
    'skill.iron_skin': {
      ...SKILLS.skills['skill.iron_skin']!,
      effects: [{ kind: 'blink', distanceM: 8 }],
    },
    'skill.choir': { ...BLOW, id: 'skill.choir', castTimeS: 2 },
  },
};
/** R2.2: a creature that is a person and runs off beaten, one that rings a bell. */
const RAIDER = 41;
const RINGER = 42;
const RAIDERS: Partial<RenderCatalog> = {
  assets: {},
  classes: {},
  appearance: { slots: [], options: {}, outfits: {} },
  people: Object.fromEntries(
    ['mob.raider', 'mob.ringer'].map((id) => [
      id,
      {
        defeat: 'flee',
        calls: {
          fight: [{ text_key: 'mob_call.raider.call1' }],
          flee: { text_key: 'mob_call.raider.flee' },
        },
      } as unknown as MobPerson,
    ]),
  ),
  visuals: {
    characters: {
      gear: {},
      rules: { character_height_m: 1.8 },
      people: { flight: { tear_s: 0.5, run_s: 1.3, smoke_s: 0.4 } },
    },
  } as unknown as RenderCatalog['visuals'],
};
const RAIDER_VOICES: VoiceCatalog = {
  rules: {
    repeat_s: 60,
    max_wait_ms: 400,
    fade_ms: 250,
    volume: 1,
    duck: { music: 0.5, ambient: 0.7, in_ms: 150, out_ms: 600 },
    keep_clips: 12,
  },
  people: {},
  calls: {
    rules: { radius_m: 20, chance: 1, gap_s: 6, show_s: 3 },
    clips: {
      'mob_call.raider.call1': 'voices/raider_call1.m4a',
      'mob_call.raider.flee': 'voices/raider_flee.m4a',
    },
  },
};
/** R2.4: the creature of the private fight, and its words. */
const GUARDIAN_CALLS = ['call1', 'call2', 'call3', 'call4'];
const GUARDIANS: Partial<RenderCatalog> = {
  ...RAIDERS,
  people: {
    [TEST_GUARDIAN]: {
      defeat: 'fade',
      calls: {
        fight: GUARDIAN_CALLS.map((call) => ({ text_key: `mob_call.guardian.${call}` })),
        end: { text_key: 'mob_call.guardian.end' },
      },
    } as unknown as MobPerson,
  },
  visuals: {
    characters: {
      gear: {},
      rules: { character_height_m: 1.8 },
      people: {
        flight: { tear_s: 0.5, run_s: 1.3, smoke_s: 0.4 },
        fade: { kneel_s: 1, out_s: 2, rise_s: 2.5 },
      },
    },
  } as unknown as RenderCatalog['visuals'],
};
const GUARDIAN_VOICES: VoiceCatalog = {
  ...RAIDER_VOICES,
  calls: {
    rules: RAIDER_VOICES.calls!.rules,
    clips: Object.fromEntries(
      [...GUARDIAN_CALLS, 'end'].map((call) => [
        `mob_call.guardian.${call}`,
        `voices/guardian_${call}.m4a`,
      ]),
    ),
  },
};
/** R2.1: a bar of two pages and a class with more skills than the first bar holds. */
const PAGED_SKILLS: SkillCatalog = {
  ...SKILLS,
  hotbarSlots: 20,
  skills: {
    ...SKILLS.skills,
    'skill.second_wind': { ...SKILLS.skills['skill.second_wind']!, levelRequired: 10 },
    'skill.weaver_web': { ...SKILLS.skills['skill.weaver_web']!, levelRequired: 12 },
  },
  classes: {
    [CHARACTER.classId]: [
      ...(SKILLS.classes[CHARACTER.classId] ?? []),
      'skill.battle_cry',
      'skill.second_wind',
      'skill.weaver_web',
    ],
  },
};
const MARK_LOOK: FxGround = {
  enemy: { fill: '#ff0000', edge: '#ffff00' },
  player: { fill: '#0000ff', edge: '#ffffff' },
  patch: { fill: '#ff8800', edge: '#ffcc00', crust: '#000000' },
  safe: { fill: '#00ffaa', edge: '#ffffff' },
  apart_deg: 25,
  open: 0.2,
  filled: 0.5,
  edge: 1,
  edge_m: 0.1,
  stripe_m: 1,
  stripe_mps: 0.3,
  unarmed: 0.4,
  pulse_s: 2,
  fade_s: 0.05,
  after_s: 0.7,
  broken_s: 0.35,
  danger_s: 0.5,
  danger_m: 0.5,
  safe_m: 1,
  night: 1,
  net_m: 1,
  lift_m: 0,
};
/** R2.4: a set of four pieces: a bonus for two and one for three of them. The last one is for a level nobody here has. */
const SET_PIECES = [
  ['item.set_helm', 'head', 1],
  ['item.set_legs', 'legs', 1],
  ['item.set_boots', 'feet', 1],
  ['item.set_gloves', 'hands', 20],
] as const;
const SET_ITEMS: typeof ITEMS = {
  ...ITEMS,
  items: {
    ...ITEMS.items,
    ...Object.fromEntries(
      SET_PIECES.map(([id, slot, reqLevel]) => [
        id,
        {
          ...ITEMS.items['item.club']!,
          ...{ id, nameKey: `${id}.name`, slot, reqLevel, type: 'armor' as const },
          stats: { pdef: 5 },
        },
      ]),
    ),
  },
};
const TEST_SETS: GearSet[] = [
  {
    id: 'set.trace',
    name_key: 'set.trace.name',
    pieces: { [CHARACTER.classId as 'class.trace']: SET_PIECES.map(([id]) => id) },
    bonus: [
      { worn: 2, stats: { max_hp: 20 } },
      { worn: 3, stats: { patk: 3 } },
    ],
  },
];

/** R3: one button of the page aims at an enemy, and with one answer it goes to oneself and holds marks; with the other one a button counts runes. */
const RUNE = { kind: 'damage', school: 'magic', power: 10, scaling: 1 } as const;
const ON_ENEMY = { ...BLOW, rangeM: 18 };
const BRANCH_SKILLS: SkillCatalog = {
  ...SKILLS,
  skills: {
    ...SKILLS.skills,
    'skill.spark_rune': { ...ON_ENEMY, id: 'skill.spark_rune', effects: [RUNE] },
    'skill.frost_rune': { ...ON_ENEMY, id: 'skill.frost_rune', effects: [RUNE] },
    'skill.hold': {
      ...BLOW,
      ...{ id: 'skill.hold', nameKey: 'skill.hold.name', target: 'self', rangeM: 0, mpCost: 0 },
      levelRequired: 20,
      effects: [
        { kind: 'shield', power: 8, scaling: 1, stat: 'pdef', durationS: 3, holdsStaggerS: 1 },
      ],
    },
    'skill.bolt': {
      ...ON_ENEMY,
      ...{ id: 'skill.bolt', nameKey: 'skill.bolt.name', levelRequired: 20, castTimeS: 1 },
      effects: [{ ...RUNE, perRune: { within_s: 8, share: 0.35, max: 3 } }],
    },
    'skill.stomp': {
      ...BLOW,
      id: 'skill.stomp',
      effects: [{ ...RUNE, power: 0, scaling: 0, hpShare: 0.3 }],
    },
    'skill.breath': {
      ...BLOW,
      id: 'skill.breath',
      effects: [{ ...RUNE, power: 0, scaling: 0, hpShare: 0.45 }],
    },
  },
};
/** A share of the health asks only for the least damage. */
const TEST_BLOWS = { rules: { combat: { min_damage: 1 }, skills: {} }, attack: {} };
const TEST_BRANCHES = testBranchGuide(CHARACTER.classId, {
  stay: [
    ['skill.heavy_blow', 'skill.hold'],
    ['skill.iron_skin', 'skill.battle_cry'],
  ],
  go: [
    ['skill.iron_skin', 'skill.bolt'],
    ['skill.ward_rune', 'skill.second_wind'],
  ],
});

/** P1: the sea of the tests with two things to find, a few steps from the meadow. */
const FINDS = {
  ids: ['boot', 'gull', 'lid'],
  places: [
    { x: 30, z: 60 },
    { x: 60, z: 40 },
  ],
  shelf: { x: 20, z: 80 },
};
const TIDE = {
  ...TEST_TIDE_GUIDE,
  zones: { [ZONE]: { ...TEST_TIDE_GUIDE.zones[TEST_TIDE_ZONE]!, finds: FINDS } },
};

/** P1: the meadow as the bottom of the sea: a gully from (50, 90) to (50, 10), shoals 20 m beside it. */
const SHOALS: ZoneScene = {
  ...SCENE,
  height: shoalScene().height,
  tide: shoalScene().tide,
  biome: { cell_size_m: 8, cols: 25, rows: 25, palette: ['tide_flats'], runs: [625, 0] },
};

/** R3.2: the old lamp of the small world, both its fights and the quest that asks for them. */
const TRIAL_QUEST = 'quest.trial';
const TRIAL_BRANCHES = {
  ...TEST_BRANCHES,
  question: { quest: TRIAL_QUEST, candle: 'item.pelt' },
};
/** P6: three buttons and three rules for each answer, all of them open; the smith teaches them. */
const RANKS_BRANCHES = (() => {
  const guide = testBranchGuide(CHARACTER.classId, {
    stay: [
      ['skill.heavy_blow', 'skill.hold'],
      ['skill.iron_skin', 'skill.battle_cry'],
      ['skill.ward_rune', 'skill.second_wind'],
    ],
    go: [
      ['skill.iron_skin', 'skill.bolt'],
      ['skill.ward_rune', 'skill.second_wind'],
      ['skill.heavy_blow', 'skill.battle_cry'],
    ],
  });
  const open = withDeeper(guide, 6, [
    { kind: 'full_jumps', jump: { range_m: 8, shares: [0.4, 0.4] } },
    { kind: 'next_cast_at_once', within_s: 8 },
    { kind: 'one_rune_is_enough' },
  ]);
  return { ...open, question: { quest: TRIAL_QUEST, candle: 'item.pelt' } };
})();
const LAMP = { x: 70, z: 100 };
const lampFight = (id: string, lends: 'stay' | 'go') => ({
  ...{ id, nameKey: `${id}.name`, zone: ZONE, mob: 'mob.shadow', lends, freeAfter: TRIAL_QUEST },
  arena: { x: 76, z: 100, radius: 17 },
  object: { model: 'old_lamp' as const, ...LAMP, useRadiusM: 3 },
  phases: [{ id: 'shadow', nameKey: `${id}.phase` }],
});
const TRIAL_ENCOUNTERS = [
  lampFight('encounter.shadow_goes', 'stay'),
  lampFight('encounter.shadow_stays', 'go'),
];
const TRIAL: QuestCatalog['quests'][number] = {
  ...TEST_LAST_QUEST,
  id: TRIAL_QUEST,
  stages: [
    {
      objectives: [
        { id: 'd', kind: 'encounter', encounter: 'encounter.shadow_goes' },
        { id: 'e', kind: 'encounter', encounter: 'encounter.shadow_stays' },
      ],
    },
    { objectives: [{ id: 'f', kind: 'answer' }] },
  ],
};

/** V1: a warm place that only staff may wake. */
const DREAM = { x: 90, z: 60 };
const DREAM_FIGHT = {
  ...{ id: 'encounter.dream', nameKey: 'encounter.dream.name', zone: ZONE },
  ...{ mob: 'mob.dream_hlaska', asleep: true as const },
  arena: { ...DREAM, radius: 13 },
  object: { model: 'warm_ground' as const, ...DREAM, useRadiusM: 3 },
  phases: ['dozes', 'turns'].map((id) => ({ id, nameKey: `encounter.dream.phase.${id}` })),
};

/** P2 to P5: two lamps, a cabin in the sand, a stone with a voice, a string of two lights and a crab in a bucket. */
const SHORE_QUEST = 'quest.shore';
const CABIN = { x: 90, z: 60 };
const WORD = { x: 90, z: 30 };
const shoreFight = (id: string, model: 'crab_cabin' | 'word_stone', at: At) => ({
  ...{ id, nameKey: `${id}.name`, zone: ZONE, mob: `mob.${model}` },
  arena: { ...at, radius: 17 },
  object: { model, ...at, useRadiusM: 3 },
  phases: ['one', 'two'].map((phase) => ({ id: phase, nameKey: `${id}.phase.${phase}` })),
});
const SHORE_FIGHTS = [
  shoreFight('encounter.cabin', 'crab_cabin', CABIN),
  shoreFight('encounter.stone', 'word_stone', WORD),
];
const SHORE_QUESTS: QuestCatalog['quests'] = [
  {
    ...TEST_LAST_QUEST,
    id: SHORE_QUEST,
    stages: [
      { objectives: [{ id: 'a', kind: 'encounter', encounter: 'encounter.cabin' }] },
      { objectives: [{ id: 'b', kind: 'encounter', encounter: 'encounter.stone' }] },
      {
        objectives: [
          { id: 'c', kind: 'kill', mobs: ['mob.landlord'], count: 1 },
          { id: 'd', kind: 'talk', npc: 'npc.reeve' },
        ],
      },
    ],
  },
];
const SHORE_LAMPS = {
  ...{ id: 'pair', name_key: 'lamp.pair.name', use_s: 2, use_radius_m: 3, burn_s: 60 },
  points: [
    { x: 80, z: 80 },
    { x: 86, z: 80 },
  ],
  quiets: { mob: 'mob.landlord', skill: 'skill.close' },
};
const SHORE_GUIDE = {
  [ZONE]: {
    lamps: [SHORE_LAMPS],
    tidal: [{ mob: 'mob.landlord', at: { x: 90, z: 90 }, phase: { from: 'flood', to: 'ebb' } }],
  },
};
const SHORE_TIDE = {
  ...TIDE,
  zones: {
    [ZONE]: {
      ...TIDE.zones[ZONE],
      lights: [
        { id: 'first', at: { x: 10, z: 150 }, quest: SHORE_QUEST },
        { id: 'second', at: { x: 20, z: 150 }, quest: 'quest.none' },
      ],
    },
  },
};
const TENANTS: Partial<RenderCatalog> = {
  ...RAIDERS,
  people: {},
  tenants: {
    'mob.tenant': {
      roof: ['bucket'],
      defeat: 'moves_out',
      calls: {
        fight: [{ text_key: 'mob_call.tenant.call1' }],
        flee: { text_key: 'mob_call.tenant.flee' },
      },
    },
    'mob.landlord': { roof: ['ship_cabin'], defeat: 'moves_out' },
  } as unknown as NonNullable<RenderCatalog['tenants']>,
};

/** H1: the castle Strážov where it always stands, far outside of the small world; two stones its embrasures look at. */
const CASTLE_SCENE: ZoneScene = { ...SCENE, floors: [...CASTLE_FLOORS] };
const CASTLE_GUIDE = {
  ...GUIDE,
  zones: {
    [ZONE]: {
      ...GUIDE.zones[ZONE]!,
      areas: [
        ...GUIDE.zones[ZONE]!.areas,
        {
          ...{ id: 'strazov', nameKey: 'area.trace.strazov', kind: 'landmark' as const },
          ...{ levelRange: null, rect: { x: 896, z: 494, width: 100, depth: 110 } },
        },
      ],
      waystones: [
        ...GUIDE.zones[ZONE]!.waystones!,
        { id: 'sedlo', nameKey: 'waystone.sedlo', x: 800, z: 440, knownByDefault: false },
        { id: 'blata', nameKey: 'waystone.blata', x: 150, z: 600, knownByDefault: false },
      ],
    },
  },
};

/** Who comes into the world. */
interface Visit {
  readonly role?: 'player' | 'gm';
  /** Known waystones, both by default. */
  readonly stones?: string[];
  /** The first-steps guide runs. */
  readonly guide?: boolean;
  /** Query of the address. */
  readonly search?: string;
  /** The link of an e-mail: path and fragment of the address. */
  readonly link?: readonly [pathname: string, hash: string];
  /** Settings as the browser kept them. */
  readonly settings?: object;
  /** The chat shows the diary (Deník) instead of everything. */
  readonly diary?: boolean;
  /** Running quests at the entry, „Bylinky“ (`quest.herbs`) by default. */
  readonly quests?: readonly string[];
  /** M6.5: who of the people walks, by id. */
  readonly walks?: Readonly<Record<string, NpcGuideWalk>>;
  /** R2.1: creatures and the class have the skills of a fight with marks, and the build has the look of a mark. */
  readonly fights?: boolean;
  /** R2.1: the action bar has two pages. */
  readonly pages?: boolean;
  /** R2.2: the class has the last skills. */
  readonly late?: boolean;
  /** R2.2: the build knows creatures that are people, and their voices. */
  readonly raiders?: boolean;
  /** R2.3: the content has a chain of events. */
  readonly chain?: boolean;
  /** R2.4: the content has a set of clothes. */
  readonly sets?: boolean;
  /** V3: the smith tempers buckles. */
  readonly buckles?: boolean;
  /** R2.4: the content has two arches and a private fight. */
  readonly summit?: boolean;
  /** P1: the sea of the zone comes and goes, and leaves something. */
  readonly tide?: boolean;
  /** P1: and he stands on the bottom of it (`SHOALS`). */
  readonly shoals?: boolean;
  /** P2 to P5: and on it are lamps, two private fights, a light over the sea and creatures that live in something. */
  readonly shore?: boolean;
  /** R3: the class has two answers, each changes two of its buttons. */
  readonly branches?: boolean;
  /** R3.2: and the trial that asks for them. */
  readonly trial?: boolean;
  /** P6: rules behind the buttons, open to everybody; with `branches`. */
  readonly ranks?: boolean;
  /** V1: the content has a private fight that sleeps. */
  readonly dream?: boolean;
  /** HN, PV1: and two that sleep and have rules for the hands. */
  readonly trials?: boolean;
  /** D1: the bond is awake. */
  readonly party?: boolean;
  /** D2: somebody goes with whoever is alone; he sits at home beside the smith. */
  readonly companion?: boolean;
  /** H1: the castle stands in the zone. */
  readonly castle?: boolean;
  /** Other records of the browser. */
  readonly records?: Readonly<Record<string, string>>;
}

/** One browser with the client in it. */
class Play {
  /** Time after every action: 0 = the next one comes at once. The HUD measures itself every 200 ms. */
  beatMs = 0;
  private readonly hud: HudReader;
  private readonly drawn = new Set<string>();
  private readonly soundListeners = new Set<unknown>();
  readonly page: Page;
  readonly server: FakeServer;
  readonly world: WorldDouble;
  readonly api: ApiDouble;

  constructor(
    readonly trace: Trace,
    title: string,
    {
      branches,
      buckles,
      castle,
      chain,
      companion,
      dream,
      fights,
      late,
      pages,
      guide,
      link,
      party,
      raiders,
      ranks,
      search,
      settings,
      summit,
      records,
      sets,
      shoals = false,
      shore,
      tide,
      trial,
      trials,
      walks = {},
    }: Visit = {},
  ) {
    trace.scene(title);
    trace.muted = false;
    this.page = openPage({
      now: NOON,
      ...(search === undefined ? {} : { search }),
      ...(link === undefined ? {} : { pathname: link[0], hash: link[1] }),
      stored: {
        ...records,
        ...(settings === undefined ? {} : { [SETTINGS_STORAGE_KEY]: JSON.stringify(settings) }),
      },
      hooks: {
        data: (name, value) => {
          if (name === 'notice') this.trace.log(`notice ${value}`);
        },
        drawnText: (text) => void this.drawn.add(text),
        animated: (className) => {
          if (className.includes('hazard-edge')) this.trace.log('the edge of the picture flares');
        },
      },
    });
    this.server = new FakeServer((line) => trace.log(line));
    const everybody = companion ? [...PEOPLE, companionPerson(60, 34)] : PEOPLE;
    const people = everybody.map((one) => ({
      ...one,
      ...(walks[one.id] && { walk: walks[one.id] }),
      ...(buckles && one.id === 'npc.smith' && { buckles: true as const }),
      ...((trial || ranks) && one.id === 'npc.smith' && { answers: true as const }),
    }));
    this.world = createWorldDouble(trace, people, shoals ? SHOALS : castle ? CASTLE_SCENE : SCENE);
    this.api = new ApiDouble(trace, {
      'GET /api/meta': META,
      'POST /api/auth/refresh': SESSION,
      'POST /api/auth/login': SESSION,
      'POST /api/auth/logout': undefined,
      'GET /api/characters': { characters: [CHARACTER], maxCharacters: 3 },
      'GET /api/settings': { sections: [] },
      'PUT /api/settings': { sections: [] },
      'GET /api/hall-of-fame': FAME,
    });
    Object.assign(seam, {
      scene: shoals ? SHOALS : null,
      server: this.server,
      trace,
      world: this.world,
      audio: createAudioDouble(trace, this.soundListeners),
      marks: fights || late || summit || dream || trials ? MARK_LOOK : null,
      quests: summit ? [TEST_LAST_QUEST] : trial ? [TRIAL] : shore ? SHORE_QUESTS : [],
    });
    let skills = SKILLS;
    if (fights) skills = FIGHT_SKILLS;
    else if (pages) skills = PAGED_SKILLS;
    else if (late) skills = LATE_SKILLS;
    else if (branches) skills = BRANCH_SKILLS;
    const globals = {
      fetch: this.api.fetch,
      __APP_VERSION__: 'client',
      __CONTENT_HASH__: 'content',
      __AUDIO_MANIFEST__: null,
      __RENDER_CATALOG__: raiders ? RAIDERS : summit || dream ? GUARDIANS : shore ? TENANTS : null,
      ...(raiders ? { __VOICE_CATALOG__: RAIDER_VOICES } : {}),
      ...(summit
        ? { __VOICE_CATALOG__: GUARDIAN_VOICES, __ENCOUNTER_GUIDE__: TEST_ENCOUNTERS }
        : {}),
      ...(dream ? { __ENCOUNTER_GUIDE__: [DREAM_FIGHT] } : {}),
      ...(trials ? { __ENCOUNTER_GUIDE__: [TEST_ARMOUR, TEST_STAG] } : {}),
      ...(chain ? { __EVENT_GUIDE__: TEST_GUIDE } : {}),
      ...(companion ? { __COMPANION_GUIDE__: TEST_COMPANIONS } : {}),
      ...(tide ? { __TIDE_GUIDE__: TIDE } : {}),
      ...(shore
        ? {
            __TIDE_GUIDE__: SHORE_TIDE,
            __SHOAL_GUIDE__: SHORE_GUIDE,
            __ENCOUNTER_GUIDE__: SHORE_FIGHTS,
          }
        : {}),
      ...(sets ? { __GEAR_SETS__: TEST_SETS } : {}),
      ...(buckles ? { __BUCKLE_RULES__: testBuckles() } : {}),
      ...(party ? { __PARTY_RULES__: TEST_PARTY_RULES } : {}),
      ...(branches ? { __BRANCH_GUIDE__: TEST_BRANCHES, __MARK_BLOWS__: TEST_BLOWS } : {}),
      ...(ranks ? { __BRANCH_GUIDE__: RANKS_BRANCHES } : {}),
      ...(trial ? { __BRANCH_GUIDE__: TRIAL_BRANCHES, __ENCOUNTER_GUIDE__: TRIAL_ENCOUNTERS } : {}),
      __WORLD_GUIDE__: summit
        ? { ...GUIDE, zones: { [ZONE]: { ...GUIDE.zones[ZONE]!, portals: TEST_PORTALS } } }
        : castle
          ? CASTLE_GUIDE
          : GUIDE,
      __SKILL_CATALOG__: skills,
      __ITEM_CATALOG__: sets ? SET_ITEMS : ITEMS,
      __NPC_GUIDE__: { ...NPCS, zones: { [ZONE]: people } },
      __TUTORIAL__: guide ? FIRST_STEPS : null,
      __CHAT_FILTER__: null,
      __GM_CONTEXT_MUTE_MINUTES__: 15,
      __ADMIN_CATALOG__: {
        invasions: [],
        xpBoostMaxFactor: 3,
        mutePresetsMinutes: [15],
        banPresetsDays: [1],
        maintenancePresetsMinutes: [10],
        superSpeedFactor: 3,
      },
    };
    for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
    this.hud = new HudReader(trace, this.page.hud, this.world, this.drawn);
  }

  get room(): FakeRoom {
    return this.server.room;
  }

  // --- time ---

  private async quiet(): Promise<void> {
    await settle();
    await settle();
  }

  /** Lets `ms` pass, frame by frame. */
  private async run(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= FRAME_MS) {
      vi.advanceTimersByTime(Math.min(FRAME_MS, left));
      await this.quiet();
      this.frame();
    }
  }

  /** A hidden tab draws nothing. */
  private frame(): void {
    if (document.hidden) return;
    this.page.frame();
    this.world.frame();
    const screen = this.page.hud.querySelector<TraceElement>('.screen--world');
    if (screen) for (const name of withoutPlace(screen)) homeless.add(name);
  }

  /** One action of the scene: what happens, a frame, then what the player sees. */
  async act(text: string, run: () => void = () => undefined): Promise<void> {
    this.trace.action(text);
    run();
    await this.quiet();
    this.frame();
    await this.quiet();
    if (this.beatMs > 0) {
      vi.advanceTimersByTime(this.beatMs);
      await this.quiet();
      this.frame();
    }
    this.hud.read();
  }

  /** What came on screen is no target at once (`CONFIRM_AFTER_MS` of the talk). */
  read(): Promise<void> {
    return this.wait(300, 'it is read');
  }
  async wait(ms: number, why = ''): Promise<void> {
    this.trace.action(`${ms} ms pass${why && ` (${why})`}`);
    await this.run(ms);
    this.hud.read();
  }

  /** Runs `part` without writing it down. */
  async quietly(part: () => Promise<void>): Promise<void> {
    const before = this.trace.muted;
    this.trace.muted = true;
    await part();
    this.trace.muted = before;
  }

  /** What is bound and what still runs: a world that was left must leave nothing behind. */
  async leftovers(): Promise<void> {
    await this.act('listeners and timers of the page', () => {
      const { window: onWindow, document: onDocument } = this.page.bound();
      this.trace.log(`window: ${onWindow.join(' ')}`);
      this.trace.log(`document: ${onDocument.join(' ')}`);
      this.trace.log(`timers: ${vi.getTimerCount()}, frames: ${this.page.waitingFrames}`);
      this.trace.log(`listeners of the sound: ${this.soundListeners.size}`);
    });
  }

  /** Reads what no line follows by itself: the words of a part of the page. */
  async look(what: string, selector: string): Promise<void> {
    await this.act(`look at ${what}`, () => {
      const part = this.page.hud.querySelector<TraceElement>(selector);
      const off = part?.classList.contains('hud__info--off') ? ' (off)' : '';
      this.trace.log(`reads: ${words(part ?? undefined) || '-'}${off}`);
      const chosen = part?.querySelectorAll('[aria-selected="true"], [aria-pressed="true"]') ?? [];
      if (chosen.length > 0) this.trace.log(`chosen: ${chosen.map(words).join(' | ')}`);
    });
  }
  /** The bar, the numbers above it and the buttons beside it. */
  async lookAtBar(): Promise<void> {
    await this.act('look at the bar', () => {
      const { hud } = this.page;
      this.trace.log(`bar: ${barWords(hud.querySelectorAll('.action-slot'))}`);
      this.trace.log(`numbers: ${words(hud.querySelector('.vitals') ?? undefined)}`);
      this.trace.log(`cast: ${words(hud.querySelector('.cast-bar--own') ?? undefined) || '-'}`);
      this.trace.log(`buttons: ${hud.querySelectorAll('.hud-menu').map(words).join(' ')}`);
    });
  }

  // --- the player ---

  private get focused(): TraceElement {
    return document.activeElement as unknown as TraceElement;
  }

  /** Shift is down: every event of the browser says so. */
  private shiftKey = false;
  private keyDown(code: string, repeat = false): void {
    const key = keyOf(code);
    const at = this.focused;
    if (code.startsWith('Shift')) this.shiftKey = true;
    const { shiftKey } = this;
    const event = dispatch(at, 'keydown', { code, key, repeat, shiftKey, isComposing: false });
    // Neither the browser nor (for Esc) anybody after the handler gets it.
    if (event.defaultPrevented) this.trace.log('the key is taken');
    // What a browser does with Enter and Space on a button by itself.
    if (!event.defaultPrevented && !repeat && (key === 'Enter' || key === ' ')) {
      if (at.tagName === 'BUTTON' && !at.disabled) dispatch(at, 'click', { detail: 0 });
    }
  }

  async press(code: string, why = ''): Promise<void> {
    await this.act(`key ${code}${why && ` (${why})`}`, () => {
      this.keyDown(code);
      this.keyUp(code);
    });
  }
  async hold(code: string): Promise<void> {
    await this.act(`hold ${code}`, () => this.keyDown(code));
  }
  /** What a browser sends while a key is held. */
  repeat(code: string): void {
    this.keyDown(code, true);
  }
  async release(code: string): Promise<void> {
    await this.act(`let go of ${code}`, () => this.keyUp(code));
  }
  private keyUp(code: string): void {
    if (code.startsWith('Shift')) this.shiftKey = false;
    dispatch(this.focused, 'keyup', { code, key: keyOf(code), shiftKey: this.shiftKey });
  }

  async click(what: string, at: At): Promise<void> {
    await this.act(`click ${what}`, () => this.mouse(at, 0));
  }
  async rightClick(what: string, at: At): Promise<void> {
    await this.act(`right click ${what}`, () => this.mouse(at, 2));
  }
  private mouse(at: At, button: 0 | 2): void {
    const pointer = { button, pointerId: 1, ...this.world.screen(at) };
    dispatch(this.page.canvas, 'pointerdown', pointer);
    dispatch(this.page.canvas, 'pointerup', pointer);
  }

  /** What a finger does to the world, in points of the screen from the place `at`. */
  finger(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    at: At,
    { id = 1, dx = 0, dy = 0 }: { id?: number; dx?: number; dy?: number } = {},
  ): void {
    const { clientX, clientY } = this.world.screen(at);
    dispatch(this.page.canvas, type, {
      pointerType: 'touch',
      pointerId: id,
      isPrimary: id === 1,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: clientX + dx,
      clientY: clientY + dy,
    });
  }
  async tap(what: string, at: At): Promise<void> {
    await this.act(`tap ${what}`, () => {
      this.finger('pointerdown', at);
      this.finger('pointermove', at, { dx: 3, dy: 2 });
      this.finger('pointerup', at, { dx: 3, dy: 2 });
    });
  }

  /** A drag of the left button from a part of the page; `under` = what lies where it is let go. */
  lift(selector: string): void {
    dispatch(this.element(selector), 'pointerdown', { ...MOUSE, clientX: 500, clientY: 850 });
    this.carry(600, 400);
  }
  carry(clientX: number, clientY: number, under: string | null = null): void {
    this.page.under = under === null ? null : this.element(under);
    dispatch('window', 'pointermove', { ...MOUSE, clientX, clientY });
  }
  letGo(clientX: number, clientY: number, under: string | null = null): void {
    this.carry(clientX, clientY, under);
    dispatch('window', 'pointerup', { ...MOUSE, buttons: 0, clientX, clientY });
  }

  private element(selector: string): TraceElement {
    const found = this.page.hud.querySelector<TraceElement>(selector);
    if (!found) throw new Error(`no ${selector} on the page`);
    return found;
  }
  async button(selector: string): Promise<void> {
    await this.act(`button ${selector}`, () => this.element(selector).click());
  }
  /** An item of the game menu by its text key. */
  menuItem(key: string): void {
    this.labelled('.menu-item__label', key);
  }
  /** A button of the notice „the connection is over“. */
  noticeButton(index: number): void {
    const button = this.page.hud.querySelectorAll('.hud__notice-actions button')[index];
    if (!button) throw new Error(`no button ${index} in the notice`);
    button.click();
  }
  /** A tab of the talk by its text key. */
  tab(key: string): void {
    this.labelled('.dlg-tab__label', key);
  }
  /** A button anywhere on the page by the start of its text. */
  textButton(key: string): void {
    const button = this.page.hud
      .querySelectorAll('button')
      .find((node) => !node.isHiddenDeep && words(node).startsWith(key));
    if (!button) throw new Error(`no button ${key}`);
    button.click();
  }
  private chatTab(key: string): void {
    this.labelled('.chat__tab-label', key);
  }
  /** Clicks the button around the label with this text. */
  private labelled(selector: string, key: string): void {
    const labels = this.page.hud.querySelectorAll(selector);
    const label = labels.find(({ textContent }) => textContent === key);
    if (!label?.parent) throw new Error(`no ${selector} ${key}`);
    label.parent.click();
  }
  /** A waystone in the list of the atlas by its name. */
  stone(key: string): void {
    const row = this.page.hud
      .querySelectorAll('.world-atlas__stone')
      .find(({ textContent }) => textContent.includes(key));
    const go = row?.querySelector('button');
    if (!go) throw new Error(`no stone ${key}`);
    go.click();
  }
  tapOn(selector: string): void {
    this.element(selector).click();
  }
  /** A click in the middle of something that asks where it was hit. */
  clickOn(selector: string): void {
    const at = this.element(selector);
    const { left, top, width, height } = at.getBoundingClientRect();
    dispatch(at, 'click', { button: 0, clientX: left + width / 2, clientY: top + height / 2 });
  }
  doubleClick(selector: string): void {
    const at = this.element(selector);
    at.click();
    dispatch(at, 'click', { button: 0, detail: 2 });
  }
  /** „Na lištu“ of the last skill in the open book. */
  addFromBook(): void {
    this.page.hud.querySelectorAll('.skill-book__add').at(-1)?.click();
  }
  context(selector: string): void {
    dispatch(this.element(selector), 'contextmenu', { button: 2 });
  }
  write(selector: string, text: string): void {
    const at = this.element(selector);
    at.value = text;
    dispatch(at, 'input');
  }
  /** The slider is let go. */
  changed(selector: string): void {
    dispatch(this.element(selector), 'change');
  }
  focus(selector: string): void {
    this.element(selector).focus();
  }
  focusChat(): void {
    this.focus('.chat__input');
  }
  async chat(text: string): Promise<void> {
    await this.act(`chat ${text}`, () => {
      this.keyDown('Enter');
      const input = this.element('.chat__input');
      input.focus();
      input.value = text;
      dispatch(input, 'input');
      dispatch(input, 'keydown', { code: 'Enter', key: 'Enter' });
      this.focused.blur();
    });
  }
  /** A click into the open atlas, `x`/`z` metres from the own character. */
  async clickAtlas(dx: number, dy: number): Promise<void> {
    await this.act(`click the atlas at ${dx}/${dy} px from the middle`, () => {
      const at = this.element('.world-atlas__viewport');
      const box = at.getBoundingClientRect();
      const pointer = {
        button: 0,
        pointerId: 1,
        clientX: box.left + box.width / 2 + dx,
        clientY: box.top + box.height / 2 + dy,
      };
      dispatch(at, 'pointerdown', pointer);
      dispatch(at, 'pointerup', pointer);
    });
  }

  // --- the server ---

  async say<K extends keyof ServerMessages>(type: K, payload: ServerMessages[K]): Promise<void> {
    await this.act(`server ${type} ${JSON.stringify(payload)}`, () =>
      this.room.emit(type, payload),
    );
  }
  /** Several messages of one step of the server: nothing happens between them. */
  async sayAll(why: string, run: (room: FakeRoom) => void): Promise<void> {
    await this.act(`server: ${why}`, () => run(this.room));
  }
  /** The own character stands there now, in the state and in the picture. */
  async stand(where: string, at: At): Promise<void> {
    await this.act(`the character stands ${where}`, () => this.put(at));
  }
  private put({ x, z }: At): void {
    this.world.pose = { x, z, heading: 0 };
    this.room.state.change('players', SELF, { x, z });
  }

  /** Newest `seq` that went out, for answers of the server. */
  get seq(): number {
    return this.trace.lastSeq;
  }
  /** The server plans the way of the newest intent. */
  async path(to: At, over: Partial<ServerMessages['path']> = {}): Promise<void> {
    const from = this.world.pose ?? MEADOW;
    await this.say('path', {
      seq: this.seq,
      tick: 1,
      speed: 9,
      points: [from.x, from.z, to.x, to.z],
      ...over,
    });
  }

  // --- beginnings ---

  async load(): Promise<void> {
    vi.resetModules();
    this.trace.action('the page is opened');
    await import('../main');
    await this.quiet();
    this.frame();
    this.hud.read();
  }

  /** Everything the server says after `self`, in its order. */
  owner(room: FakeRoom, over: Visit = {}): void {
    room.emit('run_state', { run: true, locked: false });
    room.emit('sit_state', { sitting: false, regenFactor: 1 });
    room.emit('vitals', { hp: 90, maxHp: 100, mp: 40, maxMp: 50 });
    room.emit('progress', { level: 5, xp: 10, xpToNext: 100, sp: 0 });
    room.emit('inventory', INVENTORY);
    room.emit('skills', { known: SKILLS.classes[CHARACTER.classId] ?? [] });
    room.emit('cooldowns', { gcdMs: 0, gcdTotalMs: 0, entries: [] });
    room.emit('hotbar', {
      slots: [
        { type: 'skill', id: 'skill.heavy_blow' },
        { type: 'skill', id: 'skill.spark_rune' },
        { type: 'skill', id: 'skill.iron_skin' },
        { type: 'skill', id: 'skill.ward_rune' },
        { type: 'item', id: 'item.draught' },
        { type: 'draught', id: 'healing' },
        { type: 'item', id: 'item.gone' },
        null,
        null,
        null,
      ],
    });
    room.emit('chat_status', { role: over.role ?? 'player', mutedUntil: null });
    room.emit('discoveries', { waystones: over.stones ?? ['near', 'far'], landmarks: [] });
    room.emit('travel_state', { to: null, castMs: 0, remainingMs: 0, cooldownMs: 0 });
    const quests = over.quests ?? ['quest.herbs'];
    room.emit('quest_log', questLog({ active: quests.map((id) => questEntry(id)) }));
  }

  /** Who is around: two creatures, a friend, a drop far enough not to be „at hand“. */
  crowd(room: FakeRoom): void {
    room.state.add('mobs', mob(WOLF));
    room.state.add('mobs', mob(FAR_WOLF, { x: 60, z: 60, targetId: SELF }));
    room.state.add('players', player(FRIEND, { x: 34, z: 44, targetId: WOLF }));
    room.state.add('loot', drop(DROP, { x: 80, z: 60 }));
  }

  async lobby(): Promise<void> {
    await this.load();
    await this.button('[data-item="continue"]');
  }

  async arrive(over: Visit = {}): Promise<void> {
    const { room } = this;
    await this.sayAll('welcome and self', () => {
      room.emit('welcome', WELCOME);
      room.emit('self', { entityId: SELF });
      this.owner(room, over);
      room.state.add('players', player(SELF));
      this.world.pose = { ...MEADOW, heading: 0 };
      room.state.count(2, 3);
      this.crowd(room);
    });
    await this.act('the picture is complete', () => this.world.built());
  }

  /** In the world, everything before it not written down. */
  async enter(over: Visit = {}): Promise<this> {
    await this.quietly(async () => {
      await this.lobby();
      await this.button('[data-testid="lobby-enter"]');
      await this.arrive(over);
      // The sending gates of the entry are over; nothing to see in between.
      vi.advanceTimersByTime(1000);
      await this.act('a second later');
      if (over.diary) await this.act('the diary', () => this.chatTab('ui.chat.tab_journal'));
    });
    return this;
  }
}

// --- parts used by several scenes -------------------------------------------------------------------------

const blow = (over: Partial<CombatEventMessage>): CombatEventMessage => ({
  src: WOLF,
  dst: SELF,
  dmg: 4,
  crit: false,
  miss: false,
  killed: false,
  ...over,
});
/** Held by a web: no step. */
const webbed: ServerMessages['effects']['list'][number] = {
  skillId: 'skill.weaver_web',
  kind: 'debuff',
  remainingMs: 60_000,
  totalMs: 60_000,
  root: true,
};
const STATS: ServerMessages['stats'] = {
  level: 5,
  attributes: { str: 11, dex: 12, con: 13, int: 14, wis: 15, will: 16 },
  maxHp: 100,
  maxMp: 50,
  patk: 21,
  pdef: 22,
  matk: 23,
  mdef: 24,
  atkSpeed: 1.25,
  critChance: 0.05,
  attackRange: 2,
};
const steerAck = (seq: number, over: Partial<SteerAckMessage>): SteerAckMessage => ({
  seq,
  steps: 1,
  tick: 5,
  x: MEADOW.x,
  z: MEADOW.z,
  active: true,
  ...over,
});
const greeting = (npcId: string): ServerMessages['npc_dialogue'] => ({
  npcId,
  node: 'start',
  textKey: `npc_text.${npcId}.start`,
  options: [
    ...(npcId === 'npc.smith'
      ? [{ id: 'trade', kind: 'shop' as const, textKey: 'npc_text.trade' }]
      : []),
    { id: 'ask', kind: 'goto', textKey: 'npc_text.ask' },
    { id: 'bye', kind: 'end', textKey: 'npc_text.bye' },
  ],
});
/** The smith with his chests, as the server really tells it (M6.5); `kinds` = what else he has. */
const keeper = (kinds = ['shop', 'goto']): ServerMessages['npc_dialogue'] => {
  const all = greeting('npc.smith');
  const row = { id: 'chest', kind: 'chest', textKey: 'ui.npc.option.chest' } as const;
  const rest = all.options.filter(({ kind }) => kinds.includes(kind));
  const bye = all.options.filter(({ kind }) => kind === 'end');
  return { ...all, options: [...rest, row, ...bye] };
};
/** M6.5: 60 s at home, 40 s on the way there, 60 s there, 40 s back, every ten minutes. */
const roadOf = (from: At, to: At): NpcGuideWalk => {
  const path = [
    [from.x, from.z],
    [to.x, to.z],
  ] as [number, number][];
  const [here, there] = ['here', 'there'];
  return {
    plan: {
      cycle_ms: 600_000,
      min_stay_ms: 10_000,
      stops: [
        { id: here, ...from, heading: 0 },
        { id: there, ...to, heading: 0 },
      ],
      legs: [
        { depart_ms: 60_000, arrive_ms: 100_000, from: here, to: there, path },
        { depart_ms: 160_000, arrive_ms: 200_000, from: there, to: here, path: path.toReversed() },
      ],
    },
    nameKey: 'route.trace',
    stopKeys: { [here]: 'area.trace.town', [there]: 'area.trace.wood' },
    companion: null,
  };
};
/** The next moment after `ms` at which somebody has been on the way there for `seconds`. */
const roadTime = (ms: number, seconds: number): number =>
  (Math.floor(ms / 600_000) + 1) * 600_000 + 60_000 + seconds * 1000;
const state = (
  over: Partial<ServerMessages['walker_state']> & { worldMs: number },
): ServerMessages['walker_state'] => ({ npcId: 'npc.reeve', delayMs: 0, heldAtMs: null, ...over });
const wares = (price = 40): ServerMessages['shop_open'] => ({
  npcId: 'npc.smith',
  shopId: 'shop.smith',
  nameKey: 'shop.smith.name',
  offers: [
    { itemId: 'item.draught', price },
    { itemId: 'item.club', price: 100 },
  ],
  buyback: [],
});

/** How every large window is opened by the player and the server. */
const OPEN: Readonly<Record<string, (play: Play) => Promise<void>>> = {
  character: (play) => play.press('KeyC', 'character'),
  skills: (play) => play.press('KeyK', 'skill book'),
  quests: (play) => play.press('KeyJ', 'quests'),
  async dialogue(play) {
    await play.click('the reeve', REEVE);
    await play.say('npc_dialogue', greeting('npc.reeve'));
  },
  async shop(play) {
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.say('shop_open', wares());
  },
  fame: (play) => play.click('the totem', TOTEM),
  map: (play) => play.press('KeyM', 'map'),
  menu: (play) => play.button('[data-testid="hud-menu-button"]'),
};
const WINDOWS = Object.keys(OPEN);
/** The next page has this feature too, instead of its stub; `vi.doUnmock('../features')` afterwards. */
const withFeature = (mine: ClientFeature) =>
  vi.doMock('../features', async (original) => {
    const { CLIENT_FEATURES } = await original<typeof Features>();
    return { CLIENT_FEATURES: [...CLIENT_FEATURES.filter(({ id }) => id !== mine.id), mine] };
  });
const openWindow = async (play: Play, id: string) => {
  await OPEN[id]?.(play);
};

/** The player's own intents, each with what the server says at once. */
const INTENTS: Readonly<Record<string, (play: Play) => Promise<void>>> = {
  walk: (play) => play.click('the ground', { x: 50, z: 80 }),
  stop: (play) => play.press('KeyX', 'stop'),
  async steer(play) {
    await play.hold('KeyW');
    await play.wait(450);
    await play.release('KeyW');
  },
  attack: (play) => play.click('a creature', { x: 32, z: 40 }),
  async 'attack by key'(play) {
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.press('KeyE', 'attack');
  },
  async 'skill at hand'(play) {
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.press('Digit1', 'skill on an enemy');
  },
  async 'skill from afar'(play) {
    await play.rightClick('a far creature', { x: 60, z: 60 });
    await play.press('Digit1', 'skill on an enemy');
    await play.sayAll('it walks there first', (room) => {
      const { seq } = play;
      room.emit('skill_approach', {
        approach: { skillId: 'skill.heavy_blow', targetId: FAR_WOLF, seq },
      });
      room.emit('path', { seq, tick: 1, speed: 9, points: [30, 40, 59, 59] });
    });
  },
  async cast(play) {
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.press('Digit2', 'skill with a cast');
    await play.say('cast', { skillId: 'skill.spark_rune', targetId: WOLF, castMs: 1500 });
  },
  'skill on oneself': (play) => play.press('Digit3', 'skill on oneself'),
  sit: (play) => play.press('KeyV', 'sit or stand'),
  async talk(play) {
    await play.click('the smith', SMITH);
    await play.path(SMITH);
  },
  'use an object': (play) => play.click('the second herb', HERB2),
  'pick up': (play) => play.click('a drop', { x: 80, z: 60 }),
  'read the hall': (play) => play.click('the totem', TOTEM),
  async travel(play) {
    await play.stand('at the waystone', STONE);
    await play.wait(300);
    await play.button('.travel-panel__go');
  },
  'use a draught': (play) => play.press('Digit5', 'draught'),
  'select only': (play) => play.rightClick('a friend', { x: 34, z: 44 }),
  'clear the target': async (play) => {
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.press('Escape');
  },
};

/** The way to a place farther than one leg; the server names both ends. */
const longWalk = async (play: Play) => {
  await play.click('the ground far away', { x: 190, z: 190 });
  await play.path({ x: 90, z: 90 }, { route: { x: 190, z: 190, remainingM: 220 } });
  walkSeq = play.seq;
};
let walkSeq = 0;
/** The marker on the ground moves to the end of the leg, if there still is a walk. */
const walkEnds = (play: Play) =>
  play.say('route_ended', { seq: walkSeq, reason: 'combat', i18nKey: 'notice.route.combat' });

/** What was going on before an intent, and what shows whether it still does. */
interface Before {
  readonly begin: (play: Play) => Promise<void>;
  readonly proof: (play: Play) => Promise<void>;
}
const BEFORE: Readonly<Record<string, Before>> = {
  'on the way to a person': {
    begin: async (play) => {
      await play.click('the reeve', REEVE);
      await play.path(REEVE);
    },
    proof: () => Promise.resolve(),
  },
  'on the way to a herb': {
    begin: (play) => play.click('a herb', HERB),
    proof: (play) => play.stand('at the herb', HERB),
  },
  'on the way to a totem': {
    begin: (play) => play.click('the totem', TOTEM),
    proof: (play) => play.stand('at the totem', SQUARE),
  },
  'on a long walk': { begin: longWalk, proof: walkEnds },
  // After an attack or a pickup a character that stands does not go on, even before its first step.
  'on a long walk, no step taken yet': {
    begin: longWalk,
    proof: async (play) => {
      await play.sayAll('it stands', (room) =>
        room.state.change('players', SELF, { moving: false }),
      );
      await walkEnds(play);
    },
  },
  'in a fight': {
    begin: async (play) => {
      await play.click('a creature', { x: 32, z: 40 });
      await play.say('auto_attack', { target: WOLF });
      await play.wait(300);
    },
    proof: async (play) => {
      await play.wait(300);
      await play.click('the same creature', { x: 32, z: 40 });
    },
  },
  'with a key held': {
    begin: (play) => play.hold('KeyW'),
    proof: async (play) => {
      await play.wait(450);
      await play.release('KeyW');
    },
  },
  'reading the hall of fame': {
    begin: async (play) => {
      await play.stand('at the totem', SQUARE);
      await play.click('the totem', TOTEM);
    },
    proof: () => Promise.resolve(),
  },
};

// --- scenes -----------------------------------------------------------------------------------------------

describe('client trace (M4.20)', () => {
  afterEach(() => {
    closePage();
    // A new part needs a line in `PHONE_PARTS`, and a look at it on a phone (docs/modules/client-phone.md).
    expect([...homeless]).toEqual([]);
  });

  const file = (name: string, scenes: (trace: Trace) => Promise<void>) => {
    it(name, async () => {
      const trace = new Trace();
      await scenes(trace);
      closePage();
      trace.muted = false;
      await expect(trace.text()).toMatchFileSnapshot(`./__traces__/client-${name}.txt`);
    });
  };
  /** A fresh page in the world. */
  const world = async (trace: Trace, title: string, over: Visit = {}) => {
    closePage();
    return new Play(trace, title, over).enter(over);
  };

  file('entry', async (trace) => {
    const play = new Play(trace, 'from the title screen into the world and back');
    await play.lobby();
    await play.leftovers();
    await play.button('[data-testid="lobby-enter"]');
    const { room } = play;
    await play.say('welcome', WELCOME);
    await play.say('self', { entityId: SELF });
    await play.sayAll('everything about the own character', () => play.owner(room));
    await play.sayAll('the state', () => {
      room.state.add('players', player(SELF));
      play.world.pose = { ...MEADOW, heading: 0 };
      room.state.count(2, 3);
      play.crowd(room);
    });
    await play.press('KeyC', 'behind the loading screen');
    await play.click('the ground behind the loading screen', { x: 50, z: 80 });
    await play.act('the picture is complete', () => play.world.built());
    await play.wait(300);
    await play.press('Escape');
    await play.leftovers();
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    await play.wait(3000, 'short timers run out');
    await play.leftovers();
    await play.button('[data-testid="lobby-enter"]');
    await play.arrive();
    await play.press('Escape');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    await play.button('[data-testid="lobby-title"]');
    await play.button('[data-item="logout"]');
    await play.button('[data-testid="logout-confirm"]');

    closePage();
    const late = new Play(trace, 'the server does not answer, then it has another protocol');
    late.api.once.set('GET /api/meta', [
      null,
      { status: 200, body: { ...META, protocolVersion: META.protocolVersion + 1 } },
    ]);
    await late.load();
    await late.wait(1000, 'the retry');

    closePage();
    const unknown = new Play(trace, 'nobody is signed in');
    unknown.api.once.set('POST /api/auth/refresh', [
      { status: 401, body: { error: { code: 'unauthorized', i18nKey: 'error.unauthorized' } } },
    ]);
    await unknown.load();
    await unknown.button('[data-item="play"]');
    await unknown.press('Escape');

    closePage();
    const slow = new Play(trace, 'leaving before the world is there');
    await slow.quietly(() => slow.lobby());
    await slow.button('[data-testid="lobby-enter"]');
    await slow.sayAll('welcome only', (now) => now.emit('welcome', WELCOME));
    await slow.wait(16_000, 'the picture never comes');
    await slow.act('it gives up waiting', () => slow.world.built());

    closePage();
    const back = new Play(trace, 'back from the loading screen while the server still thinks');
    await back.quietly(() => back.lobby());
    back.server.slow = true;
    await back.quietly(() => back.button('[data-testid="lobby-enter"]'));
    await back.wait(16_000);
    await back.look('the loading screen', '.world-loading');
    await back.act('„Zpět“', () => back.textButton('ui.world_loading.back'));
    await back.act('the server lets it in after all', () => back.server.answer());
    await back.wait(3000);

    closePage();
    const refused = new Play(trace, 'the server cannot be reached at the first entry');
    await refused.quietly(() => refused.lobby());
    refused.server.refusals.push(4500);
    await refused.button('[data-testid="lobby-enter"]');
    await refused.look('the loading screen', '.world-loading');
    await refused.wait(1000, 'the next try');
    await refused.look('the loading screen', '.world-loading');

    closePage();
    const taken = new Play(trace, 'the character is played somewhere else at the first entry');
    await taken.quietly(() => taken.lobby());
    taken.server.refusals.push(4006);
    await taken.button('[data-testid="lobby-enter"]');
    await taken.act('„Vstoupit znovu“', () => taken.noticeButton(0));
    await taken.arrive();
    await taken.wait(400);
  });

  file('intents', async (trace) => {
    for (const [name, intent] of Object.entries(INTENTS)) {
      await intent(await world(trace, `standing: ${name}`));
    }
    for (const [name, intent] of Object.entries(INTENTS)) {
      const play = await world(trace, `sitting: ${name}`);
      await play.quietly(() => play.say('sit_state', { sitting: true, regenFactor: 3 }));
      await intent(play);
    }

    let play = await world(trace, 'the character sits down and stands up again');
    await play.press('KeyV', 'sit');
    await play.say('sit_state', { sitting: true, regenFactor: 3, reason: 'command' });
    await play.click('the ground', { x: 50, z: 80 });
    await play.click('the ground again at once', { x: 52, z: 80 });
    await play.say('move_rejected', {
      seq: play.seq,
      reason: 'immobile',
      i18nKey: 'error.sit_stand_first',
    });
    await play.wait(3000);
    await play.press('KeyV', 'stand up');
    await play.click('the ground before the answer', { x: 50, z: 80 });
    await play.say('sit_state', { sitting: false, regenFactor: 1, reason: 'command' });
    await play.press('KeyV', 'sit');
    await play.say('sit_rejected', { reason: 'in_combat', i18nKey: 'error.sit_in_combat' });

    play = await world(trace, 'the keys and the mouse');
    await play.hold('KeyW');
    await play.wait(400);
    await play.say('steer_ack', steerAck(play.seq, {}));
    await play.press('KeyR', 'walk instead of run, under way');
    await play.wait(400);
    await play.click('the ground, the key is still held', { x: 50, z: 80 });
    await play.wait(400);
    await play.release('KeyW');
    await play.hold('KeyD');
    await play.say('steer_ack', steerAck(play.seq, { active: false, ended: 'expired' }));
    await play.wait(200);
    await play.say('effects', {
      entity: SELF,
      list: [
        {
          skillId: 'skill.weaver_web',
          kind: 'debuff',
          remainingMs: 2000,
          totalMs: 2500,
          root: true,
        },
      ],
      moveFactor: 1,
    });
    await play.say('steer_ack', steerAck(play.seq, { active: false, ended: 'immobile' }));
    await play.wait(200);
    await play.say('effects', { entity: SELF, list: [], moveFactor: 0.5 });
    await play.wait(200);
    await play.release('KeyD');
    await play.press('KeyR', 'run again');
    await play.press('KeyR', 'and not');
    await play.wait(1000);

    play = await world(trace, 'walk and run in a hurry, then a click');
    await play.press('KeyR', 'walk');
    await play.press('KeyR', 'run');
    await play.click('the ground', { x: 50, z: 80 });
    await play.press('KeyR', 'walk');
    await play.click('the ground', { x: 52, z: 80 });
    await play.wait(1000);
    await play.press('KeyR', 'run');
    await play.hold('KeyW');
    await play.wait(1000);
    await play.release('KeyW');

    play = await world(trace, 'answers to the walks');
    await play.click('the ground', { x: 50, z: 80 });
    const first = play.seq;
    await play.click('another place', { x: 60, z: 90 });
    await play.path({ x: 50, z: 80 }, { seq: first });
    await play.path({ x: 60, z: 90 }, { partial: true });
    await play.path({ x: 60, z: 90 }, { retimed: true, speed: 5 });
    await play.click('a long way', { x: 190, z: 190 });
    await play.path({ x: 90, z: 90 }, { route: { x: 190, z: 190, remainingM: 200 } });
    await play.path({ x: 190, z: 190 }, { extended: true });
    await play.click('a rock', { x: 5, z: 190 });
    await play.say('move_rejected', {
      seq: play.seq,
      reason: 'blocked',
      i18nKey: 'error.move_blocked',
    });
    await play.click('four times', { x: 61, z: 91 });
    await play.click('in a', { x: 62, z: 92 });
    await play.click('row', { x: 63, z: 93 });
    await play.wait(300);
  });

  file('intents-crossed', async (trace) => {
    for (const [before, { begin, proof }] of Object.entries(BEFORE)) {
      for (const [name, intent] of Object.entries(INTENTS)) {
        const play = await world(trace, `${before}, then: ${name}`);
        await play.quietly(() => begin(play));
        await intent(play);
        await proof(play);
      }
    }
  });

  file('windows', async (trace) => {
    for (const under of WINDOWS) {
      for (const over of WINDOWS) {
        const play = await world(trace, `${under}, then ${over}`);
        play.beatMs = 250;
        await play.quietly(async () => {
          await play.stand('at the totem', SQUARE);
          await openWindow(play, under);
        });
        await openWindow(play, over);
        await play.press('Escape');
        await play.press('Escape');
      }
    }
  });

  file('windows-escape', async (trace) => {
    for (const id of WINDOWS) {
      const play = await world(trace, `Esc with a target and ${id}`);
      await play.quietly(async () => {
        await play.rightClick('a creature', { x: 32, z: 40 });
        await play.stand('at the totem', SQUARE);
        await openWindow(play, id);
      });
      for (let press = 0; press < 3; press++) await play.press('Escape');
    }
    let play = await world(trace, 'Esc inside the shop');
    await play.quietly(async () => {
      await play.rightClick('a creature', { x: 32, z: 40 });
      await openWindow(play, 'shop');
      await play.say('shop_open', wares(400));
    });
    await play.button('[data-testid="sale-open"]');
    await play.press('Escape', 'the sale list');
    await play.act('a double click on something dear', () =>
      play.doubleClick('.shop-row[data-row="item.draught"]'),
    );
    await play.press('Escape', 'the question');
    await play.press('Escape', 'the shop');
    await play.press('Escape', 'the target');
    await play.press('Escape', 'the menu');

    for (const [id, page, key] of [
      ['quests', '.quest-window', 'Enter'],
      ['fame', '.fame-window', 'Enter'],
      ['dialogue', '.npc-dialogue', 'Digit1'],
      ['shop', '.shop-window', 'Enter'],
    ] as const) {
      play = await world(trace, `the keys of ${id} rest under the menu`);
      await play.quietly(async () => {
        await play.stand('at the totem', SQUARE);
        await openWindow(play, id);
      });
      await play.button('[data-testid="hud-menu-button"]');
      await play.press(key, 'under the menu');
      await play.look('the window', page);
      await play.press('ArrowRight');
      await play.look('the window', page);
      await play.press('Tab', 'it steps through the window, it takes no target');
    }

    play = await world(trace, 'Esc through everything at once');
    await play.quietly(() => play.rightClick('a creature', { x: 32, z: 40 }));
    await play.press('KeyC', 'character');
    await play.press('KeyM', 'map');
    await play.button('[data-testid="hud-menu-button"]');
    await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
    for (let press = 0; press < 5; press++) await play.press('Escape');
  });

  /** What closes a window, and what does not. */
  const CLOSERS: Readonly<Record<string, (play: Play) => Promise<void>>> = {
    'a blow': (play) => play.say('combat_events', { tick: 9, events: [blow({ miss: true })] }),
    'death, told by the message': (play) => play.say('died', { killerId: WOLF }),
    'death, seen in the state': (play) =>
      play.sayAll('the state says dead', (room) =>
        room.state.change('players', SELF, { dead: true, hpPct: 0 }),
      ),
    'another self in the same room': (play) => play.say('self', { entityId: SELF }),
    'a drop of the connection and its return': async (play) => {
      await play.act('the socket drops', () => play.room.drop());
      await play.act('it comes back', () => play.room.reconnect());
    },
    'a new room': async (play) => {
      await play.act('the connection is over', () => play.room.close());
      await play.wait(1000, 'it joins again');
    },
    'walking away': (play) => play.stand('far away', { x: 90, z: 90 }),
    'the way out of the world': async (play) => {
      await play.act('the page goes away', () => dispatch('window', 'pagehide'));
      await play.act('and comes back', () => dispatch('window', 'pageshow', { persisted: true }));
    },
  };
  file('windows-closed', async (trace) => {
    for (const id of WINDOWS) {
      for (const [why, close] of Object.entries(CLOSERS)) {
        const play = await world(trace, `${id}: ${why}`);
        play.beatMs = 250;
        await play.quietly(async () => {
          await play.stand('at the totem', SQUARE);
          await openWindow(play, id);
        });
        await close(play);
      }
    }
    for (const [id, cross] of Object.entries({
      character: '.character-window__close',
      skills: '.skill-book__close',
      quests: '.quest-window .rl-close',
      dialogue: '.npc-dialogue .rl-close',
      shop: '.shop-window .rl-close',
      fame: '.fame-window .rl-close',
    })) {
      const play = await world(trace, `${id}: its cross`);
      play.beatMs = 250;
      await play.quietly(async () => {
        await play.stand('at the totem', SQUARE);
        await openWindow(play, id);
      });
      await play.button(cross);
    }
  });

  file('death', async (trace) => {
    const back = async (play: Play) => {
      await play.button('.hud__death button');
      await play.sayAll('it stands in the town again', (room) => {
        room.state.change('players', SELF, { dead: false, hpPct: 100, x: 37, z: 27 });
        play.world.pose = { x: 37, z: 27, heading: 0 };
      });
      await play.act('the figure is drawn elsewhere', () => play.world.jumped());
      await play.act('that place is built', () => play.world.built());
      await play.wait(400);
    };
    const dead = (play: Play) =>
      play.sayAll('the state says dead', (room) =>
        room.state.change('players', SELF, { dead: true, hpPct: 0 }),
      );

    let play = await world(trace, 'the message first, the state after it', { diary: true });
    await play.click('a creature', { x: 32, z: 40 });
    await play.say('auto_attack', { target: WOLF });
    await play.say('died', { killerId: WOLF, killerNameKey: 'mob.wolf.name' });
    await dead(play);
    await play.say('auto_attack', { target: null, reason: 'attacker_died' });
    await play.click('the ground', { x: 50, z: 80 });
    await play.click('a creature', { x: 32, z: 40 });
    await play.press('Digit3', 'skill');
    await play.press('KeyC', 'character: it can be read');
    await play.press('KeyJ', 'quests');
    await play.press('Escape');
    await play.press('Escape');
    await play.press('Escape');
    await back(play);
    await play.click('the ground', { x: 50, z: 80 });

    play = await world(trace, 'the state first, the message after it');
    await dead(play);
    await play.say('died', { killerId: FRIEND, killerName: 'Player8' });
    await back(play);

    play = await world(trace, 'on a long walk with the open map');
    await play.click('the ground far away', { x: 190, z: 190 });
    await play.path({ x: 90, z: 90 }, { route: { x: 190, z: 190, remainingM: 220 } });
    await play.press('KeyM', 'map');
    await play.say('died', { killerId: null });
    await play.press('KeyM', 'map again');
    await dead(play);
    await play.say('move_rejected', {
      seq: play.seq,
      reason: 'immobile',
      i18nKey: 'error.move_immobile',
    });

    play = await world(trace, 'an attack waits for its turn');
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('another one at once', { x: 60, z: 60 });
    await play.say('died', { killerId: WOLF });
    await play.sayAll('it stands up again at once', (room) =>
      room.state.change('players', SELF, { hpPct: 100 }),
    );
    await play.wait(600);

    play = await world(trace, 'a key is held, a spell is cast');
    await play.hold('KeyW');
    await play.say('cast', { skillId: 'skill.spark_rune', targetId: WOLF, castMs: 1500 });
    await play.say('died', { killerId: WOLF });
    await play.wait(600);
    await play.release('KeyW');
    await back(play);
    await play.press('Digit3', 'nothing is cast any more');
    await play.wait(600);

    play = await world(trace, 'on the way to a skill');
    await play.rightClick('a far creature', { x: 60, z: 60 });
    await play.press('Digit1', 'skill on an enemy');
    await play.say('skill_approach', {
      approach: { skillId: 'skill.heavy_blow', targetId: FAR_WOLF, seq: play.seq },
    });
    await play.wait(300);
    await play.lookAtBar();
    await play.say('died', { killerId: WOLF });
    await play.wait(300);
    await play.lookAtBar();

    play = await world(trace, 'the second death does not repeat the words of the first');
    await play.press('KeyC', 'character');
    await play.say('died', { killerId: WOLF, killerNameKey: 'mob.wolf.name' });
    await dead(play);
    await play.look('the question', '.hud__death');
    await play.press('KeyC', 'character');
    await play.look('the character window', '.character-window__bag');
    await back(play);
    await play.look('the character window', '.character-window__bag');
    await dead(play);
    await play.look('the question', '.hud__death');

    play = await world(trace, 'told again after a lost connection it is the same death', {
      diary: true,
    });
    await play.say('died', { killerId: WOLF, killerNameKey: 'mob.wolf.name' });
    await dead(play);
    await play.act('the socket drops', () => play.room.drop());
    await play.sayAll('it comes back', (room) => {
      room.reconnect();
      room.emit('self', { entityId: SELF });
      room.emit('died', { killerId: WOLF, killerNameKey: 'mob.wolf.name' });
    });
    await back(play);
    await play.say('died', { killerId: WOLF, killerNameKey: 'mob.wolf.name' });
  });

  file('connection', async (trace) => {
    let play = await world(trace, 'the connection is lost and a new room lets the character in');
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('the reeve', REEVE);
    await play.hold('KeyW');
    await play.act('the socket drops', () => play.room.drop());
    await play.click('the ground meanwhile', { x: 50, z: 80 });
    await play.act('the connection is over', () => play.room.close());
    const old = play.room;
    await play.click('the ground meanwhile', { x: 50, z: 80 });
    await play.wait(1000, 'it joins again');
    await play.act('a late word of the old room', () => {
      old.emit('self', { entityId: 99 });
      old.emit('died', { killerId: null });
      old.emit('discovery_found', { kind: 'waystone', id: 'far', xp: 0 });
      old.emit('chat_status', { role: 'gm', mutedUntil: null });
      old.emit('npc_dialogue', greeting('npc.reeve'));
      old.emit('gm_result', { cmd: 'who', ok: false, i18nKey: 'ui.gm.result.error' });
      old.state.change('players', FRIEND, { x: 35 });
      old.state.remove('mobs', WOLF);
      old.state.remove('loot', DROP);
      old.state.count(8, 9);
    });
    await play.arrive();
    await play.wait(300);
    await play.release('KeyW');

    play = await world(trace, 'the server cannot be reached for a while');
    play.server.refusals.push(4500, 4500);
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000);
    await play.wait(2000);
    await play.wait(4000);
    await play.press('Escape');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));

    play = await world(trace, 'the wait for the next try starts short again');
    play.server.refusals.push(4500, 4500);
    await play.act('the connection is over', () => play.room.close());
    await play.wait(7000);
    await play.act('it is over again', () => play.room.close());
    await play.wait(1000);

    play = await world(trace, 'a new room knows nothing of the fight in the old one');
    await play.click('a creature', { x: 32, z: 40 });
    await play.say('auto_attack', { target: WOLF });
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000);
    await play.arrive();
    await play.click('the same creature', { x: 32, z: 40 });

    play = await world(trace, 'the server thinks long about the way back in');
    play.server.slow = true;
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000);
    await play.act('it lets it in', () => play.server.answer());
    await play.arrive();

    play = await world(trace, 'the character is played somewhere else');
    await play.press('KeyM', 'map');
    await play.sayAll('error 4006', (room) =>
      room.emit('error', { code: 4006, i18nKey: 'error.kicked_duplicate_login' }),
    );
    await play.act('„Vstoupit znovu“', () => play.noticeButton(0));
    await play.arrive();
    await play.sayAll('error 4006 again', (room) =>
      room.emit('error', { code: 4006, i18nKey: 'error.kicked_duplicate_login' }),
    );
    await play.act('back to the characters', () => play.noticeButton(1));

    play = await world(trace, 'a kick');
    await play.sayAll('error 4009', (room) =>
      room.emit('error', { code: 4009, i18nKey: 'error.kicked' }),
    );
    play = await world(trace, 'a ban');
    await play.sayAll('error 4008', (room) =>
      room.emit('error', { code: 4008, i18nKey: 'error.banned' }),
    );
    for (const [why, code] of [
      ['another version of the content', 4001],
      ['the character is gone', 4005],
      ['the e-mail is not confirmed', 4007],
      ['the token is refused, also a new one', 4004],
    ] as const) {
      play = await world(trace, `the way back in is refused: ${why}`);
      play.server.refusals.push(code, code);
      await play.act('the connection is over', () => play.room.close());
      await play.wait(1000);
    }

    play = await world(trace, 'the session is over, also for a new token');
    await play.press('KeyC', 'character');
    play.api.once.set('POST /api/auth/refresh', [
      { status: 401, body: { error: { code: 'unauthorized', i18nKey: 'error.unauthorized' } } },
    ]);
    play.server.refusals.push(4004);
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000);

    play = await world(trace, 'the token cannot be renewed for a moment: nobody is signed out');
    play.api.once.set('POST /api/auth/refresh', [{ status: 503 }]);
    play.server.refusals.push(4004);
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1500);
    await play.wait(2000, 'the server is there again');
    await play.arrive();

    play = await world(trace, 'the session is lost in the world: seen when the character leaves');
    const gone = { error: { code: 'unauthorized', i18nKey: 'error.unauthorized' } };
    play.api.once.set('GET /api/hall-of-fame', [{ status: 401, body: gone }]);
    play.api.once.set('POST /api/auth/refresh', [{ status: 401, body: gone }]);
    await play.stand('at the totem', SQUARE);
    await play.click('the totem', TOTEM);
    await play.press('Escape');
    await play.press('Escape');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));

    play = await world(trace, 'another self in the middle of everything');
    await play.quietly(async () => {
      await play.click('the second herb', HERB2);
      await play.hold('KeyW');
    });
    await play.sayAll('a cast, an object in use', (room) => {
      room.emit('cast', { skillId: 'skill.spark_rune', targetId: WOLF, castMs: 60_000 });
      room.emit('quest_use_state', { objectId: 'herb', castMs: 60_000, remainingMs: 60_000 });
    });
    await play.wait(300);
    await play.lookAtBar();
    await play.say('self', { entityId: SELF });
    await play.wait(300);
    await play.lookAtBar();
    await play.press('Digit3', 'nothing is cast any more');
    await play.release('KeyW');
    await play.click('the totem', TOTEM);
    await play.say('self', { entityId: SELF });
    await play.stand('at the totem', SQUARE);

    play = await world(trace, 'maintenance');
    await play.say('server_notice', {
      kind: 'scheduled',
      i18nKey: 'notice.maintenance.scheduled',
      params: { minutes: 1 },
      shutdownAt: NOON.getTime() + 61_000,
      remainingMs: 60_000,
      reason: 'update',
    });
    await play.say('server_notice', {
      kind: 'scheduled',
      i18nKey: 'notice.maintenance.scheduled',
      params: { minutes: 1 },
      shutdownAt: NOON.getTime() + 61_000,
      remainingMs: 59_000,
      reason: 'update',
    });
    await play.press('KeyC', 'character');
    await play.sayAll('it closes now', (room) => {
      room.emit('server_notice', { kind: 'closing', i18nKey: 'notice.maintenance.closing' });
      room.emit('error', { code: 4010, i18nKey: 'error.maintenance' });
      room.close();
    });
    play.server.refusals.push(4010);
    await play.wait(16_000, 'still closed');
    play.server.refusals.push(4500, 4500);
    await play.wait(32_000, 'the server is not even there');
    await play.button('.maintenance-screen__actions .button--primary');
    await play.arrive();
    await play.wait(1000);
    await play.sayAll('it closes again', (room) => {
      room.emit('error', { code: 4010, i18nKey: 'error.maintenance' });
      room.drop();
    });
    await play.button('.maintenance-screen__actions .button:not(.button--primary)');
    await play.wait(16_000, 'nobody waits for it any more');

    play = await world(trace, 'the maintenance is cancelled while the connection is down');
    await play.say('server_notice', {
      kind: 'scheduled',
      i18nKey: 'notice.maintenance.scheduled',
      params: { minutes: 1 },
      shutdownAt: NOON.getTime() + 61_000,
      remainingMs: 59_000,
      reason: 'update',
    });
    await play.look('the banner', '.maintenance-banner');
    await play.act('the connection is over', () => play.room.close());
    await play.look('the banner still counts', '.maintenance-banner');
    await play.wait(1000, 'a new room, and it says nothing');
    await play.arrive();
    await play.look('no banner', '.maintenance-banner');

    play = await world(trace, 'the tab is hidden, the page is left and found again');
    await play.act('hidden', () => play.page.setHidden(true));
    await play.act('visible', () => play.page.setHidden(false));
    await play.act('the page goes away', () => dispatch('window', 'pagehide'));
    await play.click('the ground meanwhile', { x: 50, z: 80 });
    await play.act('and comes back', () => dispatch('window', 'pageshow', { persisted: true }));
    await play.arrive();
    await play.act('shown once more', () => dispatch('window', 'pageshow', { persisted: true }));

    play = await world(trace, 'the server says that the page is too old');
    await play.sayAll('error 4001 and the end', (room) => {
      room.emit('error', { code: 4001, i18nKey: 'error.outdated_client' });
      room.close();
    });
    await play.wait(20_000, 'it does not try again');

    play = await world(trace, 'a new room forgets what was under way in the old one', {
      role: 'gm',
    });
    play.beatMs = 250;
    await play.quietly(async () => {
      await play.rightClick('a far creature', { x: 60, z: 60 });
      await play.press('Digit1', 'skill on an enemy');
    });
    await play.sayAll('much of everything', (room) => {
      const { seq } = play;
      const approach = { skillId: 'skill.heavy_blow', targetId: FAR_WOLF, seq };
      room.emit('skill_approach', { approach });
      room.emit('run_state', { run: true, locked: true });
      room.emit('sit_state', { sitting: true, regenFactor: 3 });
      room.emit('super_state', { speed: true, health: true, oneHit: false, speedFactor: 3 });
      room.emit('auto_attack', { target: FAR_WOLF });
      room.emit('effects', { entity: SELF, list: [webbed], moveFactor: 0.5 });
      room.emit('effects', { entity: FAR_WOLF, list: [webbed] });
      room.emit('cooldowns', {
        gcdMs: 0,
        gcdTotalMs: 0,
        entries: [{ skillId: 'skill.iron_skin', remainingMs: 60_000, totalMs: 60_000 }],
      });
      room.state.change('mobs', FAR_WOLF, { casting: 'skill.spark_rune', castMs: 5000 });
    });
    await play.lookAtBar();
    await play.act('the connection is over', () => play.room.close());
    await play.lookAtBar();
    await play.wait(1000, 'it joins again');
    await play.act('the server only says who it is', () => {
      const { room } = play;
      room.emit('welcome', WELCOME);
      room.emit('self', { entityId: SELF });
      room.state.add('players', player(SELF));
      play.world.pose = { ...MEADOW, heading: 0 };
      room.state.add('mobs', mob(FAR_WOLF, { x: 60, z: 60 }));
    });
    await play.act('the picture is complete', () => play.world.built());
    await play.lookAtBar();
    await play.click('the creature: nobody attacks it yet', { x: 60, z: 60 });
    await play.click('the ground: nobody sits', { x: 50, z: 80 });
    await play.hold('KeyW');
    await play.wait(300);
    await play.release('KeyW');
    await play.rightClick('the creature that was cast and rooted', { x: 60, z: 60 });
    await play.press('Digit1', 'skill on an enemy');
    await play.press('F10', 'the role is not known yet');
    await play.wait(700);

    play = await world(trace, 'a new room while something waits for its turn');
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('another one at once', { x: 60, z: 60 });
    await play.press('KeyR', 'walk');
    await play.press('KeyR', 'and run');
    await play.press('KeyR', 'and walk');
    await play.press('KeyV', 'sit');
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000, 'it joins again');
    await play.arrive();
    await play.press('KeyV', 'sit at once again');
    await play.click('the creature of before', { x: 32, z: 40 });
    await play.wait(1000);
  });

  /** A world that was left hears and sends nothing any more, whatever was under way. */
  file('leaving', async (trace) => {
    const leave = async (play: Play) => {
      await play.button('[data-testid="hud-menu-button"]');
      await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    };
    const play = await world(trace, 'leaving in the middle of everything', {
      role: 'gm',
      guide: true,
    });
    const { room } = play;
    await play.quietly(async () => {
      await play.press('Escape');
      await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
      await play.button('[data-testid="settings-tab-interface"]');
      await play.button('[data-testid="setting-monitor"]');
      await play.press('Escape');
      await play.press('Escape');
    });
    await play.sayAll('things that take time', () => {
      room.emit('hazard_state', { hazard: 'ember' });
      room.emit('event_state', {
        id: 'event.raid',
        kind: 'invasion',
        nameKey: 'event.raid.name',
        phase: 'announced',
        wave: 0,
        waves: 2,
        remainingMs: 60_000,
      });
      room.emit('server_notice', {
        kind: 'scheduled',
        i18nKey: 'notice.maintenance.scheduled',
        params: { minutes: 1 },
        shutdownAt: NOON.getTime() + 61_000,
        remainingMs: 60_000,
      });
      room.emit('super_state', { speed: true, health: false, oneHit: false, speedFactor: 3 });
      room.emit('inventory_delta', {
        revision: 2,
        reason: 'loot',
        upserted: [bagItem('bag:1', 'item.pelt', 2, 6)],
        removed: [],
        gained: [{ itemId: 'item.pelt', qty: 1 }],
      });
    });
    await play.press('KeyM', 'map of staff');
    await play.press('KeyM', 'map');
    await play.press('KeyC', 'character');
    for (const place of [1, 2, 3, 4, 5, 6]) {
      await play.act(`right click on place ${place} of the bar`, () =>
        play.context(`[data-slot="${place}"]`),
      );
    }
    await play.press('KeyR', 'walk');
    await play.press('KeyR', 'and run');
    await play.press('KeyR', 'and walk');
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('another one at once', { x: 60, z: 60 });
    await leave(play);
    await play.leftovers();
    await play.act('a late word of the old room', () => {
      room.emit('vitals', { hp: 1, maxHp: 100, mp: 1, maxMp: 50 });
      room.emit('npc_dialogue', greeting('npc.reeve'));
      room.emit('system_msg', { i18nKey: 'notice.event.success', params: { name: 'event' } });
      room.state.change('players', FRIEND, { x: 35 });
      room.state.remove('mobs', WOLF);
    });
    await play.wait(3000, 'nothing is sent');
    await play.leftovers();
    await play.button('[data-testid="lobby-enter"]');
    await play.arrive();
    await play.wait(1000);
    await play.lookAtBar();
    await leave(play);
    await play.wait(3000);
    await play.leftovers();
    await play.button('[data-testid="lobby-title"]');
    await play.button('[data-item="settings"]');
    await play.button('[data-testid="settings-tab-interface"]');
    await play.button('[data-testid="setting-minimapRotate"]');
  });

  /** What the mouse does with the HUD, and the numbers no other scene looks at. */
  file('hud', async (trace) => {
    let play = await world(trace, 'the buttons beside the bar and the small map');
    play.beatMs = 250;
    await play.lookAtBar();
    await play.button('[data-testid="basic-attack"]');
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.button('[data-testid="basic-attack"]');
    await play.button('[data-testid="basic-sit"]');
    await play.button('[data-slot="3"]');
    for (const id of ['character', 'skills', 'quests', 'character', 'character']) {
      await play.button(`[data-testid="hud-menu-${id}"]`);
    }
    await play.button('[data-testid="hud-menu-map"]');
    await play.press('Escape');
    await play.act('click the small map', () => play.clickOn('.nav-minimap__canvas'));
    await play.press('KeyM', 'map');

    play = await world(trace, 'the numbers of the character');
    play.beatMs = 250;
    await play.say('vitals', { hp: 20, maxHp: 100, mp: 1, maxMp: 50 });
    await play.lookAtBar();
    await play.press('KeyC', 'character');
    await play.say('stats', STATS);
    await play.look('the character window', '.character-window__stats');
    await play.say('progress', { level: 6, xp: 30, xpToNext: 120, sp: 4 });
    await play.look('the character window', '.character-window__stats');
    await play.look('the line of experience', '.xpbar');
    await play.lookAtBar();

    play = await world(trace, 'the bar and the skill book follow the server');
    play.beatMs = 250;
    await play.press('KeyK', 'skill book');
    await play.look('the skill book', '.hud__skills');
    await play.say('cooldowns', {
      gcdMs: 0,
      gcdTotalMs: 0,
      entries: [{ skillId: 'skill.iron_skin', remainingMs: 20_000, totalMs: 20_000 }],
    });
    await play.lookAtBar();
    await play.say('skills', { known: ['skill.heavy_blow', 'skill.battle_cry'] });
    await play.lookAtBar();
    await play.press('Digit4', 'a skill that is not learned');
    await play.look('the skill book', '.hud__skills');
    await play.say('progress', { level: 2, xp: 0, xpToNext: 50, sp: 0 });
    await play.lookAtBar();
    await play.look('the skill book', '.hud__skills');
    await play.say('hotbar', {
      slots: [
        { type: 'skill', id: 'skill.battle_cry' },
        { type: 'action', id: 'attack' },
        { type: 'action', id: 'sit' },
        ...new Array<null>(7).fill(null),
      ],
    });
    await play.lookAtBar();
    await play.look('the skill book', '.hud__skills');
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.press('Digit2', 'attack from the bar');
    await play.press('Digit3', 'sit from the bar');
    await play.say('hotbar', {
      slots: [null, ...new Array<null>(8).fill(null), { type: 'item', id: 'item.draught' }],
    });
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'loot',
      upserted: [bagItem('bag:0', 'item.draught', 1, 9)],
      removed: [],
    });
    await play.lookAtBar();
    play.beatMs = 0;
    for (const press of [1, 2, 3, 4, 5, 6]) {
      await play.act(`„Na lištu“, ${press}`, () => play.addFromBook());
    }
    await play.wait(1000, 'the rest goes out');
    await play.say('hotbar_rejected', {
      slot: 1,
      reason: 'unavailable',
      i18nKey: 'error.hotbar_unavailable',
    });
    await play.lookAtBar();
    for (const press of [1, 2, 3, 4, 5]) {
      await play.act(`„Na lištu“ until the bar is full, ${press}`, () => play.addFromBook());
      await play.wait(300);
    }

    play = await world(trace, 'the server refuses the bag');
    play.beatMs = 250;
    await play.press('Digit5', 'a draught');
    await play.say('inventory_rejected', {
      action: 'use',
      reason: 'cooldown',
      i18nKey: 'error.inventory.cooldown',
      params: { seconds: 5 },
    });
    await play.press('Digit5', 'too early');
    await play.lookAtBar();
    await play.say('self', { entityId: SELF });
    await play.press('Digit5', 'after another self');

    play = await world(trace, 'things of the bag');
    await play.press('KeyI', 'bag');
    const cell = (place: number) =>
      play.act(`click place ${place} of the bag`, () =>
        play.clickOn(`[data-testid="character-window"] .inv-slot[data-slot="bag:${place}"]`),
      );
    await cell(0);
    await play.act('„Na lištu“', () => play.textButton('ui.hotbar_item.to_bar'));
    await play.act('„Použít“', () => play.textButton('ui.inventory.action_use'));
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'use',
      upserted: [bagItem('bag:0', 'item.draught', 1, 2)],
      removed: [],
    });
    await cell(1);
    await play.act('„Zničit“', () => play.textButton('ui.inventory.action_destroy'));
    await play.press('Escape', 'the question');
    await play.rightClick('a drop', { x: 80, z: 60 });
    await play.wait(400);
    await play.act('click the name of the drop', () => play.world.clickDropName(DROP));
    await play.click('a friend', { x: 34, z: 44 });

    play = await world(trace, 'the monitor of performance', { role: 'gm' });
    await play.quietly(async () => {
      await play.button('[data-testid="hud-menu-button"]');
      await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
      await play.button('[data-testid="settings-tab-interface"]');
      await play.button('[data-testid="setting-monitor"]');
      await play.press('Escape');
      await play.press('Escape');
    });
    await play.say('server_perf', {
      tickMs: 3,
      tickMaxMs: 9,
      budgetMs: 100,
      players: 2,
      mobs: 50,
    });
    await play.wait(1000);
    await play.look('the monitor', '.perf');
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000);
    await play.look('the monitor', '.perf');

    play = await world(trace, 'who comes, casts and goes');
    await play.rightClick('a friend', { x: 34, z: 44 });
    await play.sayAll('the friend casts', (room) =>
      room.state.change('players', FRIEND, { casting: 'skill.spark_rune', castMs: 1500 }),
    );
    await play.sayAll('and does something else', (room) =>
      room.state.change('players', FRIEND, { casting: '', castMs: 0, hpPct: 50 }),
    );
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.sayAll('it casts too, and is held by a web', (room) => {
      room.state.change('mobs', WOLF, {
        casting: 'skill.spark_rune',
        castMs: 5000,
        targetId: FRIEND,
      });
      room.emit('effects', { entity: WOLF, list: [webbed] });
    });
    await play.look('the target', '.hud__target');
    await play.rightClick('a friend', { x: 34, z: 44 });
    await play.sayAll('the friend is out of sight', (room) => room.state.remove('players', FRIEND));
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.look('the target', '.hud__target');
    await play.sayAll('one more comes', (room) =>
      room.state.add('players', player(12, { name: 'Friend', x: 36, z: 46, targetId: FAR_WOLF })),
    );
    await play.chat('/assist Friend');
    await play.sayAll('its creature turns away', (room) =>
      room.state.change('mobs', FAR_WOLF, { targetId: 12 }),
    );
    await play.press('KeyT', 'nobody attacks me');

    play = await world(trace, 'the speed changes while a key is held');
    await play.hold('KeyW');
    await play.wait(200);
    await play.say('run_state', { run: true, locked: true });
    await play.say('effects', { entity: SELF, list: [], moveFactor: 0.5 });
    await play.say('steer_ack', steerAck(play.seq, { active: false, ended: 'immobile' }));
    await play.say('effects', { entity: SELF, list: [webbed], moveFactor: 1 });
    await play.say('effects', { entity: SELF, list: [], moveFactor: 1 });
    await play.wait(200);
    await play.say('move_rejected', {
      seq: play.seq,
      reason: 'immobile',
      i18nKey: 'error.move_immobile',
    });
    await play.wait(400);
    await play.press('KeyE', 'the key is still held');
    await play.release('KeyW');

    play = await world(trace, 'refusals on a long walk leave its marker');
    await longWalk(play);
    await play.wait(300);
    await play.click('a rock', { x: 5, z: 190 });
    await play.say('move_rejected', {
      seq: play.seq,
      reason: 'blocked',
      i18nKey: 'error.move_blocked',
    });
    await play.click('the smith', SMITH);
    await play.say('npc_rejected', {
      npcId: 'npc.smith',
      reason: 'too_far',
      i18nKey: 'error.npc.too_far',
      seq: play.seq,
    });
    await play.wait(3000);
    await play.say('loot_rejected', {
      lootId: DROP,
      reason: 'out_of_range',
      i18nKey: 'error.sit_stand_first',
    });
    await play.say('sit_state', { sitting: false, regenFactor: 1, reason: 'attacked' });
    await play.press('KeyM', 'map');
    await walkEnds(play);
    await play.press('KeyM', 'map');
    await play.stand('at its end', { x: 190, z: 190 });
    await walkEnds(play);

    play = await world(trace, 'other keys change every hint', { role: 'gm', guide: true });
    await play.press('KeyK', 'skill book');
    await play.quietly(async () => {
      await play.button('[data-testid="hud-menu-button"]');
      await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
      await play.button('[data-testid="settings-tab-controls"]');
    });
    await play.button('[data-testid="keys-classic"]');
    await play.lookAtBar();
    await play.look('the skill book', '.hud__skills');
    await play.look('the guide', '.tutorial-panel');
    await play.look('the tracked quests', '.quest-tracker');
    await play.quietly(() => play.button('[data-testid="settings-tab-interface"]'));
    await play.button('[data-testid="setting-showStatus"]');
    await play.press('Escape');
    await play.press('Escape');
    await play.hold('ShiftLeft');
    await play.wait(400);
    await play.release('ShiftLeft');
    await play.wait(400);
    await play.press('Equal', 'the small map nearer');
    await play.press('KeyM', 'map');
    await play.say('super_state', { speed: true, health: false, oneHit: false, speedFactor: 3 });
    await play.press('KeyM', 'map');
    await play.button('[data-testid="hud-super-speed"]');
    await play.say('super_state', { speed: false, health: false, oneHit: false, speedFactor: 1 });
  });

  /** Esc, a window, death and a new room end a drag; only letting go changes the bar. */
  file('drag', async (trace) => {
    const slot = (place: number) => `[data-slot="${place}"]`;
    let play = await world(trace, 'from place to place and off the bar');
    await play.act('lift the first place', () => play.lift(slot(1)));
    await play.act('let it go on the third', () => play.letGo(520, 850, slot(3)));
    await play.wait(600);
    await play.lookAtBar();
    await play.act('lift the second place', () => play.lift(slot(2)));
    await play.act('let it go in the world', () => play.letGo(600, 300));
    await play.wait(600);
    await play.lookAtBar();
    for (const [what, end] of Object.entries<(now: Play) => Promise<void>>({
      Esc: (now) => now.press('Escape'),
      'the map': (now) => now.press('KeyM'),
      'death, told by the message': (now) => now.say('died', { killerId: WOLF }),
      'death, seen in the state': (now) =>
        now.sayAll('the state says dead', (room) =>
          room.state.change('players', SELF, { dead: true, hpPct: 0 }),
        ),
      'the end of the connection': (now) =>
        now.act('the connection is over', () => now.room.close()),
    })) {
      play = await world(trace, `a drag is ended by ${what}`);
      await play.press('KeyC', 'character');
      await play.rightClick('a creature', { x: 32, z: 40 });
      await play.act('lift the first place', () => play.lift(slot(1)));
      await end(play);
      if (what === 'the end of the connection') await play.wait(1000, 'it joins again');
      await play.act('let it go in the world', () => play.letGo(600, 300));
      await play.wait(600);
    }
  });

  file('fight', async (trace) => {
    let play = await world(trace, 'attacks: at most four a second, the newest wins');
    await play.press('KeyE', 'attack without a target');
    await play.press('KeyT', 'who attacks me');
    await play.press('Tab', 'the next one');
    await play.press('Tab', 'and the next one');
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('another one', { x: 60, z: 60 });
    await play.click('the first one again', { x: 32, z: 40 });
    await play.wait(300);
    await play.say('auto_attack', { target: WOLF });
    await play.click('the same creature', { x: 32, z: 40 });
    await play.say('combat_rejected', {
      action: 'attack',
      reason: 'out_of_range',
      i18nKey: 'error.sit_stand_first',
    });
    await play.say('combat_rejected', {
      action: 'attack',
      reason: 'target_dead',
      i18nKey: 'error.target_dead',
    });
    await play.click('another one', { x: 60, z: 60 });
    await play.click('and back', { x: 32, z: 40 });
    await play.click('and there', { x: 60, z: 60 });
    await play.press('Escape', 'before the waiting attack goes out');
    await play.wait(300);

    await play.click('one', { x: 32, z: 40 });
    await play.click('two', { x: 60, z: 60 });
    await play.wait(400);
    await play.click('one', { x: 32, z: 40 });
    await play.click('two', { x: 60, z: 60 });
    await play.wait(400);

    play = await world(trace, 'a creature is chosen first and attacked by the second click', {
      settings: {
        version: SETTINGS_VERSION,
        controls: { ...DEFAULT_SETTINGS.controls, clickAttack: 'second_click' },
      },
    });
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('the same', { x: 32, z: 40 });

    play = await world(trace, 'blows', {
      diary: true,
      // With the switch on the wolf that attacks the character would be next („next-attacker“).
      settings: {
        version: SETTINGS_VERSION,
        controls: { ...DEFAULT_SETTINGS.controls, nextAttacker: false },
      },
    });
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.say('run_state', { run: true, locked: true });
    await play.sayAll('blows of one tick', (room) => {
      room.emit('combat_events', {
        tick: 10,
        events: [
          blow({}),
          blow({ miss: true, dmg: 0 }),
          blow({ src: SELF, dst: WOLF, crit: true, dmg: 20, skill: 'skill.heavy_blow' }),
          blow({ src: SELF, dst: SELF, dmg: 9, heal: true, periodic: true }),
          blow({ src: 0, dmg: 3, hazard: 'ember' }),
        ],
      });
      room.state.change('mobs', WOLF, { hpPct: 40, targetId: SELF });
    });
    await play.sayAll('the last blow', (room) => {
      room.emit('combat_events', {
        tick: 11,
        events: [blow({ src: SELF, dst: WOLF, dmg: 30, killed: true })],
      });
      room.emit('xp_gain', { xp: 12, sp: 1, source: WOLF });
      room.emit('level_up', { level: 6 });
      room.emit('progress', { level: 6, xp: 2, xpToNext: 120, sp: 1 });
      room.emit('skills', {
        known: [...(SKILLS.classes[CHARACTER.classId] ?? []), 'skill.battle_cry'],
      });
      room.state.change('mobs', WOLF, { hpPct: 0, dead: true });
      room.state.change('players', FRIEND, { level: 6 });
    });
    await play.wait(400);
    await play.sayAll('the body is gone', (room) => room.state.remove('mobs', WOLF));
    const falls = (room: FakeRoom) =>
      room.emit('combat_events', {
        tick: 90,
        events: [blow({ src: SELF, dst: FAR_WOLF, dmg: 30, killed: true })],
      });
    await play.sayAll('another one falls, the new level still shows', falls);
    await play.wait(6000);
    await play.sayAll('another one falls, no new level', falls);

    play = await world(trace, 'skills that do not go out');
    await play.press('Digit1', 'no target');
    await play.rightClick('a friend', { x: 34, z: 44 });
    await play.press('Digit1', 'a friend is no enemy');
    await play.press('Digit4', 'but can be helped');
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.wait(300);
    await play.press('Digit1');
    await play.press('Digit2', 'faster than four a second');
    await play.say('cooldowns', {
      gcdMs: 1000,
      gcdTotalMs: 1000,
      entries: [{ skillId: 'skill.heavy_blow', remainingMs: 6000, totalMs: 6000 }],
    });
    await play.wait(300);
    await play.press('Digit1', 'recharging');
    await play.press('Digit3', 'the global one');
    await play.wait(1000);
    await play.press('Digit2', 'a cast');
    await play.say('cast', { skillId: 'skill.spark_rune', targetId: WOLF, castMs: 1500 });
    await play.press('Digit3', 'while casting');
    await play.lookAtBar();
    await play.say('cast_end', {
      skillId: 'skill.spark_rune',
      result: 'interrupted',
      reason: 'moved',
    });
    await play.say('skill_rejected', {
      skillId: 'skill.spark_rune',
      reason: 'no_mana',
      i18nKey: 'error.skill_no_mana',
      seq: play.seq,
    });
    await play.sayAll('the creature dies', (room) =>
      room.state.change('mobs', WOLF, { hpPct: 0, dead: true }),
    );
    await play.press('Digit2', 'a dead target');

    play = await world(trace, 'the walk to a skill, replaced and refused');
    await play.rightClick('a far creature', { x: 60, z: 60 });
    await play.press('Digit1');
    const { seq } = play;
    const approach = { skillId: 'skill.heavy_blow', targetId: FAR_WOLF, seq };
    await play.say('skill_approach', { approach });
    await play.path({ x: 59, z: 59 });
    await play.wait(300);
    await play.press('Digit1', 'again on the way');
    await play.click('the ground', { x: 50, z: 80 });
    await play.say('skill_approach', { approach });
    await play.say('skill_approach', { approach: null });
    await play.wait(300);
    await play.press('Digit1');
    await play.say('skill_rejected', {
      skillId: 'skill.heavy_blow',
      reason: 'out_of_range',
      i18nKey: 'error.sit_stand_first',
      seq: play.seq,
    });

    play = await world(trace, 'the bar and the bag', { diary: true });
    await play.press('Digit6', 'the best draught');
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'use',
      upserted: [bagItem('bag:0', 'item.draught', 1, 2)],
      removed: [],
    });
    await play.press('Digit5', 'a draught of the bar, too early');
    await play.press('Digit7', 'none left');
    await play.press('Digit8', 'an empty place');
    await play.press('KeyK', 'skill book');
    await play.button('.skill-book__add');
    await play.act('right click on the first place of the bar', () => play.context('.action-slot'));
    await play.wait(400);
    await play.say('hotbar_rejected', {
      slot: 0,
      reason: 'unavailable',
      i18nKey: 'error.hotbar_unavailable',
    });
    await play.wait(400);
    await play.click('a drop', { x: 80, z: 60 });
    await play.say('loot_rejected', {
      lootId: DROP,
      reason: 'not_owner',
      i18nKey: 'error.loot.not_owner',
    });
    await play.sayAll('it is picked up', (room) => {
      room.emit('inventory_delta', {
        revision: 3,
        reason: 'loot',
        upserted: [bagItem('bag:1', 'item.pelt', 2, 6)],
        removed: [],
        gained: [{ itemId: 'item.pelt', qty: 1 }],
      });
      room.state.remove('loot', DROP);
    });

    play = await world(trace, 'words of the chat that are intents');
    await play.chat('/assist Player8');
    await play.chat('/assist Nobody');
    await play.chat('/sednout');
    await play.chat('ahoj');
    await play.hold('KeyW');
    await play.act('the chat takes the keys', () => {
      play.focusChat();
    });
    await play.wait(300);
    await play.press('Escape', 'in the text');

    play = await world(trace, 'no way to the target: the attack ends and says why, once');
    const noWay = async (id: number) => {
      await play.say('auto_attack', { target: id });
      await play.say('auto_attack', { target: null, reason: 'target_lost' });
      await play.wait(600);
    };
    await play.click('a creature', { x: 32, z: 40 });
    await noWay(WOLF);
    await play.press('KeyE', 'attack again');
    await noWay(WOLF);
    await play.wait(6000);
    await play.press('KeyE', 'attack once more');
    await play.say('auto_attack', { target: WOLF });
    await play.click('the ground', { x: 50, z: 80 });
    await play.say('auto_attack', { target: null, reason: 'target_lost' });
    await play.wait(600);
    await play.press('KeyE', 'and once more');
    await noWay(WOLF);
  });

  /** The own target dies and somebody else attacks the character (`features/combat/next-target.ts`). */
  file('next-attacker', async (trace) => {
    const THIRD = 23;
    /** One tick of the server: who dies, then the state. */
    const dies = (play: Play, ids: readonly number[], src = SELF) =>
      play.sayAll(`${ids.join(' and ')} dies`, (room) => {
        room.emit('auto_attack', { target: null, reason: 'target_died' });
        room.emit('combat_events', {
          tick: 20,
          events: ids.map((dst) => blow({ src, dst, dmg: 30, killed: true })),
        });
        for (const id of ids) {
          room.state.change('mobs', id, { hpPct: 0, dead: true, targetId: 0 });
        }
      });
    /** Three wolves around the character, the first one attacked by the player. */
    const fight = async (title: string, over: Visit = {}) => {
      const play = await world(trace, title, over);
      await play.quietly(async () => {
        await play.sayAll('they come', (room) => {
          room.state.change('mobs', WOLF, { targetId: SELF });
          room.state.add('mobs', mob(THIRD, { x: 33, z: 41, targetId: SELF }));
          room.emit('run_state', { run: true, locked: true });
        });
        await play.click('a creature', { x: 32, z: 40 });
        await play.say('auto_attack', { target: WOLF });
        await play.wait(1000);
      });
      return play;
    };

    let play = await fight('one after the other');
    await dies(play, [WOLF]);
    await play.press('Tab', 'out of habit: he stays');
    // The attack on him was still on its way: the player has not asked for it and hears no reason.
    await play.say('combat_rejected', {
      action: 'attack',
      reason: 'target_dead',
      i18nKey: 'error.target_dead',
    });
    await dies(play, [THIRD], FRIEND);
    await play.wait(300);
    // Nobody runs to him; the key for the loot meanwhile changes nothing.
    await play.press('KeyF', 'the loot');
    await play.wait(1200);
    await play.sayAll('the far one arrives', (room) =>
      room.state.change('mobs', FAR_WOLF, { x: 33, z: 42 }),
    );
    await play.wait(100);
    await play.say('auto_attack', { target: FAR_WOLF });
    await dies(play, [FAR_WOLF], 0);
    await play.wait(6000);

    play = await fight('two at once');
    await dies(play, [WOLF, THIRD]);

    play = await fight('the keys lead away: only selected');
    await play.hold('KeyW');
    await play.wait(300);
    await dies(play, [WOLF]);
    await play.wait(300);
    await play.release('KeyW');

    play = await fight('the player walks away');
    await play.click('the ground', { x: 50, z: 80 });
    await dies(play, [WOLF]);
    await play.wait(1000);

    play = await fight('Esc before it');
    await play.press('Escape', 'clear the target');
    await dies(play, [WOLF]);
    await play.wait(1000);

    play = await fight('nobody attacks, then somebody comes after the fight');
    await play.sayAll('the others go home', (room) => {
      for (const id of [THIRD, FAR_WOLF]) room.state.change('mobs', id, { targetId: 0 });
    });
    await dies(play, [WOLF]);
    await play.wait(1500);
    await play.say('run_state', { run: true, locked: false });
    await play.wait(500);
    await play.sayAll('one comes back', (room) =>
      room.state.change('mobs', THIRD, { targetId: SELF }),
    );
    await play.wait(500);
    await play.press('KeyE', 'attack');

    play = await fight('a cast for a friend is finished first');
    await play.press('Digit4', 'help');
    await play.say('cast', { skillId: 'skill.ward_rune', targetId: SELF, castMs: 1000 });
    await dies(play, [WOLF]);
    await play.wait(700);
    await play.say('cast_end', { skillId: 'skill.ward_rune', result: 'completed' });
    await play.wait(100);

    play = await fight('the character dies');
    await play.say('died', { killerId: THIRD, killerNameKey: 'mob.wolf.name' });
    await dies(play, [WOLF]);
    await play.wait(1000);

    play = await fight('the switch is off', {
      settings: {
        version: SETTINGS_VERSION,
        controls: { ...DEFAULT_SETTINGS.controls, nextAttacker: false },
      },
    });
    await dies(play, [WOLF]);
    await play.wait(1000);
  });

  file('people', async (trace) => {
    for (const [where, at] of [
      ['between everything', { x: 90, z: 40 }],
      ['near the reeve', { x: 21, z: 23 }],
      ['at the totem', SQUARE],
      ['at the herb', { x: 100, z: 21 }],
      ['where the label of the herb shows', { x: 100, z: 30 }],
      ['at the drop', { x: 80, z: 58 }],
      ['between the smith and a totem', { x: 62, z: 21.5 }],
      ['between a herb and a totem', { x: 101, z: 22 }],
      ['where the label of the herb is nearer than the totem', { x: 98.5, z: 23.2 }],
      ['where the totem is nearer than the label of the herb', { x: 101.5, z: 27.5 }],
    ] as const) {
      const play = await world(trace, `who gets the key F: ${where}`);
      await play.stand(where, at);
      await play.press('KeyF');
    }
    let play = await world(trace, 'who gets the key F: an object beside the smith');
    await play.say('quest_log', questLog({ active: [questEntry('quest.well')] }));
    await play.stand('between them', { x: 58, z: 21 });
    await play.press('KeyF');

    play = await world(trace, 'who gets the key F: a drop beside the reeve');
    await play.stand('near the reeve', { x: 21, z: 23 });
    await play.sayAll('a drop falls', (room) => room.state.add('loot', drop(41, { x: 20, z: 24 })));
    await play.press('Space');
    await play.sayAll('it belongs to the friend now', (room) =>
      room.state.change('loot', 41, { ownerId: FRIEND }),
    );
    await play.press('Space');

    play = await world(trace, 'the walk to a person and the talk');
    await play.click('the reeve', REEVE);
    await play.path(REEVE);
    await play.stand('at the reeve', { x: 21, z: 21 });
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.press('Digit3', '„Zeptat se“');
    await play.read();
    await play.press('Enter', 'a question');
    await play.say('npc_dialogue', {
      npcId: 'npc.reeve',
      node: 'answer',
      textKey: 'npc_text.answer',
      options: [{ id: 'bye', kind: 'end', textKey: 'npc_text.bye' }],
    });
    await play.click('the smith while he talks', SMITH);
    await play.say('npc_rejected', {
      npcId: 'npc.smith',
      reason: 'too_far',
      i18nKey: 'error.npc.too_far',
      seq: play.seq,
    });
    await play.press('Digit1', '„Úkoly“ from the answer');
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.say('npc_closed', { npcId: 'npc.reeve', reason: 'ended' });
    await play.click('the reeve', REEVE);
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.say('npc_closed', { npcId: 'npc.reeve', reason: 'attacked' });
    await play.say('sit_state', { sitting: true, regenFactor: 3 });
    await play.click('the smith', SMITH);
    await play.say('npc_rejected', {
      npcId: 'npc.smith',
      reason: 'sitting',
      i18nKey: 'error.sit_stand_first',
      seq: play.seq,
    });

    play = await world(trace, 'trades', { diary: true });
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.press('Digit2', '„Obchod“');
    await play.say('shop_open', wares());
    await play.press('KeyF', 'does nothing in a shop');
    await play.button('.shop-row[data-row="item.draught"]');
    await play.button('.shop-window .rl-btn--primary');
    await play.press('Enter', 'while the trade runs');
    await play.sayAll('the price is another one', (room) => {
      room.emit('shop_rejected', {
        action: 'buy',
        reason: 'price_changed',
        i18nKey: 'error.shop.price_changed',
      });
      room.emit('shop_open', wares(44));
    });
    await play.wait(600);
    await play.button('.shop-window .rl-btn--primary');
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'shop_buy',
      upserted: [bagItem('bag:0', 'item.draught', 1, 4)],
      removed: [],
      currency: 456,
      gained: [{ itemId: 'item.draught', qty: 1 }],
    });
    await play.wait(600);
    await play.press('KeyI', 'the bag of the shop');
    await play.button('.shop-cell[data-index="1"]');
    await play.button('.shop-window .rl-btn--primary');
    await play.sayAll('sold', (room) => {
      room.emit('inventory_delta', {
        revision: 3,
        reason: 'shop_sell',
        upserted: [],
        removed: ['bag:1'],
        currency: 486,
      });
      room.emit('shop_buyback_list', {
        npcId: 'npc.smith',
        entries: [{ entryId: '1-0', itemId: 'item.pelt', qty: 5, price: 30 }],
      });
    });
    await play.wait(600);
    await play.look('the shop', '.shop-window');
    await play.press('Escape');
    await play.say('npc_closed', { npcId: 'npc.smith', reason: 'ended' });

    play = await world(trace, 'a new weapon is put on in the shop, and refused');
    await play.quietly(async () => {
      await openWindow(play, 'shop');
      await play.say('shop_open', { ...wares(), offers: [{ itemId: 'item.axe', price: 100 }] });
    });
    await play.button('.shop-row[data-row="item.axe"]');
    await play.button('.shop-window .rl-btn--primary');
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'shop_buy',
      upserted: [bagItem('bag:2', 'item.axe', 9)],
      removed: [],
      currency: 400,
      gained: [{ itemId: 'item.axe', qty: 1 }],
    });
    await play.wait(600);
    await play.look('the shop', '.shop-deal');
    await play.press('Enter');
    await play.say('inventory_rejected', {
      action: 'equip',
      reason: 'level_too_low',
      i18nKey: 'error.inventory.level_too_low',
      params: { level: 9 },
    });
    await play.look('the shop', '.shop-deal');

    play = await world(trace, 'a refused trade and a blow in the shop');
    await play.quietly(() => openWindow(play, 'shop'));
    await play.button('.shop-row[data-row="item.club"]');
    await play.button('.shop-window .rl-btn--primary');
    await play.say('shop_rejected', {
      action: 'buy',
      reason: 'not_enough_gold',
      i18nKey: 'error.shop.not_enough_gold',
      params: { missing: 5 },
    });
    await play.say('npc_closed', { npcId: 'npc.smith', reason: 'attacked' });
  });

  file('talk', async (trace) => {
    const ready = (play: Play) =>
      play.sayAll('the herbs are picked', (room) =>
        room.emit('quest_update', {
          change: 'progress',
          questId: 'quest.herbs',
          entry: questEntry('quest.herbs', { counts: { a: 2 }, points: { a: [0, 1] } }),
        }),
      );
    const see = (play: Play) => play.look('the window', '.npc-dialogue');
    /** What the smith has beside the quests. */
    const smith = (...kinds: readonly ('shop' | 'goto')[]) => {
      const all = greeting('npc.smith');
      return {
        ...all,
        options: all.options.filter(
          ({ kind }) => kind === 'end' || (kind !== 'chest' && kinds.includes(kind)),
        ),
      };
    };
    const OWN_QUESTS = ['quest.stag', 'quest.well', 'quest.pelts'];
    const NO_QUESTS = questLog({
      done: [...OWN_QUESTS, ...Array.from({ length: 7 }, (_, at) => `quest.errand${at + 1}`)],
    });

    let play = await world(trace, 'somebody with something to hand in, and a held F');
    await play.quietly(() => ready(play));
    await play.stand('at the reeve', { x: 21, z: 21 });
    await play.hold('KeyF');
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await see(play);
    await play.act('F is still held', () => play.repeat('KeyF'));
    await play.release('KeyF');
    await play.press('KeyF', 'too early after the node');
    await play.wait(300);
    await play.act('F is held again', () => play.repeat('KeyF'));
    await play.press('KeyF', 'the lit row');
    await see(play);

    play = await world(trace, 'the tab keys from the paper of a quest');
    await play.quietly(async () => {
      await ready(play);
      await play.click('the reeve', REEVE);
      await play.say('npc_dialogue', greeting('npc.reeve'));
    });
    for (const [key, why] of [
      ['Digit3', '„Zeptat se“'],
      ['Digit1', '„Úkoly“'],
      ['Digit2', 'he has no shop'],
      ['Digit4', 'no tab, and not the action bar'],
    ] as const) {
      await play.press('Digit1');
      await play.read();
      await play.press('Enter', 'the paper');
      await play.press(key, why);
      await see(play);
    }

    play = await world(trace, 'the shop from the paper of a quest');
    await play.quietly(async () => {
      await play.click('the smith', SMITH);
      await play.say('npc_dialogue', greeting('npc.smith'));
      await play.read();
      await play.press('Enter', 'the paper');
    });
    await see(play);
    await play.press('Digit2', '„Obchod“');
    await play.say('shop_open', wares());

    play = await world(trace, 'a double tap on a quest does not take it');
    const row = '.npc-dialogue .rl-choice';
    const gold = '.npc-dialogue .rl-btn--primary';
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.act('a tap at once', () => play.tapOn(row));
    await play.read();
    await play.act('a double tap', () => {
      play.tapOn(row);
      play.tapOn(gold);
    });
    await see(play);
    await play.press('Enter', 'at once');
    await play.read();
    await play.act('a tap', () => play.tapOn(gold));

    play = await world(trace, 'the next question before the answer');
    await play.click('the smith', SMITH);
    const news = { id: 'news', kind: 'goto', textKey: 'npc_text.news' } as const;
    const two = {
      ...greeting('npc.smith'),
      options: [...greeting('npc.smith').options, news],
    };
    await play.say('npc_dialogue', two);
    await play.press('Digit3', '„Zeptat se“');
    await play.read();
    await play.press('Enter', 'a question');
    await play.press('ArrowDown');
    await play.press('Enter', 'the other one');
    await play.say('npc_dialogue', two);
    await play.say('npc_dialogue', { ...two, node: 'answer', textKey: 'npc_text.answer' });
    await see(play);

    play = await world(trace, 'somebody with only a shop');
    await play.quietly(() => play.say('quest_log', NO_QUESTS));
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', smith('shop'));
    await see(play);
    await play.press('Digit3', 'nothing to ask');
    await play.act('a tap on „Zeptat se“', () => play.tab('ui.npc.tab.ask'));
    await see(play);
    await play.wait(300);
    await play.press('KeyF', 'the one big button');
    await play.say('shop_open', wares());

    play = await world(trace, 'somebody with only questions');
    await play.quietly(() => play.say('quest_log', NO_QUESTS));
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', smith('goto'));
    await see(play);
    await play.press('Digit1', 'no quest');
    await play.press('Digit2', 'no shop');
    await play.read();
    await play.press('Enter', 'the question');
    await play.say('npc_dialogue', {
      ...smith('goto'),
      node: 'answer',
      textKey: 'npc_text.answer',
    });
    await see(play);
    await play.press('Digit3', 'back to the greeting');
    await see(play);

    play = await world(trace, 'the same node is sent again');
    await play.quietly(() => play.say('quest_log', questLog({ done: OWN_QUESTS })));
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.press('Digit3', '„Zeptat se“');
    await play.say('npc_dialogue', greeting('npc.smith'));
    await see(play);
    await play.press('Digit1', '„Úkoly“');
    await play.press('ArrowDown', 'the light goes to the second quest');
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.read();
    await play.press('Enter', 'the second quest');
    await play.say('npc_dialogue', greeting('npc.smith'));
    await see(play);

    for (const [why, end] of Object.entries({
      'a blow': () => play.say('npc_closed', { npcId: 'npc.smith', reason: 'attacked' }),
      'the key Esc': () => play.press('Escape'),
      '„Odejít“': () => play.button('.npc-dialogue .dlg-tab--leave'),
      'another window': () => play.press('KeyC'),
    } satisfies Record<string, () => Promise<void>>)) {
      play = await world(trace, `the talk ends on „Zeptat se“: ${why}`);
      const talk = async () => {
        await play.click('the smith', SMITH);
        await play.say('npc_dialogue', greeting('npc.smith'));
      };
      await play.quietly(async () => {
        await talk();
        await play.press('Digit3', '„Zeptat se“');
      });
      await end();
      await play.quietly(() => play.say('npc_closed', { npcId: 'npc.smith', reason: 'ended' }));
      await talk();
      await play.look('the tabs: it begins on „Úkoly“ again', '.dlg-tabs');
    }
  });

  file('quests', async (trace) => {
    let play = await world(
      trace,
      'an object is used, the quest is handed in and the next one comes',
      { diary: true },
    );
    await play.click('a herb', HERB);
    await play.path(HERB);
    await play.stand('at the herb', { x: 99, z: 20 });
    await play.say('quest_use_state', { objectId: 'herb', castMs: 2000, remainingMs: 2000 });
    await play.lookAtBar();
    await play.click('the herb while it is used', HERB);
    await play.sayAll('done', (room) => {
      room.emit('quest_use_state', {
        objectId: null,
        castMs: 0,
        remainingMs: 0,
        reason: 'done',
      });
      room.emit('quest_update', {
        change: 'progress',
        questId: 'quest.herbs',
        entry: questEntry('quest.herbs', { counts: { a: 1 }, points: { a: [0] } }),
      });
    });
    await play.wait(700);
    await play.sayAll('the second one', (room) =>
      room.emit('quest_update', {
        change: 'progress',
        questId: 'quest.herbs',
        entry: questEntry('quest.herbs', { counts: { a: 2 }, points: { a: [0, 1] } }),
      }),
    );
    await play.lookAtBar();
    await play.stand('at the reeve', { x: 21, z: 21 });
    await play.click('the reeve', REEVE);
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.read();
    await play.press('Enter', 'the quest');
    await play.read();
    await play.press('Enter', 'hand it in');
    await play.press('Enter', 'once more at once');
    await play.sayAll('the answers of the hand-in', (room) => {
      room.emit('inventory_delta', {
        revision: 2,
        reason: 'quest_reward',
        upserted: [bagItem('bag:0', 'item.draught', 1, 5)],
        removed: [],
        currency: 510,
        gained: [
          { itemId: 'currency.gold', qty: 10 },
          { itemId: 'item.draught', qty: 2 },
        ],
      });
      room.emit('level_up', { level: 6 });
      room.emit('progress', { level: 6, xp: 5, xpToNext: 120, sp: 5 });
      room.emit('skills', {
        known: [...(SKILLS.classes[CHARACTER.classId] ?? []), 'skill.battle_cry'],
      });
      room.emit('quest_completed', {
        questId: 'quest.herbs',
        period: '',
        xp: 100,
        sp: 5,
        currency: 10,
        items: [{ itemId: 'item.draught', qty: 2 }],
        next: 'quest.wolves',
      });
      // Whatever comes behind it must find the quest handed in.
      room.emit('auto_attack', { target: null });
    });
    await play.wait(600);
    await play.press('Enter', 'take the next one');
    await play.say('quest_update', {
      change: 'accepted',
      questId: 'quest.wolves',
      entry: questEntry('quest.wolves'),
    });
    await play.press('Escape');
    await play.press('Escape');
    await play.wait(6000, 'the wreath goes');

    play = await world(trace, 'the hand-in is refused, the log closes and opens');
    await play.sayAll('ready', (room) =>
      room.emit('quest_update', {
        change: 'progress',
        questId: 'quest.herbs',
        entry: questEntry('quest.herbs', { counts: { a: 2 }, points: { a: [0, 1] } }),
      }),
    );
    await play.click('the reeve', REEVE);
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.read();
    await play.press('Enter', 'the quest');
    await play.read();
    await play.press('Enter', 'hand it in');
    await play.say('quest_rejected', {
      action: 'turn_in',
      reason: 'busy',
      i18nKey: 'error.quest_busy',
      questId: 'quest.herbs',
    });
    await play.say('quest_log', questLog({ available: false }));
    await play.say('quest_log', questLog({ done: ['quest.herbs'] }));

    play = await world(trace, 'the window of the quests');
    await play.press('KeyJ', 'quests');
    await play.button('.jr-foot .rl-link');
    await play.press('Escape', 'the question');
    await play.button('.jr-foot .rl-link');
    await play.button('.jr-foot .rl-btn--danger');
    await play.say('quest_update', { change: 'abandoned', questId: 'quest.herbs', entry: null });
    await play.press('Escape', 'the window');
    await play.say('quest_rejected', {
      action: 'use',
      reason: 'sitting',
      i18nKey: 'error.sit_stand_first',
    });
    await play.say('quest_rejected', {
      action: 'use',
      reason: 'in_combat',
      i18nKey: 'error.quest_in_combat',
    });

    play = await world(trace, 'from the quests to the map, and a full bag');
    await play.press('KeyJ', 'quests');
    await play.act('„Ukázat na mapě“', () => play.textButton('ui.quests.show_on_map'));
    await play.press('KeyM', 'map');
    await play.sayAll('ready', (room) =>
      room.emit('quest_update', {
        change: 'progress',
        questId: 'quest.herbs',
        entry: questEntry('quest.herbs', { counts: { a: 2 }, points: { a: [0, 1] } }),
      }),
    );
    await play.click('the reeve', REEVE);
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.read();
    await play.press('Enter', 'the quest');
    await play.read();
    await play.press('Enter', 'hand it in');
    await play.say('quest_rejected', {
      action: 'turn_in',
      reason: 'bag_full',
      i18nKey: 'error.quest_bag_full',
      questId: 'quest.herbs',
    });
    await play.act('„Otevřít batoh“', () => play.textButton('ui.quests.open_bag'));

    play = await world(trace, 'the hunt for a rare creature', { diary: true });
    await play.say('quest_log', questLog({ active: [questEntry('quest.stag')] }));
    await play.say('rare_sighting', { mobId: 'mob.stag', entity: 77, at: { x: 150, z: 100 } });
    await play.say('rare_sighting', { mobId: 'mob.stag', entity: 77, at: { x: 140, z: 100 } });
    await play.say('rare_sighting', { mobId: 'mob.stag', entity: 77, at: null });
  });

  file('fame', async (trace) => {
    let play = await world(trace, 'the walk to a totem and the reading');
    await play.click('the totem', TOTEM);
    await play.path({ x: 39.1, z: 21.2 });
    await play.stand('half way', { x: 35, z: 30 });
    await play.stand('beside it', { x: 39.1, z: 21.2 });
    await play.wait(700);
    await play.click('the same totem', TOTEM);
    await play.button('.fame-window .rl-tab:not([aria-selected="true"])');
    await play.stand('a few steps away', { x: 37, z: 24 });
    await play.stand('too far', { x: 32, z: 27 });

    play = await world(trace, 'a rock lies where one would stop at the totem');
    await play.click('the totem beside the smith', { x: 63, z: 23 });

    play = await world(trace, 'the server does not give the list');
    play.api.once.set('GET /api/hall-of-fame', [{ status: 500, body: null }]);
    await play.stand('at the totem', SQUARE);
    await play.press('KeyF');
    await play.press('KeyF', 'the key is free while it is read');

    play = await world(trace, 'in a fight');
    await play.stand('at the totem', SQUARE);
    await play.say('run_state', { run: true, locked: true });
    await play.click('the totem', TOTEM);
    await play.press('KeyF');
    await play.sayAll('a drop lies near', (room) =>
      room.state.add('loot', drop(41, { x: 48, z: 21 })),
    );
    await play.press('KeyF');

    play = await world(trace, 'on the way when the fight starts');
    await play.click('the totem', TOTEM);
    await play.say('run_state', { run: true, locked: true });
    await play.stand('beside it', SQUARE);

    play = await world(trace, 'a skill makes the character walk while it is read');
    await play.stand('at the totem', SQUARE);
    await play.rightClick('a far creature', { x: 60, z: 60 });
    await play.press('Digit1', 'skill on an enemy');
    await play.click('the totem', TOTEM);
    await play.say('skill_approach', {
      approach: { skillId: 'skill.heavy_blow', targetId: FAR_WOLF, seq: play.seq },
    });

    play = await world(trace, 'blows while it is read');
    const read = async () => {
      await play.stand('at the totem', SQUARE);
      await play.click('the totem', TOTEM);
    };
    await play.quietly(read);
    await play.say('combat_events', {
      tick: 1,
      events: [blow({ dst: SELF, heal: true }), blow({ src: SELF, dst: WOLF, periodic: true })],
    });
    await play.say('combat_events', { tick: 2, events: [blow({ src: SELF, dst: WOLF })] });
    await play.wait(700);
    await play.quietly(read);
    await play.say('combat_events', { tick: 3, events: [blow({ src: 0, hazard: 'ember' })] });

    play = await world(trace, 'staff that cannot be hurt reads on', { role: 'gm' });
    await play.say('super_state', { speed: false, health: true, oneHit: false, speedFactor: 1 });
    await play.quietly(read);
    await play.say('combat_events', { tick: 2, events: [blow({})] });

    play = await world(trace, 'who comes running stops first');
    await play.sayAll('it runs past', (room) => {
      room.state.change('players', SELF, { ...SQUARE, moving: true });
      play.world.pose = { ...SQUARE, heading: 0 };
    });
    await play.press('KeyF');
  });

  file('staff', async (trace) => {
    const everybody: ServerMessages['gm_map'] = {
      zoneId: ZONE,
      entries: [
        { id: FRIEND, name: 'Player8', level: 5, x: 34, z: 44 },
        { id: 9, name: 'Player9', level: 7, x: 70, z: 60 },
        { id: 10, name: 'Bot10', level: 3, x: 20, z: 70, bot: true },
      ],
    };
    let play = await world(trace, 'everybody on the atlas', { role: 'gm' });
    await play.press('KeyM', 'map');
    await play.say('gm_map', everybody);
    await play.wait(300);
    await play.wait(6500, 'the list stops coming');
    await play.press('KeyM', 'map');
    await play.press('KeyM', 'map at once again');
    await play.wait(1000);
    await play.say('gm_result', {
      cmd: 'map_watch',
      ok: false,
      reason: 'map_unavailable',
      i18nKey: 'ui.gm.result.map_unavailable',
    });
    await play.press('Escape');

    play = await world(trace, 'a new connection and a lost role with the open atlas', {
      role: 'gm',
    });
    await play.press('KeyM', 'map');
    await play.wait(300);
    await play.say('self', { entityId: SELF });
    await play.say('chat_status', { role: 'gm', mutedUntil: null });
    await play.wait(1000);
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1000);
    await play.arrive({ role: 'gm' });
    await play.wait(1000);
    await play.say('chat_status', { role: 'player', mutedUntil: null });
    await play.say('gm_map', everybody);
    await play.wait(300);

    play = await world(trace, 'the jump ends what was under way', { role: 'gm' });
    await play.click('the totem', TOTEM);
    await play.path(SQUARE);
    await play.say('gm_result', { cmd: 'travel', ok: true, i18nKey: 'ui.gm.result.travel' });
    await play.stand('at the totem', SQUARE);

    play = await world(trace, 'the jump ends a fight and a long walk', { role: 'gm' });
    await longWalk(play);
    await play.wait(300);
    await play.click('a creature', { x: 32, z: 40 });
    await play.click('another one at once', { x: 60, z: 60 });
    await play.say('gm_result', { cmd: 'travel', ok: true, i18nKey: 'ui.gm.result.travel' });
    await play.wait(400);
    await play.sayAll('it stands', (room) => room.state.change('players', SELF, { moving: false }));
    await walkEnds(play);

    play = await world(trace, 'the role comes while the menu is open');
    await play.button('[data-testid="hud-menu-button"]');
    await play.look('the menu', '.overlay--menu');
    await play.say('chat_status', { role: 'gm', mutedUntil: null });
    await play.look('the menu', '.overlay--menu');
    await play.press('Escape');
    await play.chat('/gm super rychlost');
    await play.say('super_state', { speed: true, health: false, oneHit: false, speedFactor: 3 });
    await play.chat('/gm super rychlost');

    play = await world(trace, 'a player opens the atlas');
    await play.press('KeyM', 'map');
    await play.wait(300);
    await play.clickAtlas(100, 60);
    await play.press('KeyM', 'map');
    await play.press('F10', 'the panel of staff');

    play = await world(trace, 'the panel, the test mode and the walk by the atlas', { role: 'gm' });
    await play.press('F10', 'the panel of staff');
    await play.say('gm_who', {
      zoneId: ZONE,
      total: 1,
      truncated: false,
      players: [
        {
          entityId: 9,
          name: 'Player9',
          level: 7,
          classId: CHARACTER.classId,
          areaKey: 'area.trace.town',
          role: 'player',
          mutedUntil: null,
          dead: false,
        },
      ],
    });
    await play.press('F10', 'the panel of staff');
    await play.press('Escape');
    await play.act('„Správa hry“ in the menu', () => play.menuItem('ui.admin.menu_item'));
    await play.press('Escape');
    await play.press('Escape');
    await play.hold('KeyW');
    await play.say('super_state', { speed: true, health: false, oneHit: false, speedFactor: 3 });
    await play.release('KeyW');
    await play.press('KeyM', 'map');
    await play.wait(300);
    await play.clickAtlas(100, 60);
    await play.clickAtlas(110, 60);
    await play.wait(300);
    await play.say('move_rejected', {
      seq: play.seq,
      reason: 'blocked',
      i18nKey: 'error.move_blocked',
    });
    await play.act('a stone in the list', () => play.stone('waystone.far'));
    await play.sayAll('the jump', (room) => {
      room.emit('gm_result', { cmd: 'travel', ok: true, i18nKey: 'ui.gm.result.travel' });
      room.state.change('players', SELF, { x: 178, z: 60 });
      play.world.pose = { x: 178, z: 60, heading: 0 };
    });
    await play.act('the figure is drawn elsewhere', () => play.world.jumped());
    await play.act('that place is built', () => play.world.built());
    await play.wait(400);
    await play.press('F10', 'the panel of staff');
    await play.say('chat_status', { role: 'player', mutedUntil: null });
  });

  file('areas', async (trace) => {
    let play = await world(trace, 'the trip from stone to stone', {
      stones: ['near'],
      diary: true,
    });
    await play.say('discovery_found', { kind: 'waystone', id: 'far', xp: 0 });
    await play.stand('at the waystone', STONE);
    await play.wait(300);
    await play.wait(6000, 'the discovery goes');
    await play.button('.travel-panel__go');
    await play.say('travel_state', { to: 'far', castMs: 4000, remainingMs: 4000, cooldownMs: 0 });
    await play.wait(3900);
    await play.sayAll('arrived', (room) => {
      room.emit('travel_state', {
        to: null,
        castMs: 0,
        remainingMs: 0,
        cooldownMs: 60_000,
        reason: 'arrived',
      });
      room.state.change('players', SELF, { x: 178, z: 60 });
      play.world.pose = { x: 178, z: 60, heading: 0 };
      play.world.jumped();
    });
    await play.act('that place is built', () => play.world.built());
    await play.wait(400);
    await play.button('.travel-panel__go');
    await play.say('travel_rejected', {
      reason: 'cooldown',
      i18nKey: 'error.travel_cooldown',
      params: { seconds: 59 },
    });

    play = await world(trace, 'the trip is interrupted, and one from the atlas');
    await play.quietly(async () => {
      await play.stand('at the waystone', STONE);
      await play.wait(300);
    });
    await play.button('.travel-panel__go');
    await play.say('travel_state', { to: 'far', castMs: 4000, remainingMs: 4000, cooldownMs: 0 });
    await play.say('travel_state', {
      to: null,
      castMs: 0,
      remainingMs: 0,
      cooldownMs: 0,
      reason: 'attacked',
    });
    await play.press('KeyM', 'map');
    await play.act('a stone in the list', () => play.stone('waystone.far'));
    await play.say('travel_state', { to: 'far', castMs: 4000, remainingMs: 4000, cooldownMs: 0 });
    await play.wait(3900, 'the veil falls');
    await play.say('travel_state', {
      to: null,
      castMs: 0,
      remainingMs: 0,
      cooldownMs: 0,
      reason: 'attacked',
    });
    await play.wait(2000, 'and is taken away');

    play = await world(trace, 'a hidden place with a view', { diary: true });
    await play.stand('under the arch', { x: 175, z: 175 });
    await play.say('discovery_found', { kind: 'landmark', id: 'arch', xp: 30 });
    await play.wait(1000);
    await play.press('KeyX', 'any key ends the view');

    play = await world(trace, 'ground that burns', { diary: true });
    await play.say('hazard_state', { hazard: 'ember' });
    await play.say('combat_events', { tick: 3, events: [blow({ src: 0, hazard: 'ember' })] });
    await play.say('hazard_state', { hazard: null });
    await play.say('hazard_state', { hazard: 'ember' });
    await play.say('died', { killerId: null, hazard: 'ember' });
    await play.sayAll('the state says dead', (room) =>
      room.state.change('players', SELF, { dead: true, hpPct: 0 }),
    );

    play = await world(trace, 'an invasion and more experience', { diary: true });
    const raid = { id: 'event.raid', kind: 'invasion', nameKey: 'event.raid.name' } as const;
    await play.say('event_state', {
      ...raid,
      phase: 'announced',
      wave: 0,
      waves: 2,
      remainingMs: 60_000,
    });
    await play.say('event_state', { ...raid, phase: 'running', wave: 1, waves: 2, mobsLeft: 5 });
    await play.say('event_progress', { id: 'event.raid', share: 0.25, eligible: true });
    await play.say('system_msg', {
      i18nKey: 'notice.event.success',
      params: { name: 'event.raid.name' },
    });
    await play.say('event_state', { ...raid, phase: 'success', outcome: 'success' });
    await play.say('event_reward', {
      id: 'event.raid',
      nameKey: 'event.raid.name',
      xp: 40,
      sp: 2,
      currency: 5,
      items: [{ itemId: 'item.draught', qty: 1 }],
    });
    await play.say('event_state', { ...raid, phase: 'ended', outcome: 'success' });
    await play.say('event_state', {
      id: 'xp_boost',
      kind: 'xp_boost',
      nameKey: 'event.xp_boost.name',
      phase: 'running',
      xpFactor: 2,
      xpSource: 'schedule',
    });
    await play.say('hazard_state', { hazard: 'ember' });
    await play.act('the connection is over', () => play.room.close());
  });

  file('settings', async (trace) => {
    let play = await world(trace, 'settings changed in the world', { role: 'gm' });
    await play.stand('near the reeve', { x: 21, z: 23 });
    await play.press('Escape');
    await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
    await play.button('[data-testid="settings-tab-controls"]');
    await play.button('[data-testid="setting-auto-loot"]');
    await play.button('[data-testid="setting-auto-loot"]');
    await play.button('[data-testid="setting-auto-loot"]');
    await play.button('[data-testid="setting-auto-loot"]');
    await play.wait(1000, 'the last word goes out');
    await play.button('[data-testid="setting-auto-loot"]');
    await play.button('[data-testid="keys-classic"]');
    await play.button('[data-testid="settings-tab-interface"]');
    await play.button('[data-testid="setting-monitor"]');
    await play.press('Escape');
    await play.press('Escape');
    await play.wait(1000);
    await play.press('KeyF', 'of the old keys');
    await play.press('KeyG', 'of the classic ones');
    await play.press('F10', 'the panel of staff');
    await play.press('F10', 'the panel of staff');
    await play.wait(300);
    await play.stand('at the totem', SQUARE);
    await play.wait(300);

    closePage();
    const old = new Play(trace, 'a player of an older release is told what has changed', {
      settings: { version: 2, controls: { alwaysRun: false, bindings: { stop: ['KeyS', null] } } },
    });
    await old.quietly(async () => {
      await old.lobby();
      await old.button('[data-testid="lobby-enter"]');
    });
    await old.arrive();
    await old.wait(300);

    play = await world(trace, 'own keys become the common ones', {
      settings: {
        version: SETTINGS_VERSION,
        controls: {
          ...DEFAULT_SETTINGS.controls,
          bindings: {
            ...DEFAULT_SETTINGS.controls.bindings,
            character: ['KeyL', null],
            skill_book: ['KeyO', null],
            quest_journal: ['KeyP', null],
            hotbar_1: ['KeyZ', null],
          },
        },
        interface: { ...DEFAULT_SETTINGS.interface, showStatus: false },
      },
    });
    await play.lookAtBar();
    await play.look('the box of the status', '.hud__info');
    await play.look('the tracked quests', '.quest-tracker');
    await play.press('KeyP', 'quests');
    await play.press('KeyO', 'skill book');
    await play.button('[data-testid="hud-menu-button"]');
    await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
    await play.button('[data-testid="settings-tab-controls"]');
    await play.button('[data-testid="keys-default"]');
    await play.act('„Přepsat“', () => play.textButton('ui.keys.overwrite'));
    await play.lookAtBar();
    await play.look('the tracked quests', '.quest-tracker');

    play = await world(trace, 'the camera and the mouse');
    await play.act('the right button drags', () => {
      const at = play.world.screen(MEADOW);
      dispatch(play.page.canvas, 'pointerdown', { button: 2, buttons: 2, pointerId: 1, ...at });
      for (const target of [play.page.canvas, 'window'] as const) {
        dispatch(target, 'pointermove', {
          button: -1,
          buttons: 2,
          pointerId: 1,
          movementX: 40,
          movementY: 20,
          clientX: at.clientX + 40,
          clientY: at.clientY + 20,
        });
      }
    });
    await play.act('it is let go', () =>
      dispatch(play.page.canvas, 'pointerup', {
        button: 2,
        pointerId: 1,
        clientX: 40,
        clientY: 20,
      }),
    );
    await play.hold('ArrowLeft');
    await play.release('ArrowLeft');
    await play.hold('ArrowUp');
    await play.release('ArrowUp');

    play = await world(trace, 'the report of a fault');
    await play.stand('near the reeve', { x: 21, z: 23 });
    await play.press('Escape');
    await play.act('„Zpětná vazba“', () => play.menuItem('ui.bug_report.menu_item'));
    play.api.once.set('POST /api/bug-report', [
      { status: 201, body: { id: '00000000-0000-4000-8000-0000000000b1' } },
    ]);
    await play.act('the text', () => play.write('.overlay textarea', 'Something is wrong here.'));
    await play.button('.overlay--center button[type="submit"]');
    await play.press('Escape');
    await play.press('Escape');

    play = await world(trace, 'the guide of the first steps', { guide: true });
    await play.hold('KeyW');
    await play.stand('a step further', { x: 30, z: 39 });
    await play.stand('two steps further', { x: 30, z: 37.5 });
    await play.release('KeyW');
    await play.wait(3000);
    await play.press('Tab', 'a target');
    await play.wait(3000);
    await play.press('KeyE', 'attack');
    await play.say('auto_attack', { target: WOLF });
    await play.wait(3000);
    await play.press('KeyM', 'map');
    await play.press('KeyM', 'map');
    await play.wait(3000);
    await play.press('KeyC', 'character');
    await play.wait(3000);
    await play.click('the reeve', REEVE);
    await play.say('npc_dialogue', greeting('npc.reeve'));
    await play.wait(3000);
    await play.button('[data-testid="hud-menu-button"]');
    await play.act('„Nastavení“', () => play.menuItem('ui.menu.settings'));
    await play.button('[data-testid="settings-tab-controls"]');
    await play.act('„Spustit průvodce znovu“', () => play.textButton('ui.tutorial.restart'));
  });

  /** Release 20261224.1900: signing out asks first, the lobby knows who was played last, two more parts of the account. */
  file('account', async (trace) => {
    const cards = async (play: Play) => {
      await play.look('the characters', '.lobby-list');
    };
    const out = new Play(trace, 'signing out asks first');
    await out.quietly(() => out.lobby());
    await out.button('[data-testid="lobby-title"]');
    await out.button('[data-item="logout"]');
    await out.press('Escape', 'the question');
    await out.button('[data-item="logout"]');
    await out.press('Enter', 'on the button that has the focus');
    await out.button('[data-item="logout"]');
    await out.button('[data-testid="logout-confirm"]');
    await out.look('the title', '.title');
    await out.wait(3000, 'short timers run out');
    await out.leftovers();

    closePage();
    const unconfirmed = new Play(trace, 'signing out before the e-mail is confirmed');
    unconfirmed.api.once.set('POST /api/auth/refresh', [
      {
        status: 200,
        body: { ...SESSION, account: { ...SESSION.account, emailVerified: false } },
      },
    ]);
    await unconfirmed.lobby();
    await unconfirmed.act('„Odhlásit se“', () => unconfirmed.textButton('ui.auth.logout'));
    await unconfirmed.button('[data-testid="logout-cancel"]');
    await unconfirmed.act('„Odhlásit se“', () => unconfirmed.textButton('ui.auth.logout'));
    await unconfirmed.button('[data-testid="logout-confirm"]');

    closePage();
    const lobby = new Play(trace, 'the lobby begins with the character played last');
    const one = (index: number, lastPlayedAt?: string) => ({
      ...CHARACTER,
      id: CHARACTER.id.replace(/1$/u, String(index)),
      name: `Trace${index}`,
      ...(lastPlayedAt === undefined ? {} : { lastPlayedAt }),
    });
    const played = '2026-12-20T10:00:00.000Z';
    const list = [one(1, '2026-12-01T10:00:00.000Z'), one(2, played), one(3)];
    const answer = { status: 200, body: { characters: list, maxCharacters: 3 } };
    lobby.api.once.set('GET /api/characters', [answer, answer, answer]);
    await lobby.lobby();
    await cards(lobby);
    await lobby.act('the third card', () => lobby.clickOn('[id="lobby-character-2"]'));
    await lobby.button('[data-testid="lobby-title"]');
    await lobby.button('[data-item="continue"]');
    await cards(lobby);
    await lobby.button('[data-testid="lobby-enter"]');
    await lobby.arrive();
    await lobby.press('Escape');
    await lobby.act('„Opustit svět“', () => lobby.menuItem('ui.menu.leave'));
    await cards(lobby);

    closePage();
    const home = new Play(trace, 'volumes, the size and the monitor come from the account');
    const { audio } = DEFAULT_SETTINGS;
    const size = () => {
      const { style } = document.documentElement;
      trace.log(`size of the interface: ${style.getPropertyValue('--ui-scale')}`);
    };
    home.api.kept = [
      {
        section: 'audio',
        format: 1,
        ageMs: 60_000,
        data: { ...audio, music: { volume: 15, muted: true } },
      },
      { section: 'display', format: 1, ageMs: 60_000, data: { uiScale: 1.2, monitor: true } },
    ];
    await home.lobby();
    await home.act('how large everything is', size);
    await home.button('[data-testid="lobby-enter"]');
    await home.arrive();
    await home.press('Escape');
    await home.act('„Nastavení“', () => home.menuItem('ui.menu.settings'));
    const music = '.settings__row--music .settings__range';
    const scale = '[data-testid="settings-panel-interface"] .settings__range';
    for (const volume of ['30', '45', '60']) {
      await home.act(`the music to ${volume}`, () => home.write(music, volume));
      await home.wait(500);
    }
    await home.wait(1000, 'the slider still waits');
    await home.wait(600, 'and goes out once');
    await home.button('[data-testid="settings-tab-interface"]');
    await home.act('the size of the interface', () => {
      home.write(scale, '0.9');
      home.changed(scale);
      size();
    });
    await home.button('[data-testid="setting-monitor"]');
    await home.wait(2100, 'both go out together');
    const { length: before } = home.api.asked;
    await home.quietly(async () => {
      for (let volume = 0; volume < 24; volume++) {
        await home.act('on and on', () => home.write(music, String(volume)));
        await home.wait(500);
      }
    });
    await home.act('a slider that never rested for twelve seconds', () => {
      for (const request of home.api.asked.slice(before)) trace.log(`went out: ${request}`);
    });

    closePage();
    const old = new Play(trace, 'volumes of this browser from before belong to who signs in', {
      settings: {
        ...DEFAULT_SETTINGS,
        audio: { ...audio, master: { volume: 25, muted: false } },
        interface: { ...DEFAULT_SETTINGS.interface, showLocation: true },
      },
    });
    old.api.kept = [];
    await old.lobby();
    await old.wait(2100);

    closePage();
    const other = new Play(trace, 'also when somebody else was signed in here last', {
      settings: {
        ...DEFAULT_SETTINGS,
        audio: { ...audio, master: { volume: 25, muted: false } },
        camera: { ...DEFAULT_SETTINGS.camera, autoFollow: false },
      },
      records: {
        'ronnage.sync.v1': JSON.stringify({
          v: 1,
          owner: '00000000-0000-4000-8000-0000000000a2',
          sections: { camera: { changedAt: NOON.getTime() - 1000, dirty: false } },
          parked: {},
        }),
      },
    });
    other.api.kept = [];
    await other.lobby();
  });

  /** G1: „Hrát jako host“ and everything a guest meets that a player does not. */
  file('guest', async (trace) => {
    const GUEST: AccountView = {
      id: SESSION.account.id,
      email: '',
      emailVerified: false,
      guest: true,
    };
    const PENDING: AccountView = { ...GUEST, pendingEmail: 'novy@example.test' };
    const HOST: CharacterSummary = { ...CHARACTER, name: 'HostTichýRys', nameGiven: true };
    const no = (status: number, code: string, params?: Record<string, number>) => ({
      status,
      body: { error: { code, i18nKey: `error.${code}`, ...(params && { params }) } },
    });
    const GONE = no(401, 'session_expired');
    /** What the server says once he is one, and once he is a player. */
    const isGuest = (play: Play, account: AccountView = GUEST) =>
      Object.assign(play.api.answers, {
        'GET /api/auth/me': { account },
        'POST /api/auth/refresh': { ...SESSION, account },
        'GET /api/characters': { characters: [HOST], maxCharacters: 1 },
      });
    const isPlayer = (play: Play) => {
      const account = { ...SESSION.account, email: 'novy@example.test' };
      Object.assign(play.api.answers, {
        'GET /api/auth/me': { account },
        'POST /api/auth/refresh': { ...SESSION, account },
        'GET /api/characters': { characters: [HOST], maxCharacters: 3 },
      });
    };
    const page = (title: string, over: Visit = {}, open = true) => {
      closePage();
      const play = new Play(trace, title, over);
      play.api.answers['GET /api/meta'] = { ...META, guests: { open } };
      return play;
    };
    /** A browser with the key of a guest, in his lobby. */
    const guest = async (title: string, over: Visit = {}, account: AccountView = GUEST) => {
      const play = page(title, over);
      isGuest(play, account);
      await play.quietly(() => play.lobby());
      return play;
    };
    /** Nobody is signed in, „Jak chceš hrát?“ is open. */
    const visitor = async (title: string, open = true) => {
      const play = page(title, {}, open);
      play.api.answers['POST /api/guest'] = { ...SESSION, account: GUEST, character: HOST };
      play.api.once.set('POST /api/auth/refresh', [GONE, GONE]);
      await play.quietly(async () => {
        await play.load();
        await play.button('[data-item="play"]');
      });
      return play;
    };
    const fill = (play: Play, email: string) => {
      play.write('[name="email"]', email);
      play.write('[name="password"]', 'dlouhe-heslo-1');
      play.write('[name="password_confirm"]', 'dlouhe-heslo-1');
    };
    const send = (play: Play) => play.button('#auth-form [type="submit"]');
    const reads = (play: Play) => play.look('what he reads', '.lobby-area--guest');
    const menu = async (play: Play, item: string) => {
      await play.press('Escape');
      await play.act(`„${item}“`, () => play.menuItem(item));
    };

    let play = page('from „Hrát“ into the world');
    play.api.answers['POST /api/guest'] = { ...SESSION, account: GUEST, character: HOST };
    play.api.once.set('POST /api/auth/refresh', [GONE, GONE]);
    await play.load();
    await play.look('the title', '.title');
    await play.button('[data-item="play"]');
    await play.look('the choice', '.entry');
    await play.press('Escape');
    await play.button('[data-item="play"]');
    await play.button('[data-item="guest"]');
    await play.look('the creation', '.lobby');
    await play.press('Escape');
    await play.button('[data-item="guest"]');
    await play.button('[data-testid="lobby-create-submit"]');
    await play.arrive();
    await play.look('the chat', '.chat');
    await play.press('Enter', 'which would open the chat');
    await play.say('system_msg', { i18nKey: 'system.welcome' });
    await play.stand('at the totem', SQUARE);
    await play.press('KeyF');
    await play.look('the hall of fame', '.fame-window');
    await play.press('Escape');
    await play.press('Escape');
    await play.look('the game menu', '.game-menu');
    isGuest(play);
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    await play.look('his lobby', '.lobby');
    await play.button('[data-testid="lobby-title"]');
    await play.look('the title', '.title');

    play = await visitor('the door closes while he chooses his looks');
    await play.button('[data-item="guest"]');
    play.api.once.set('POST /api/guest', [no(403, 'guest_closed')]);
    await play.button('[data-testid="lobby-create-submit"]');
    await reads(play);
    await play.button('[data-testid="lobby-back"]');
    await play.look('the choice', '.entry');
    await play.button('[data-item="register"]');
    await play.look('the form', '.panel');

    play = await visitor('the staff keeps the door closed', false);
    await play.look('the choice', '.entry');
    await play.button('[data-item="login"]');
    await play.look('the form', '.panel');

    play = await visitor('enough guests for today, then the server is away');
    await play.button('[data-item="guest"]');
    play.api.once.set('POST /api/guest', [no(429, 'guest_limit'), null]);
    play.api.once.set('POST /api/auth/refresh', [GONE, GONE, null]);
    for (let n = 0; n < 3; n++) {
      await play.button('[data-testid="lobby-create-submit"]');
      await reads(play);
    }

    play = await visitor('his address had its guests for today: no word of too many attempts');
    await play.button('[data-item="guest"]');
    play.api.once.set('POST /api/auth/refresh', [GONE]);
    play.api.once.set('POST /api/guest', [no(429, 'rate_limited', { retryAfterS: 86_375 })]);
    await play.button('[data-testid="lobby-create-submit"]');
    await reads(play);

    play = await visitor('another tab signed in meanwhile: no guest is made');
    await play.button('[data-item="guest"]');
    play.api.once.set('POST /api/auth/refresh', []);
    await play.button('[data-testid="lobby-create-submit"]');
    await play.look('the lobby of the player', '.lobby');

    play = await guest('an account, from the game menu to the own name');
    await play.quietly(async () => {
      await play.button('[data-testid="lobby-enter"]');
      await play.arrive();
    });
    await menu(play, 'ui.guest.register');
    await play.look('the form', '.panel');
    await play.act('an address that has an account', () => fill(play, 'stary@example.test'));
    play.api.once.set('POST /api/guest/account', [no(409, 'email_taken')]);
    await send(play);
    await play.button('.auth__taken');
    await play.look('the form', '.panel');
    await play.act('a password', () => play.write('[name="password"]', 'spatne-heslo'));
    await send(play);
    await play.look('the question', '.logout-dialog');
    await play.press('Escape', 'he stays');
    await send(play);
    play.api.once.set('POST /api/auth/login', [no(401, 'invalid_credentials')]);
    await play.button('[data-testid="guest-login-confirm"]');
    await play.act('„Registrace“', () => play.textButton('ui.auth.tab_register'));
    await play.act('another address', () => fill(play, 'novy@example.test'));
    play.api.answers['POST /api/guest/account'] = { account: PENDING };
    isGuest(play, PENDING);
    await send(play);
    await play.look('the link is on its way', '.verify');
    await play.button('.verify__check');
    await play.wait(60_000);
    play.api.once.set('POST /api/auth/resend-verification', [
      { status: 204 },
      no(410, 'verification_token_expired'),
    ]);
    await play.act('„Poslat znovu“', () => play.textButton('ui.verify.resend'));
    await play.act('„Hrát dál jako host“', () => play.textButton('ui.guest.verify_play'));
    await play.button('[data-testid="lobby-register"]');
    await play.look('the minute goes on', '.verify__actions');
    await play.wait(60_000);
    await play.act('„Změnit e-mail“', () => play.textButton('ui.guest.verify_change'));
    await play.look('the form', '.panel');
    play.api.once.set('POST /api/guest/account', [
      no(429, 'rate_limited', { retryAfterS: 42 }),
      no(429, 'rate_limited', { retryAfterS: 80_000 }),
    ]);
    for (const wait of ['less than a minute', 'almost a day']) {
      await play.act(`another address: ${wait}`, () => fill(play, 'novejsi@example.test'));
      await send(play);
    }
    await play.button('.auth__home');
    await play.button('[data-item="register"]');
    await play.wait(60_000);
    await play.act('the link ran out', () => play.textButton('ui.verify.resend'));
    await play.look('the form', '.panel');
    await play.button('.auth__home');
    await play.button('[data-item="register"]');
    isPlayer(play);
    await play.button('.verify__check');
    await play.look('the lobby of a player', '.lobby');
    await play.button('[data-testid="lobby-enter"]');
    await play.look('the name', '.name-dialog');
    await play.act('too short', () => play.write('[data-testid="name-input"]', 'Ab'));
    await play.button('[data-testid="name-save"]');
    await play.act('a good one', () => play.write('[data-testid="name-input"]', 'Lada'));
    const online = no(409, 'character_online');
    const name = `POST /api/characters/${HOST.id}/name`;
    // Longer than the wait after a fight: another tab plays him.
    const waits = Array.from({ length: 8 }, () => online);
    play.api.once.set(name, [...waits, no(409, 'character_name_taken')]);
    await play.button('[data-testid="name-save"]');
    await play.look('he still stands in the world', '.name-dialog');
    await play.wait(56_000);
    await play.look('he still does', '.name-dialog');
    await play.wait(8000);
    await play.look('taken', '.name-dialog');
    play.api.answers[name] = { character: { ...CHARACTER, name: 'Lada' } };
    await play.button('[data-testid="name-save"]');
    await play.arrive();
    await play.look('the chat', '.chat__bar');

    play = await guest('the link was opened elsewhere while he played');
    await play.quietly(async () => {
      await play.button('[data-testid="lobby-enter"]');
      await play.arrive();
    });
    isPlayer(play);
    await menu(play, 'ui.menu.leave');
    await play.look('the lobby', '.lobby');
    await play.button('[data-testid="lobby-enter"]');
    play.api.once.set(`POST /api/characters/${HOST.id}/name`, [no(409, 'name_already_chosen')]);
    await play.act('named in another tab', () => play.write('[data-testid="name-input"]', 'Lada'));
    await play.button('[data-testid="name-save"]');

    play = await guest('a login leaves the guest behind');
    await play.button('[data-testid="lobby-register"]');
    await play.act('„Přihlášení“', () => play.textButton('ui.auth.tab_login'));
    await play.act('the account from before', () => fill(play, 'stary@example.test'));
    await send(play);
    play.api.answers['GET /api/characters'] = { characters: [CHARACTER], maxCharacters: 3 };
    await play.button('[data-testid="guest-login-confirm"]');

    /** The form in a tab that knows of nobody; a guest began in another one meanwhile. */
    const oldTab = async (title: string, item: string) => {
      const play = await visitor(title);
      await play.button(`[data-item="${item}"]`);
      isGuest(play);
      play.api.once.delete('POST /api/auth/refresh');
      return play;
    };
    play = await oldTab('a login in a tab from before the guest: he is asked first', 'login');
    await play.act('the account from before', () => fill(play, 'stary@example.test'));
    await send(play);
    await play.look('the question', '.logout-dialog');
    await play.press('Escape', 'he stays');
    await play.act('„Registrace“', () => play.textButton('ui.auth.tab_register'));
    await play.look('the form knows of him by now', '.panel');
    await play.act('a short password', () => play.write('[name="password"]', 'kratke'));
    await send(play);
    await play.act('a longer one', () => play.write('[name="password"]', 'dlouhe-heslo-2'));
    await play.button('.auth__home');
    await play.look('the title', '.title');

    play = await oldTab('a registration in a tab from before the guest is his', 'register');
    await play.act('a new address', () => fill(play, 'novy@example.test'));
    play.api.answers['POST /api/guest/account'] = { account: PENDING };
    await send(play);
    await play.look('the link is on its way', '.verify');

    play = await visitor('an account of a player; nobody began elsewhere');
    await play.button('[data-item="register"]');
    await play.act('a new address', () => fill(play, 'novy@example.test'));
    play.api.once.set('POST /api/auth/refresh', [GONE]);
    play.api.once.set('POST /api/auth/register', [no(409, 'email_taken')]);
    await send(play);

    play = await guest('no place, the door, and fifteen minutes on one spot');
    for (const code of [4011, 4012]) {
      play.server.refusals.push(code);
      await play.button('[data-testid="lobby-enter"]');
    }
    await play.button('[data-testid="lobby-enter"]');
    await play.quietly(() => play.arrive());
    await play.sayAll('error 4013', (room) =>
      room.emit('error', { code: 4013, i18nKey: 'error.guest_idle' }),
    );
    await play.wait(60_000, 'and he is not sent back by himself');

    play = await guest('nothing but his own button signs him out');
    play.server.refusals.push(4004, 4004);
    await play.button('[data-testid="lobby-enter"]');
    await play.look('his lobby', '.lobby');
    await play.button('[data-testid="lobby-title"]');
    await play.button('[data-item="logout"]');
    await play.look('the question', '.logout-dialog');
    await play.press('Escape');
    await play.button('[data-item="logout"]');
    await play.button('[data-testid="logout-confirm"]');
    await play.look('the title', '.title');

    play = await guest('his key is gone: he may start again');
    play.api.once.set('GET /api/auth/me', [no(401, 'unauthorized')]);
    play.api.once.set('POST /api/auth/refresh', [GONE]);
    await play.button('[data-testid="lobby-register"]');
    await play.look('the choice', '.entry');

    play = await guest('his key ended while he played: he may start again');
    await play.quietly(async () => {
      await play.button('[data-testid="lobby-enter"]');
      await play.arrive();
    });
    play.api.once.set('POST /api/auth/refresh', [GONE]);
    play.server.refusals.push(4004);
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1500);
    await play.look('the choice', '.entry');

    play = await guest('another tab signed in as somebody else');
    play.api.once.set('GET /api/auth/me', [no(401, 'unauthorized')]);
    play.api.answers['POST /api/auth/refresh'] = {
      ...SESSION,
      account: { ...SESSION.account, id: '00000000-0000-4000-8000-0000000000ff' },
    };
    await play.button('[data-testid="lobby-register"]');
    await play.look('the choice', '.entry');

    play = await guest('banned: no form for somebody without a password');
    await play.quietly(async () => {
      await play.button('[data-testid="lobby-enter"]');
      await play.arrive();
    });
    await play.sayAll('error 4008', (room) =>
      room.emit('error', { code: 4008, i18nKey: 'error.banned' }),
    );

    play = await guest('banned after his key was gone: still no form');
    await play.quietly(async () => {
      await play.button('[data-testid="lobby-enter"]');
      await play.arrive();
      const short = { ...SESSION, account: GUEST, expiresInS: 70 };
      play.api.once.set('POST /api/auth/refresh', [{ status: 200, body: short }, GONE]);
      play.server.refusals.push(4004);
      play.room.close();
      await play.wait(1500);
      await play.arrive();
      await play.wait(36_000);
    });
    await play.sayAll('error 4008', (room) =>
      room.emit('error', { code: 4008, i18nKey: 'error.banned' }),
    );

    const TOKEN = 'A'.repeat(43);
    play = page('the link of his e-mail in the same browser', {
      link: ['/verify-email', `#token=${TOKEN}`],
    });
    isGuest(play, PENDING);
    isPlayer(play);
    play.api.once.set('POST /api/auth/refresh', [
      { status: 200, body: { ...SESSION, account: PENDING } },
    ]);
    play.api.answers['POST /api/auth/verify-email'] = { status: 'verified' };
    await play.load();
    await play.act('„Pokračovat“', () => play.textButton('ui.verify.continue'));

    play = page('somebody else has the address since', {
      link: ['/verify-email', `#token=${TOKEN}`],
    });
    isGuest(play);
    play.api.once.set('POST /api/auth/verify-email', [no(409, 'email_taken')]);
    await play.load();
    await play.act('„Pokračovat“', () => play.textButton('ui.verify.continue'));

    play = page('a dead link on another device', { link: ['/verify-email', `#token=${TOKEN}`] });
    play.api.once.set('POST /api/auth/refresh', [GONE]);
    play.api.once.set('POST /api/auth/verify-email', [no(410, 'verification_token_expired')]);
    await play.load();
    await play.look('what he reads', '.panel');

    play = page('the reset link of a player in the browser of a guest', {
      link: ['/reset-password', `#token=${TOKEN}`],
    });
    isGuest(play);
    play.api.once.set('POST /api/auth/password-reset/confirm', [{ status: 204 }]);
    await play.load();
    await play.act('a new password', () => {
      play.write('[name="new-password"]', 'nove-dlouhe-heslo');
      play.write('[name="new-password-confirm"]', 'nove-dlouhe-heslo');
    });
    await play.act('it is saved', () => play.textButton('ui.reset.submit'));
    await play.act('„Přihlásit se“', () => play.textButton('ui.reset.login'));
    await play.look('the form', '.panel');
  });

  /** Release 20261224.1900: fingers on the world. */
  file('touch', async (trace) => {
    let play = await world(trace, 'a tap is a left click');
    await play.tap('the ground', { x: 50, z: 80 });
    await play.tap('a creature', { x: 32, z: 40 });
    await play.tap('a friend', { x: 34, z: 44 });
    await play.tap('a drop', { x: 80, z: 60 });
    await play.tap('the reeve', REEVE);
    await play.act('a finger comes down', () => play.finger('pointerdown', MEADOW));
    await play.act('and is lifted', () => play.finger('pointerup', MEADOW));
    await play.wait(300);

    play = await world(trace, 'what is no tap');
    await play.act('one finger is dragged over the ground', () => {
      play.finger('pointerdown', MEADOW);
      play.finger('pointermove', MEADOW, { dx: 60, dy: 20 });
      play.finger('pointerup', MEADOW, { dx: 60, dy: 20 });
    });
    await play.act('the browser takes the finger away', () => {
      play.finger('pointerdown', MEADOW);
      play.finger('pointercancel', MEADOW);
    });
    await play.act('a finger comes down', () => play.finger('pointerdown', MEADOW));
    await play.press('KeyM', 'map');
    await play.act('it is lifted over the open map', () => play.finger('pointerup', MEADOW));
    await play.press('KeyM', 'map');
    await play.tap('the ground', { x: 50, z: 80 });

    play = await world(trace, 'two fingers turn and tilt the camera');
    const second = { x: 60, z: 40 };
    await play.act('the first finger', () => play.finger('pointerdown', MEADOW));
    await play.act('the second one', () => play.finger('pointerdown', second, { id: 2 }));
    await play.act('both are dragged', () => {
      play.finger('pointermove', MEADOW, { dx: 40, dy: 10 });
      play.finger('pointermove', second, { id: 2, dx: 40, dy: 10 });
    });
    await play.act('the second one is lifted', () => play.finger('pointerup', second, { id: 2 }));
    await play.act('the first one goes on and is lifted', () => {
      play.finger('pointermove', MEADOW, { dx: 80, dy: 10 });
      play.finger('pointerup', MEADOW, { dx: 80, dy: 10 });
    });
    await play.tap('the ground', { x: 50, z: 80 });
    await play.wait(300);
    await play.act('two fingers tap', () => {
      play.finger('pointerdown', MEADOW);
      play.finger('pointerdown', second, { id: 2 });
      play.finger('pointerup', MEADOW);
      play.finger('pointerup', second, { id: 2 });
    });
    await play.wait(300);
    await play.hold('KeyW');
    await play.act('two fingers while a key is held', () => {
      play.finger('pointerdown', MEADOW);
      play.finger('pointerdown', second, { id: 2 });
      play.finger('pointermove', MEADOW, { dx: 40 });
    });
    await play.release('KeyW');

    play = await world(trace, 'two fingers go apart: the camera comes nearer');
    await play.act('they go apart and are lifted', () => {
      const way = (dx: number) => {
        play.finger('pointermove', MEADOW, { dx: -dx });
        play.finger('pointermove', second, { id: 2, dx });
      };
      play.finger('pointerdown', MEADOW);
      play.finger('pointerdown', second, { id: 2 });
      for (const dx of [10, 20, 30, 40]) way(dx);
      play.finger('pointerup', MEADOW, { dx: -40 });
      play.finger('pointerup', second, { id: 2, dx: 40 });
    });

    /** A finger on a part of the HUD; `at` in points of the screen (without a layout the bar lies at 0, 0). */
    const onHud = (type: string, selector: string, id = 1, at = { clientX: 0, clientY: 0 }) => {
      const part = play.page.hud.querySelector<TraceElement>(selector);
      if (!part) throw new Error(`no ${selector} on the page`);
      const finger = { pointerType: 'touch', pointerId: id, isPrimary: id === 1 };
      const lifted = type === 'pointerup';
      dispatch(part, type, {
        ...finger,
        button: 0,
        buttons: lifted ? 0 : 1,
        ...(lifted && { timeStamp: performance.now() + TAP_MS }),
        ...at,
      });
    };
    /** What Safari sends after a finger that was alone. */
    const click = (selector: string) => {
      const part = play.page.hud.querySelector<TraceElement>(selector);
      if (part) dispatch(part, 'click', { isTrusted: true, detail: 1, button: 0 });
    };
    const bubble = () => {
      const text = play.page.hud.querySelector<TraceElement>('.touch-bubble')?.textContent;
      play.trace.log(`bubble: ${text?.replaceAll('\n', ' / ') ?? '-'}`);
    };
    const hold = async (what: string, at: At) => {
      await play.act(`a finger rests on ${what}`, () => play.finger('pointerdown', at));
      await play.wait(450);
      await play.act('look for the bubble', bubble);
      await play.act('it is lifted', () => play.finger('pointerup', at));
      await play.act('look for the bubble', bubble);
    };
    const tablet = { search: '?touch=1' };
    const SLOT = '[data-slot="1"]';

    play = await world(trace, 'a finger that rests asks what is there', tablet);
    await hold('a creature', { x: 32, z: 40 });
    await hold('a drop', { x: 80, z: 60 });
    await hold('the reeve', REEVE);
    await hold('the ground', { x: 50, z: 80 });
    await hold('a friend', { x: 34, z: 44 });
    await play.press('Escape', 'the menu of the friend');
    await play.act('a creature dies', () =>
      play.room.state.change('mobs', WOLF, { dead: true, hpPct: 0 }),
    );
    await hold('a dead creature', { x: 32, z: 40 });

    play = await world(trace, 'a button under a second finger', tablet);
    await play.tap('a creature', { x: 32, z: 40 });
    await play.act('a finger rests on the ground', () => play.finger('pointerdown', MEADOW));
    await play.act('a thumb comes down on the first slot', () => onHud('pointerdown', SLOT, 2));
    await play.act('the thumb is lifted', () => onHud('pointerup', SLOT, 2));
    await play.wait(450);
    await play.act('the first finger is lifted', () => play.finger('pointerup', MEADOW));
    await play.wait(300);
    await play.act('a thumb rests on the first slot', () => onHud('pointerdown', SLOT));
    await play.act('a second finger taps the ground', () => {
      play.finger('pointerdown', MEADOW, { id: 2 });
      play.finger('pointerup', MEADOW, { id: 2 });
    });
    await play.act('the thumb is lifted', () => onHud('pointerup', SLOT));

    play = await world(
      trace,
      'a finger that rests on the bar reads, and one that moves carries',
      tablet,
    );
    await play.act('a finger rests on the first slot', () => onHud('pointerdown', SLOT));
    await play.wait(450);
    await play.act('look for the bubble', bubble);
    await play.act('it is lifted', () => {
      onHud('pointerup', SLOT);
      click(SLOT);
    });
    await play.act('look for the bubble', bubble);
    await play.act('a finger rests on the first slot', () => onHud('pointerdown', SLOT));
    await play.wait(450);
    const away = { clientX: 600, clientY: 400 };
    await play.act('it carries the skill away', () => {
      onHud('pointermove', SLOT, 1, away);
      bubble();
    });
    await play.act('a second finger comes', () => onHud('pointerdown', SLOT, 2));
    await play.act('both are lifted', () => {
      onHud('pointerup', SLOT, 1, away);
      onHud('pointercancel', SLOT, 2);
    });
    await play.act('a finger rests on the first slot', () => onHud('pointerdown', SLOT));
    await play.wait(450);
    await play.act('it carries the skill away', () => onHud('pointermove', SLOT, 1, away));
    await play.act('and lets go', () => onHud('pointerup', SLOT, 1, away));

    play = await world(trace, 'a tap on the world ends the writing', tablet);
    const writes = () =>
      play.trace.log(`the focus: ${document.activeElement?.tagName.toLowerCase() ?? '-'}`);
    await play.act('the chat is being written', () => play.focusChat());
    await play.act('look at the focus', writes);
    await play.act('a finger is dragged', () => {
      play.finger('pointerdown', MEADOW);
      play.finger('pointermove', MEADOW, { dx: 60 });
      play.finger('pointerup', MEADOW, { dx: 60 });
    });
    await play.act('look at the focus', writes);
    await play.tap('the ground', { x: 50, z: 80 });
    await play.act('look at the focus', writes);
    await play.leftovers();
  });

  /** M6.7: the touch mode (`input/touch-mode.ts`) and what the app does only in it. */
  file('touch-hud', async (trace) => {
    const mode = (play: Play) => {
      const { classList } = document.documentElement;
      const on = ['is-touch', 'has-keys'].filter((name) => classList.contains(name));
      play.trace.log(`the page is: ${on.join(' ') || '-'}`);
    };
    /** The line is cut while the page sleeps and the first new try fails; then the page is in front again. */
    const sleep = async (play: Play) => {
      await play.act('the page goes to the background', () => play.page.setHidden(true));
      play.server.refusals.push(4500, 4500, 4500);
      await play.act('the connection is over', () => play.room.close(1006));
      await play.wait(8000, 'some tries fail');
      await play.act('the page is in front again', () => play.page.setHidden(false));
      await play.wait(300);
    };
    let play = await world(trace, 'a tablet: no key counts until one of the game is pressed', {
      search: '?touch=1',
    });
    await play.act('look at the mode', () => mode(play));
    await play.tap('a creature', { x: 32, z: 40 });
    await play.press('KeyZ', 'no key of the game');
    await play.act('look at the mode', () => mode(play));
    await play.press('KeyX', 'stop');
    await play.act('look at the mode', () => mode(play));
    await play.leftovers();

    /** A tap on a button; `ms` = the finger rests on it. */
    const press = async (what: string, id: string, ms = 60) => {
      const button = play.page.hud.querySelector<TraceElement>(`[data-testid="${id}"]`);
      if (!button) throw new Error(`no ${id}`);
      const finger = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0 };
      await play.act(`press ${what}`, () => dispatch(button, 'pointerdown', finger));
      if (ms > 60) await play.wait(ms, 'the finger rests');
      await play.act('let go', () => {
        dispatch(button, 'pointerup', finger);
        dispatch(button, 'click', { detail: 1 });
      });
    };
    play = await world(trace, 'the buttons under the thumbs', { search: '?touch=1' });
    await press('attack: nobody is chosen', 'touch-attack');
    await press('next target', 'touch-next');
    await press('attack', 'touch-attack');
    await play.say('auto_attack', { target: play.world.targetId });
    await press('stop', 'touch-stop');
    await play.say('auto_attack', { target: null, reason: 'command' });
    await press('×', 'target-clear');
    await play.say('run_state', { run: true, locked: false });
    await press('walk or run', 'touch-run');
    await play.say('sit_state', { sitting: false, regenFactor: 3 });
    await press('sit', 'touch-sit');
    await play.tap('a friend', { x: 34, z: 44 });
    await press('the menu of the friend', 'target-menu');
    await play.press('Escape');

    play = await world(trace, 'what is at hand, a long way and its end', { search: '?touch=1' });
    await play.tap('the ground far away', { x: 80, z: 58 });
    await play.say('path', { seq: play.seq, tick: 1, speed: 9, points: [30, 40, 80, 58] });
    await play.wait(300);
    await play.act('the character is at the drops', () => {
      play.world.pose = { x: 80, z: 58, heading: 0 };
    });
    await play.wait(300);
    await press('take', 'touch-take');
    await press('take, for the names of all drops', 'touch-take', 500);
    await play.wait(3100, 'they go again');

    play = await world(trace, 'three skills under the thumb', { search: '?touch=1' });
    await play.tap('a creature', { x: 32, z: 40 });
    await press('the first skill', 'touch-skill-1');
    await play.say('cooldowns', {
      ...{ gcdMs: 0, gcdTotalMs: 0 },
      entries: [{ skillId: 'skill.heavy_blow', remainingMs: 5000, totalMs: 6000 }],
    });
    await press('held: what it does, and what could lie there', 'touch-skill-1', 500);
    await play.look('the card', '.skill-card');
    await play.button('.skill-card__chip');
    await press('the other one', 'touch-skill-1');
    await press('held again', 'touch-skill-3', 500);
    await press('next target, and the card is gone', 'touch-next');
    await play.look('the card', '.skill-card');

    play = await world(trace, 'the chat starts as its line', { search: '?touch=1' });
    await play.button('.chat__fold');
    await play.button('.chat__fold');
    await play.act('a tap into the line', () =>
      play.page.hud.querySelector<TraceElement>('.chat__input')?.focus(),
    );
    await play.press('Escape');

    play = await world(trace, 'a tablet comes back at once', { search: '?touch=1' });
    await sleep(play);

    play = await world(trace, 'a computer waits for its turn');
    await play.act('look at the mode', () => mode(play));
    await sleep(play);
  });

  /** The phone (docs/modules/client-phone.md): the drawer, the outer circles and what each of them does. */
  file('phone', async (trace) => {
    const phone = { search: '?phone=1&touch=1' };
    let play = await world(trace, 'the drawer', phone);
    /** A tap on a button; `ms` = the finger rests on it. */
    const press = async (what: string, id: string, ms = 60) => {
      const button = play.page.hud.querySelector<TraceElement>(`[data-testid="${id}"]`);
      if (!button) throw new Error(`there is no ${id}`);
      const finger = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0 };
      await play.act(what, () => dispatch(button, 'pointerdown', finger));
      if (ms > 60) await play.wait(ms, 'the finger rests');
      await play.act('let go', () => {
        dispatch(button, 'pointerup', finger);
        dispatch(button, 'click', { detail: 1 });
      });
    };
    const drawer = () =>
      play.act('look at the drawer', () => {
        const part = play.page.hud.querySelector<TraceElement>('.phone-drawer');
        const button = play.page.hud.querySelector<TraceElement>('.phone-menu');
        trace.log(`drawer: ${part?.hidden === false ? 'open' : 'shut'}`);
        trace.log(`its button: ${button?.getAttribute('aria-label')}`);
      });
    await drawer();
    await press('the button', 'phone-menu');
    await drawer();
    await press('a window', 'hud-menu-quests');
    await drawer();
    await play.press('Escape');
    await play.say('died', { killerId: WOLF });
    await play.leftovers();

    play = await world(trace, 'the outer circles', phone);
    const circles = () =>
      play.act('look at the circles', () => {
        for (const id of ['phone-skill', 'phone-healing', 'phone-mana']) {
          const one = play.page.hud.querySelector<TraceElement>(`[data-testid="${id}"]`);
          const isOff = one?.classList.contains('is-off') ?? true;
          trace.log(`${id}: ${isOff ? '-' : one?.getAttribute('aria-label')}`);
        }
      });
    await play.say('hotbar', {
      slots: [
        { type: 'skill', id: 'skill.heavy_blow' },
        { type: 'draught', id: 'healing' },
        ...new Array<null>(8).fill(null),
      ],
    });
    await circles();
    await press('the draught', 'phone-healing');
    await press('held: what it is, and what could lie there', 'phone-healing', 500);
    await play.look('the card', '.skill-card');
    await play.button('.skill-card__chip');
    await circles();
    await press('what lies there now', 'phone-healing');
    await press('the whole bar', 'phone-more');
    await play.leftovers();
  });

  /** R2.1 (docs/milestones/R2.md §6): marks on the ground, casts that can be broken, getting up and stepping aside. */
  file('fights', async (trace) => {
    const fights = { fights: true };
    const mark = (over: Partial<ServerMessages['ground_mark']> = {}) =>
      ({
        id: 501,
        source: WOLF,
        skillId: 'skill.stomp',
        side: 'mob',
        shape: { kind: 'circle', r: 5 },
        x: MEADOW.x,
        z: MEADOW.z,
        heading: 0,
        remainingMs: 2000,
        totalMs: 2000,
        ...over,
      }) satisfies ServerMessages['ground_mark'];

    let play = await world(trace, 'marks fill, end and are told again', fights);
    await play.say('ground_mark', mark());
    await play.wait(1000);
    await play.say('ground_mark', mark({ id: 502, shape: { kind: 'ring', inner: 5, r: 12 } }));
    await play.say('ground_mark_end', { id: 502, result: 'cancelled' });
    await play.wait(1000);
    await play.sayAll('it lands and leaves burning ground', (room) => {
      room.emit('ground_mark_end', { id: 501, result: 'landed' });
      room.emit('combat_events', {
        tick: 10,
        events: [blow({ dmg: 30, skill: 'skill.stomp', mark: true })],
      });
      room.emit(
        'ground_mark',
        mark({ id: 503, hazard: 'ember', remainingMs: 4000, totalMs: 4000 }),
      );
    });
    await play.say(
      'ground_mark',
      mark({ id: 504, source: SELF, side: 'player', armedInMs: 1000, remainingMs: 20_000 }),
    );
    await play.wait(1100, 'the trap is armed');
    await play.sayAll('self again: everything that still lies there is told once more', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('ground_mark', mark({ id: 504, source: SELF, side: 'player', armedInMs: 0 }));
    });
    await play.wait(2400, 'nobody says that it is over');
    await play.say('ground_mark', mark({ remainingMs: 1200 }));
    await play.act('the connection is over', () => play.room.close(1006));

    play = await world(trace, 'whoever sits in a mark gets up by the way out', fights);
    const sits = async () => {
      await play.press('KeyV', 'sit');
      await play.say('sit_state', { sitting: true, regenFactor: 3, reason: 'command' });
      await play.wait(1600);
    };
    await sits();
    await play.click('the ground, nothing threatens', { x: 40, z: 40 });
    await play.say('ground_mark', mark({ x: 60, z: 60 }));
    await play.wait(1600);
    await play.click('the ground, the mark is elsewhere', { x: 40, z: 40 });
    await play.wait(300);
    await play.say('ground_mark', mark({ id: 505, remainingMs: 3000, totalMs: 3000 }));
    await play.click('the ground outside', { x: 40, z: 40 });
    await play.say('sit_state', { sitting: false, regenFactor: 1, reason: 'command' });
    await play.path({ x: 40, z: 40 });
    await play.say('ground_mark_end', { id: 505, result: 'landed' });
    await play.wait(300);
    await sits();
    await play.say('ground_mark', mark({ id: 506 }));
    await play.hold('KeyD');
    await play.wait(200);
    await play.say('sit_state', { sitting: false, regenFactor: 1, reason: 'command' });
    await play.release('KeyD');
    await play.wait(300);
    await sits();
    await play.say('ground_mark', mark({ id: 507, hazard: 'ember' }));
    await play.say('ground_mark', mark({ id: 508, side: 'player', source: FRIEND, armedInMs: 0 }));
    await play.press('KeyD', 'burning ground');

    play = await world(trace, 'the same with fingers', { ...fights, search: '?touch=1' });
    await sits();
    await play.tap('the ground, nothing threatens', { x: 40, z: 40 });
    await play.wait(300);
    await play.say('ground_mark', mark({ id: 509 }));
    await play.tap('the ground outside', { x: 40, z: 40 });
    await play.say('sit_state', { sitting: false, regenFactor: 1, reason: 'command' });
    await play.wait(2400);
    await sits();
    await play.say('ground_mark', mark({ id: 510 }));
    const thumb = (type: string, dy: number) =>
      dispatch(play.page.canvas, type, {
        pointerType: 'touch',
        pointerId: 1,
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: 150,
        clientY: 680 + dy,
      });
    await play.act('the stick', () => {
      thumb('pointerdown', 0);
      thumb('pointermove', -60);
    });
    await play.wait(200);
    await play.act('is let go', () => thumb('pointerup', -60));

    play = await world(trace, 'a cast that can be broken, and one that cannot', fights);
    const castsOf = (casting: string) => (room: FakeRoom) =>
      room.state.change('mobs', WOLF, { casting, castMs: casting ? 2000 : 0 });
    const look = () => play.look('the target', '.hud__target');
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.sayAll('it casts what nothing breaks', castsOf('skill.stomp'));
    await play.wait(300);
    await look();
    await play.sayAll('it has done', castsOf(''));
    await play.wait(300);
    await play.sayAll('it casts what an interrupt breaks', castsOf('skill.ring'));
    await play.wait(300);
    await play.press('Digit1', 'the interrupt');
    await play.sayAll('it is struck and falters', (room) => {
      room.emit('combat_events', {
        tick: 20,
        events: [blow({ src: SELF, dst: WOLF, dmg: 9, skill: 'skill.heavy_blow' })],
      });
      castsOf('')(room);
      const slam = { skillId: 'skill.heavy_blow', kind: 'debuff', root: false } as const;
      const times = { remainingMs: 2000, totalMs: 2000 };
      room.emit('effects', { entity: WOLF, list: [{ ...slam, ...times, stagger: true }] });
    });
    await play.wait(200);
    await look();
    await play.wait(1000);
    await look();
    await play.say('shield_state', { shield: 30, remainingMs: 8000 });

    play = await world(trace, 'an interrupt in vain, a shield that takes blows', fights);
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.sayAll('it casts what nothing breaks', castsOf('skill.stomp'));
    await play.wait(300);
    await play.say('combat_events', {
      tick: 20,
      events: [blow({ src: SELF, dst: WOLF, dmg: 9, skill: 'skill.heavy_blow' })],
    });
    await play.say('shield_state', { shield: 30, remainingMs: 8000 });
    await play.sayAll('the shield takes the first blow whole and a part of the second', (room) => {
      const events = [blow({ dmg: 0, absorbed: 20 }), blow({ dmg: 6, absorbed: 10 })];
      room.emit('combat_events', { tick: 21, events });
      room.emit('shield_state', { shield: 0, remainingMs: 0 });
    });

    // The guide waits for the first attack.
    const done = ['move', 'run', 'target'];
    const steps = JSON.stringify({ version: 1, done, dismissed: false });
    play = await world(
      trace,
      'the server attacks again after a step aside: no news for the guide',
      {
        ...fights,
        guide: true,
        records: { [`ronnage.tutorial.v1.${CHARACTER.id}`]: steps },
      },
    );
    const guide = () => play.look('the guide', '.tutorial-panel');
    await play.say('ground_mark', mark());
    await play.click('the ground outside', { x: 40, z: 40 });
    await play.path({ x: 40, z: 40 });
    await play.say('auto_attack', { target: null, reason: 'command' });
    await play.wait(300);
    await play.say('auto_attack', { target: WOLF });
    await play.path({ x: 33, z: 40 });
    await guide();
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.press('KeyE', 'attack');
    await play.say('auto_attack', { target: WOLF });
    await play.wait(300);
    await guide();
  });

  /** R2.1 (docs/milestones/R2.md §6.3): twenty places on two pages. */
  file('bar-pages', async (trace) => {
    const pages = { pages: true };
    const at = (id: string): HotbarEntry => ({ type: 'skill', id: `skill.${id}` });
    const bar = (places: Readonly<Record<number, HotbarEntry>>) => ({
      slots: Array.from({ length: 20 }, (_, place) => places[place] ?? null),
    });
    const FIRST = { 0: at('heavy_blow'), 1: at('spark_rune'), 2: at('iron_skin') };
    const BOTH = { ...FIRST, 10: at('iron_skin'), 11: at('ward_rune') };
    const look = async (play: Play) => {
      await play.lookAtBar();
      await play.act('look at the pages', () => {
        const { hud } = play.page;
        const button = hud.querySelector<TraceElement>('.bar-page');
        const dots = hud.querySelectorAll('.bar-dot').map((dot) => dot.dataset.state);
        const lit = hud.querySelectorAll('.action-slot--fresh').map((slot) => slot.dataset.slot);
        const calls = ['calls', 'fresh'].filter((name) =>
          button?.classList.contains(`bar-page--${name}`),
        );
        play.trace.log(`page ${button?.dataset.shown}: ${button?.title} ${calls.join(' ')}`);
        play.trace.log(`dots: ${dots.join(' ')}; new: ${lit.join(' ') || '-'}`);
      });
    };
    const turned = (play: Play) => play.page.hud.querySelector('.action-bar')?.dataset.page;
    const page = (play: Play) =>
      play.act('which page', () => play.trace.log(`page ${turned(play)}`));

    let play = await world(trace, 'Shift shows the other page while it is down', pages);
    await play.say('hotbar', bar(BOTH));
    await play.rightClick('a creature', { x: 32, z: 40 });
    await look(play);
    await play.hold('ShiftLeft');
    await look(play);
    await play.press('Digit1', 'the first place of the second page');
    await play.release('ShiftLeft');
    await play.wait(1100);
    await play.press('Digit1', 'the first place of the first page');
    await play.press('Digit9', 'nothing lies there');

    play = await world(trace, 'what lets the page go', pages);
    await play.say('hotbar', bar(BOTH));
    const ways: Record<string, (now: Play) => Promise<void>> = {
      'the window is lost': (now) => now.act('blur', () => dispatch('window', 'blur')),
      'the page is hidden': async (now) => {
        await now.act('hidden', () => now.page.setHidden(true));
        await now.act('shown', () => now.page.setHidden(false));
      },
      'the game menu': (now) => now.press('Escape', 'menu'),
      'the map': (now) => now.press('KeyM', 'map'),
      'the chat': (now) => now.act('into the chat', () => now.focusChat()),
      'the connection': (now) => now.act('the connection is over', () => now.room.close(1006)),
    };
    for (const [what, end] of Object.entries(ways)) {
      play = await world(trace, `held, then ${what}`, pages);
      await play.say('hotbar', bar(BOTH));
      await play.hold('ShiftLeft');
      await page(play);
      await end(play);
      await play.wait(100);
      await page(play);
      play.repeat('ShiftLeft');
      await page(play);
      await play.release('ShiftLeft');
      await page(play);
    }

    play = await world(trace, 'writing with Shift is writing', pages);
    await play.say('hotbar', bar(BOTH));
    await play.act('into the chat', () => play.focusChat());
    await play.hold('ShiftLeft');
    await page(play);
    await play.press('Digit1', 'an exclamation mark');
    await play.release('ShiftLeft');
    await page(play);

    play = await world(trace, 'the switch keeps its page, the keys follow', pages);
    await play.say('hotbar', bar(BOTH));
    await play.button('.bar-page');
    await look(play);
    await play.press('Digit1', 'the second page');
    await play.hold('ShiftLeft');
    await page(play);
    await play.release('ShiftLeft');
    await page(play);
    await play.act('click the second place', () => play.tapOn('[data-slot="2"]'));
    await play.say('died', { killerId: WOLF });
    await page(play);
    await play.button('.bar-page');
    await page(play);

    const slot = (key: number) => `[data-slot="${key}"]`;
    play = await world(trace, 'a drag rests over the switch and turns the page', pages);
    await play.say('hotbar', bar(FIRST));
    await play.act('lift the third place', () => play.lift(slot(3)));
    await play.act('over the switch', () => play.carry(900, 850, '.bar-page'));
    await play.wait(300);
    await page(play);
    await play.wait(150);
    await page(play);
    await play.act('let it go on the first', () => play.letGo(500, 850, slot(1)));
    await play.wait(300);
    await look(play);
    await play.wait(700, 'the page from before is back');
    await look(play);
    await play.say(
      'hotbar',
      bar({ 0: at('heavy_blow'), 1: at('spark_rune'), 10: at('iron_skin') }),
    );
    await play.act('lift the first place', () => play.lift(slot(1)));
    await play.act('over the switch, not long enough', () => play.carry(900, 850, '.bar-page'));
    await play.wait(100);
    await play.act('let it go on the switch', () => play.letGo(900, 850, '.bar-page'));
    await play.wait(1000);
    await look(play);

    play = await world(trace, 'the book and the bag: the first free place of both pages', pages);
    const full = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, at('heavy_blow')]));
    await play.say('hotbar', bar(full));
    await play.press('KeyK', 'the book');
    await play.act('„Na lištu“', () => play.addFromBook());
    await look(play);
    await play.look('the book', '.skill-book__group--draughts');

    const known = [...(PAGED_SKILLS.classes[CHARACTER.classId] ?? [])];
    play = await world(
      trace,
      'new skills come by themselves and are told once, with their place',
      pages,
    );
    await play.say('hotbar', bar(BOTH));
    await play.wait(4000, 'the name of the place is gone');
    await play.say('skills', { known: known.slice(0, 6) });
    await play.wait(100);
    await play.say('hotbar', bar({ ...BOTH, 5: at('second_wind') }));
    await look(play);
    await play.press('Digit6', 'it is used: the light goes');
    await look(play);
    await play.sayAll('the next one lies on the other page', (room) => {
      room.emit('hotbar', bar({ ...BOTH, 5: at('second_wind'), 12: at('weaver_web') }));
      room.emit('skills', { known });
    });
    await play.wait(6000, 'the notice before it has been read');
    await look(play);
    await play.wait(13_000, 'the light goes by itself');
    await look(play);

    play = await world(trace, 'no place for it: told all the same', pages);
    const all = Array.from({ length: 20 }, () => at('heavy_blow'));
    await play.say('hotbar', { slots: all });
    await play.wait(4000, 'the name of the place is gone');
    await play.say('skills', { known });
    await play.wait(2000);

    play = await world(trace, 'two at once, only one finds a place', pages);
    await play.say('hotbar', { slots: [...all.slice(0, 19), null] });
    await play.wait(4000, 'the name of the place is gone');
    await play.say('skills', { known });
    await play.say('hotbar', { slots: [...all.slice(0, 19), at('second_wind')] });
    await play.wait(2000);
    await play.wait(6000);

    play = await world(
      trace,
      'it lies where the player had put it, or the server could not store it',
      pages,
    );
    await play.say('hotbar', bar({ ...FIRST, 6: at('second_wind') }));
    await play.wait(4000, 'the name of the place is gone');
    await play.say('skills', { known: known.slice(0, 6) });
    await play.wait(2000);
    await play.wait(6000);
    await play.say('skills', { known });
    await play.wait(2000);

    play = await world(trace, 'own changes and answers are no news', pages);
    await play.say('hotbar', bar(FIRST));
    await play.press('KeyK', 'the book');
    await play.act('„Na lištu“', () => play.addFromBook());
    await play.say('hotbar', bar({ ...FIRST, 3: { type: 'draught', id: 'mana' } }));
    await play.sayAll('the connection came back', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('hotbar', bar(BOTH));
    });

    const own = { ...DEFAULT_SETTINGS.controls.bindings };
    play = await world(trace, 'without a key the switch is clicked', {
      ...pages,
      settings: {
        ...DEFAULT_SETTINGS,
        version: SETTINGS_VERSION,
        controls: { ...DEFAULT_SETTINGS.controls, bindings: { ...own, hotbar_page: [null, null] } },
      },
    });
    await play.say('hotbar', bar(BOTH));
    await play.hold('ShiftLeft');
    await look(play);
    await play.release('ShiftLeft');

    play = await world(trace, 'with fingers', { ...pages, search: '?touch=1' });
    await play.say('hotbar', bar(BOTH));
    await play.button('.bar-page');
    await look(play);
    await play.act('a place under the finger', () => play.tapOn(slot(2)));
    await play.button('.bar-page');
    await page(play);
    await play.leftovers();
  });

  /** M6.7: the walking stick under the left thumb (`input/touch-stick.ts`). */
  file('touch-stick', async (trace) => {
    const tablet = { search: '?touch=1' };
    let play = await world(trace, 'the stick walks, runs and stops', tablet);
    const MIDDLE = { x: 150, y: 680 };
    /** The thumb, `dx`, `dy` points from where it came down. */
    const thumb = (type: string, dx = 0, dy = 0, id = 1) =>
      dispatch(play.page.canvas, type, {
        pointerType: 'touch',
        pointerId: id,
        isPrimary: id === 1,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: MIDDLE.x + dx,
        clientY: MIDDLE.y + dy,
      });
    const push = (dx: number, dy: number) => {
      thumb('pointerdown');
      thumb('pointermove', dx, dy);
    };
    const look = () =>
      play.act('look at the stick', () => {
        const { hud } = play.page;
        const on = (selector: string) => hud.querySelector(selector) !== null;
        const outline = on('.stick-area.is-new') ? ', the outline shows' : '';
        const speed = on('.stick__ring.is-running') ? 'runs' : 'walks';
        play.trace.log(`stick: ${on('.stick.is-held') ? speed : '-'}${outline}`);
      });
    await look();
    await play.act('a thumb comes down', () => thumb('pointerdown'));
    await play.act('and trembles', () => thumb('pointermove', 5, 5));
    await play.act('it is lifted: a tap', () => thumb('pointerup', 5, 5));
    await play.wait(300);
    await play.act('a thumb comes down and moves up a little', () => push(0, -30));
    await look();
    await play.wait(450);
    await play.say('steer_ack', steerAck(play.seq, {}));
    await play.act('further out', () => thumb('pointermove', 0, -60));
    await play.say('run_state', { run: true, locked: false });
    await play.wait(100);
    await play.act('to the right', () => thumb('pointermove', 60, 0));
    await look();
    await play.wait(100);
    await play.act('back to the middle', () => thumb('pointermove', 4, 0));
    await play.wait(100);
    await play.act('to the left', () => thumb('pointermove', -20, 0));
    await play.say('run_state', { run: false, locked: false });
    await play.wait(100);
    await play.press('KeyR', 'the button of the run: the stick decides, the button remembers');
    await play.wait(100);
    await play.press('KeyR', 'and back');
    await play.act('the thumb is lifted', () => thumb('pointerup', -20, 0));
    await play.say('run_state', { run: true, locked: false });
    await look();
    await play.wait(300);

    play = await world(trace, 'the same way by the stick and by a key', tablet);
    for (const yaw of [0, 0.7, 1.571, -2.4]) {
      await play.act(`the camera looks from ${yaw}`, () =>
        Object.assign(play.world.view.rig, { currentYaw: yaw }),
      );
      await play.hold('KeyW');
      await play.wait(100);
      await play.release('KeyW');
      await play.wait(100);
      await play.act('the stick', () => push(0, -60));
      await play.wait(100);
      await play.act('is let go', () => thumb('pointerup', 0, -60));
      await play.wait(100);
    }

    play = await world(trace, 'the other hand while the stick is held', tablet);
    await play.act('a thumb pushes the stick', () => push(0, -60));
    await play.wait(100);
    const other = async (what: string, at: At) => {
      await play.act(`another finger taps ${what}`, () => {
        play.finger('pointerdown', at, { id: 2 });
        play.finger('pointerup', at, { id: 2 });
      });
      await play.wait(100);
    };
    await other('the ground', { x: 50, z: 80 });
    await play.act('it is dragged: the camera', () => {
      play.finger('pointerdown', MEADOW, { id: 2 });
      play.finger('pointermove', MEADOW, { id: 2, dx: 40, dy: 10 });
      play.finger('pointerup', MEADOW, { id: 2, dx: 40, dy: 10 });
    });
    await other('a creature', { x: 32, z: 40 });
    await play.act('the thumb trembles: the attack goes on', () => thumb('pointermove', 6, -60));
    await play.wait(300);
    await play.act('the thumb turns the stick', () => thumb('pointermove', 60, 0));
    await play.wait(100);
    await play.act('a finger presses the first slot', () => {
      const slot = play.page.hud.querySelector<TraceElement>('[data-slot="1"]');
      if (!slot) throw new Error('no slot');
      const finger = { pointerType: 'touch', pointerId: 2, isPrimary: false, button: 0 };
      dispatch(slot, 'pointerdown', { ...finger, clientX: 0, clientY: 0 });
      const timeStamp = performance.now() + TAP_MS;
      dispatch(slot, 'pointerup', { ...finger, timeStamp, clientX: 0, clientY: 0 });
    });
    await play.wait(100);
    await other('the reeve', REEVE);

    play = await world(
      trace,
      'a slow stick, then the server walks the character: as fast as chosen',
      tablet,
    );
    await play.rightClick('a far creature', { x: 60, z: 60 });
    await play.act('a thumb pushes the stick a little', () => push(0, -30));
    await play.wait(100);
    await play.press('Digit1', 'a skill');
    await play.say('skill_approach', {
      approach: { skillId: 'skill.heavy_blow', targetId: FAR_WOLF, seq: play.seq },
    });
    await play.act('the thumb is lifted', () => thumb('pointerup', 0, -30));
    await play.wait(300);
    await play.act('a thumb pushes the stick a little', () => push(0, -30));
    await play.wait(400);
    await play.say('steer_ack', steerAck(play.seq, { active: false, ended: 'immobile' }));
    await play.act('the thumb is lifted', () => thumb('pointerup', 0, -30));
    await play.wait(300);

    play = await world(trace, 'the thumb still pushes when the attack is over', tablet);
    await play.act('a thumb pushes the stick', () => push(0, -60));
    await play.wait(100);
    await other('a creature', { x: 32, z: 40 });
    await play.say('auto_attack', { target: WOLF });
    await play.wait(1500);
    await play.say('auto_attack', { target: null, reason: 'target_died' });
    await play.wait(400);
    await play.wait(400);
    await play.act('the thumb is lifted', () => thumb('pointerup', 0, -60));

    const ends: Readonly<Record<string, () => Promise<void> | void>> = {
      'the browser takes the finger': () =>
        play.act('it is taken', () => thumb('pointercancel', 0, -60)),
      'the page is left': () => play.act('it is hidden', () => play.page.setHidden(true)),
      'a map opens': () => play.press('KeyM', 'map'),
      'a window that dims the world opens': () => play.press('KeyJ', 'quests'),
      'the character dies': () => play.say('died', { killerId: WOLF }),
      'the connection is lost': () => play.act('it is over', () => play.room.close(1006)),
      'the character sits': () =>
        play.say('sit_state', { sitting: true, regenFactor: 3, reason: 'command' }),
    };
    for (const [what, end] of Object.entries(ends)) {
      play = await world(trace, `${what} while the stick is held`, tablet);
      await play.act('a thumb pushes the stick', () => push(0, -60));
      await play.wait(100);
      await end();
      await play.wait(100);
      await look();
      await play.act('the thumb goes on', () => thumb('pointermove', 60, 0));
      await play.wait(100);
      await play.act('and is lifted', () => thumb('pointerup', 60, 0));
      await play.wait(100);
    }
    play = await world(trace, 'a character that sits', tablet);
    await play.quietly(() => play.say('sit_state', { sitting: true, regenFactor: 3 }));
    await play.act('a thumb pushes the stick', () => push(0, -60));
    await play.wait(300);
    await play.act('the thumb is lifted', () => thumb('pointerup', 0, -60));
    await play.leftovers();
  });

  /** Release 20261224.1900: up to seven tracked quests. */
  file('tracked', async (trace) => {
    let play = await world(trace, 'seven quests are tracked, the eighth one has to wait');
    const [first = '', ...others] = ERRANDS;
    const last = others.at(-1) ?? '';
    for (const id of ERRANDS) {
      await play.say('quest_update', { change: 'accepted', questId: id, entry: questEntry(id) });
    }
    await play.press('KeyJ', 'quests');
    await play.button('.quest-window .rl-tab:not([aria-selected="true"])');
    await play.button(`[data-row="${last}"]`);
    await play.button('.jr-foot [data-focus="track"]');
    await play.act('the first errand is taken off the tracker', () =>
      play.context(`.quest-tracker [data-quest="${first}"]`),
    );
    await play.button('.jr-foot [data-focus="track"]');
    await play.press('Escape');
    await play.button(`.quest-tracker [data-quest="${last}"]`);
    await play.press('Escape');
    await play.say('quest_update', {
      change: 'progress',
      questId: 'quest.errand3',
      entry: questEntry('quest.errand3', { counts: { a: 2 } }),
    });
    await play.wait(2100, 'the choice goes to the account');

    play = await world(trace, 'a new browser tracks the first seven of eight', {
      quests: [...ERRANDS, 'quest.herbs'],
    });
    await play.look('the tracked quests', '.quest-tracker');
  });

  /** Two rules of the windows no other scene asks for (step R6b). */
  file('windows-left', async (trace) => {
    let play = await world(trace, 'Esc in the count of the shop closes the shop, not in the chat');
    await play.quietly(async () => {
      await openWindow(play, 'shop');
      await play.button('.shop-row[data-row="item.draught"]');
    });
    await play.act('the chat is being written', () => play.focusChat());
    await play.press('Escape', 'in the chat');
    await play.act('the count is being written', () => play.focus('.deal-qty__step input'));
    await play.press('Escape', 'in the count');

    for (const id of ['character', 'skills', 'quests', 'dialogue', 'shop', 'fame']) {
      play = await world(trace, `the world is left with this open: ${id}`);
      await play.quietly(async () => {
        await play.stand('at the totem', SQUARE);
        await openWindow(play, id);
        await play.button('[data-testid="hud-menu-button"]');
      });
      await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    }
  });

  /** What the features keep of a room and of a frame, and what they lend (steps R6c and R6d): no other scene asks. */
  file('features', async (trace) => {
    let play = await world(trace, 'a trip under way ends with its room');
    await play.stand('at the waystone', STONE);
    await play.wait(300);
    await play.say('travel_state', { to: 'far', castMs: 4000, remainingMs: 4000, cooldownMs: 0 });
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1500);
    await play.arrive();
    await play.wait(300);

    play = await world(trace, 'the character dies while the tab is hidden, a new room wakes it', {
      diary: true,
    });
    await play.stand('at the waystone', STONE);
    await play.wait(300);
    await play.act('hidden', () => play.page.setHidden(true));
    await play.sayAll('it dies', (room) => {
      room.emit('died', { killerId: WOLF });
      room.state.change('players', SELF, { dead: true, hpPct: 0 });
    });
    await play.act('the connection is over', () => play.room.close());
    await play.wait(1500);
    await play.arrive();
    await play.stand('at the waystone where it wakes up', STONE);
    await play.act('visible', () => play.page.setHidden(false));
    await play.wait(300);

    play = await world(trace, 'the chip of burning ground stays before every new effect');
    const row = () =>
      play.act('look at the own effects', () => {
        const chips =
          play.page.hud.querySelector<TraceElement>('.effect-row--self')?.children ?? [];
        trace.log(chips.map(({ className }) => className).join(' | '));
      });
    await play.say('hazard_state', { hazard: 'ember' });
    await play.say('effects', { entity: SELF, list: [webbed] });
    await play.wait(300);
    await row();
    await play.say('hazard_state', { hazard: null });
    await row();

    play = await world(trace, 'a totem reached after the death is not read');
    await play.click('the totem', TOTEM);
    await play.path(SQUARE);
    await play.say('died', { killerId: WOLF });
    await play.sayAll('the state says dead', (room) =>
      room.state.change('players', SELF, { dead: true, hpPct: 0 }),
    );
    await play.stand('at the totem', SQUARE);

    play = await world(trace, 'the open shop follows the own level');
    await play.quietly(() => openWindow(play, 'dialogue'));
    const ware = () =>
      play.act('look at the halberd', () => {
        const row = '.shop-row[data-row="item.halberd"]';
        trace.log(play.page.hud.querySelector<TraceElement>(row)?.className ?? 'none');
      });
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.say('shop_open', { ...wares(), offers: [{ itemId: 'item.halberd', price: 90 }] });
    await ware();
    await play.say('progress', { level: 6, xp: 0, xpToNext: 100, sp: 0 });
    await ware();

    play = await world(trace, 'the panel of staff shows the invasion of the banner', {
      role: 'gm',
    });
    await play.press('F10', 'the panel of staff');
    await play.act('„Události“', () => play.textButton('ui.admin.tab_events'));
    await play.look('the events', '.admin');
    await play.say('event_state', {
      id: 'event.raid',
      kind: 'invasion',
      nameKey: 'event.raid.name',
      phase: 'announced',
      wave: 0,
      waves: 2,
      remainingMs: 60_000,
    });
    await play.look('the events', '.admin');

    play = await world(
      trace,
      'a jump of staff takes no number, other answers to staff end nothing',
      {
        role: 'gm',
      },
    );
    await play.click('the totem', TOTEM);
    await play.path(SQUARE);
    await play.say('gm_result', { cmd: 'announce', ok: true, i18nKey: 'ui.gm.result.announce' });
    await play.stand('at the totem', SQUARE);
    await play.say('gm_result', { cmd: 'travel', ok: true, i18nKey: 'ui.gm.result.travel' });
    await play.click('the ground', { x: 50, z: 80 });

    play = await world(trace, 'the veil waits for the last moment of a cast');
    await play.say('travel_state', { to: 'far', castMs: 4000, remainingMs: 600, cooldownMs: 0 });
    await play.wait(300);
    await play.wait(250);

    play = await world(trace, 'the panel of the stones, the map has no key', {
      quests: ['quest.wolves'],
      settings: {
        ...DEFAULT_SETTINGS,
        version: SETTINGS_VERSION,
        controls: {
          ...DEFAULT_SETTINGS.controls,
          bindings: { ...DEFAULT_SETTINGS.controls.bindings, map: [null, null] },
        },
      },
    });
    await play.stand('at the waystone', STONE);
    await play.wait(300);
    await play.act('look at the right column', () => {
      const column = play.page.hud.querySelector<TraceElement>('.hud__right');
      trace.log((column?.children ?? []).map(({ className }) => className).join(' | '));
      const mark = column?.querySelector('.travel-panel__quest');
      trace.log(`mark: ${mark?.getAttribute('aria-label') ?? '-'}`);
    });
    await play.look('the button of the map', '.travel-panel__map');
    await play.button('.travel-panel__map');

    play = await world(
      trace,
      'a second self keeps the chip and the state of death, an invasion only when it is told again',
    );
    await play.say('hazard_state', { hazard: 'ember' });
    await play.say('event_state', {
      id: 'event.raid',
      kind: 'invasion',
      nameKey: 'event.raid.name',
      phase: 'running',
      wave: 1,
      waves: 2,
      mobsLeft: 5,
      remainingMs: 60_000,
    });
    await play.say('self', { entityId: SELF });
    await play.sayAll('the state says dead', (room) =>
      room.state.change('players', SELF, { dead: true, hpPct: 0 }),
    );

    play = await world(
      trace,
      'a totem is read while the state still says that the character walks',
    );
    await play.click('the totem', TOTEM);
    await play.path(SQUARE);
    await play.sayAll('it walks', (room) => room.state.change('players', SELF, { moving: true }));
    await play.stand('at the totem', SQUARE);

    play = await world(trace, 'the merchant marks what a quest needs', { quests: ['quest.pelts'] });
    await play.quietly(() => openWindow(play, 'shop'));
    await play.act('look at the bag', () => {
      const cells = play.page.hud.querySelectorAll('.shop-cell');
      trace.log(
        cells.map((cell) => (cell.querySelector('.shop-cell__need') ? 'quest' : '-')).join(' '),
      );
    });
  });

  /** Which answers of the server still count (step R6b, second pair of eyes): the newest intent decides. */
  file('answers', async (trace) => {
    const refused = (play: Play, seq: number) =>
      play.say('move_rejected', { seq, reason: 'blocked', i18nKey: 'error.move_blocked' });

    let play = await world(trace, 'answers to a click that another one replaced');
    await play.click('the ground', { x: 50, z: 80 });
    const first = play.seq;
    await play.wait(300);
    await play.click('the ground elsewhere', { x: 20, z: 60 });
    await play.path({ x: 50, z: 80 }, { seq: first });
    await refused(play, first);
    await play.path({ x: 20, z: 60 });
    await refused(play, play.seq);

    play = await world(trace, 'a skill in reach leaves the walk before it in charge');
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.click('the ground', { x: 50, z: 80 });
    const walk = play.seq;
    await play.press('Digit1', 'skill on an enemy');
    await play.path({ x: 50, z: 80 });
    await play.path({ x: 50, z: 80 }, { seq: walk });
    await refused(play, play.seq);
    await refused(play, walk);

    play = await world(
      trace,
      'a talk is refused after the next click, then one that is the newest',
    );
    await play.click('the smith', SMITH);
    const talk = play.seq;
    await play.click('the ground', { x: 50, z: 80 });
    const tooFar = { npcId: 'npc.smith', reason: 'too_far', i18nKey: 'error.npc.too_far' } as const;
    await play.say('npc_rejected', { ...tooFar, seq: talk });
    await play.click('the smith', SMITH);
    await play.say('npc_rejected', { ...tooFar, seq: play.seq });

    play = await world(trace, 'a walk carries the run, so nobody says it again');
    await play.press('KeyR', 'walk');
    await play.press('KeyR', 'run: it waits for its turn');
    await play.click('the ground', { x: 50, z: 80 });
    await play.wait(700);
  });

  it('every message of the server has somebody who listens', async () => {
    const play = await new Play(new Trace(), 'messages').enter();
    const list = new URL(
      '../../../../packages/protocol/src/__golden__/server-messages.txt',
      import.meta.url,
    );
    const names = readFileSync(list, 'utf8').match(/^[a-z_]+/gmu) ?? [];
    expect(names.length).toBeGreaterThan(60);
    expect(names.filter((name) => !play.room.heard(name))).toEqual([]);
    closePage();
  });

  it('a feature beside the talk (voices) hears who is near, one greeting and every end', async () => {
    const heard: string[] = [];
    const what = () => heard.splice(0);
    const voices: ClientFeature = {
      id: 'voices',
      after: ['npc'],
      create(ctx) {
        const talk = ctx.use(NPC_TALK);
        talk.onNear((npcId) => heard.push(`near ${npcId}`));
        talk.onGreeting((npcId, textKey) => heard.push(`${npcId} ${textKey}`));
        talk.onEnd(() => heard.push('end'));
        return {};
      },
    };
    withFeature(voices);
    const reeve = 'npc.reeve npc_text.npc.reeve.start';
    const smith = 'npc.smith npc_text.npc.smith.start';
    try {
      const play = await new Play(new Trace(), 'voices').enter();
      expect(what()).toEqual([]);
      await play.stand('13 m from the reeve', { x: 20, z: 33 });
      expect(what()).toEqual(['near npc.reeve']);
      await play.stand('one step further', { x: 20, z: 34 });
      await play.stand('away', MEADOW);
      expect(what()).toEqual(['near null']);

      await openWindow(play, 'dialogue');
      expect(what()).toEqual([reeve]);
      await play.say('npc_dialogue', { ...greeting('npc.reeve'), node: 'more', textKey: 'more' });
      expect(what()).toEqual([]);
      await play.press('Escape');
      expect(what()).toEqual(['end']);

      // The shop belongs to the talk before it, and so does its end.
      await openWindow(play, 'shop');
      expect(what()).toEqual([smith]);
      await play.press('Escape');
      expect(what()).toEqual(['end']);

      const ends: Readonly<Record<string, () => Promise<void>>> = {
        'the talk goes on with somebody else': () =>
          play.say('npc_dialogue', greeting('npc.smith')),
        'another window': () => play.press('KeyC'),
        'the server': () => play.say('npc_closed', { npcId: 'npc.reeve', reason: 'attacked' }),
        'a new self': () => play.say('self', { entityId: SELF }),
        'the end of the room': () => play.act('it is over', () => play.room.close()),
      };
      for (const [why, end] of Object.entries(ends)) {
        await openWindow(play, 'dialogue');
        what();
        await end();
        expect([why, ...what()].slice(0, 2)).toEqual([why, 'end']);
      }
      await play.wait(1500);
      await play.arrive();
      await openWindow(play, 'dialogue');
      what();
      await play.say('died', { killerId: WOLF });
      expect(what()).toEqual(['end']);
      await play.act('alive', () => play.room.state.change('players', SELF, { dead: false }));

      await openWindow(play, 'dialogue');
      await play.button('[data-testid="hud-menu-button"]');
      what();
      await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
      expect(what()).toEqual(['end']);
    } finally {
      vi.doUnmock('../features');
      closePage();
    }
  });

  it('people speak (M6.5): loaded when near, one greeting, every end hushes, a chest opened straight away is silent', async () => {
    const did: string[] = [];
    const what = () => did.splice(0);
    const clipOf = (name: string) => ({ [`npc_text.npc.${name}.start`]: `voices/${name}.m4a` });
    try {
      const play = new Play(new Trace(), 'spoken greetings');
      Object.assign(seam.audio, {
        prepareSpeech: (files: readonly string[]) => void did.push(`prepare ${files.join(' ')}`),
        speak: (file: string) => Promise.resolve(did.push(`speak ${file}`) > 0),
        hush: () => void did.push('hush'),
      });
      const catalog: VoiceCatalog = {
        rules: {
          repeat_s: 0,
          max_wait_ms: 400,
          fade_ms: 250,
          volume: 1,
          duck: { music: 0.5, ambient: 0.7, in_ms: 150, out_ms: 600 },
          keep_clips: 12,
        },
        people: { 'npc.reeve': clipOf('reeve'), 'npc.smith': clipOf('smith') },
      };
      vi.stubGlobal('__VOICE_CATALOG__', catalog);
      await play.enter();
      await play.stand('13 m from the reeve', { x: 20, z: 33 });
      await play.stand('away', MEADOW);
      expect(what()).toEqual(['prepare voices/reeve.m4a', 'prepare ']);

      await openWindow(play, 'dialogue');
      await play.say('npc_dialogue', { ...greeting('npc.reeve'), node: 'more', textKey: 'more' });
      await play.say('npc_dialogue', greeting('npc.reeve'));
      expect(what()).toEqual(['speak voices/reeve.m4a']);
      // Somebody else: first quiet, then the new voice.
      await play.say('npc_dialogue', greeting('npc.smith'));
      expect(what()).toEqual(['hush', 'speak voices/smith.m4a']);
      await play.press('Escape');
      expect(what()).toEqual(['hush']);
      await play.say('npc_closed', { npcId: 'npc.smith', reason: 'ended' });

      // A click on the chest opens it without a word, also of who was loaded on the way there.
      await play.stand('at the smith', { x: 60, z: 22 });
      expect(what()).toEqual(['prepare voices/smith.m4a']);
      await play.click('the chest of the smith', CHEST);
      const side = { slots: 48, revision: 1, currency: 0, items: [] };
      const both = { npcId: 'npc.smith', own: side, shared: side, sharedPutLevel: 5 };
      await play.say('chest_open', both);
      expect(play.page.hud.querySelector('.chest-window')).not.toBeNull();
      expect(what()).toEqual([]);
      await play.say('npc_closed', { npcId: 'npc.smith', reason: 'left' });
      expect(what()).toEqual(['hush']);

      // Out of the talk (key 4): the greeting goes on over the open chests and ends with them.
      await play.click('the smith', SMITH);
      await play.say('npc_dialogue', keeper());
      expect(what()).toEqual(['speak voices/smith.m4a']);
      await play.press('Digit4');
      await play.say('chest_open', both);
      expect(play.page.hud.querySelector('.chest-window')).not.toBeNull();
      expect(what()).toEqual([]);
      await play.press('Escape');
      expect(what()).toEqual(['hush']);
      await play.say('npc_closed', { npcId: 'npc.smith', reason: 'ended' });

      await openWindow(play, 'shop');
      expect(what()).toEqual(['speak voices/smith.m4a']);
      // A trader who walks goes on while her shop is open.
      await play.say('npc_closed', { npcId: 'npc.smith', reason: 'walked_on' });
      expect(play.page.hud.querySelector('.shop-window')).toBeNull();
      expect(what()).toEqual(['hush']);
      await openWindow(play, 'shop');
      expect(what()).toEqual(['speak voices/smith.m4a']);
      await play.button('[data-testid="hud-menu-button"]');
      await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
      expect(what()).toEqual(['prepare ', 'hush']);
    } finally {
      closePage();
    }
  });

  it('people say something in passing: heard and read on the way, not in the square, not with a window open', async () => {
    const did: string[] = [];
    const line = (name: string) => ({ [`npc_text.${name}.pass1`]: `voices/${name}_pass1.m4a` });
    try {
      const trace = new Trace();
      const play = new Play(trace, 'words in passing');
      Object.assign(seam.audio, {
        prepareSpeech: (files: readonly string[]) => void did.push(`prepare ${files.join(' ')}`),
        speak: (file: string) => Promise.resolve(did.push(`speak ${file}`) > 0),
      });
      const rules = {
        ...{ repeat_s: 60, max_wait_ms: 400, fade_ms: 250, volume: 1, keep_clips: 12 },
        duck: { music: 0.5, ambient: 0.7, in_ms: 150, out_ms: 600 },
      };
      const passing = {
        rules: {
          ...{ radius_m: 6, again_m: 14, chance: 1, show_s: 4 },
          ...{ gap_s: 25, person_s: 300, words_s: 1800, calm_s: 1 },
        },
        people: { 'npc.reeve': line('reeve'), 'npc.smith': line('smith') },
      };
      const catalog: VoiceCatalog = { rules, people: {}, passing };
      vi.stubGlobal('__VOICE_CATALOG__', catalog);
      await play.enter();
      /** Two seconds of a run that ends at `x`, `z`; what was heard and read. */
      const run = async (x: number, z: number) => {
        const from = trace.text().length;
        did.length = 0;
        for (let left = 10; left > 0; left--) {
          await play.stand('on the way', { x: x - left, z });
          await play.wait(200);
        }
        const read =
          trace
            .text()
            .slice(from)
            .match(/people\.say\([^)]*\)/gu) ?? [];
        return [...did.filter((what) => what.startsWith('speak')), ...read];
      };
      await play.wait(2000);
      expect(await run(REEVE.x, REEVE.z + 2)).toEqual([
        'speak voices/reeve_pass1.m4a',
        'people.say("npc.reeve", "npc_text.reeve.pass1", 4)',
      ]);
      // He has said it, and nobody else begins so soon.
      expect(await run(REEVE.x + 5, REEVE.z + 2)).toEqual([]);
      expect(await run(SMITH.x, SMITH.z + 2)).toEqual([]);
      await play.stand('away', MEADOW);
      await play.wait(26_000);
      await play.press('KeyC', 'character');
      expect(await run(SMITH.x, SMITH.z + 2)).toEqual([]);
      await play.press('Escape');
      await play.stand('away', MEADOW);
      await play.wait(2000);
      expect(await run(SMITH.x, SMITH.z + 2)).toHaveLength(2);
    } finally {
      closePage();
    }
  });

  it('the creatures have voices: fetched some seconds after the entry, one that turns and one that falls is heard', async () => {
    const did: string[] = [];
    const moment = { volume: 0.5, chance: 1, kind_gap_ms: 0, again_s: 0, late_ms: 400 };
    const two = (what: string) => [1, 2].map((n) => `creatures/${what}_${n}.m4a`);
    const voice = {
      notice: two('notice'),
      hurt: two('hurt'),
      fall: two('fall'),
      calm: two('calm'),
    };
    const creatures = CreatureSoundsSchema.parse({
      rules: {
        ...{ ref_m: 5, max_m: 32, others_max_m: 32, others_volume: 0.5, load_m: 32 },
        ...{ max_voices: 3, others_voices: 2, strong_voices: 1, volume_by_scale: 0 },
        pitch: { by_scale: 0, strong_scale: 1, spread: 0, min: 1, max: 1 },
        ...{ notice: moment, hurt: moment, fall: moment },
        calm: { ...moment, chance: 0, radius_m: 14, every_s: [10, 20] },
      },
      kinds: Object.fromEntries(CREATURE_KINDS.map((kind) => [kind, voice])),
    });
    try {
      const play = new Play(new Trace(), 'voices of the creatures');
      vi.stubGlobal('__AUDIO_MANIFEST__', {
        rules: { late_load_s: 6 },
        sfx: { hit: { volume: 0.8 } },
        creatures,
      });
      Object.assign(seam.audio, {
        loadFiles: (files: readonly string[]) => did.push(`load ${files.length}`) > 0,
        fileAt: (file: string) => did.push(file.slice(10, -6)) * 0 + 100,
      });
      await play.enter();
      expect(did).toEqual([]);
      await play.wait(8000);
      expect([...new Set(did.splice(0))]).toEqual(['load 8']);
      await play.act('the wolf turns', () =>
        play.room.state.change('mobs', WOLF, { targetId: SELF }),
      );
      await play.wait(200);
      expect(did.splice(0)).toEqual(['notice']);
      const last = { ...blow({ src: SELF, dst: WOLF }), killed: true };
      await play.say('combat_events', { tick: 2, events: [last] });
      await play.wait(200);
      expect(did.splice(0)).toEqual(['fall']);
    } finally {
      closePage();
    }
  });

  it('what was taken off is off (M6.5): the figure of the window tries only a piece picked in the bag', async () => {
    const play = new Play(new Trace(), 'taken off');
    await play.enter();
    await play.press('KeyC', 'character');
    const slot = (key: string) =>
      play.clickOn(`[data-testid="character-window"] .inv-slot[data-slot="${key}"]`);
    const tried = () => {
      const line = play.page.hud.querySelector<HTMLElement>('.cw-figure__try-on')!;
      return line.hidden ? null : line.textContent;
    };
    slot('equip:right_hand');
    await play.act('„Sundat“', () => play.textButton('ui.inventory.action_unequip'));
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'unequip',
      upserted: [bagItem('bag:2', 'item.club', 3)],
      removed: ['equip:right_hand'],
    });
    // Still the selected one, with its button, but no longer on the figure.
    expect(play.page.hud.querySelector('.cw-bag__selected')!.textContent).toBe('item.club.name');
    expect(tried()).toBeNull();
    slot('bag:2');
    expect(tried()).toBe('ui.armour.try_on(item.club.name)');
  });

  it('a thing of a new feature stands in the world: map, frames, click, names, the way out', async () => {
    const seen: string[] = [];
    const what = () => seen.splice(0);
    // A free number (`pick-ids.ts`).
    const WELL = { id: -950, x: 24, z: 44 };
    const volume = { ...WELL, y: 0, radius: 0.5, height: 0.8 };
    let frames = 0;
    const wells: ClientFeature = {
      id: 'wells',
      create({ world }) {
        const layer = world!.addLayer(() => ({
          id: 'wells',
          picks: { rank: 'object' as const, candidates: () => [volume], setHovered: () => {} },
          update: ({ self }) => void (frames += self ? 1 : 0),
          setScene: (scene) => void seen.push(`map ${scene?.id}`),
          setPlatesHidden: (hidden) => void seen.push(`names ${hidden ? 'hidden' : 'shown'}`),
          leave: () => void seen.push('leave'),
          dispose: () => void seen.push('dispose'),
        }));
        return {
          picks: { owns: (id) => id === WELL.id, interact: (id) => void seen.push(`use ${id}`) },
          dispose: () => world!.removeLayer(layer),
        };
      },
    };
    withFeature(wells);
    try {
      const trace = new Trace();
      const play = await new Play(trace, 'wells').enter();
      expect(what()[0]).toBe('map map.trace');
      expect(frames).toBeGreaterThan(0);
      const sent = () => trace.text().match(/^ {2}send /gmu)?.length ?? 0;
      const before = sent();
      await play.click('the well', WELL);
      expect(what()).toEqual(['use -950']);
      expect(sent()).toBe(before);
      await play.press('KeyJ', 'quests');
      expect(what()).toEqual(['names hidden']);
      await play.press('Escape');
      expect(what()).toEqual(['names shown']);
      await play.button('[data-testid="hud-menu-button"]');
      await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
      expect(what()).toEqual(['dispose']);
    } finally {
      vi.doUnmock('../features');
      closePage();
    }
  });

  it('a window of another feature is a guest of the talk (chest): opened by a row or straight away, every way out', async () => {
    const seen: string[] = [];
    const what = () => seen.splice(0);
    const SIDE = { slots: 48, revision: 1, currency: 0, items: [] };
    const both = (npcId: string) => ({ npcId, own: SIDE, shared: SIDE, sharedPutLevel: 5 });
    let ctx!: WorldContext;
    let searching = false;
    const chest: ClientFeature = {
      id: 'chest',
      after: ['npc'],
      create(given) {
        ctx = given;
        const talk = ctx.use(NPC_TALK);
        talk.onGreeting((npcId) => seen.push(`greeting ${npcId}`));
        talk.onEnd(() => seen.push('end'));
        talk.registerView({
          id: 'chest',
          mount(slot, npcId, takeFocus) {
            const window = document.createElement('div');
            window.className = 'rl-frame chest';
            const search = document.createElement('input');
            const close = document.createElement('button');
            close.className = 'chest__close';
            close.addEventListener('click', () => talk.close());
            window.append(search, close);
            slot.append(window);
            if (takeFocus) search.focus();
            seen.push(`chest ${npcId}`);
            return window;
          },
          unmount: () => void seen.push('gone'),
          key(event) {
            seen.push(`key ${event.code}`);
            // A letter of its search.
            return document.activeElement?.tagName === 'INPUT' ? 'native' : 'pass';
          },
          escape() {
            const before = searching;
            searching = false;
            return before;
          },
          focusBag: () => void seen.push('bag'),
        });
        return {
          messages: {
            chest_open: on(
              (value) => value as ServerMessages['chest_open'],
              ({ npcId }) => void seen.push(talk.showView('chest', npcId) ? 'open' : 'too late'),
            ),
          },
          dispose: () => void seen.push('dispose'),
        };
      },
    };
    withFeature(chest);
    const smith = 'npc.smith';
    try {
      const trace = new Trace();
      // The guide waits for its last step, a talk.
      const guideKey = `ronnage.tutorial.v1.${CHARACTER.id}`;
      const done = FIRST_STEPS.steps.map(({ id }) => id).filter((id) => id !== 'talk');
      const play = await new Play(trace, 'chest', {
        guide: true,
        records: { [guideKey]: JSON.stringify({ version: 1, done, dismissed: false }) },
      }).enter();
      const talked = () => localStorage.getItem(guideKey)?.includes('"talk"');
      const sent = () => trace.text().match(/^ {2}send .*$/gmu) ?? [];
      const straight = () =>
        play.act('click the chest of the smith', () =>
          ctx.use(NPC_TALK).talk(smith, { open: 'chest' }),
        );
      const inSlot = () => play.page.hud.querySelectorAll('.rl-frame').map((it) => it.className);

      // Straight away: the character walks there, the window comes without a greeting.
      await straight();
      expect(sent().at(-1)).toBe(`  send npc_interact {"npcId":"${smith}","seq":1,"open":"chest"}`);
      await play.path(SMITH);
      expect(trace.text()).toContain(`people.setWalkingTo("${smith}")`);
      await play.say('chest_open', both(smith));
      expect(what()).toEqual([`chest ${smith}`, 'open']);
      expect(inSlot()).toEqual(['rl-frame chest is-entering']);
      expect(talked()).toBe(false);
      expect(ctx.windows.isOpen('npc')).toBe(true);
      // Read anew: the same window.
      await play.say('chest_open', both(smith));
      expect(what()).toEqual(['open']);

      // The keys are the guest's, first of all in its search; what it leaves alone goes on, only `F` talks to nobody.
      const before = sent().length;
      const stopWriting = () =>
        play.act('the player is not writing', () => (document.activeElement as HTMLElement).blur());
      await play.press('KeyX');
      expect(what()).toEqual(['key KeyX']);
      await stopWriting();
      await play.press('KeyF');
      expect(what()).toEqual(['key KeyF']);
      expect(sent()).toHaveLength(before);
      await play.press('KeyI');
      expect(what()).toEqual(['key KeyI', 'bag']);
      await play.press('KeyX');
      expect(sent().slice(before)).toEqual(['  send stop {"seq":2}']);

      // `Esc` first inside, then the whole talk.
      searching = true;
      await play.press('Escape');
      expect(inSlot()).toHaveLength(1);
      await play.press('Escape');
      expect(what().filter((line) => !line.startsWith('key'))).toEqual(['gone', 'end']);
      expect(inSlot()).toEqual([]);
      expect(sent().at(-1)).toBe('  send npc_close {}');
      // An answer that was still under way.
      await play.say('chest_open', both(smith));
      expect(what()).toEqual(['too late']);
      await play.say('npc_closed', { npcId: smith, reason: 'ended' });

      const ends: Readonly<Record<string, () => Promise<void>>> = {
        'its own ×': () => play.button('.chest__close'),
        'the talk goes on with somebody else': () =>
          play.say('npc_dialogue', greeting('npc.reeve')),
        async 'another window'() {
          await stopWriting();
          await play.press('KeyJ');
        },
        'the server': () => play.say('npc_closed', { npcId: smith, reason: 'left' }),
        'a new self': () => play.say('self', { entityId: SELF }),
        'the end of the room': () => play.act('it is over', () => play.room.close()),
      };
      const closed = () => play.say('npc_closed', { npcId: smith, reason: 'ended' });
      for (const [why, end] of Object.entries(ends)) {
        // Once by its row, once straight away.
        for (const byRow of [true, false]) {
          if (byRow) {
            await play.click('the smith', SMITH);
            await play.say('npc_dialogue', greeting(smith));
            expect(talked()).toBe(true);
          } else await straight();
          await play.say('chest_open', both(smith));
          expect([why, ...what()].filter((line) => !line.startsWith('key'))).toEqual([
            why,
            ...(byRow ? [`greeting ${smith}`] : []),
            `chest ${smith}`,
            'open',
          ]);
          await end();
          expect([why, ...what()].filter((line) => !line.startsWith('key')).slice(0, 3)).toEqual([
            why,
            'gone',
            'end',
          ]);
          expect(inSlot().filter((name) => name.includes('chest'))).toEqual([]);
          if (why === 'the end of the room') {
            await play.wait(1500);
            await play.arrive();
          }
          await closed();
          await play.press('Escape');
          if (play.page.hud.querySelector('.game-menu')) await play.press('Escape');
          await play.say('npc_closed', { npcId: 'npc.reeve', reason: 'ended' });
          what();
        }
      }

      await straight();
      await play.say('chest_open', both(smith));
      what();
      await play.say('died', { killerId: WOLF });
      expect(what()).toEqual(['gone', 'end']);
      await play.act('alive', () => play.room.state.change('players', SELF, { dead: false }));

      await straight();
      await play.say('chest_open', both(smith));
      await play.button('[data-testid="hud-menu-button"]');
      what();
      await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
      // Whoever came last goes first: the guest is taken out after its feature.
      expect(what()).toEqual(['dispose', 'gone', 'end']);
    } finally {
      vi.doUnmock('../features');
      closePage();
    }
  });

  it('the people who walk set the time of the world and take the goals of quests along', async () => {
    let ctx!: WorldContext;
    // Behind everybody else: it only looks.
    withFeature({
      id: 'witness',
      after: ['walkers'],
      create(given) {
        ctx = given;
        return {};
      },
    });
    try {
      const walks = { 'npc.reeve': roadOf(REEVE, { x: 20, z: 80 }) };
      const play = await new Play(new Trace(), 'walkers', { walks }).enter();
      const clock = () => ctx.clock.worldMs();
      expect(clock()).toBe(Date.now());
      expect(play.world.skyMs()).toBe(Date.now());
      const worldMs = roadTime(Date.now() + 3 * 60_000, 20);
      const ahead = worldMs - Date.now();
      await play.say('walkers', { worldMs, list: [] });
      expect(clock() - Date.now()).toBe(ahead);
      expect(play.world.skyMs()).toBe(clock());
      // A later message that was on its way longer moves nothing, a quicker one glides in.
      await play.say('walker_state', state({ worldMs: clock() - 700 }));
      expect(clock() - Date.now()).toBe(ahead);
      await play.say('walker_state', state({ worldMs: clock() + 80 }));
      expect(clock() - Date.now()).toBeLessThan(ahead + 80);
      await play.wait(1000);
      expect(clock() - Date.now()).toBe(ahead + 80);
      // Somebody sets the clock of the computer an hour ahead: the time of the world goes on.
      const until = clock();
      vi.setSystemTime(Date.now() + 3_600_000);
      await play.wait(100);
      expect(clock() - until).toBeLessThan(300);
      expect(clock()).toBeGreaterThan(until);

      // A quest to hand in to somebody who is on the way: no new log is needed.
      const done = questLog({ active: [questEntry('quest.herbs', { counts: { a: 2 } })] });
      const goal = () => ctx.use(QUEST_GUIDE).goalFrom(MEADOW);
      await play.say('quest_log', done);
      const first = goal()!;
      expect(first).toMatchObject({ x: 20, npc: 'npc.reeve' });
      expect(first.z).toBeGreaterThan(50);
      await play.wait(4000);
      expect(goal()!.z - first.z).toBeCloseTo(6, 0);
      expect(ctx.use(WALKERS).placeOf('npc.reeve')).toMatchObject({ moving: true, to: 'there' });
      expect(ctx.use(WALKERS).placeOf('npc.smith')).toBeNull();

      // The atlas: her mark moves, the bubble under a resting pointer says where to and goes when she has gone on.
      await play.press('KeyM');
      const map = play.page.hud.querySelector<TraceElement>('.world-atlas__viewport')!;
      const bubble = play.page.hud.querySelector<TraceElement>('.world-atlas__tooltip')!;
      const box = map.getBoundingClientRect();
      const says = () => (bubble.isHiddenDeep ? '' : words(bubble));
      const find = (): boolean => {
        for (let dy = -300; dy <= 300; dy += 6)
          for (let dx = -480; dx <= 0; dx += 6) {
            const clientX = box.left + box.width / 2 + dx;
            const clientY = box.top + box.height / 2 + dy;
            dispatch(map, 'pointermove', { pointerId: 1, clientX, clientY });
            // Not the bubble of the waystone near by, which names her too.
            if (says().startsWith('npc.reeve.name')) return true;
          }
        return false;
      };
      await play.wait(600);
      expect(find()).toBe(true);
      expect(says()).toContain('ui.walkers.on_the_way(area.trace.wood)');
      await play.wait(12_000);
      expect(says()).not.toContain('npc.reeve.name');
      // „Ukázat na mapě“ stays with her.
      ctx.nav.showOnMap(goal()!);
      const ring = () =>
        String(
          Reflect.get(play.page.hud.querySelector('.world-atlas__shown')?.style ?? {}, 'transform'),
        );
      await play.wait(100);
      const before = ring();
      await play.wait(3000);
      expect(before).toContain('translate');
      expect(ring()).not.toBe(before);
    } finally {
      vi.doUnmock('../features');
      closePage();
    }
  });

  it('a button orders exactly what the key does (M6.7), and knows the way and the menu of a player', async () => {
    type Before = 'nothing' | 'target' | 'fight';
    let ctx!: WorldContext;
    withFeature({
      id: 'touch',
      create(given) {
        ctx = given;
        return {};
      },
    });
    const visit = async (does: (play: Play) => void, before: Before) => {
      const trace = new Trace();
      const play = await world(trace, 'orders', { search: '?touch=1' });
      await play.quietly(async () => {
        if (before === 'nothing') return;
        await play.rightClick('a creature', { x: 32, z: 40 });
        if (before === 'fight') await play.press('KeyE');
        await play.wait(600);
      });
      await play.act('it is ordered', () => does(play));
      await play.wait(600);
      return trace
        .text()
        .split('\n')
        .filter((line) => !line.startsWith('>') && !line.includes('the key is taken'));
    };
    const key = (code: string) => (play: Play) => {
      dispatch(play.page.hud, 'keydown', { code, key: keyOf(code), repeat: false });
      dispatch(play.page.hud, 'keyup', { code, key: keyOf(code) });
    };
    const orders = () => ctx.use(PLAYER_ACTIONS);
    try {
      const pairs: readonly [string, () => void, string, Before][] = [
        ['attack', () => orders().attack(), 'KeyE', 'target'],
        ['nextTarget', () => orders().nextTarget(), 'Tab', 'nothing'],
        ['clearTarget', () => orders().clearTarget(), 'Escape', 'fight'],
        ['stop', () => orders().stop(), 'KeyX', 'fight'],
        ['takeOrTalk', () => orders().takeOrTalk(), 'KeyF', 'nothing'],
        ['toggleSit', () => orders().toggleSit(), 'KeyV', 'nothing'],
        ['toggleRun', () => orders().toggleRun(), 'KeyR', 'nothing'],
      ];
      for (const [name, order, code, before] of pairs) {
        const byButton = await visit(order, before);
        expect(byButton, name).toEqual(await visit(key(code), before));
        expect(byButton.join('\n'), name).toMatch(/send |notice /u);
      }

      const play = await world(new Trace(), 'the way and the menu', { search: '?touch=1' });
      expect(orders().destination()).toBeNull();
      await play.click('the ground', { x: 50, z: 80 });
      await play.say('path', { seq: play.seq, tick: 1, speed: 9, points: [30, 40, 50, 80] });
      expect(orders().destination()).toMatchObject({ x: 50, z: 80 });
      const drops = ctx.use(DROPS);
      expect(drops.mine({ x: 80, z: 60 }, 12)).toBe(true);
      expect(drops.mine({ x: 10, z: 10 }, 1)).toBe(false);
      await play.act('the menu of a player', () => orders().playerMenu('Vlasta'));
      expect(words(play.page.hud.querySelector('.hud__overlays') ?? undefined)).toContain(
        'ui.chat.context_whisper',
      );
    } finally {
      vi.doUnmock('../features');
      closePage();
    }
  });

  it('the own chest leads to the money of the shared one, for fingers only', async () => {
    const money = '[data-testid="chest-gold"]';
    const visit = async (search: string) => {
      const play = await world(new Trace(), 'the chests', { search });
      await play.click('the chest of the smith', CHEST);
      await play.say('chest_open', {
        npcId: 'npc.smith',
        own: { slots: 12, revision: 3, currency: 0, items: [] },
        shared: { slots: 12, revision: 8, currency: 250, items: [] },
        sharedPutLevel: 5,
      });
      return { play, line: play.page.hud.querySelector<TraceElement>(money) };
    };
    const mouse = await visit('');
    expect(mouse.line?.hidden).toBe(true);
    await mouse.play.button('[data-tab="shared"]');
    expect([mouse.line?.hidden, words(mouse.line ?? undefined)]).toEqual([
      false,
      'ui.chest.gold 250',
    ]);

    const { play, line } = await visit('?touch=1');
    expect([line?.hidden, words(line ?? undefined)]).toEqual([false, 'ui.chest.gold_shared 250']);
    await play.button(money);
    expect(words(line ?? undefined)).toBe('ui.chest.gold 250');
    expect(play.page.hud.querySelector('.deal-qty__step input')).not.toBeNull();
    closePage();
  });

  /** M6.5: the real window of the chests in the real client; the server is the scene. */
  file('chest', async (trace) => {
    const smith = 'npc.smith';
    const own = [bagItem('chest:0', 'item.club', 20), bagItem('chest:1', 'item.pelt', 21, 7)];
    const shared = [bagItem('chest:0', 'item.pelt', 22, 9)];
    const both = (
      over: Partial<ServerMessages['chest_open']> = {},
    ): ServerMessages['chest_open'] => ({
      npcId: smith,
      own: { slots: 12, revision: 3, currency: 0, items: own },
      shared: { slots: 12, revision: 8, currency: 250, items: shared },
      sharedPutLevel: 5,
      ...over,
    });
    const open = async (play: Play, over: Partial<ServerMessages['chest_open']> = {}) => {
      await play.click('the chest of the smith', CHEST);
      await play.say('chest_open', both(over));
    };
    const inBag = (index: number) => `.shop-bag [data-index="${index}"]`;
    const inChest = (index: number) => `.shop-wares [data-index="${index}"]`;
    const see = async (play: Play) => {
      await play.look('the chest', '.shop-wares');
      await play.look('the leaf', '.shop-deal');
      await play.look('the bag', '.shop-bag');
    };

    let play = await world(trace, 'a click on the chest: there, put a thing in, take one out');
    await play.click('the chest of the smith', CHEST);
    await play.path({ x: 60, z: 22 });
    await play.stand('at the smith', { x: 60, z: 22 });
    await play.say('chest_open', both());
    await play.look('the head', '.shop-head');
    await play.look('the tabs', '.rl-tabs');
    await see(play);
    await play.act('click the pelts', () => play.clickOn(inBag(1)));
    await see(play);
    await play.press('Minus', 'one less');
    await play.press('Enter');
    await play.act('a second press while it is on its way', () => play.doubleClick(inBag(1)));
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'chest_put',
      upserted: [bagItem('bag:1', 'item.pelt', 2, 1)],
      removed: [],
    });
    await play.say('chest_delta', {
      chest: 'own',
      revision: 4,
      upserted: [bagItem('chest:1', 'item.pelt', 21, 11)],
      removed: [],
      mine: true,
    });
    await see(play);
    await play.act('right button on the club', () => play.context(inChest(0)));
    await play.wait(400);
    await play.say('chest_rejected', {
      action: 'take',
      reason: 'bag_full',
      i18nKey: 'error.chest.bag_full',
      params: { missing: 1 },
    });
    await play.look('the leaf', '.shop-deal');
    await play.say('chest_delta', {
      chest: 'own',
      revision: 5,
      upserted: [],
      removed: ['chest:0'],
      mine: false,
    });
    await see(play);
    await play.press('Escape');
    await play.leftovers();

    play = await world(trace, 'the shared chest: money, sorting, too low a level');
    await open(play, { sharedPutLevel: 6 });
    await play.button('[data-tab="shared"]');
    await see(play);
    await play.act('click the pelts of the bag', () => play.clickOn(inBag(1)));
    await play.press('Enter');
    await play.button('[data-testid="chest-gold"]');
    await play.act('write 300', () => play.write('.deal-qty__step input', '300'));
    await play.look('the leaf', '.shop-deal');
    await play.act('write 200', () => play.write('.deal-qty__step input', '200'));
    await play.button('.deal-actions .rl-btn--ink');
    await play.say('inventory_delta', {
      revision: 2,
      reason: 'chest_take',
      upserted: [],
      removed: [],
      currency: 700,
    });
    await play.say('chest_delta', {
      chest: 'shared',
      revision: 9,
      upserted: [],
      removed: [],
      currency: 50,
      mine: true,
    });
    await see(play);
    await play.say('chest_open', both({ sharedPutLevel: 5 }));
    await play.look('the leaf at level 5', '.shop-deal');
    await play.button('[data-testid="chest-materials"]');
    await play.wait(8500, 'nobody answers');
    await play.look('the leaf', '.shop-deal');

    play = await world(
      trace,
      'dragging: over to a place, to a tab, over the bar, a window that goes meanwhile',
    );
    await open(play);
    await play.act('lift the club of the chest', () => play.lift(inChest(0)));
    await play.act('over the bar', () => play.letGo(520, 850, '[data-slot="3"]'));
    await play.wait(300);
    await play.act('lift the club of the chest', () => play.lift(inChest(0)));
    await play.act('let it go on a free place of the bag', () => play.letGo(700, 300, inBag(5)));
    // Read again instead of a delta: it answers what is under way, because the chest went on.
    await play.say('chest_open', both({ own: { ...both().own, revision: 4 } }));
    await play.wait(400);
    await play.act('lift the draughts of the bag', () => play.lift(inBag(0)));
    await play.act('let them go on the tab of the shared chest', () =>
      play.letGo(700, 300, '[data-tab="shared"]'),
    );
    await play.say('chest_open', both({ shared: { ...both().shared, revision: 9 } }));
    await play.wait(400);
    await play.act('lift the pelts of the shared chest', () => play.lift(inChest(0)));
    await play.act('let them go two places further', () => play.letGo(700, 300, inChest(2)));
    await play.say('chest_open', both({ shared: { ...both().shared, revision: 10 } }));
    await play.act('lift the draughts of the bag', () => play.lift(inBag(0)));
    await play.press('Escape', 'the drag');
    await play.act('let go', () => play.letGo(700, 300, inChest(3)));
    await play.act('lift the draughts of the bag', () => play.lift(inBag(0)));
    await play.say('npc_closed', { npcId: smith, reason: 'attacked' });
    await play.act('let go', () => play.letGo(700, 300));
    await play.wait(300);
    await play.lookAtBar();

    play = await world(trace, 'keys: search, arrows, the bag, Esc');
    await open(play);
    await play.act('into the search', () => play.focus('[data-testid="chest-search"]'));
    await play.press('KeyF', 'a letter');
    await play.act('write „pel“', () => play.write('[data-testid="chest-search"]', 'pel'));
    await play.look('the tabs', '.rl-tabs');
    await play.press('Enter', 'the first one found');
    await play.look('the leaf', '.shop-deal');
    await play.press('ArrowRight', 'over to the bag');
    await play.press('ArrowRight');
    await play.look('the leaf', '.shop-deal');
    await play.press('KeyF');
    await play.press('Digit1', 'the bar');
    await play.press('Escape', 'the search');
    await play.press('Escape', 'the window');
    await play.say('npc_closed', { npcId: smith, reason: 'ended' });

    play = await world(trace, 'the chests cannot be read: straight away, then from the talk');
    const failed = {
      action: 'open',
      reason: 'failed',
      i18nKey: 'error.chest.failed',
    } as const satisfies ServerMessages['chest_rejected'];
    await play.click('the chest of the smith', CHEST);
    await play.say('chest_rejected', failed);
    await openWindow(play, 'dialogue');
    await play.say('chest_rejected', failed);

    const talk = async (play: Play) => {
      await play.click('the smith', SMITH);
      await play.say('npc_dialogue', keeper());
      await play.read();
    };
    const ended = (play: Play) => play.say('npc_closed', { npcId: smith, reason: 'ended' });

    play = await world(trace, 'the fourth tab of the talk: the key 4, and out like from the shop');
    await talk(play);
    await play.look('the tabs', '.dlg-tabs');
    await play.press('Digit4', '„Úschova“');
    await play.look('the window', '.npc-dialogue');
    await play.say('chest_open', both());
    await play.press('Digit4', 'the bar');
    await play.press('KeyF');
    await play.press('Escape', 'the chests and the talk');
    await ended(play);
    await talk(play);
    await play.look('it begins on „Úkoly“ again', '.dlg-tabs');
    await play.act('a tap on „Úschova“', () => play.tab('ui.npc.tab.chest'));
    await play.say('chest_open', both());
    await play.button('.chest-window .rl-close');
    await ended(play);

    play = await world(trace, 'a keeper without a shop: 2 is grey, 4 the chests');
    await play.quietly(() =>
      play.say(
        'quest_log',
        questLog({
          done: [
            ...['quest.stag', 'quest.well', 'quest.pelts'],
            ...Array.from({ length: 7 }, (_, at) => `quest.errand${at + 1}`),
          ],
        }),
      ),
    );
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', keeper([]));
    await play.look('it begins on „Úschova“', '.npc-dialogue');
    await play.press('Digit2', 'he has no shop');
    await play.press('KeyF', 'at once');
    await play.read();
    await play.press('KeyF', 'the one big button');
    await play.say('chest_rejected', failed);
    await play.look('he still stands there', '.npc-dialogue');
    await play.press('Digit4', 'at once: this was an answer');
    await play.press('Digit4', 'again: now the rows wait for one');
    await play.wait(1500);
    await play.press('Digit1', 'grey');
    await play.press('Digit4', 'once more');
    await play.say('chest_open', both());
    await play.press('Escape');

    play = await world(trace, 'the end of the room with a move under way');
    await open(play);
    await play.act('double click on the club', () => play.doubleClick(inChest(0)));
    await play.act('it is over', () => play.room.close());
    await play.wait(1500);
    await play.arrive();
    await open(play);
    await see(play);
    await play.button('[data-testid="hud-menu-button"]');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
  });

  file('walkers', async (trace) => {
    const walks = { 'npc.smith': roadOf(SMITH, { x: 60, z: 80 }) };
    const play = await world(trace, 'a trader on the road: she stops for a talk and goes on', {
      walks,
    });
    const start = roadTime(Date.now() + 5_000, 20);
    const began = Date.now();
    const worldMs = () => start + Date.now() - began;
    await play.say('walkers', { worldMs: start, list: [] });
    // Half of her 60 m are behind her.
    await play.click('where she was', SMITH);
    await play.click('where she is', { x: 60, z: 50 });
    const heldAtMs = worldMs();
    await play.path({ x: 58, z: 50 });
    await play.say('walker_state', state({ worldMs: worldMs(), npcId: 'npc.smith', heldAtMs }));
    await play.stand('beside her', { x: 58, z: 50 });
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.wait(3000, 'she stands');
    await play.press('Digit2', 'the shop');
    await play.say('shop_open', wares());
    const delayMs = worldMs() - heldAtMs;
    await play.sayAll('the road does not wait', (room) => {
      room.emit('npc_closed', { npcId: 'npc.smith', reason: 'walked_on' });
      room.emit(
        'walker_state',
        state({ worldMs: worldMs(), npcId: 'npc.smith', delayMs, heldAtMs: null }),
      );
    });
    await play.press('KeyF', 'she is still in reach');
    await play.say('npc_rejected', {
      npcId: 'npc.smith',
      reason: 'walking_on',
      i18nKey: 'error.npc.walking_on',
      seq: play.seq,
    });
    await play.wait(6000, 'she is gone');
    await play.press('KeyF', 'nobody is in reach');
    await play.press('KeyM', 'the map');
    await play.wait(1000);
    await play.press('Escape');

    await play.sayAll('another room: she goes by the timetable', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('walkers', { worldMs: worldMs(), list: [] });
    });
    await play.button('[data-testid="hud-menu-button"]');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
  });

  /** R2.2 (docs/milestones/R2.md §14.3): creatures that are people: they shout, run off beaten and are gone; a bell nobody broke. */
  file('popelari', async (trace) => {
    const play = await world(trace, 'they shout, fight, ring and run away', {
      raiders: true,
      fights: true,
    });
    const raider = { templateId: 'mob.raider', nameKey: 'mob.raider.name', x: 34, z: 42 };
    await play.sayAll('two of them stand there', ({ state }) => {
      state.add('mobs', mob(RAIDER, raider));
      state.add('mobs', mob(RINGER, { ...raider, templateId: 'mob.ringer', x: 36 }));
    });
    const change = (why: string, id: number, over: Parameters<typeof mob>[1]) =>
      play.sayAll(why, ({ state }) => state.change('mobs', id, over ?? {}));
    await change('it strolls', RAIDER, { x: 34.5 });
    await change('it has found somebody', RAIDER, { targetId: SELF });
    await play.say('combat_events', { tick: 1, events: [blow({ src: RAIDER })] });
    await change('the other one comes along and says nothing', RINGER, { targetId: SELF });
    await change('it rings', RINGER, { casting: 'skill.ring', castMs: 2000 });
    await play.wait(2000);
    await play.wait(500, 'the state comes a little later');
    await change('nobody broke it', RINGER, { casting: '', castMs: 0 });
    await play.click('the first one', { x: 34.5, z: 42 });
    await play.sayAll('it is beaten', (room) => {
      const event = blow({ src: SELF, dst: RAIDER, dmg: 40, killed: true });
      room.emit('combat_events', { tick: 2, events: [event] });
      room.state.change('mobs', RAIDER, { dead: true, hpPct: 0 });
    });
    await play.wait(1500, 'it runs into the smoke');
    await play.wait(1000);
    await play.sayAll('its body is taken away', ({ state }) => state.remove('mobs', RAIDER));
    // Whoever is found beaten has gone long ago.
    await play.sayAll('another one lies in sight', ({ state }) =>
      state.add('mobs', mob(RAIDER + 5, { ...raider, dead: true, hpPct: 0 })),
    );
    await play.wait(2000);
    // With nobody else about it stays selected: the frame says that it ran, not that it is lifeless.
    await play.sayAll('the other one is beaten, too', (room) => {
      room.state.change('mobs', RINGER, { dead: true, hpPct: 0 });
    });
  });

  /** R2.2: a skill for the end of a fight, one that needs room, a step through the air, a mark that strikes four times. */
  file('late-skills', async (trace) => {
    const play = await world(trace, 'the last skills of a class', { late: true });
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.wait(200);
    await play.lookAtBar();
    await play.press('Digit1', 'it is still too strong');
    await play.say('skill_rejected', {
      skillId: 'skill.heavy_blow',
      reason: 'not_yet',
      i18nKey: 'error.skill_not_yet',
      seq: play.seq,
    });
    const change = (why: string, over: Parameters<typeof mob>[1]) =>
      play.sayAll(why, ({ state }) => state.change('mobs', WOLF, over ?? {}));
    await change('it is weak', { hpPct: 30 });
    await play.wait(200);
    await play.lookAtBar();
    await change('it is strong again and staggers', { hpPct: 90 });
    const stagger = { skillId: 'skill.slam', kind: 'debuff', remainingMs: 2000, totalMs: 2000 };
    await play.say('effects', { entity: WOLF, list: [{ ...stagger, stagger: true }] } as never);
    await play.wait(200);
    await play.lookAtBar();
    await change('it is farther away', { x: 38 });
    await play.wait(2200);
    await play.lookAtBar();

    await play.press('Digit3', 'a step through the air');
    await play.sayAll('there he is', (room) => {
      const from = { x: MEADOW.x, z: MEADOW.z };
      const to = { x: MEADOW.x, z: MEADOW.z + 8 };
      room.emit('blinked', { entity: SELF, skillId: 'skill.iron_skin', from, to });
      room.state.change('players', SELF, to);
    });

    const choir = {
      ...{ source: SELF, skillId: 'skill.choir', side: 'player' as const, x: 38, z: 40 },
      ...{ shape: { kind: 'circle' as const, r: 5 }, heading: 0 },
    };
    await play.say('ground_mark', { ...choir, id: 601, remainingMs: 2000, totalMs: 2000 });
    await play.wait(2000);
    await play.sayAll('it strikes, and will do so again', (room) => {
      room.emit('ground_mark_end', { id: 601, result: 'landed' });
      const pulses = { left: 3, everyMs: 1500, nextInMs: 1500 };
      room.emit('ground_mark', {
        ...choir,
        ...{ id: 602, remainingMs: 4500, totalMs: 4500, pulses },
      });
    });
    await play.wait(1400);
    await play.wait(1500);
    await play.wait(1500);
    await play.say('ground_mark_end', { id: 602, result: 'over' });
    await play.sayAll('one that ends with its owner', (room) => {
      const pulses = { left: 3, everyMs: 1500, nextInMs: 1500 };
      room.emit('ground_mark', {
        ...choir,
        ...{ id: 603, remainingMs: 4500, totalMs: 4500, pulses },
      });
      room.emit('ground_mark_end', { id: 603, result: 'cancelled' });
    });
    await play.wait(2000);
  });

  /**
   * R2.4 (docs/modules/client-portals.md, client-encounters.md): an arch that sleeps, wakes with its quest and leads up; the bowl, the
   * fight with its phases, an interrupt and the last breath, its ends; somebody else who fights beside; a lost connection.
   */
  file('summit', async (trace) => {
    const play = await world(trace, 'an arch that sleeps', {
      summit: true,
      quests: [],
      diary: true,
    });
    const [up, down] = TEST_PORTALS as [(typeof TEST_PORTALS)[0], (typeof TEST_PORTALS)[0]];
    const { object } = TEST_ENCOUNTERS[0]!;
    await play.wait(3000, 'what comes now is news');
    await play.stand('under the arch', { x: up.x - 2, z: up.z });
    await play.press('KeyF', 'it offers nothing');
    await play.click('the arch', up);
    await play.say('quest_update', {
      ...{ change: 'accepted', questId: 'quest.last_ember' },
      entry: { questId: 'quest.last_ember', stage: 0, counts: {}, period: '' },
    });
    await play.stand('a few steps away', { x: up.x - 12, z: up.z });
    await play.press('KeyF', 'too far for the key');
    await play.click('the arch', up);
    await play.click('the ground instead', { x: 60, z: 90 });
    await play.click('the arch again', up);
    await play.stand('under the arch', { x: up.x - 2, z: up.z });
    await play.wait(100);
    const channel = { to: up.id, castMs: 3000, remainingMs: 3000, cooldownMs: 0, portal: true };
    await play.say('travel_state', channel as ServerMessages['travel_state']);
    await play.press('KeyF', 'he goes already');
    await play.say('travel_state', {
      ...{ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0, portal: true, reason: 'moved' },
    });
    await play.wait(1200);
    await play.press('KeyF', 'once more');
    await play.say('travel_state', channel as ServerMessages['travel_state']);
    await play.wait(3000);
    await play.stand('on the top', up.arrive);
    await play.say('travel_state', {
      ...{ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0, portal: true, reason: 'arrived' },
    });
    await play.press('KeyM', 'an arch that only calls is not on the map');
    await play.press('KeyM');

    await play.click('the bowl', object);
    await play.stand('at the bowl', { x: object.x, z: object.z + 2 });
    await play.wait(100);
    await play.say('encounter_rejected', {
      ...{ id: TEST_ENCOUNTER, reason: 'busy', i18nKey: 'error.encounter_busy' },
    });
    await play.wait(1200);
    await play.press('KeyF', 'once more');
    await play.say('encounter_state', encounterState({ preludeMs: 4000 }));
    const guardian = { templateId: TEST_GUARDIAN, x: 110, z: 155, hpPct: 100 };
    await play.act('the state has him', () => play.room.state.add('mobs', mob(900, guardian)));
    await play.wait(1700, 'his first word');
    await play.wait(2400, 'he can strike');
    await play.press('KeyF', 'the bowl is empty');
    const raid = { id: 'event.raid', kind: 'invasion', nameKey: 'event.raid.name' } as const;
    await play.say('event_state', { ...raid, phase: 'announced', remainingMs: 60_000 });
    await play.say('ground_mark', {
      ...{ id: 700, source: 900, skillId: 'skill.mark', side: 'mob' as const },
      ...{ shape: { kind: 'ring' as const, inner: 4, r: 36 }, x: 114, z: 162, heading: 0 },
      ...{ remainingMs: 3400, totalMs: 3400 },
    });
    await play.say('ground_mark_end', { id: 700, result: 'landed' });
    await play.say('encounter_state', encounterState({ phase: 2 }));
    await play.say('encounter_state', encounterState({ phase: 3, remainingMs: 50_000 }));
    await play.wait(2000, 'the clock runs');
    await play.say('encounter_fighters', { entities: [FRIEND] });
    await play.sayAll('the same room after a lost connection', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('encounter_state', encounterState({ phase: 3, remainingMs: 40_000 }));
    });
    await play.sayAll('he is let go', (room) => {
      room.emit('encounter_state', encounterState({ phase: 3, remainingMs: 0, result: 'won' }));
      room.emit('quest_update', {
        ...{ change: 'stage', questId: 'quest.last_ember' },
        entry: { questId: 'quest.last_ember', stage: 1, counts: {}, period: '' },
      });
    });
    await play.wait(3200, 'he goes out, one spark is left');
    await play.say('event_state', { ...raid, phase: 'ended', outcome: 'stopped' });
    await play.stand('at the arch back down', { x: down.x, z: down.z - 2 });
    await play.press('KeyF');
    await play.say('travel_rejected', {
      ...{ reason: 'in_combat', i18nKey: 'error.travel_in_combat' },
    });
    await play.say('quest_completed', {
      ...{
        questId: 'quest.last_ember',
        period: '',
        xp: 0,
        sp: 0,
        currency: 5,
        items: [],
        next: null,
      },
    });
    await play.wait(6000, 'the wreath, then the last page');
    await play.wait(11_500);
    await play.press('KeyM', 'now it is open for ever');
    await play.press('KeyM');
    await play.press('Escape');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    await play.leftovers();
  });

  /**
   * R2.3 (docs/modules/client-events.md „Řetěz“): the steps of a chain: fires with key and click, a raid beside it, the store in danger, a
   * lost step, what stays afterwards; and somebody below its level.
   */
  file('chain', async (trace) => {
    let play = await world(trace, 'the fires of a step', { chain: true, diary: true });
    const { x, z } = TEST_GUIDE[0]!.steps[0]!.place;
    await play.wait(3000, 'what comes now is news');
    await play.stand('in sight of the smoke', { x, z: z - 30 });
    await play.say('event_state', chainState({ phase: 'announced', remainingMs: 60_000 }));
    await play.press('KeyF', 'nobody can put it out yet');
    await play.say('event_state', chainState());
    await play.stand('a few steps from the first fire', { x, z: z - 9 });
    await play.press('KeyF', 'the character walks there');
    await play.stand('at the fire', { x, z: z - 2 });
    await play.wait(100);
    const channel = { castMs: 3000, remainingMs: 3000 };
    await play.say('quest_use_state', { objectId: TEST_FIRE, ...channel });
    await play.wait(200);
    await play.lookAtBar();
    await play.say('quest_use_state', {
      ...{ objectId: null, castMs: 0, remainingMs: 0 },
      reason: 'attacked',
    });
    await play.wait(1000, 'a blow broke it');
    await play.press('KeyF', 'once more');
    await play.say('quest_rejected', {
      action: 'use',
      reason: 'in_combat',
      i18nKey: 'error.quest_in_combat',
    });
    await play.wait(700);
    await play.press('KeyF', 'the guards are gone');
    await play.say('quest_use_state', { objectId: TEST_FIRE, ...channel });
    await play.wait(3000);
    await play.sayAll('it is out', (room) => {
      room.emit('quest_use_state', {
        ...{ objectId: null, castMs: 0, remainingMs: 0 },
        reason: 'done',
      });
      room.emit('event_state', chainState({ done: 1, out: [0] }));
      room.emit('event_progress', { id: 'event.fire', share: 1, eligible: true });
    });
    await play.click('the second fire', { x: 90, z: 100 });
    await play.sayAll('somebody else was quicker', (room) =>
      room.emit('event_state', chainState({ done: 2, out: [0, 1] })),
    );
    await play.stand('where it burnt', { x: 88.5, z: 100 });
    await play.wait(300, 'nothing is left to do there');
    await play.click('the last fire', { x: 80, z: 112 });
    await play.click('the ground instead', { x: 60, z: 60 });
    await play.stand('at the last fire all the same', { x: 80, z: 110.5 });
    await play.wait(300, 'he did not come for it');

    const raid = { id: 'event.raid', kind: 'invasion', nameKey: 'event.raid.name' } as const;
    await play.say('event_state', { ...raid, phase: 'announced', remainingMs: 60_000 });
    await play.say('event_state', chainState({ phase: 'success', done: 3, out: [0, 1, 2] }));
    await play.sayAll('the step is over, the next one is announced', (room) => {
      room.emit('event_state', chainState({ phase: 'ended' }));
      room.emit('event_state', chainState({ step: 'trail', phase: 'announced', need: 1 }));
    });
    await play.say('event_state', { ...raid, phase: 'ended', outcome: 'stopped' });
    const store = { step: 'store', need: 3, done: 1, wave: 2, waves: 3, mobsLeft: 3 };
    await play.stand('at the store', { x: 60, z: 130 });
    await play.say('event_state', chainState(store));
    const threat = { count: 3, need: 3 };
    await play.say('event_state', chainState({ ...store, threat: { count: 1, need: 3 } }));
    await play.say(
      'event_state',
      chainState({ ...store, threat: { ...threat, remainingMs: 20_000 } }),
    );
    await play.say(
      'event_state',
      chainState({ ...store, threat: { ...threat, remainingMs: 10_000 } }),
    );
    await play.say('event_state', chainState({ ...store, phase: 'failure' }));
    await play.say('event_reward', {
      ...{ id: 'event.fire', nameKey: 'event.fire.name', xp: 16, sp: 1, currency: 2, items: [] },
      partial: true,
    });
    await play.say('event_state', chainState({ phase: 'ended' }));
    await play.say('event_aftermath', {
      ...{ id: 'event.fire', aftermath: 'smother', nameKey: 'event.fire.smother.name' },
      remainingMs: 60_000,
    });
    await play.say('event_aftermath', { id: 'event.fire', aftermath: null });
    await play.wait(9000);
    await play.sayAll('two rewards that waited for the character', (room) => {
      const paid = { sp: 1, currency: 2, items: [] };
      room.emit('event_reward', { ...paid, id: raid.id, nameKey: raid.nameKey, xp: 30 });
      room.emit('event_reward', { ...paid, id: 'event.fire', nameKey: 'event.fire.name', xp: 40 });
    });
    await play.wait(8100, 'one after the other');
    await play.wait(8100);

    await play.say('event_state', chainState());
    await play.say('self', { entityId: SELF });
    await play.say('event_state', chainState({ done: 1, out: [1] }));
    await play.act('the connection is over', () => play.room.close());

    play = await world(trace, 'everything is over when the connection is back', {
      chain: true,
      diary: true,
    });
    await play.wait(3000, 'what comes now is news');
    await play.stand('at the fires', { x, z: z - 9 });
    const boost = { id: 'xp_boost', kind: 'xp_boost', nameKey: 'event.xp_boost.name' } as const;
    const smother = {
      ...{ id: 'event.fire', aftermath: 'smother', nameKey: 'event.fire.smother.name' },
      remainingMs: 60_000,
    };
    /** All of it at once, as the room says it after `self` (`ZoneEvents.sendJoinState`). */
    const goesOn = (room: FakeRoom) => {
      room.emit('event_state', { ...raid, phase: 'running', wave: 1, waves: 2, mobsLeft: 5 });
      room.emit('event_state', chainState({ done: 1, out: [1] }));
      room.emit('event_progress', { id: 'event.fire', share: 1, eligible: true });
      room.emit('event_aftermath', smother);
      room.emit('event_state', { ...boost, phase: 'running', xpFactor: 2, xpSource: 'manual' });
    };
    const events = async () => {
      await play.look('the banner of the raid', '.event-banner');
      await play.look('the banner of the step', '.event-banner--chain');
      await play.look('the badge', '.xpbar__boost');
      await play.look('the card', '.event-reward');
    };
    await play.sayAll('a raid, a step, smoke and more experience', goesOn);
    await events();
    await play.act('the socket drops', () => play.room.drop());
    await play.sayAll('it comes back, all of it goes on', (room) => {
      room.reconnect();
      room.emit('self', { entityId: SELF });
      goesOn(room);
    });
    await events();
    await play.act('the socket drops', () => play.room.drop());
    await play.sayAll('it comes back, all of it is over', (room) => {
      room.reconnect();
      room.emit('self', { entityId: SELF });
      room.emit('event_state', chainState({ phase: 'ended' }));
      room.emit('event_aftermath', { id: 'event.fire', aftermath: null });
    });
    await events();
    await play.press('KeyF', 'no fire burns');
    await play.wait(3000);

    play = await world(trace, 'below the level of the chain', { chain: true });
    await play.say('progress', { level: 4, xp: 0, xpToNext: 100, sp: 0 });
    await play.stand('at a fire', { x, z: z - 2 });
    await play.say('event_state', chainState());
    await play.press('KeyF', 'it is not for him');
    await play.click('the fire', { x, z });
    await play.say('progress', { level: 5, xp: 0, xpToNext: 100, sp: 0 });
    await play.press('Escape');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    await play.wait(3000, 'short timers run out');
    await play.leftovers();
  });

  /** R2.4 (docs/modules/client-inventory.md „Sada“): the sign of the worn set, its bonuses, and what a piece from the bag would start or end. */
  file('set', async (trace) => {
    const play = await world(trace, 'two pieces on, the third in the bag', { sets: true });
    const WINDOW = '[data-testid="character-window"]';
    const SIGN = '[data-testid="character-window-gear-set"]';
    const TOOLTIP = '.hud__character-slot .item-tooltip';
    const over = (selector: string, type: string) =>
      play.act(`${type} ${selector.replace(`${WINDOW} `, '')}`, () =>
        dispatch(play.page.hud.querySelector<TraceElement>(selector)!, type),
      );
    await play.press('KeyC', 'nothing of the set is worn');
    await play.look('the sign', SIGN);
    await play.say('inventory', {
      ...INVENTORY,
      revision: 2,
      items: [
        ...INVENTORY.items,
        bagItem('equip:head', 'item.set_helm', 11),
        bagItem('equip:legs', 'item.set_legs', 12),
        bagItem('bag:4', 'item.set_boots', 13),
        bagItem('bag:5', 'item.set_gloves', 14),
      ],
    });
    await play.look('the sign', SIGN);
    await over(SIGN, 'pointerenter');
    await play.look('the tooltip', TOOLTIP);
    await over(SIGN, 'pointerleave');
    const boots = `${WINDOW} .inv-slot[data-slot="bag:4"]`;
    await over(boots, 'pointerenter');
    await play.look('the tooltip of the third piece', TOOLTIP);
    await play.look('the stats', '.character-window__stats');
    await play.act('choose it: the figure tries it on', () => play.clickOn(boots));
    await play.look('the sign', SIGN);
    await over(boots, 'pointerleave');
    await over(SIGN, 'pointerenter');
    await play.look('the tooltip', TOOLTIP);
    await over(SIGN, 'pointerleave');
    // Too high a level: the figure tries it on, but nothing is promised.
    const gloves = `${WINDOW} .inv-slot[data-slot="bag:5"]`;
    await play.act('choose the piece of a higher level', () => play.clickOn(gloves));
    await play.look('the sign', SIGN);
    // The sign keeps the focus of the keyboard, the mouse points at a thing: the mouse is newer.
    await over(SIGN, 'focus');
    await play.look('the tooltip', TOOLTIP);
    await over(boots, 'pointerenter');
    await play.look('the tooltip', TOOLTIP);
    await play.press('Escape');
    await play.leftovers();
  });

  /** V3 (docs/modules/client-buckles.md): the fifth tab at the smith, a step that goes through, is refused, gets lost, and one that costs half of the purse. */
  file('buckles', async (trace) => {
    const see = (play: Play) => play.look('the window', '.npc-dialogue');
    const talk = async (play: Play, who: At, npcId: string) => {
      await play.click(npcId, who);
      await play.say('npc_dialogue', greeting(npcId));
      await play.read();
    };
    /** What the server says after a step: the bag, then the steps. */
    const paid = (play: Play, revision: number, currency: number, steps: object) =>
      play.sayAll('the step is there', (room) => {
        room.emit('inventory_delta', {
          ...{ revision, reason: 'temper', removed: [], currency },
          upserted: [bagItem('bag:1', 'item.pelt', 2, 6 - revision)],
        });
        room.emit('buckles', { steps });
      });

    let play = await world(trace, 'the tab, two steps, a refusal, a lost answer', {
      buckles: true,
    });
    await play.say('buckles', { steps: {} });
    await talk(play, REEVE, 'npc.reeve');
    await play.press('Digit5', 'the reeve tempers nothing');
    await play.press('Escape');
    await talk(play, SMITH, 'npc.smith');
    await see(play);
    await play.press('Digit5', '„Přezky“');
    await play.press('KeyF', 'too early');
    await see(play);
    await play.read();
    await play.press('KeyF', 'the lit place');
    await play.press('KeyF', 'again, before the answer');
    await see(play);
    await paid(play, 2, 480, { right_hand: 1 });
    await play.press('KeyF', 'the second half of a double press');
    await see(play);
    await play.wait(1200);
    await play.press('ArrowUp');
    await play.press('Enter');
    await play.say('buckle_rejected', {
      ...{ slot: 'hands', reason: 'price_changed', i18nKey: 'error.buckles.price_changed' },
    });
    await see(play);
    await play.wait(1200);
    await play.press('Enter', 'the answer gets lost');
    await play.wait(8000);
    await play.say('buckles', { steps: { right_hand: 1, hands: 1 } });
    await see(play);
    await play.press('Digit4', 'no tab');
    await play.press('Digit3', '„Zeptat se“');
    await see(play);
    await play.press('Escape', 'the talk is over');
    await play.press('KeyC');
    await play.look('the places', '.character-window__figure');
    await play.look('the stats', '.character-window__stats');
    await play.press('Escape');
    await play.leftovers();

    play = await world(trace, 'a large price, and the room goes', { buckles: true });
    await play.say('buckles', { steps: { right_hand: 2 } });
    await talk(play, SMITH, 'npc.smith');
    await play.press('Digit5');
    await play.press('ArrowLeft', 'to the weapon');
    await play.read();
    await play.press('KeyF', 'more than half of the purse');
    await see(play);
    await play.press('Escape', 'only the question');
    await play.read();
    await play.press('KeyF');
    await play.read();
    await play.press('ArrowRight');
    await play.press('KeyF', 'yes');
    await play.say('self', { entityId: SELF });
    await play.leftovers();
  });

  /** R3 (docs/milestones/R3.md §7.3): what is sent and stored is the place, everything that is seen the form. */
  file('branches', async (trace) => {
    let play = await world(trace, 'an answer lent by staff, another one, given back', {
      branches: true,
      role: 'gm',
    });
    await play.lookAtBar();
    await play.say('branch_state', {
      answer: null,
      rank: 0,
      lent: { answer: 'stay', rank: 1, by: 'staff' },
    });
    await play.lookAtBar();
    await play.press('Digit1', 'the first button, a skill on an enemy without the answer');
    await play.press('KeyK', 'the skill book');
    await play.look('the skill book', '.skill-book__grid');
    await play.press('KeyK', 'the skill book');
    await play.wait(1100, 'the light is over');
    await play.lookAtBar();
    await play.say('branch_state', {
      answer: null,
      rank: 0,
      lent: { answer: 'go', rank: 2, by: 'staff' },
    });
    await play.say('branch_state', { answer: null, rank: 0 });
    await play.say('branch_rejected', {
      action: 'learn',
      reason: 'no_sp',
      i18nKey: 'error.branch_no_sp',
    });
    await play.lookAtBar();
    await play.say('branch_state', { answer: 'stay', rank: 1, again: true });
    await play.lookAtBar();
    await play.leftovers();

    const lent = (answer: 'stay' | 'go', rank: number) => ({
      ...{ answer: null, rank: 0 },
      lent: { answer, rank, by: 'staff' as const },
    });
    play = await world(trace, 'the moment of a shield that holds a mark', { branches: true });
    await play.say('stats', STATS);
    await play.say('branch_state', lent('stay', 1));
    const mark = {
      ...{ id: 501, source: WOLF, skillId: 'skill.stomp', side: 'mob' as const, heading: 0 },
      ...{ shape: { kind: 'circle' as const, r: 5 }, x: MEADOW.x, z: MEADOW.z },
      ...{ remainingMs: 2000, totalMs: 2000 },
    };
    await play.say('ground_mark', mark);
    await play.wait(300);
    await play.lookAtBar();
    await play.say('ground_mark', { ...mark, id: 502, skillId: 'skill.breath' });
    await play.wait(300, 'together with this one it would be too much');
    await play.lookAtBar();
    await play.say('ground_mark_end', { id: 502, result: 'cancelled' });
    await play.press('Digit1', 'the shield');
    await play.sayAll('it holds', (room) => {
      room.emit('cooldowns', {
        ...{ gcdMs: 1000, gcdTotalMs: 1000 },
        entries: [{ skillId: 'skill.heavy_blow', remainingMs: 20_000, totalMs: 20_000 }],
      });
      room.emit('shield_state', { shield: 30, remainingMs: 3000 });
    });
    await play.wait(300);
    await play.lookAtBar();
    await play.wait(1000);
    await play.say('cooldowns', { gcdMs: 0, gcdTotalMs: 0, entries: [] });
    await play.lookAtBar();
    await play.wait(1100, 'ready again before its time: the light is over');
    await play.lookAtBar();

    play = await world(trace, 'points for the runes, and a walk to the enemy', { branches: true });
    await play.say('branch_state', lent('go', 1));
    await play.rightClick('a creature', { x: 32, z: 40 });
    await play.wait(200);
    await play.lookAtBar();
    const runeAt = (dst: number, skill: string) => ({
      tick: 10,
      events: [blow({ src: SELF, dst, skill, dmg: 9 })],
    });
    await play.say('combat_events', runeAt(WOLF, 'skill.spark_rune'));
    await play.wait(200);
    await play.lookAtBar();
    await play.say('combat_events', runeAt(WOLF, 'skill.frost_rune'));
    await play.wait(200);
    await play.lookAtBar();
    await play.press('Digit3', 'the blow that counts them');
    await play.say('skill_approach', {
      approach: { skillId: 'skill.iron_skin', targetId: WOLF, seq: play.seq },
    });
    await play.wait(200);
    await play.lookAtBar();
    await play.say('skill_approach', { approach: null });
    await play.say('cast', { skillId: 'skill.bolt', targetId: WOLF, castMs: 1000 });
    await play.wait(200);
    await play.lookAtBar();
    await play.wait(800);
    await play.say('cast_end', { skillId: 'skill.bolt', result: 'completed' });
    await play.say('combat_events', runeAt(WOLF, 'skill.bolt'));
    await play.wait(200);
    await play.lookAtBar();

    play = await world(trace, 'the button under the thumb', {
      branches: true,
      search: '?touch=1',
      role: 'gm',
    });
    const thumb = () => play.look('the thumb', '.touch-grid--skills');
    await thumb();
    await play.say('branch_state', lent('stay', 2));
    await thumb();
    const press = (id: string) => {
      const button = play.page.hud.querySelector<TraceElement>(`[data-testid="${id}"]`);
      if (!button) throw new Error(`no ${id}`);
      return play.act(`press ${id}`, () => dispatch(button, 'click', { detail: 1 }));
    };
    await press('touch-skill-3');
    await play.wait(300);
    await play.say('branch_state', lent('go', 1));
    await thumb();
    await press('touch-skill-3');
    await play.press('F10', 'the panel of staff');
    await play.wait(1000);
    await press('admin-answer-stay-2');
    await play.say('gm_result', {
      ...{ cmd: 'answer', ok: true, i18nKey: 'ui.gm.result.answer_lent' },
      params: { answer: 'stay', rank: 2 },
    });
    await play.say('branch_state', lent('stay', 2));
    await play.look('the card', '.admin-answer');
    // The panel asked for its guests as well (G1), one command in 550 ms.
    await play.wait(1500);
    await press('admin-answer-back');
    await play.say('branch_state', { answer: null, rank: 0 });
    await play.look('the card', '.admin-answer');
    await thumb();
    await play.leftovers();
  });

  /** P6 (docs/milestones/P6.md): a rule learned in a talk, what the bar says of it, and the two rules the client mirrors. */
  file('ranks', async (trace) => {
    let play = await world(trace, 'the points and the level, then the rule', {
      branches: true,
      ranks: true,
    });
    const progress = (level: number, sp: number) =>
      play.say('progress', { level, xp: 0, xpToNext: 0, sp });
    await progress(20, 30_000);
    await play.say('branch_state', { answer: 'go', rank: 3, again: true });
    await play.wait(300);
    await progress(21, 30_000);
    await play.wait(300);
    await play.press('KeyK', 'the skill book');
    await play.look('the strip', '.learn-strip');
    await play.press('KeyK');
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.press('Digit5', '„Odpověď“');
    await play.wait(300);
    await play.look('the talk', '.npc-dialogue');
    await play.press('KeyF', 'the rule');
    await play.sayAll('learned', (room) => {
      room.emit('progress', { level: 21, xp: 0, xpToNext: 0, sp: 0 });
      room.emit('branch_state', { answer: 'go', rank: 4 });
    });
    await play.look('the talk', '.npc-dialogue');
    await play.press('Escape', 'the talk is over');
    await play.lookAtBar();
    await play.wait(1100, 'the light is over');
    await play.press('KeyK', 'the skill book');
    await play.look('the strip', '.learn-strip');
    await play.look('the skill book', '.skill-book__grid');
    await play.press('KeyK');
    await play.leftovers();

    play = await world(trace, 'one rune is enough, and a blow that lands at once', {
      branches: true,
      ranks: true,
    });
    await play.say('branch_state', {
      ...{ answer: null, rank: 0 },
      lent: { answer: 'go', rank: 6, by: 'staff' },
    });
    await play.rightClick('a creature', { x: 32, z: 40 });
    const effects = (...list: { skillId: string; remainingMs: number }[]) =>
      play.say('effects', {
        entity: SELF,
        list: list.map((one) => ({ kind: 'buff' as const, totalMs: 8000, ...one })),
      });
    const rune = (skill: string, dst = WOLF) => blow({ src: SELF, dst, skill, dmg: 9 });
    await play.say('combat_events', { tick: 10, events: [rune('skill.spark_rune')] });
    await play.wait(200, 'one rune');
    await play.lookAtBar();
    await effects({ skillId: 'skill.battle_cry', remainingMs: 8000 });
    await play.wait(200, 'it is enough');
    await play.lookAtBar();
    await play.wait(7300, 'the buff would be over before the blow, and the rune with it');
    await play.lookAtBar();
    await effects({ skillId: 'skill.second_wind', remainingMs: 8000 });
    await play.wait(100, 'it lands at once');
    await play.lookAtBar();
    await play.say('combat_events', {
      tick: 90,
      events: [rune('skill.bolt'), rune('skill.bolt', FAR_WOLF)],
    });
    await effects();
    await play.wait(200);
    await play.lookAtBar();
    await play.leftovers();
  });

  /** P1 (docs/modules/client-finds.md): what the ebb leaves, over a database that is slow, and the shelf. */
  file('finds', async (trace) => {
    let play = await world(trace, 'the find of the day and the shelf', { tide: true, diary: true });
    await play.say('finds', { found: ['boot'], place: 0 });
    await play.stand('in sight of it', { x: 30, z: 50 });
    await play.press('KeyF', 'the character walks there');
    await play.click('the ground instead', { x: 40, z: 50 });
    await play.stand('at it all the same', { x: 30, z: 58 });
    await play.wait(300, 'he did not come for it');
    await play.press('KeyF', 'now he digs');
    const channel = { objectId: 'tide_find', castMs: 2000, remainingMs: 2000 };
    await play.say('quest_use_state', channel);
    await play.wait(200);
    await play.lookAtBar();
    await play.press('KeyF', 'nothing to pick up meanwhile');
    const over = { objectId: null, castMs: 0, remainingMs: 0 };
    await play.say('quest_use_state', { ...over, reason: 'moved' });
    await play.wait(1000);
    await play.click('the thing', { x: 30, z: 60 });
    await play.say('quest_use_state', channel);
    await play.wait(2000);
    await play.sayAll('found, stored, told', (room) => {
      room.emit('quest_use_state', { ...over, reason: 'done' });
      room.emit('find_found', { id: 'gull' });
      room.emit('finds', { found: ['boot', 'gull'], place: null });
    });
    await play.wait(300);
    await play.press('KeyF', 'nothing lies there any more');
    await play.wait(7000, 'the card is read');

    await play.stand('near the shelf', { x: 20, z: 86 });
    await play.click('the shelf', { x: 20, z: 80 });
    await play.stand('before the shelf', { x: 20, z: 81.5 });
    await play.wait(300);
    await play.look('the shelf', '.find-shelf');
    await play.press('ArrowRight', 'the next niche');
    await play.look('its words', '.find-shelf__words');
    await play.say('finds', { found: ['boot', 'gull'], place: 1 });
    await play.look('four in the morning', '.find-shelf__foot');
    await play.press('Escape');
    await play.wait(700);
    await play.press('KeyF', 'at hand it opens at once');
    await play.stand('seven metres away', { x: 20, z: 89 });
    await play.wait(300, 'it closes behind him');

    await play.stand('at the last thing', { x: 60, z: 41 });
    await play.sayAll('dug out, the database does not answer', (room) => {
      room.emit('quest_use_state', { ...over, reason: 'done' });
      room.emit('finds', { found: ['boot', 'gull', 'lid'], place: null });
    });
    await play.wait(500);
    await play.say('find_found', { id: 'lid' });
    await play.wait(300);
    await play.leftovers();

    play = await world(trace, 'the same content far from the shore', { tide: true });
    await play.stand('far away', { x: 30, z: 900 });
    await play.say('finds', { found: [], place: 0 });
    await play.wait(1500);
    await play.act('the connection is over', () => play.room.close());
  });

  /** H1 (docs/modules/client-castle-life.md): suits that ask, the bell that is answered differently each time, the orders, Nikdo, the seventh step. */
  file('castle', async (trace) => {
    const play = await world(trace, 'the bell at the outer gate', { castle: true, diary: true });
    const at = (x: number, z: number) => ({ x: CASTLE.x + x, z: CASTLE.z + z });
    await play.stand('before the ward', at(-50, 62));
    await play.wait(1100);
    await play.click('the bell', { x: 896.8, z: 586.7 });
    await play.stand('at the bell', { x: 898, z: 588.5 });
    await play.wait(200);
    await play.wait(1600, 'somebody answers');
    await play.press('KeyF', 'once more');
    await play.wait(1600);

    trace.scene('the orders at the gate');
    await play.stand('on the bridge', at(1, 33));
    await play.press('KeyF', 'he reads them');
    await play.click('the ground instead', at(0, 40));

    trace.scene('the suits in the court');
    await play.stand('in the middle of it', at(0, 4));
    await play.wait(300);
    await play.stand('before one of them', at(-0.6, -6));
    await play.wait(300);
    await play.wait(2400, 'it has thought about it');
    await play.stand('before the next one', at(6.7, -6));
    await play.wait(300);

    trace.scene('the hall');
    await play.stand('beside the table', at(7.2, -20.6));
    await play.wait(300);
    await play.press('KeyF', 'he speaks to Nikdo');
    await play.wait(1200);
    await play.press('KeyF', 'and again');

    trace.scene('the seventh step');
    await play.stand('under the grand stairs', at(-1, -18));
    await play.wait(100);
    for (const x of [-2.9, -3.3, -3.7, -4.2]) await play.stand(`at ${x}`, at(x, -18));
    await play.wait(1600);
    for (const x of [-3.7, -3.3]) await play.stand(`back at ${x}`, at(x, -18));
    await play.leftovers();
  });

  /** P1 (docs/modules/tide.md, client-tide.md): the clock of the sea under the minimap, the surf, the four seconds and three ends of a ride. */
  file('tide', async (trace) => {
    const play = await world(trace, 'the water comes and takes him along', {
      tide: true,
      shoals: true,
    });
    const line = () => play.look('the line under the minimap', '.nav-minimap__tide');
    /** So many seconds after the ebb began. */
    const sea = async (what: string, seconds: number) => {
      await play.act(what, () => play.room.emit('walkers', { worldMs: seconds * 1000, list: [] }));
      await play.wait(500);
      await line();
    };
    const riding = (on: boolean) =>
      play.room.state.change('players', SELF, { ride: on ? true : undefined });
    const along = () =>
      play.sayAll('taken along', (room) => {
        room.emit('tide_carry', { carry: null });
        room.emit('path', {
          ...{ seq: play.seq, tick: 10, speed: 12, ride: true },
          points: [50, 60, 50, 40, 50, 10],
        });
        riding(true);
      });
    const stands = () => play.act('the server says he stands', () => riding(false));

    await play.stand('in the gully', { x: 50, z: 60 });
    await sea('the ebb', 600);
    await sea('its last minute', 700);
    await sea('the water rises', 830);
    await sea('high water', 905);
    await play.say('tide_carry', { carry: { remainingMs: 4000, dir: Math.PI } });
    await play.wait(2000);
    await play.say('tide_carry', { carry: null });
    await play.wait(300, 'he stepped out');
    await play.say('tide_carry', { carry: { remainingMs: 4000, dir: Math.PI } });
    await play.wait(4000);
    await along();
    await play.wait(1000);
    await play.click('the shoal beside it: an own way ends the ride', { x: 58, z: 48 });
    await stands();
    await play.wait(300);

    await play.hold('KeyW');
    await play.wait(300, 'a held key');
    await along();
    await play.say('steer_ack', {
      ...{ seq: play.seq, steps: 3, tick: 10, x: 50, z: 60 },
      ...{ active: false, ended: 'superseded' },
    });
    await play.wait(500);
    await stands();
    await play.wait(300, 'over by itself: the held key counts again');
    await play.release('KeyW');
    await play.wait(300);

    await sea('the water goes', 1300);
    await sea('the ebb again', 1500);

    // Who stands there sees half as many pictures, but not while the ring fills (`features/calm`).
    const { frameCap } = await import('../util/frame-pace');
    const pace = () => trace.log(`pace: ${frameCap() ?? 'full'}`);
    await play.sayAll('a wolf in sight gives up', (room) =>
      room.state.change('mobs', FAR_WOLF, { targetId: 0 }),
    );
    await play.wait(3200, 'nothing happens');
    pace();
    await play.say('tide_carry', { carry: { remainingMs: 4000, dir: Math.PI } });
    await play.wait(3700, 'he only stands there');
    pace();
    await play.say('tide_carry', { carry: null });
    await play.wait(3700, 'and still does');
    pace();
    await play.leftovers();
  });

  /** P2 to P5 (docs/milestones/T2.md §7.4): a tenant moves out, a lamp, the cabin in the sand, the stone, Pan domácí on the maps, a light over the sea. */
  file('shoals', async (trace) => {
    const play = await world(trace, 'a tenant moves out of its bucket', {
      ...{ tide: true, shoals: true, shore: true, diary: true },
      quests: [SHORE_QUEST],
    });
    const quest = (change: 'progress' | 'stage', stage: number, counts = {}) =>
      play.say('quest_update', {
        ...{ change, questId: SHORE_QUEST },
        entry: { questId: SHORE_QUEST, stage, counts, period: '' },
      });
    const change = (why: string, id: number, over: Parameters<typeof mob>[1]) =>
      play.sayAll(why, ({ state }) => state.change('mobs', id, over ?? {}));
    const TENANT = 910;
    await play.wait(3000, 'what comes now is news');
    const tenant = { templateId: 'mob.tenant', nameKey: 'mob.tenant.name', x: 34, z: 42 };
    await play.sayAll('it stands there', ({ state }) => state.add('mobs', mob(TENANT, tenant)));
    await change('it has found somebody', TENANT, { targetId: SELF });
    await play.click('it', { x: 34, z: 42 });
    await play.sayAll('it is beaten', (room) => {
      const event = blow({ src: SELF, dst: TENANT, dmg: 40, killed: true });
      room.emit('combat_events', { tick: 2, events: [event] });
      room.state.change('mobs', TENANT, { dead: true, hpPct: 0 });
    });
    await play.wait(4000, 'it hurries off');
    await play.sayAll('it is gone', ({ state }) => state.remove('mobs', TENANT));

    trace.scene('two lamps');
    const [first, second] = SHORE_LAMPS.points as [At, At];
    const lit = (...points: number[]) =>
      play.say('lamps', {
        groups: [{ id: 'pair', lit: points.map((point) => ({ point, leftMs: 60_000 })) }],
      });
    await play.stand('a few steps away', { x: first.x - 9, z: first.z });
    await play.click('the first lamp', first);
    await play.stand('at the lamp', { x: first.x - 1.5, z: first.z });
    await play.wait(100);
    await play.say('quest_use_state', { objectId: 'pair', castMs: 2000, remainingMs: 2000 });
    await play.wait(200);
    await play.lookAtBar();
    await play.press('KeyF', 'he lights it already');
    await play.wait(1800);
    await play.sayAll('it burns', (room) => {
      const done = { castMs: 0, remainingMs: 0, reason: 'done' } as const;
      room.emit('quest_use_state', { objectId: null, ...done });
      room.emit('lamps', { groups: [{ id: 'pair', lit: [{ point: 0, leftMs: 60_000 }] }] });
    });
    await play.press('KeyF', 'a fresh one is not lit again');
    await play.wait(31_000, 'half of its time is over');
    await play.press('KeyF', 'now it begins anew');
    await lit(0, 1);
    await play.click('the other one', second);

    trace.scene('the cabin in the sand');
    await play.click('the cabin', CABIN);
    await play.stand('at the cabin', { x: CABIN.x, z: CABIN.z + 2 });
    await play.wait(100);
    await play.say('encounter_rejected', {
      ...{ id: 'encounter.cabin', reason: 'busy', i18nKey: 'error.encounter_busy' },
    });
    await play.wait(1200);
    await play.press('KeyF', 'once more');
    const fight = (id: string, over = {}) => encounterState({ id, phases: 2, ...over });
    await play.say('encounter_state', fight('encounter.cabin', { preludeMs: 4000 }));
    const crab = { templateId: 'mob.crab_cabin', ...CABIN, hpPct: 100 };
    await play.act('the state has him', () => play.room.state.add('mobs', mob(900, crab)));
    await play.wait(4100, 'he can strike');
    await play.say('encounter_state', fight('encounter.cabin', { phase: 2 }));
    await play.sayAll('he gives in', (room) => {
      room.state.change('mobs', 900, { dead: true, hpPct: 0 });
      room.emit('encounter_state', fight('encounter.cabin', { phase: 2, result: 'won' }));
    });
    await quest('stage', 1);
    await play.wait(4000);
    await play.act('he is gone', () => play.room.state.remove('mobs', 900));

    trace.scene('the stone that knows one word');
    await play.click('the stone', WORD);
    await play.stand('at the stone', { x: WORD.x, z: WORD.z + 2 });
    await play.wait(100);
    await play.say('encounter_state', fight('encounter.stone', { mob: 901, preludeMs: 4000 }));
    const stone = { templateId: 'mob.word_stone', ...WORD, hpPct: 100 };
    await play.act('the state has it', () => play.room.state.add('mobs', mob(901, stone)));
    await play.wait(4100, 'it can strike');
    await play.click('the stone', WORD);
    await play.look('the bar of the target', '.bar--target');
    await play.say('encounter_state', fight('encounter.stone', { mob: 901, phase: 2 }));
    await play.sayAll('its voice is gone', (room) => {
      room.state.change('mobs', 901, { dead: true, hpPct: 0 });
      const won = { mob: 901, phase: 2, remainingMs: 0, result: 'won' };
      room.emit('encounter_state', fight('encounter.stone', won));
    });
    await quest('stage', 2);
    await play.wait(4000);

    trace.scene('who comes with the flood');
    const sea = (what: string, seconds: number) =>
      play.act(what, () => play.room.emit('walkers', { worldMs: seconds * 1000, list: [] }));
    await sea('the ebb', 600);
    await play.wait(600);
    await sea('high water: he is at home', 905);
    await play.wait(600);
    await play.sayAll('he is there', ({ state }) =>
      state.add('mobs', mob(920, { templateId: 'mob.landlord', x: 90, z: 90 })),
    );
    await play.wait(600);
    await change('he is beaten', 920, { dead: true, hpPct: 0 });
    await play.wait(600, 'no mark any more');

    trace.scene('a light over the sea');
    await play.say('quest_completed', {
      ...{ questId: SHORE_QUEST, period: '', xp: 0, sp: 0, currency: 5, items: [], next: null },
    });
    await play.wait(6000);
    await play.leftovers();
  });

  /** R3.2: the card at the old lamp, a fight of the trial, the answer, the strip of the skill book, and the button learned in a talk. */
  file('trial', async (trace) => {
    const play = await world(trace, 'both answers are tried, then one is said', {
      branches: true,
      trial: true,
      quests: [],
    });
    const press = (id: string) => {
      const button = play.page.hud.querySelector<TraceElement>(`[data-testid="${id}"]`);
      if (!button) throw new Error(`no ${id}`);
      return play.act(`press ${id}`, () => dispatch(button, 'click', { detail: 1 }));
    };
    const card = () => play.look('the card', '.lamp-window');
    const quest = (change: 'accepted' | 'progress' | 'stage', stage: number, counts: object) =>
      play.say('quest_update', {
        ...{ change, questId: TRIAL_QUEST },
        entry: { questId: TRIAL_QUEST, stage, counts: { ...counts }, period: '' },
      });
    await play.wait(3000, 'what comes now is news');
    await play.stand('at the lamp', { x: LAMP.x + 2, z: LAMP.z });
    await play.press('KeyF', 'it asks nobody yet');
    await quest('accepted', 0, {});
    await play.wait(300);
    await play.press('KeyF', 'the card');
    await card();
    await play.press('Escape');
    await play.click('the lamp', LAMP);
    await play.read();
    await press('lamp-try-stay');
    await play.say('branch_state', {
      ...{ answer: null, rank: 0 },
      lent: { answer: 'stay', rank: 1, by: 'trial' },
    });
    const fight = encounterState({ id: 'encounter.shadow_goes', phases: 1, preludeMs: 4000 });
    await play.say('encounter_state', fight);
    const shadow = { templateId: 'mob.shadow', x: 76, z: 98, hpPct: 100 };
    await play.act('the state has it', () => play.room.state.add('mobs', mob(900, shadow)));
    await play.wait(4100, 'it can strike');
    await play.press('KeyF', 'no card in the fight');
    await play.sayAll('it lies down', (room) => {
      room.state.change('mobs', 900, { dead: true, hpPct: 0 });
      room.emit('encounter_state', { ...fight, preludeMs: undefined, result: 'won' });
      room.emit('branch_state', { answer: null, rank: 0 });
    });
    await play.wait(300);
    await quest('progress', 0, { d: 1 });
    await quest('stage', 1, {});
    await play.wait(300);
    await play.press('KeyF', 'the card once more');
    await card();
    await play.read();
    await press('lamp-answer-go');
    await press('lamp-yes-go'); // the second half of a double tap: nothing
    await card();
    await play.press('Escape', 'the question goes first');
    await play.read();
    await press('lamp-answer-go');
    await play.read();
    await press('lamp-yes-go');
    await play.say('branch_rejected', {
      ...{ action: 'choose', reason: 'too_far', i18nKey: 'error.branch_too_far' },
    });
    await play.sayAll('it is said', (room) => {
      room.emit('branch_state', { answer: 'go', rank: 1 });
      room.state.change('players', SELF, { answer: 'go' });
    });
    await play.wait(300);
    await play.press('KeyK', 'the skill book');
    await play.look('the strip', '.learn-strip');
    await play.say('progress', { level: 20, xp: 0, xpToNext: 0, sp: 30_000 });
    await play.look('the strip', '.learn-strip');
    await play.press('KeyK');
    // R3, addendum: the button is learned from whoever teaches it.
    await play.click('the smith', SMITH);
    await play.say('npc_dialogue', greeting('npc.smith'));
    await play.look('the talk', '.npc-dialogue');
    await play.press('Digit5', '„Odpověď“');
    await play.press('KeyF', 'too early');
    await play.wait(300);
    await play.look('the talk', '.npc-dialogue');
    await play.press('KeyF', 'the next button');
    await play.press('KeyF', 'again, before the answer');
    await play.say('branch_rejected', {
      ...{ action: 'learn', reason: 'no_teacher', i18nKey: 'error.branch_no_teacher' },
    });
    await play.look('the talk', '.npc-dialogue');
    await play.wait(1200);
    await play.press('KeyF');
    await play.sayAll('learned', (room) => {
      room.emit('progress', { level: 20, xp: 0, xpToNext: 0, sp: 5_000 });
      room.emit('branch_state', { answer: 'go', rank: 2 });
    });
    await play.look('the talk', '.npc-dialogue');
    await play.press('Escape', 'the talk is over');
    await play.press('KeyK', 'the skill book');
    await play.look('the strip', '.learn-strip');
    await play.press('KeyK');
    await play.press('KeyC', 'the window Postava names the branch');
    await play.look('its head', '.character-window__summary');
    await play.press('KeyC');

    await play.press('KeyF', 'another answer costs a candle');
    await card();
    await play.sayAll('a blow ends it', (room) => {
      room.emit('combat_events', { tick: 10, events: [blow({ dmg: 30 })] });
    });
    await play.act('a friend with an answer is chosen', () => {
      play.room.state.change('players', FRIEND, { answer: 'stay' });
    });
    await play.click('the friend', { x: 34, z: 44 });
    await play.look('his frame', '.hud__target');
    await play.act('the connection is over', () => play.room.close(1006));
    await play.leftovers();
  });

  /** A slow computer is offered a lower quality, once each (`features/quality-offer`). */
  file('quality-offer', async (trace) => {
    const answered = () => trace.log(`answered: ${localStorage.getItem('ronnage.slow.v1') ?? '-'}`);
    const look = async (why: string) => {
      await play.wait(1100, why);
      await play.look('the offer', '.quality-offer');
    };
    let play = await world(trace, 'too slow while a window is open');
    play.world.slowRate = 25;
    await play.press('KeyC');
    await look('it waits');
    await play.press('KeyC');
    await look('nothing is open');
    answered();
    await play.button('.quality-offer__take');
    play.world.slowRate = null;
    await look('measured again');
    play.world.slowRate = 28;
    await look('the lower one is too much, too');
    await play.button('.quality-offer__close');
    await look('nobody asks again');
    answered();
    await play.leftovers();

    play = await world(trace, 'the player chose this quality himself', {
      settings: { version: 8, graphics: { quality: 'medium' } },
    });
    answered();
    play.world.slowRate = 20;
    await look('nobody asks');

    play = await world(trace, 'fingers have an offer of their own', { search: '?touch=1' });
    play.world.slowRate = 20;
    await look('not this one');
  });

  /** How many pictures a second are enough (`features/calm`). */
  file('calm', async (trace) => {
    const play = await world(trace, 'nobody does anything');
    // The page has modules of its own (`load`).
    const { frameCap } = await import('../util/frame-pace');
    const pace = () => trace.log(`pace: ${frameCap() ?? 'full'}`);
    const rest = async (why: string) => {
      await play.wait(3200, why);
      pace();
    };
    await rest('a wolf attacks somebody in sight');
    await play.sayAll('it gives up', (room) =>
      room.state.change('mobs', FAR_WOLF, { targetId: 0 }),
    );
    pace();
    await rest('nothing happens');
    await play.press('KeyR');
    pace();
    await rest('nothing happens');
    await play.say('combat_events', { tick: 1, events: [blow({ src: WOLF, dst: FRIEND })] });
    pace();
    await rest('nothing happens');
    await play.sayAll('the wolf turns on a friend', (room) =>
      room.state.change('mobs', WOLF, { targetId: FRIEND }),
    );
    pace();
    await rest('they fight');
    await play.sayAll('the wolf lets go', (room) =>
      room.state.change('mobs', WOLF, { targetId: 0 }),
    );
    await rest('nothing happens');
    for (const [what, code] of [
      ['the window of the character', 'KeyC'],
      ['the game menu', 'Escape'],
    ] as const) {
      await play.press(code, what);
      await play.wait(50);
      pace();
      await play.say('combat_events', { tick: 2, events: [blow({ src: WOLF, dst: FRIEND })] });
      pace();
      await rest('the fight is over');
      await play.press('Escape', 'it closes');
      pace();
    }
  });

  /**
   * V1 (docs/milestones/V1.md §7): a warm place that is there for staff alone; crusts, a clod and two floods, the word „Na kůru!“, a crust that
   * melts, a dream that lies down.
   */
  file('dream', async (trace) => {
    const play = await world(trace, 'warm ground nobody else sees', { dream: true, quests: [] });
    const { x, z } = DREAM;
    await play.wait(3000, 'what comes now is news');
    await play.stand('on the spot', { x, z: z + 2 });
    await play.press('KeyF', 'there is nothing');
    await play.click('the ground', DREAM);
    const role = (now: 'gm' | 'player') => play.say('chat_status', { role: now, mutedUntil: null });
    await role('gm');
    await play.press('KeyF', 'it can be woken');
    await role('player');
    await play.wait(1200);
    await play.press('KeyF', 'gone with the role');
    await role('gm');
    await play.press('KeyF', 'once more');
    const fight = (over = {}) => encounterState({ id: DREAM_FIGHT.id, phases: 2, ...over });
    await play.say('encounter_state', fight({ preludeMs: 4000 }));
    const body = { templateId: 'mob.dream_hlaska', x, z: z - 4, hpPct: 100 };
    await play.act('the state has it', () => play.room.state.add('mobs', mob(900, body)));
    await play.wait(4100, 'it can strike');

    trace.scene('every blow leaves a crust');
    const mark = (id: number, over: Partial<ServerMessages['ground_mark']>) => ({
      ...{ id, source: 900, skillId: 'skill.mark', side: 'mob' as const, heading: 0 },
      ...{ shape: { kind: 'circle' as const, r: 3 }, x, z: z + 2 },
      ...{ remainingMs: 1800, totalMs: 1800, ...over },
    });
    const crust = { remainingMs: 45_000, totalMs: 45_000, crust: {} };
    await play.say('ground_mark', mark(700, {}));
    await play.sayAll('it strikes', (room) => {
      room.emit('ground_mark_end', { id: 700, result: 'landed' });
      room.emit('ground_mark', mark(701, crust));
    });
    await play.wait(300);
    await play.look('on a crust nothing is said', '.dodge-word');

    trace.scene('the glow rises');
    const flood = { shape: { kind: 'flood' as const, r: 30 }, x, z: z - 4 };
    await play.stand('off the crust', { x: x + 8, z });
    await play.sayAll('a flood is announced, a clod falls', (room) => {
      room.emit('ground_mark', mark(702, { ...flood, remainingMs: 3400, totalMs: 3400 }));
      const clod = { remainingMs: 7400, totalMs: 7400, crust: { clod: true as const } };
      room.emit('ground_mark', mark(703, { ...clod, x: x + 8, z: z + 6 }));
    });
    await play.wait(100);
    await play.look('the word', '.dodge-word');
    await play.wait(500, 'the clod lies there');
    await play.stand('on the clod', { x: x + 8, z: z + 5 });
    await play.wait(100);
    await play.look('no word', '.dodge-word');
    await play.sayAll('it strikes and glows, the clod melts', (room) => {
      room.emit('ground_mark_end', { id: 702, result: 'landed' });
      const glow = { ...flood, hazard: 'ember', remainingMs: 4000, totalMs: 4000 };
      room.emit('ground_mark', mark(704, glow));
      const melts = {
        remainingMs: 4000,
        totalMs: 4000,
        crust: { clod: true as const, carriesMs: 4000 },
      };
      room.emit('ground_mark', mark(703, { ...melts, x: x + 8, z: z + 6 }));
    });
    await play.wait(2800, 'it cracks');
    await play.stand('too soon off it', { x: x + 8, z });
    await play.wait(100);
    await play.look('the word', '.dodge-word');
    await play.sayAll('the glow falls', (room) => {
      room.emit('ground_mark_end', { id: 703, result: 'over' });
      room.emit('ground_mark_end', { id: 704, result: 'over' });
    });
    await play.wait(100);
    await play.look('no word', '.dodge-word');
    await play.say('encounter_state', fight({ phase: 2 }));
    await play.sayAll('the same room after a lost connection', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('ground_mark', mark(701, { ...crust, remainingMs: 30_000 }));
      room.emit('encounter_state', fight({ phase: 2 }));
    });

    trace.scene('it sleeps on');
    await play.sayAll('it is settled', (room) => {
      room.emit('ground_mark_end', { id: 701, result: 'cancelled' });
      room.state.change('mobs', 900, { dead: true, hpPct: 0 });
      room.emit('encounter_state', fight({ phase: 2, remainingMs: 0, result: 'won' }));
    });
    await play.wait(3500, 'it goes out');
    await play.stand('on the spot', { x, z: z + 2 });
    await play.press('KeyF', 'it can be woken again');
  });

  /**
   * HN, PV1 (docs/milestones/HN-PV1.md §11): a rope pulled by key and by click, a lamp on Nikdo and one beside him, a rope that slips, halberds; the silence of the stag: keys that
   * are taken off before it, a step that is loud, the skin that opens and shuts, the word for three silences only, a lost connection in the middle of one.
   */
  file('trials', async (trace) => {
    const play = await world(trace, 'the suit of armour', { trials: true, quests: [] });
    await play.wait(3000, 'what comes now is news');
    const { arena, id } = TEST_ARMOUR;
    await play.stand('at the stand', { x: arena.x, z: arena.z + 1 });
    await play.press('KeyF', 'there is nothing for a player');
    await play.say('chat_status', { role: 'gm', mutedUntil: null });
    await play.press('KeyF', 'a hand on it');
    type State = ServerMessages['encounter_state'];
    const up = { readyMs: 0 };
    const own = (over: Partial<State> = {}): State =>
      encounterState({
        ...{ id, draughtsLeft: 3, openMs: 0, slippedMs: 0, drops: [up, up], ...over },
      });
    await play.say('encounter_state', own({ preludeMs: 4000 }));
    const body = { templateId: 'mob.nobody', x: arena.x, z: arena.z, hpPct: 100 };
    await play.act('the state has it', () => play.room.state.add('mobs', mob(900, body)));
    await play.wait(4100, 'it can strike');
    await play.look('the rule', '.encounter-banner');

    trace.scene('a rope');
    const [west, east] = TEST_ARMOUR.drops!.places;
    await play.stand('some steps from the western rope', { x: west!.rope.x + 4, z: west!.rope.z });
    await play.press('KeyF', 'he runs to it');
    await play.stand('at the western rope', west!.rope);
    await play.wait(100, 'and pulls: no stop goes before it');
    await play.say('quest_use_state', {
      ...{ objectId: west!.id, castMs: 800, remainingMs: 800 },
    });
    await play.press('KeyF', 'once more is nothing');
    await play.wait(800);
    await play.sayAll('it falls', (room) => {
      room.emit('quest_use_state', { objectId: null, castMs: 0, remainingMs: 0, reason: 'done' });
      room.emit(
        'encounter_state',
        own({ news: 'pulled', drops: [{ readyMs: 20_000, fallMs: 600 }, up] }),
      );
    });
    await play.wait(600);
    await play.say(
      'encounter_state',
      own({ news: 'hit', openMs: 10_000, drops: [{ readyMs: 19_400 }, up] }),
    );
    await play.look('every blow counts', '.encounter-banner');
    await play.press('KeyF', 'this rope is not there yet');
    await play.say(
      'encounter_state',
      own({ news: 'slipped', slippedMs: 6000, drops: [{ readyMs: 9000 }, up] }),
    );
    await play.stand('at the eastern rope', east!.rope);
    await play.wait(700);
    await play.press('KeyF', 'it slips from the hands');
    await play.look('and the banner says so', '.encounter-banner');
    await play.wait(6000);
    await play.press('KeyF', 'now it holds');

    trace.scene('out of the walls, and without a helmet');
    await play.say('encounter_state', own({ phase: 3, draughtsLeft: 1 }));
    const wall = {
      ...{ id: 700, source: 900, skillId: 'skill.nobody_halberds', side: 'mob' as const },
      ...{ shape: { kind: 'line' as const, len: 28, w: 8 }, x: arena.x - 14, z: arena.z - 7 },
      ...{ heading: 16_384, remainingMs: 2400, totalMs: 2400 },
    };
    await play.say('ground_mark', wall);
    await play.wait(2400);
    await play.say('ground_mark_end', { id: 700, result: 'landed' });
    await play.sayAll('he kneels', (room) => {
      room.state.change('mobs', 900, { dead: true, hpPct: 0 });
      room.emit('encounter_state', own({ phase: 3, remainingMs: 0, result: 'won' }));
    });
    await play.wait(4000, 'and stands on his place again');

    trace.scene('the stag listens');
    const { x, z } = TEST_STAG.arena;
    await play.stand('in the arena', { x, z });
    const stag = (over: Partial<State> = {}): State =>
      encounterState({ id: TEST_STAG.id, mob: 901, draughtsLeft: 3, openMs: 0, ...over });
    await play.say('encounter_state', stag());
    const deer = { templateId: 'mob.listener', x: x + 5, z, hpPct: 100 };
    await play.act('the state has it', () => play.room.state.add('mobs', mob(901, deer)));
    await play.hold('KeyW');
    await play.say('encounter_state', stag({ news: 'fades', hush: { fadeMs: 2000, endMs: 4500 } }));
    await play.look('three times it is said', '.silence__word');
    await play.wait(2100, 'the key was let go for him before it begins');
    await play.release('KeyW');
    await play.wait(2400);
    await play.say('encounter_state', stag({ news: 'quiet', openMs: 12_000 }));
    await play.look('he heard', '.silence__word');
    await play.look('the banner', '.encounter-banner');
    await play.say('encounter_state', stag({ news: 'shut' }));
    await play.look('a mark shut it', '.encounter-banner');

    trace.scene('and somebody is loud');
    await play.say('encounter_state', stag({ news: 'fades', hush: { fadeMs: 2000, endMs: 4500 } }));
    await play.wait(2500);
    await play.click('the ground', { x: x - 6, z });
    const loud = { fadeMs: 0, endMs: 1900, loud: 'tap' as const };
    await play.say('encounter_state', stag({ news: 'loud', hush: loud }));
    await play.wait(1900);
    await play.say('encounter_state', stag({ news: 'wave' }));
    await play.look('only noise', '.silence__word');
    await play.say('encounter_state', stag({ news: 'drank', draughtsLeft: 0 }));

    trace.scene('a lost connection in the middle of one');
    await play.say('encounter_state', stag({ news: 'fades', hush: { fadeMs: 2000, endMs: 4500 } }));
    await play.wait(500);
    await play.sayAll('the same room', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('encounter_state', stag({ openMs: 3000 }));
    });
    await play.wait(3000, 'what comes now is news');
    await play.say('encounter_state', stag({ news: 'fades', hush: { fadeMs: 2000, endMs: 4500 } }));
    await play.look('the fourth one is without the word', '.silence__word');
    await play.wait(6000, 'nobody says how it ended');
    await play.say('encounter_state', stag({ remainingMs: 0, result: 'left' }));
  });

  /** D1 (docs/modules/client-party.md): the window and the card, by mouse, finger and key. While the bond sleeps every other file shows that nothing exists. */
  file('party-window', async (trace) => {
    const card = { id: 5, name: 'Miki', classId: 'class.warden', level: 20, leftMs: 60_000 };
    const people = [
      { name: 'Miki', classId: 'class.warden', level: 20 },
      { name: 'Cyril', classId: 'class.rune_mage', level: 7, taken: true as const },
    ];
    const nobody = { own: null, members: [] };
    const play = await world(trace, 'alone: the way in and the list', { party: true });
    await play.press('KeyP', 'the window opens and asks');
    await play.say('party_list', { people });
    await play.act('a row that has a bond', () => play.textButton('Cyril'));
    await play.act('a row: he is invited', () => play.textButton('Miki'));
    await play.act('once more', () => play.textButton('Miki'));
    await play.say('system_msg', { i18nKey: 'notice.party.declined', params: { name: 'Miki' } });
    await play.act('again', () => play.textButton('Miki'));
    await play.say('party_rejected', {
      request: 'invite',
      reason: 'too_many',
      i18nKey: 'error.party.too_many',
      params: { seconds: 30 },
    });
    await play.press('KeyF', 'the key still belongs to the world');
    await play.press('KeyC', 'another window takes its place');
    await play.button('[data-testid="party-entry"]');
    await play.press('Escape', 'it closes');
    await play.press('Escape', 'and only then the menu comes');
    await play.press('Escape');

    trace.scene('a card');
    await play.say('party_invited', { invite: card });
    await play.act('a press in its first moment', () => play.tapOn('[data-testid="party-yes"]'));
    await play.press('Enter', 'a key answers nothing: the chat opens');
    await play.press('Escape', 'and closes');
    await play.press('Escape', 'the menu, the card stays');
    await play.press('Escape');
    await play.wait(500);
    await play.button('[data-testid="party-yes"]');
    await play.say('party_invited', { invite: null });
    await play.say('party_state', together(MIKI));
    await play.press('KeyP');
    await play.act('to leave is asked', () => play.textButton('ui.party.leave'));
    await play.act('no', () => play.textButton('ui.party.leave_cancel'));
    await play.act('to leave is asked', () => play.textButton('ui.party.leave'));
    await play.act('yes', () => play.textButton('ui.party.leave_confirm'));
    await play.say('party_state', nobody);
    await play.press('KeyP');

    trace.scene('a card in a fight, and one that runs out');
    await play.say('run_state', { run: true, locked: true });
    await play.say('party_invited', { invite: { ...card, id: 6 } });
    await play.button('[data-testid="party-entry"]');
    await play.wait(500);
    await play.button('[data-testid="party-no"]');
    await play.say('party_invited', { invite: { ...card, id: 7, leftMs: 3000 } });
    await play.say('run_state', { run: true, locked: false });
    await play.wait(200, 'the last blow was a moment ago');
    await play.wait(3000);
  });

  file('party', async (trace) => {
    const play = await world(trace, 'two friends, one in sight', { party: true });
    const first = { ...MIKI, entity: FRIEND };
    await play.say('party_state', together(first, ANEZKA));
    await play.button('.party-frame__body');
    await play.press('Escape', 'the target goes');
    const firstMenu = () =>
      play.page.hud.querySelector<TraceElement>('.party-frame__menu')!.click();
    await play.act('⋯ of the one in sight, who is after somebody', firstMenu);
    await play.act('„Pomoct v boji“', () => play.textButton('ui.party.help'));
    await play.press('Escape', 'the target goes again');
    await play.sayAll('he falls and stands up', (room) =>
      room.state.change('players', FRIEND, { dead: true, hpPct: 0 }),
    );
    await play.wait(200);
    await play.sayAll('he stands', (room) =>
      room.state.change('players', FRIEND, { dead: false, hpPct: 20 }),
    );
    await play.wait(200);
    await play.sayAll('he walks out of sight', (room) => room.state.remove('players', FRIEND));
    await play.say('party_state', together({ ...MIKI, sign: 'fights' }, ANEZKA));
    await play.button('.party-frame__body');
    await play.press('Escape', 'the menu goes first');

    trace.scene('the menu, the step, the meeting, the calls');
    const menu = () => play.page.hud.querySelectorAll('.party-frame__menu').at(-1)!.click();
    await play.act('⋯ of the weaker one', menu);
    await play.act('the step', () => play.textButton('ui.party.step'));
    // Within sixty metres there is no „Sejít se“.
    const stepped = together({ ...MIKI, sign: 'sits' }, { ...ANEZKA, at: { x: 130, z: 60 } });
    await play.say('party_state', {
      ...stepped,
      own: { ...stepped.own, step: { member: 3, body: 4 } },
    });
    await play.act('⋯', menu);
    await play.act('Sejít se', () => play.textButton('ui.party.meet'));
    await play.say('travel_state', {
      ...{ to: 'far', castMs: 8000, remainingMs: 8000, cooldownMs: 0 },
      meet: true,
    });
    await play.look('the bar', '.travel-channel');
    await play.say('travel_state', {
      ...{ to: null, castMs: 0, remainingMs: 0, cooldownMs: 0 },
      reason: 'arrived',
      meet: true,
    });
    await play.say('party_state', {
      ...stepped,
      own: { ...stepped.own, step: { member: 3, body: 4 }, meetMs: 600_000 },
    });
    await play.act('⋯', menu);
    await play.act('it waits', () => play.textButton('ui.party.meet_wait'));
    await play.act('a call', () => play.textButton('ui.party.call.go'));
    await play.say('party_called', { member: 1, call: 'go' });
    await play.say('party_called', { member: 3, call: 'here', at: { x: 30, z: 60 } });
    await play.wait(4000, 'the call is over');
    await play.say('party_loot', { member: 3, itemId: 'item.herb', qty: 2 });
    await play.act('⋯', menu);
    await play.act('the own strength', () => play.textButton('ui.party.step_end'));
    await play.say('party_state', together(MIKI, ANEZKA));

    trace.scene('somebody goes, and the server starts again');
    await play.say('party_state', together({ ...MIKI, sign: 'lost', leftMs: 15_000 }, ANEZKA));
    const { at: _at, hpPct: _hp, mpPct: _mp, ...nowhere } = MIKI;
    await play.say('party_state', together({ ...nowhere, sign: 'away', leftMs: 600_000 }, ANEZKA));
    await play.act('⋯ of the other one', menu);
    await play.act('out with him', () => play.textButton('ui.party.remove'));
    await play.sayAll('the connection is there again, the bond as well', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('party_state', together(MIKI));
    });
    await play.wait(2500);
    await play.say('self', { entityId: SELF });
    await play.wait(2500, 'the server knows no bond any more');
    await play.wait(1000, 'and has not refused it');
    await play.press('KeyP');
    await play.say('party_state', together(MIKI));
    await play.press('KeyP');
    await play.press('Escape', 'the menu');
    await play.act('„Opustit svět“', () => play.menuItem('ui.menu.leave'));
    await play.leftovers();
  });

  file('party-touch', async (trace) => {
    const play = await world(trace, 'a held figure, a held frame', {
      party: true,
      search: '?touch=1',
    });
    await play.sayAll('a friend in sight', (room) => {
      room.state.change('players', FRIEND, { name: 'Vlasta' });
      room.emit('party_state', together({ ...MIKI, name: 'Vlasta', entity: FRIEND }));
    });
    const finger = {
      pointerType: 'touch',
      pointerId: 1,
      isPrimary: true,
      clientX: 60,
      clientY: 130,
    };
    const frame = () => play.page.hud.querySelector<TraceElement>('.party-frame__body')!;
    await play.act('a finger rests on the frame', () => dispatch(frame(), 'pointerdown', finger));
    await play.wait(450);
    await play.act('it is lifted: no tap', () => {
      dispatch(frame(), 'pointerup', finger);
      frame().click();
    });
    await play.act('a press on the world', () =>
      dispatch(play.page.canvas, 'pointerdown', { ...finger, clientX: 500, clientY: 400 }),
    );
    await play.act('a tap on the frame', () => {
      dispatch(frame(), 'pointerdown', finger);
      dispatch(frame(), 'pointerup', finger);
      frame().click();
    });
    await play.button('.target-button--menu');
    await play.look('the menu of a member', '.chat-menu');
    await play.act('„Blokovat“ asks first', () => play.textButton('ui.chat.context_block'));
    await play.look('the question', '.chat-menu');
    await play.act('„Zpět“', () => play.textButton('ui.party.block_cancel'));
    await play.button('.target-button--menu');
    await play.act('„Blokovat“ again', () => play.textButton('ui.chat.context_block'));
    await play.act('„Zablokovat“', () => play.textButton('ui.party.block_confirm'));
    await play.say('party_state', { own: null, members: [] });
    await play.button('.target-button--menu');
    await play.look('the menu of a stranger', '.chat-menu');
    await play.act('he is invited', () => play.textButton('ui.party.invite'));
  });

  /** D2 (docs/modules/client-companions.md): he is whistled for, comes, waits, refuses, throws, and goes. His words stand beside the frame: no plate is drawn here. */
  file('companion', async (trace) => {
    const own = (more: object) => ({ own: { id: TEST_COMPANION, mood: 'home' as const, ...more } });
    const FRAME = '[data-testid="companion-frame"]';
    const MENU = '[data-testid="companion-menu-button"]';
    const wish = (name: string) => `[data-wish="${name}"]`;
    const body = (x: number, moving = false) => ({
      body: { x, z: MEADOW.z, heading: 0, moving },
    });

    let play = await world(trace, 'nobody has finished his quest', { companion: true });
    await play.say('companion_state', { own: null });
    /** The memory of the page that is open now: every page loads its own modules. */
    const atHome = async () => {
      const { isHere } = await import('../npc/presence');
      await play.act('is he at home?', () =>
        trace.log(isHere({ id: TEST_COMPANION_PERSON }) ? 'at home' : 'not at home'),
      );
    };
    await atHome();

    play = await world(trace, 'whistled for, he comes, waits and goes home', { companion: true });
    await play.say('companion_state', own({}));
    await play.look('his frame', '.companion-frame');
    await play.button(FRAME);
    await play.say('companion_state', own({ mood: 'comes', reason: 'order', leftMs: 12_000 }));
    await atHome();
    await play.wait(5300, 'his words are read');
    await play.sayAll('he is here', (room) => {
      room.emit('companion_state', own({ mood: 'with' }));
      room.emit('companion_body', body(24));
    });
    await play.button(MENU);
    await play.look('what can be asked of him', '.companion-menu');
    await play.press('Escape');
    await play.button(MENU);
    await play.button(wish('wait'));
    await play.say('companion_state', own({ mood: 'waits', reason: 'order' }));
    await play.button(FRAME);
    await play.wait(1300, 'once a second');
    await play.say('companion_state', own({ mood: 'with', reason: 'order' }));
    await play.button(MENU);
    await play.button(wish('home'));
    await play.sayAll('he goes', (room) => {
      room.emit('companion_state', own({ reason: 'order' }));
      room.emit('companion_body', { body: null });
    });
    await atHome();

    play = await world(trace, 'whistled for beside his bench: he gets up at once', {
      companion: true,
    });
    await play.say('companion_state', own({}));
    await play.button(FRAME);
    await play.sayAll('he comes from there', (room) => {
      room.emit('companion_state', own({ mood: 'with', reason: 'order' }));
      room.emit('companion_body', { body: { x: 60, z: 34, heading: 0, moving: true } });
    });
    await atHome();
    await play.wait(1300, 'nobody can read it over his head here');
    await play.say('companion_brought', {});

    play = await world(trace, 'ground he refuses, a pebble, a stone, a friend', {
      companion: true,
    });
    await play.sayAll('he goes along', (room) => {
      room.emit('companion_state', own({ mood: 'with' }));
      room.emit('companion_body', body(24));
    });
    await play.say(
      'companion_state',
      own({ mood: 'stays_out', reason: 'refuses', refusal: 'camp' }),
    );
    await play.say('companion_state', own({ mood: 'with', reason: 'back' }));
    await play.say('companion_pebble', { target: WOLF });
    await play.look('no pebble in his hand', '.companion-frame');
    await play.sayAll('the character left by a stone', (room) => {
      room.emit('companion_state', own({ mood: 'comes', reason: 'on_foot', leftMs: 12_000 }));
      room.emit('companion_body', { body: null });
    });
    await play.wait(5300);
    await play.sayAll('he is here, out of breath', (room) => {
      room.emit('companion_state', own({ mood: 'with' }));
      room.emit('companion_body', body(24));
    });
    await play.wait(8500);
    await play.say('companion_state', own({ reason: 'company' }));
    await play.button(FRAME);
    await play.say('companion_rejected', {
      do: 'whistle',
      reason: 'company',
      i18nKey: 'error.companion.company',
    });

    play = await world(trace, 'something to eat, and a fight he only watches (K1)', {
      companion: true,
    });
    await play.sayAll('he goes along', (room) => {
      room.emit('companion_state', own({ mood: 'with' }));
      room.emit('companion_body', body(24));
    });
    await play.say('companion_food', { kind: 'bun', amount: 16 });
    await play.wait(10_000);
    await play.say('companion_food', { kind: 'bun', amount: 16 });
    await play.sayAll('it got bad: a loaf, and the pebble right behind it', (room) => {
      room.emit('companion_food', { kind: 'loaf', amount: 60 });
      room.emit('companion_pebble', { target: WOLF });
    });
    await play.wait(5300, 'his words are read');
    await play.say('companion_state', own({ mood: 'with', watches: true }));
    await play.look('his frame says so', '.companion-frame');
    await play.wait(5300);
    await play.say('companion_state', own({ mood: 'with' }));
    await play.look('and that it is over', '.companion-frame');

    play = await world(trace, 'told to be silent he still warns', {
      companion: true,
      fights: true,
    });
    const mark = {
      ...{ id: 501, source: WOLF, skillId: 'skill.stomp', side: 'mob' as const, heading: 0 },
      ...{ shape: { kind: 'circle' as const, r: 5 }, x: MEADOW.x, z: MEADOW.z },
      ...{ remainingMs: 2000, totalMs: 2000 },
    };
    await play.sayAll('he goes along', (room) => {
      room.emit('companion_state', own({ mood: 'with' }));
      room.emit('companion_body', body(24));
    });
    await play.button(MENU);
    await play.button(wish('quiet'));
    await play.say('companion_state', own({ mood: 'waits', reason: 'order' }));
    await play.say('companion_state', own({ mood: 'with', reason: 'order' }));
    await play.say('ground_mark', mark);
    await play.wait(900);
    await play.say('ground_mark_end', { id: 501, result: 'landed' });
    await play.wait(2000, 'it is read');
    await play.say('ground_mark', { ...mark, id: 502 });
    await play.wait(400);
    await play.stand('two steps on', { x: MEADOW.x + 1, z: MEADOW.z });
    await play.wait(500, 'on the way out nobody has to be told');
    await play.say('ground_mark_end', { id: 502, result: 'landed' });
    await play.button(MENU);
    await play.button(wish('talk'));

    trace.scene('the same room after a lost connection, then none of him in another');
    await play.sayAll('told again', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('companion_state', own({ mood: 'waits', reason: 'order' }));
      room.emit('companion_body', body(24));
    });
    await play.sayAll('another character would have nobody', (room) => {
      room.emit('self', { entityId: SELF });
      room.emit('companion_state', { own: null });
      room.emit('companion_body', { body: null });
    });
    await play.leftovers();
  });

  /** D1 beside D2: the friends on the left, he under the tracked quests. With a friend in the game he sits at home and has none; whoever has only left the game is no company. */
  file('companion-party', async (trace) => {
    const own = (more: object) => ({ own: { id: TEST_COMPANION, mood: 'home' as const, ...more } });
    const column = async (title: string) => {
      await play.look(title, '.hud__friends');
      await play.look('and his place', '.companion-frame');
    };
    const { at: _at, hpPct: _hp, mpPct: _mp, ...gone } = MIKI;
    const play = await world(trace, 'a friend joins while he goes along', {
      ...{ companion: true, party: true },
    });
    await play.sayAll('he goes along', (room) => {
      room.emit('companion_state', own({ mood: 'with' }));
      room.emit('companion_body', { body: { x: 24, z: MEADOW.z, heading: 0, moving: false } });
    });
    await play.button('[data-testid="companion-menu-button"]');
    await play.sayAll('both have said yes', (room) => {
      room.emit('companion_state', own({ reason: 'company' }));
      room.emit('companion_body', { body: null });
      room.emit('party_state', together(MIKI));
    });
    await column('his goodbye stands beside his frame');
    await play.wait(5500, 'it is read');
    await column('only the friend');
    await play.press('Escape', 'no menu of his takes the key');
    await play.press('Escape');

    trace.scene('the friend leaves the game and comes back');
    await play.say('party_state', together({ ...gone, sign: 'away', leftMs: 600_000 }));
    await play.wait(300);
    await column('the place that waits, and him');
    await play.button('[data-testid="companion-frame"]');
    await play.say('companion_state', own({ mood: 'comes', reason: 'order', leftMs: 12_000 }));
    await play.sayAll('he is there again', (room) => {
      room.emit('companion_state', own({ reason: 'company' }));
      room.emit('party_state', together(MIKI));
    });
    await play.wait(5500);
    await column('only the friend');
    await play.say('party_state', { own: null, members: [] });
    await play.wait(300);
    await column('only him');
  });

  /** Only a switch of developers. The messages of the features wait here like the rest (difference 3 of M4.20). */
  file('lag', async (trace) => {
    const play = await world(trace, '?lag=200: half of it on every message', {
      search: '?lag=200',
    });
    await play.sayAll('one message of every area', (room) => {
      room.emit('vitals', { hp: 50, maxHp: 100, mp: 40, maxMp: 50 });
      room.emit('hazard_state', { hazard: 'ember' });
      room.emit('discovery_found', { kind: 'landmark', id: 'arch', xp: 30 });
      room.emit('system_msg', { i18nKey: 'notice.event.success', params: { name: 'event' } });
      room.emit('chat_status', { role: 'gm', mutedUntil: null });
      room.emit('npc_dialogue', greeting('npc.reeve'));
    });
    await play.wait(50);
    await play.wait(100);
  });
});
