/** What goes over the hooks; the state itself has tests of its own (`fights/`), the walk out of a mark a scene (`client-fights`). */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { CombatEventMessage, GroundMarkMessage } from '@ronnage/protocol';
import { beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { CLASS_COLORS, DEVICE_STORAGE, LINE } from '../../host/tokens';
import type { MobSnapshot } from '../../net';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
import { SKILLS } from '../skills/public';
import { fightsFeature } from './feature';
import type { Fights } from './public';

vi.mock('../../render/assets/catalog', () => ({
  renderCatalog: () => ({ visuals: { effects: { signs: { dodge_words: 5 } } } }),
}));

const SELF = 7;
const GOLEM = 30;
const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
const CATALOG: SkillCatalog = {
  ...TEST_SKILL_CATALOG,
  skills: {
    ...TEST_SKILL_CATALOG.skills,
    'skill.ring': { ...like, id: 'skill.ring', castTimeS: 2, interruptible: true },
    'skill.stomp': { ...like, id: 'skill.stomp', castTimeS: 2 },
    'skill.slam': { ...like, id: 'skill.slam', effects: [{ kind: 'interrupt', staggerS: 2 }] },
  },
};
const kept = new Map<string, string>();
const MARK: GroundMarkMessage = {
  id: 1,
  source: 30,
  skillId: 'skill.stomp',
  side: 'mob',
  shape: { kind: 'circle', r: 5 },
  x: 0,
  z: 0,
  heading: 0,
  remainingMs: 2000,
  totalMs: 2000,
};
let now: number;
let fights: Fights;
let part: ClientFeaturePart;
let casting: string[];
let told: string[];
const at = { x: 3, z: 0, heading: 0 };
const me = { id: SELF, dead: false, pose: () => at };

beforeEach(() => {
  now = 1000;
  casting = [];
  told = [];
  kept.clear();
  Object.assign(at, { x: 3 });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const services = new Map<unknown, unknown>([
    [SKILLS, { catalog: CATALOG }],
    [CLASS_COLORS, { of: () => '#ffffff' }],
    [
      DEVICE_STORAGE,
      { getItem: (key: string) => kept.get(key) ?? null, setItem: kept.set.bind(kept) },
    ],
    [LINE, { ping: (answer: (ms: number) => void) => answer(200) }],
  ]);
  part = fightsFeature.create({
    around: {
      player: () => null,
      mob: (id: number) => (id === GOLEM ? { x: 2, z: 5, dead: false } : null),
    },
    audio: {
      skillSound: (skill: string, part: string, place: unknown) =>
        told.push(`${part} ${skill} ${place ? 'there' : 'here'}`),
      soundAt: (sound: string) => told.push(sound),
    },
    character: { id: 'a', classId: 'class.warden' },
    t: (key: string) => key,
    me,
    provide: (_: unknown, service: Fights) => void (fights = service),
    use: (token: unknown) => services.get(token),
    world: {
      setCasting: (id: number, vfx: string | null) => casting.push(`${id} ${vfx}`),
      showFloatingText: (id: number, text: string, kind: string) =>
        told.push(`${id} ${kind} ${text}`),
      showMomentAt: (moment: string, x: number, z: number) => told.push(`${moment} ${x} ${z}`),
      showSwing: (src: number, dst: number, miss: boolean) =>
        told.push(`swing ${src} ${dst} ${miss}`),
    },
  } as unknown as WorldContext);
  return () => vi.restoreAllMocks();
});
const say = <T>(type: 'ground_mark' | 'ground_mark_end' | 'shield_state', message: T) =>
  (part.messages![type]!.handle as (message: T) => void)(message);

it('a mark is full one measured round trip early, and the character stands in it as it is drawn', () => {
  part.frame!(now);
  say('ground_mark', MARK);
  expect(fights.marks.all(now)[0]!.fullAtMs).toBe(2800);
  expect(fights.inDanger()).toBe(true);
  at.x = 5.1;
  expect(fights.inDanger()).toBe(false);
});

it.each(['selfReady', 'roomChanged'] as const)('%s drops the marks and the shield', (hook) => {
  say('ground_mark', MARK);
  say('shield_state', { shield: 40, remainingMs: 8000 });
  expect(fights.shield().points).toBe(40);
  if (hook === 'roomChanged') part.roomChanged!(true);
  else part.selfReady!();
  expect(fights.marks.all(now)).toEqual([]);
  expect(fights.shield().points).toBe(0);
  expect(fights.inDanger()).toBe(false);
});

it('tells the world who casts, once per cast', () => {
  const wolf = (skill: string) =>
    part.bodyChanged!({ id: 30, casting: skill, castMs: skill ? 1500 : 0 } as MobSnapshot);
  for (const skill of ['', 'skill.spark_rune', 'skill.spark_rune', '', 'skill.unknown'])
    wolf(skill);
  expect(casting).toEqual(['30 arcane', '30 null', '30 physical']);
  expect(fights.casts.of(30, now)?.skillId).toBe('skill.unknown');
  part.bodyGone!(30);
  expect(fights.casts.of(30, now)).toBeNull();
});

const heard = () => told.splice(0);

it('a mark sounds when it begins, and strikes with its look, its sound and the body of the creature', () => {
  say('ground_mark', MARK);
  say('ground_mark', { ...MARK, id: 2, remainingMs: 500 });
  expect(heard()).toEqual(['lay skill.stomp there']);
  say('ground_mark_end', { id: 1, result: 'landed' });
  expect(heard()).toEqual(['skill.stomp 0 0', 'land skill.stomp there', 'swing 30 30 true']);
  say('ground_mark_end', { id: 2, result: 'cancelled' });
  expect(heard()).toEqual([]);
  // A trap: nobody swings.
  const trap = { ...MARK, id: 3, source: SELF, side: 'player', remainingMs: 20_000 };
  say('ground_mark', { ...trap, totalMs: 21_000, armedInMs: 1000 });
  say('ground_mark_end', { id: 3, result: 'landed' });
  expect(heard()).toEqual(['lay skill.stomp there', 'skill.stomp 0 0', 'land skill.stomp there']);
});

it('says when a cast is broken and when nothing breaks it', () => {
  const cast = (skill: string) =>
    part.bodyChanged!({ id: GOLEM, casting: skill, castMs: skill ? 2000 : 0 } as MobSnapshot);
  const slam = (over: Partial<CombatEventMessage> = {}) => {
    const blow = { src: SELF, dst: GOLEM, dmg: 9, crit: false, miss: false, killed: false };
    part.hears!.combat_events!({ tick: 1, events: [{ ...blow, skill: 'skill.slam', ...over }] });
    return heard();
  };
  expect(slam()).toEqual([]);
  cast('skill.stomp');
  now += 500;
  expect(fights.casts.held(GOLEM, now)).toBe(false);
  expect(slam()).toEqual(['30 held ui.fights.cannot_break']);
  // The bar in the target frame says it, too, for a moment, and never of the next cast.
  expect(fights.casts.held(GOLEM, now + 800)).toBe(true);
  expect(fights.casts.held(GOLEM, now + 900)).toBe(false);
  cast('');
  cast('skill.stomp');
  expect(fights.casts.held(GOLEM, now)).toBe(false);
  for (const over of [{ miss: true }, { killed: true }, { src: 9 }, { skill: 'skill.heavy_blow' }])
    expect(slam(over)).toEqual([]);
  cast('skill.ring');
  now += 500;
  expect(slam()).toEqual([]);
  cast('');
  expect(heard()).toEqual(['30 broken ui.cast.interrupted', 'cast_broken']);
  // In its last moment: only its mark tells it from one that ran to its end.
  cast('skill.ring');
  say('ground_mark', { ...MARK, skillId: 'skill.ring' });
  heard();
  now += 1950;
  say('ground_mark_end', { id: 1, result: 'cancelled' });
  expect(slam()).toEqual(['30 broken ui.cast.interrupted', 'cast_broken']);
});

it('„Uhni!“ stands while he is inside an announced attack, never on burning ground or when he is dead', () => {
  const dodge = () => {
    part.frame!(now);
    return fights.dodge();
  };
  say('ground_mark', { ...MARK, hazard: 'ember' });
  expect(dodge()).toBe(false);
  say('ground_mark', MARK);
  expect(dodge()).toBe(true);
  at.x = 6;
  expect(dodge()).toBe(false);
  at.x = 3;
  expect(dodge()).toBe(true);
  me.dead = true;
  expect(dodge()).toBe(false);
  me.dead = false;
  expect(kept.get('ronnage.dodge.v1.a')).toBe('1');
  part.selfReady!();
  expect(fights.dodge()).toBe(false);
});
