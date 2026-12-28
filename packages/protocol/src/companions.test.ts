/** D2: what the wire lets through. */
import { expect, it } from 'vitest';
import {
  COMPANION_ORDERS,
  parseClientMessage,
  parseCompanionBody,
  parseCompanionBrought,
  parseCompanionPebble,
  parseCompanionState,
} from './index';

it('an order is one of four words and nothing else', () => {
  for (const order of COMPANION_ORDERS)
    expect(parseClientMessage('companion', { do: order }).ok).toBe(true);
  for (const wrong of [{}, { do: 'strike' }, { do: 'wait', target: 7 }, null])
    expect(parseClientMessage('companion', wrong).ok).toBe(false);
});

it('the state is whole or it is nobody', () => {
  expect(parseCompanionState({ own: null })).toEqual({ own: null });
  const own = {
    id: 'companion.tonik',
    mood: 'stays_out',
    refusal: 'crater',
    reason: 'refuses',
    pebbleMs: 0,
  };
  expect(parseCompanionState({ own })).toEqual({ own });
  expect(parseCompanionState({ own: { ...own, mood: 'fights' } })).toBeNull();
  expect(parseCompanionState({ own: { ...own, leftMs: -1 } })).toBeNull();
  expect(parseCompanionState({})).toBeNull();
});

it('a body has a place, or he is not to be seen', () => {
  const body = { x: 60.25, z: 128.5, heading: -1.5, moving: true };
  expect(parseCompanionBody({ body })).toEqual({ body });
  expect(parseCompanionBody({ body: null })).toEqual({ body: null });
  expect(parseCompanionBody({ body: { ...body, x: Number.NaN } })).toBeNull();
  expect(parseCompanionPebble({ target: 12 })).toEqual({ target: 12 });
  expect(parseCompanionPebble({ target: 0 })).toBeNull();
  expect(parseCompanionBrought({})).toEqual({});
  expect(parseCompanionBrought({ item: 'item.bread' })).toBeNull();
});
