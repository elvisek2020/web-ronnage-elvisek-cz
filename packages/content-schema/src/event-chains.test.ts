/** R2.3: the shape and the graph of a chain of events, and what the client and the admin panel get of it. */
import { describe, expect, it } from 'vitest';
import {
  adminCatalogOf,
  chainOf,
  CHAIN_LIMITS,
  DialogueConditionSchema,
  EventChainSchema,
  eventGuideOf,
  eventNameKeyOf,
  QuestContractSchema,
  QuestObjectiveSchema,
  type EventChain,
  type EventsContent,
} from './index';

const reward = {
  min_share: 0.02,
  threshold_cap: 20,
  hold_s: 600,
  xp: 10,
  sp: 1,
  currency: 5,
  item_chance: 0,
};
const place = { center: { x: 10, z: 20 }, radius: 30 };
const step = (name: string, on_success: object, on_failure: object) => ({
  name_key: `event.test.${name}.name`,
  notice_key: `event.test.${name}.notice`,
  place,
  announce_s: 60,
  duration_s: 360,
  on_success,
  on_failure,
  reward,
});
const smoke = (won: object = { step: 'trail' }, lost: object = {}) => ({
  ...step('smoke', won, lost),
  kind: 'douse',
  object: {
    id: 'test_fire',
    model: 'foreign_fire',
    points: [
      { x: 1, z: 2 },
      { x: 3, z: 4 },
    ],
    use_s: 3,
    use_radius_m: 3,
  },
  guards: { mobs: [{ mob: 'mob.guard', count: 2 }], radius: 2 },
});
const trail = (won: object = { aftermath: 'quiet' }, lost: object = {}) => ({
  ...step('trail', won, lost),
  kind: 'hunt',
  target: 'mob.master',
  spawn: { center: { x: 5, z: 5 }, radius: 2 },
});
const quiet = {
  name_key: 'event.test.quiet.name',
  notice_key: 'event.test.quiet.notice',
  duration_s: 2700,
  look: 'calm',
  places: [place],
};
const chain = (patch: Record<string, unknown> = {}) => ({
  id: 'event.test',
  name_key: 'event.test.name',
  zone: 'zone.test',
  start: 'smoke',
  presence: { area: 'waste', stay_s: 120 },
  min_level: 15,
  pause_s: 5400,
  contract_pause_s: 300,
  resume: { announce_s: 60, max_age_s: 1800 },
  result_s: 20,
  max_alive: 12,
  scale: { per_fighter: 0.7, max_fighters: 5, radius_m: 60 },
  contribution: { heal_weight: 1, object_points: 20 },
  failure_share: 0.4,
  steps: { smoke: smoke(), trail: trail() },
  aftermaths: { quiet },
  ...patch,
});
const problems = (patch: Record<string, unknown>): string[] =>
  EventChainSchema.safeParse(chain(patch)).error?.issues.map(
    ({ path, message }) => `${path.join('.')}: ${message}`,
  ) ?? [];

describe('EventChainSchema', () => {
  it('takes a chain, also one that only a command starts', () => {
    expect(problems({})).toEqual([]);
    expect(problems({ presence: undefined })).toEqual([]);
  });

  it('a step leads to a step, to an aftermath or to nothing, never to both', () => {
    expect(
      problems({ steps: { smoke: smoke({ step: 'trail', aftermath: 'quiet' }), trail: trail() } }),
    ).toEqual(['steps.smoke.on_success: either a step or an aftermath']);
  });

  it('refuses unknown ids, a step nobody reaches, a circle and an aftermath without a way', () => {
    expect(problems({ start: 'fog' })).toEqual(['start: unknown step "fog"']);
    expect(problems({ steps: { smoke: smoke({ step: 'fog' }), trail: trail() } })).toContain(
      'steps.smoke.on_success.step: unknown step "fog"',
    );
    expect(problems({ steps: { smoke: smoke({ aftermath: 'quiet' }), trail: trail() } })).toEqual([
      'steps.trail: no way leads to it',
    ]);
    expect(
      problems({
        steps: { smoke: smoke(), trail: trail({ aftermath: 'quiet' }, { step: 'smoke' }) },
      }),
    ).toEqual(['steps.smoke: leads back to itself: smoke → trail']);
    expect(problems({ steps: { smoke: smoke(), trail: trail({}) } })).toEqual([
      'aftermaths.quiet: no step leads to it',
    ]);
    expect(problems({ aftermaths: {} })).toEqual([
      'steps.trail.on_success.aftermath: unknown aftermath "quiet"',
    ]);
  });

  it('T2: a weaker friend may help from a level below the one that starts it', () => {
    expect(problems({ helpers_from: 4 })).toEqual([]);
    expect(problems({ helpers_from: 15 })).toEqual(['helpers_from: must be below min_level']);
  });

  it('never more creatures than measured', () => {
    expect(problems({ max_alive: CHAIN_LIMITS.maxAlive + 1 })).toHaveLength(1);
  });
});

describe('what others get of it', () => {
  const parsed: EventChain = EventChainSchema.parse(chain());
  const events = {
    invasions: [{ id: 'event.raid', name_key: 'event.raid.name', zone: 'zone.test' }],
    chains: [parsed],
    xp_boost: { max_factor: 3, manual_max_hours: 72, windows: [] },
  } as unknown as EventsContent;

  it('T2: the client shows it to whoever may help', () => {
    const helped = { ...events, chains: [{ ...parsed, helpers_from: 4 }] } as EventsContent;
    expect(eventGuideOf(helped)[0]?.minLevel).toBe(4);
  });

  it('the client: words, places and objects, never numbers of creatures or rewards', () => {
    expect(eventGuideOf(undefined)).toEqual([]);
    const [guide] = eventGuideOf(events);
    expect(guide).toEqual({
      id: 'event.test',
      nameKey: 'event.test.name',
      zone: 'zone.test',
      minLevel: 15,
      steps: [
        {
          id: 'smoke',
          kind: 'douse',
          nameKey: 'event.test.smoke.name',
          place: { x: 10, z: 20, radius: 30 },
          object: smoke().object,
        },
        {
          id: 'trail',
          kind: 'hunt',
          nameKey: 'event.test.trail.name',
          place: { x: 10, z: 20, radius: 30 },
          target: 'mob.master',
        },
      ],
      aftermaths: [
        {
          id: 'quiet',
          nameKey: 'event.test.quiet.name',
          look: 'calm',
          places: [{ x: 10, z: 20, radius: 30 }],
        },
      ],
    });
    expect(JSON.stringify(guide)).not.toMatch(/reward|count|mob\.guard/);
  });

  it('the panel of the staff lists it beside the invasions; one name for both', () => {
    const { invasions, chains } = adminCatalogOf({ events });
    expect([invasions, chains].flat().map(({ id }) => id)).toEqual(['event.raid', 'event.test']);
    expect(eventNameKeyOf(events, 'event.test')).toBe('event.test.name');
    expect(eventNameKeyOf(events, 'event.raid')).toBe('event.raid.name');
    expect(eventNameKeyOf(events, 'event.none')).toBeUndefined();
    expect(chainOf(events, 'event.raid')).toBeUndefined();
  });
});

describe('a part in an event', () => {
  const objective = { id: 'a', kind: 'event', event: 'event.test', outcome: 'any' };

  it('is an objective of quests and contracts, for a step or any of them', () => {
    expect(QuestObjectiveSchema.safeParse(objective).success).toBe(true);
    expect(QuestObjectiveSchema.safeParse({ ...objective, step: 'smoke' }).success).toBe(true);
    expect(QuestObjectiveSchema.safeParse({ ...objective, outcome: 'failure' }).success).toBe(
      false,
    );
    expect(
      QuestContractSchema.safeParse({
        id: 'contract.test',
        min_level: 15,
        objective,
        rewards: { xp: 1, sp: 1, currency: 1 },
      }).success,
    ).toBe(true);
  });

  it('is something people talk about: a step or an aftermath, not both', () => {
    const holds = (event: object) => DialogueConditionSchema.safeParse({ event }).success;
    expect(holds({ id: 'event.test' })).toBe(true);
    expect(holds({ id: 'event.test', step: 'smoke' })).toBe(true);
    expect(holds({ id: 'event.test', aftermath: 'quiet' })).toBe(true);
    expect(holds({ id: 'event.test', step: 'smoke', aftermath: 'quiet' })).toBe(false);
    expect(holds({ step: 'smoke' })).toBe(false);
  });
});
