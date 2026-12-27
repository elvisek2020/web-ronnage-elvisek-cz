/** What goes over the hooks; the state itself has tests of its own (`fights/`), the walk out of a mark a scene (`client-fights`). */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { CombatEventMessage, EffectsMessage, GroundMarkMessage } from '@ronnage/protocol';
import { beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { CLASS_COLORS, DEVICE_STORAGE, LINE } from '../../host/tokens';
import type { MobSnapshot } from '../../net';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
import { ANSWERS } from '../answers/public';
import { SKILLS } from '../skills/public';
import { fightsFeature } from './feature';
import type { Fights } from './public';

const LANTERN = vi.hoisted(() => ({ light: '#ffffff', deep: '#ffeecc', matter: '#998877' }));
vi.mock('../../render/assets/catalog', () => ({
  renderCatalog: () => ({
    visuals: { effects: { palettes: { lantern: LANTERN }, signs: { dodge_words: 5 } } },
  }),
}));

const SELF = 7;
const GOLEM = 30;
const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
const SHIELD = { kind: 'shield', power: 1, scaling: 1, stat: 'pdef', durationS: 8 } as const;
const LIGHT = { shape: { kind: 'circle', r: 5 }, at: 'self', friends: true } as const;
const CATALOG: SkillCatalog = {
  ...TEST_SKILL_CATALOG,
  skills: {
    ...TEST_SKILL_CATALOG.skills,
    'skill.ring': { ...like, id: 'skill.ring', castTimeS: 2, interruptible: true },
    'skill.stomp': { ...like, id: 'skill.stomp', castTimeS: 2 },
    'skill.light': { ...like, id: 'skill.light', castTimeS: 1, ground: LIGHT },
    'skill.shell': { ...like, id: 'skill.shell', effects: [SHIELD] },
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
    [ANSWERS, { guide: null, formOf: (place: string) => place }],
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
const say = <T>(type: 'blinked' | 'ground_mark' | 'ground_mark_end' | 'shield_state', message: T) =>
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

it('R3: a light for friends sounds once, when its cast begins, and not again with its pulses', () => {
  const light = { ...MARK, id: 7, source: SELF, side: 'player', skillId: 'skill.light' } as const;
  say('ground_mark', light);
  say('ground_mark_end', { id: 7, result: 'landed' });
  const pulses = { left: 6, everyMs: 2000, nextInMs: 2000 };
  say('ground_mark', { ...light, id: 8, remainingMs: 12_000, totalMs: 12_000, pulses });
  expect(heard().filter((one) => one.startsWith('lay'))).toEqual(['lay skill.light there']);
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
  const word = () => {
    part.frame!(now);
    return fights.word();
  };
  say('ground_mark', { ...MARK, hazard: 'ember' });
  expect(word()).toBeNull();
  say('ground_mark', MARK);
  expect(word()).toBe('dodge');
  at.x = 6;
  expect(word()).toBeNull();
  at.x = 3;
  expect(word()).toBe('dodge');
  me.dead = true;
  expect(word()).toBeNull();
  me.dead = false;
  expect(kept.get('ronnage.dodge.v1.a')).toBe('1');
  part.selfReady!();
  expect(fights.word()).toBeNull();
});

it('V1: a melting crust is heard in three steps, a clod when it lies, and no other crust says anything', () => {
  const crust = (id: number, over: Partial<GroundMarkMessage> = {}) =>
    say('ground_mark', {
      ...{ ...MARK, id, skillId: 'skill.fall', shape: { kind: 'circle', r: 3 } },
      ...{ remainingMs: 45_000, totalMs: 45_000, crust: {}, ...over },
    });
  const frame = (atMs: number) => {
    now = atMs;
    part.frame!(now);
    return heard();
  };
  crust(1);
  expect(frame(1100)).toEqual([]);
  crust(1, { remainingMs: 3000, totalMs: 3000, crust: { carriesMs: 3000 } });
  expect(frame(1200)).toEqual(['step']);
  expect(frame(2000)).toEqual([]);
  expect(frame(2200)).toEqual(['shield_knock']);
  // Told once more after a lost connection it goes on where it was.
  crust(1, { remainingMs: 1700, totalMs: 3000, crust: { carriesMs: 1700 } });
  expect(frame(2300)).toEqual([]);
  expect(frame(3300)).toEqual(['stones_land']);
  say('ground_mark_end', { id: 1, result: 'over' });
  expect(heard()).toEqual([]);
  crust(2, { remainingMs: 7400, totalMs: 7400, crust: { clod: true } });
  expect(frame(3400)).toEqual([]);
  expect(frame(3900)).toEqual(['stones_land']);
  expect(frame(4000)).toEqual([]);
  // Behind a hidden page: what was missed is old news.
  crust(3, { remainingMs: 3000, totalMs: 3000, crust: { carriesMs: 3000 } });
  expect(frame(6900)).toEqual([]);
});

it('R2.2: passes on who is suddenly elsewhere, until nobody listens any more', () => {
  const heard: number[] = [];
  const stop = fights.blinked(({ entity }) => heard.push(entity));
  const blink = { skillId: 'skill.rune_step', from: { x: 0, z: 0 }, to: { x: 0, z: 8 } };
  say('blinked', { ...blink, entity: SELF });
  stop();
  say('blinked', { ...blink, entity: GOLEM });
  expect(heard).toEqual([SELF]);
});

it('R2.2: whoever steps through the air is seen to go and to come', () => {
  const blink = { entity: SELF, skillId: 'skill.step', from: { x: 1, z: 2 }, to: { x: 1, z: 9 } };
  say('blinked', blink);
  expect(heard()).toEqual(['blink_out 1 2', 'blink_in 1 9', 'land skill.step there']);
});

it('R2.2: a mark that strikes again shows every blow once, the last one also when the server is first', () => {
  const frame = (atMs: number) => {
    now = atMs;
    part.frame!(now);
    return heard();
  };
  const pulses = { left: 3, everyMs: 1500, nextInMs: 1500 };
  say('ground_mark', { ...MARK, source: SELF, side: 'player', remainingMs: 4500, pulses });
  expect(heard()).toEqual([]);
  const blow = ['skill.stomp 0 0', 'land skill.stomp there'];
  expect(frame(2400)).toEqual([]);
  expect(frame(2510)).toEqual(blow);
  expect(frame(2600)).toEqual([]);
  // A hidden page: the one it missed is old news.
  expect(frame(5000)).toEqual([]);
  now = 5450;
  say('ground_mark_end', { id: 1, result: 'over' });
  expect(heard()).toEqual(blow);
  expect(frame(5600)).toEqual([]);
});

it('R2.2: a mark that is told once more, back in sight, shows the blows that are left', () => {
  const frame = (atMs: number) => {
    now = atMs;
    part.frame!(now);
    return heard();
  };
  const told = (left: number, nextInMs: number) => {
    const pulses = { left, everyMs: 1500, nextInMs };
    const remainingMs = nextInMs + (left - 1) * 1500;
    say('ground_mark', { ...MARK, source: SELF, side: 'player', remainingMs, pulses });
  };
  told(3, 1500);
  const blow = ['skill.stomp 0 0', 'land skill.stomp there'];
  expect(frame(2510)).toEqual(blow);
  // Out of sight and back, in time for the second blow: counted from now on again.
  now = 3500;
  told(2, 500);
  expect(heard()).toEqual([]);
  expect(frame(4010)).toEqual(blow);
  expect(frame(5510)).toEqual(blow);
});

it('R2.2: a cast without a mark is heard to begin, and shows at its end that nobody broke it', () => {
  const bell = (skill: string, over: Partial<MobSnapshot> = {}) => {
    const body = { id: GOLEM, templateId: 'mob.ringer', x: 2, z: 5, heading: 0, dead: false };
    part.bodyChanged!({
      ...body,
      casting: skill,
      castMs: skill ? 2000 : 0,
      ...over,
    } as MobSnapshot);
    return heard();
  };
  expect(bell('skill.ring')).toEqual(['lay skill.ring there']);
  now += 2000;
  expect(bell('')).toEqual(['skill.ring 2 5', 'land skill.ring there']);
  bell('skill.ring');
  now += 900;
  expect(bell('')).toEqual([]);
  bell('skill.ring');
  now += 2000;
  expect(bell('', { dead: true })).toEqual([]);
});

it('R2.2: a good effect on the own character is heard once when it begins', () => {
  const effects = (skillId: string, remainingMs: number, entity = SELF, kind = 'buff') => {
    const list = [{ skillId, kind, remainingMs, totalMs: 15_000 }];
    part.hears!.effects!({ entity, list } as EffectsMessage);
    return heard();
  };
  expect(effects('skill.oath', 15_000)).toEqual(['gain skill.oath here']);
  expect(effects('skill.oath', 14_900)).toEqual([]);
  now += 20_000;
  expect(effects('skill.oath', 15_000)).toEqual(['gain skill.oath here']);
  for (const [skill, entity, kind] of [
    ['skill.oath', GOLEM, 'buff'],
    ['skill.bite', SELF, 'dot'],
    ['skill.shell', SELF, 'buff'],
  ] as const)
    expect(effects(skill, 15_000, entity, kind)).toEqual([]);
});
