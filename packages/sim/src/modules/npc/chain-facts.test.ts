/** R2.3: people know what goes on around them (condition `event`), whoever took part in it. */
import { conditionHolds } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  contextOf,
  TEST_CHAIN_ID,
  TEST_KEEPER_ID,
  withTestChain,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld } from '../../testing/quest-world';
import { EVENTS_COMMANDS } from '../events';
import { dialogueFactsOf } from './facts';

describe('what people say about an event', () => {
  it('follows the step and the aftermath of a chain', () => {
    const world = questWorld({ change: (content) => withTestChain(content, WORLD_TEST_ZONE_ID) });
    const ann = world.join('ann');
    const holds = (event: { step?: string; aftermath?: string }) =>
      conditionHolds(
        { event: { id: TEST_CHAIN_ID, ...event } },
        dialogueFactsOf(contextOf(world.sim), ann, TEST_KEEPER_ID),
      );
    const smother = { aftermath: 'smother' };
    expect(holds({})).toBe(false);

    world.run(EVENTS_COMMANDS.chainRestore, null, {
      chainId: TEST_CHAIN_ID,
      step: null,
      ...smother,
      aftermathLeftMs: 5000,
      nextInMs: 90_000,
      ageMs: 0,
    });
    expect([holds({}), holds(smother), holds({ aftermath: 'quiet' })]).toEqual([
      false,
      true,
      false,
    ]);

    world.run(EVENTS_COMMANDS.start, null, { eventId: TEST_CHAIN_ID });
    const now = [{}, { step: 'smoke' }, { step: 'trail' }, smother].map(holds);
    expect(now).toEqual([true, true, false, false]);
    world.run(EVENTS_COMMANDS.stop, null, { reason: 'gm' });
    expect(holds({})).toBe(false);
  });
});
