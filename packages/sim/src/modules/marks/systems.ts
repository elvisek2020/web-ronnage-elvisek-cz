import type { SystemDef } from '../../core';
import { endPatches } from '../hazards';
import { Player } from '../presence';
import { Position } from '../spatial';
import { cannotAct } from './api';
import { GroundMark } from './components';
import { MARKS_SYSTEMS } from './types';

/**
 * `marks.watch` (update, order 16: a web of this tick is on, `effects.update` (20) has not taken an old one off): remembers in
 * every filling mark of a creature who cannot act now. A web that ends just before the blow would otherwise be a death
 * nobody could avoid.
 */
export const watchSystem: SystemDef = {
  id: MARKS_SYSTEMS.watch,
  phase: 'update',
  order: 16,
  run(ctx) {
    const { world } = ctx;
    const marks = world
      .query(GroundMark)
      .filter((mark) => world.require(mark, GroundMark).side === 'mob');
    if (marks.length === 0) return;
    const held = world.query(Player, Position).filter((player) => cannotAct(ctx, player));
    for (const mark of marks) {
      const state = world.require(mark, GroundMark);
      const added = held.filter((player) => !state.spared.includes(player));
      if (added.length === 0) continue;
      world.add(mark, GroundMark, { ...state, spared: [...state.spared, ...added] });
    }
  },
};

/** `marks.patches` (update, order 16, before `hazards.burn` (30)): burned-out patches are gone. */
export const patchesSystem: SystemDef = {
  id: MARKS_SYSTEMS.patches,
  phase: 'update',
  order: 16,
  run: endPatches,
};
