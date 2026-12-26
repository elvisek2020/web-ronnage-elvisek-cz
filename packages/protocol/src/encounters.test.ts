import { describe, expect, it } from 'vitest';
import {
  ENCOUNTER_REJECT_REASONS,
  EncounterStartSchema,
  parseEncounterFighters,
  parseEncounterState,
} from './encounters';
import { PortalUseSchema } from './portals';
import { CLIENT_MESSAGE_RATE_LIMITS } from './client-messages';

const STATE = { id: 'encounter.kept_flame', mob: 77, phase: 1, phases: 3, remainingMs: 480_000 };

describe('R2.4: portals and private fights on the wire', () => {
  it('two intents, once a second each, with nothing but what they are about', () => {
    expect(CLIENT_MESSAGE_RATE_LIMITS).toMatchObject({ portal_use: 1, encounter_start: 1 });
    expect(PortalUseSchema.safeParse({ portalId: 'hlaska_up', seq: 3 }).success).toBe(true);
    expect(PortalUseSchema.safeParse({ portalId: 'portal.up' }).success).toBe(false);
    expect(EncounterStartSchema.safeParse({ id: 'encounter.kept_flame' }).success).toBe(true);
    for (const bad of [{ id: 'mob.kept_flame' }, { id: 'encounter.kept_flame', mob: 1 }, {}])
      expect(EncounterStartSchema.safeParse(bad).success).toBe(false);
  });

  it('a state is whole or nothing', () => {
    expect(parseEncounterState(STATE)).toEqual(STATE);
    const ended = { ...STATE, phase: 3, remainingMs: 0, result: 'won' };
    expect(parseEncounterState(ended)).toEqual(ended);
    for (const bad of [{ phase: 4 }, { phase: 0 }, { mob: 0 }, { result: 'killed' }, { extra: 1 }])
      expect(parseEncounterState({ ...STATE, ...bad }), JSON.stringify(bad)).toBeNull();
  });

  it('others are only entities; every refusal has its words', () => {
    expect(parseEncounterFighters({ entities: [4, 9] })).toEqual({ entities: [4, 9] });
    expect(parseEncounterFighters({ entities: ['4'] })).toBeNull();
    for (const { i18nKey } of Object.values(ENCOUNTER_REJECT_REASONS))
      expect(i18nKey).toMatch(/^error\./);
  });
});
