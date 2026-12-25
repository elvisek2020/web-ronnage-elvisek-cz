import type { SkillCatalog } from '@ronnage/content-schema';
import type { CombatEventMessage } from '@ronnage/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { Casts, breaksCasts } from './casts';

const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
const catalog: SkillCatalog = {
  ...TEST_SKILL_CATALOG,
  skills: {
    ...TEST_SKILL_CATALOG.skills,
    'skill.ring': { ...like, id: 'skill.ring', interruptible: true, castTimeS: 2 },
    'skill.stomp': { ...like, id: 'skill.stomp', castTimeS: 2 },
    'skill.slam': {
      ...like,
      id: 'skill.slam',
      effects: [...like.effects, { kind: 'interrupt', staggerS: 2 }],
    },
  },
};
const GOLEM = 30;
let casts: Casts;
let broken: ReturnType<typeof vi.fn<Parameters<Casts['broken']>[0]>>;
const sees = (casting: string, nowMs: number) =>
  casts.seen({ id: GOLEM, casting, castMs: casting ? 2000 : 0 }, nowMs);
const slam = (nowMs: number, over: Partial<CombatEventMessage> = {}) =>
  casts.blows(
    [
      {
        src: 7,
        dst: GOLEM,
        dmg: 9,
        crit: false,
        miss: false,
        killed: false,
        skill: 'skill.slam',
        ...over,
      },
    ],
    nowMs,
  );

beforeEach(() => {
  casts = new Casts(catalog);
  broken = vi.fn();
  casts.broken(broken);
});

it('knows who casts what, and whether it can be broken', () => {
  expect(sees('', 0)).toBeNull();
  expect(sees('skill.ring', 100)).toBe('began');
  expect(sees('skill.ring', 600)).toBeNull();
  expect(casts.of(GOLEM, 600)).toEqual({
    skillId: 'skill.ring',
    castMs: 2000,
    seenAtMs: 100,
    interruptible: true,
  });
  // The state may lag behind the end, not for ever.
  expect(casts.of(GOLEM, 2400)).not.toBeNull();
  expect(casts.of(GOLEM, 2401)).toBeNull();
  expect(sees('', 2150)).toBe('ended');
  expect(casts.of(GOLEM, 2150)).toBeNull();
  sees('skill.stomp', 3000);
  expect(casts.of(GOLEM, 3000)?.interruptible).toBe(false);
  casts.gone(GOLEM);
  expect(casts.of(GOLEM, 3000)).toBeNull();
});

it.each([
  ['the blow', () => (slam(1100), sees('', 1150))],
  ['the state', () => (sees('', 1100), slam(1150))],
])('is broken by an interrupt, whichever is heard of first: %s', (_, run) => {
  sees('skill.ring', 100);
  run();
  expect(broken).toHaveBeenCalledExactlyOnceWith(
    GOLEM,
    expect.objectContaining({ skillId: 'skill.ring', atMs: 1150 }),
  );
  expect(casts.brokenOf(GOLEM, 2000)?.skillId).toBe('skill.ring');
  expect(casts.brokenOf(GOLEM, 2050)).toBeNull();
});

it('is not broken by anything else', () => {
  // It ran to its end; the creature gave up; the blow missed or killed; it cannot be broken; another skill.
  const cases: [string, () => void][] = [
    ['skill.ring', () => (slam(2000), sees('', 2100))],
    ['skill.ring', () => sees('', 1100)],
    ['skill.ring', () => (slam(1100, { miss: true }), sees('', 1100))],
    ['skill.ring', () => (slam(1100, { killed: true }), sees('', 1100))],
    ['skill.ring', () => (slam(1100, { skill: 'skill.heavy_blow' }), sees('', 1100))],
    ['skill.ring', () => (slam(500), sees('', 1100))],
    ['skill.stomp', () => (slam(1100), sees('', 1100))],
  ];
  for (const [skill, run] of cases) {
    casts.clear();
    sees(skill, 100);
    run();
    expect(broken).not.toHaveBeenCalled();
  }
});

describe('the mark says what became of the cast', () => {
  const mark = (result: 'landed' | 'cancelled', nowMs: number, skillId = 'skill.ring') =>
    casts.markEnded({ source: GOLEM, skillId, kind: 'warning' }, result, nowMs);

  it.each([
    ['mark, blow, state', () => (mark('cancelled', 2060), slam(2061), sees('', 2090))],
    ['mark, state, blow', () => (mark('cancelled', 2060), sees('', 2061), slam(2090))],
    ['state, mark, blow', () => (sees('', 2050), mark('cancelled', 2060), slam(2090))],
    ['state, blow, mark', () => (sees('', 2050), slam(2060), mark('cancelled', 2090))],
    ['blow, mark, state', () => (slam(2050), mark('cancelled', 2060), sees('', 2090))],
  ])('broken in its last moment: %s', (_, run) => {
    sees('skill.ring', 100);
    run();
    expect(broken).toHaveBeenCalledOnce();
    expect(casts.brokenOf(GOLEM, 2100)?.skillId).toBe('skill.ring');
  });

  it('broken in the middle it is told once, whatever comes last', () => {
    sees('skill.ring', 100);
    mark('cancelled', 1000);
    slam(1001);
    sees('', 1040);
    // The blow of somebody else right behind it breaks nothing any more.
    slam(1200);
    expect(broken).toHaveBeenCalledOnce();
  });

  it('one that landed was not broken, also when the line made it look short', () => {
    sees('skill.ring', 100);
    mark('landed', 1800);
    sees('', 1801);
    slam(1900);
    expect(broken).not.toHaveBeenCalled();
  });

  it('nothing without an interrupt, for a grey one, or for the mark of another skill', () => {
    sees('skill.ring', 100);
    mark('cancelled', 2060);
    sees('', 2061);
    sees('skill.stomp', 3000);
    mark('cancelled', 4960, 'skill.stomp');
    slam(4961);
    sees('', 4962);
    sees('skill.ring', 6000);
    mark('cancelled', 7950, 'skill.stomp');
    slam(7951);
    sees('', 7990);
    expect(broken).not.toHaveBeenCalled();
  });
});

it('knows an interrupt by the catalog', () => {
  expect(breaksCasts(catalog, 'skill.slam')).toBe(true);
  expect(breaksCasts(catalog, 'skill.ring')).toBe(false);
  expect(breaksCasts(null, 'skill.slam')).toBe(false);
});
