import { expect, it } from 'vitest';
import { toWalkers, toWalkerState } from './walker-messages';

it('reads the walkers and leaves out broken ones', () => {
  const good = { npcId: 'npc.a', delayMs: 0 };
  const held = { npcId: 'npc.b', delayMs: 5, heldAtMs: 90 };
  const list = [good, held, { npcId: 'npc.c', delayMs: -1 }, { npcId: '', delayMs: 1 }, null, 7];
  expect(toWalkers({ worldMs: 100, list })).toEqual({ worldMs: 100, list: [good, held] });
  expect(toWalkers({ worldMs: 100, list: [{ ...good, heldAtMs: 'now' }] })?.list).toEqual([]);
  for (const bad of [null, [], {}, { worldMs: 'x', list: [] }, { worldMs: 0, list: [] }]) {
    expect(toWalkers(bad)).toBeNull();
  }
  expect(toWalkers({ worldMs: 1, list: {} })).toBeNull();
});

it('reads the state of one walker', () => {
  const state = { worldMs: 100, npcId: 'npc.a', delayMs: 3, heldAtMs: null };
  expect(toWalkerState(state)).toEqual(state);
  expect(toWalkerState({ ...state, heldAtMs: 50 })).toMatchObject({ heldAtMs: 50 });
  for (const bad of [{ heldAtMs: undefined }, { worldMs: NaN }, { npcId: 1 }, { delayMs: -5 }]) {
    expect(toWalkerState({ ...state, ...bad })).toBeNull();
  }
  expect(toWalkerState('x')).toBeNull();
});
