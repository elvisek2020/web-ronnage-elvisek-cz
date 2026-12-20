import type { SystemDef } from '../../core';

/** Example system; real systems iterate `world.query(...)` and emit events. */
export const noopSystem: SystemDef = {
  id: '_template.noop',
  phase: 'update',
  run() {},
};
