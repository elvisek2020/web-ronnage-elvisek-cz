import type { SystemDef } from '../../core';
import { litLampsOf } from './state';

/** `lamps.burn` (pre_update, order 9: before `ai.think` 10 asks): lamps whose time is over go out, and everybody hears of it. */
export const burnSystem: SystemDef = {
  id: 'lamps.burn',
  phase: 'pre_update',
  order: 9,
  run({ bus, clock, world }) {
    for (const [key, lit] of litLampsOf(world)) {
      const over = [...lit].filter(([, untilMs]) => untilMs <= clock.nowMs);
      if (over.length === 0) continue;
      for (const [point] of over) lit.delete(point);
      const [zoneId = '', id = ''] = key.split(':');
      bus.emit('lamps.changed', { zoneId, id });
    }
  },
};
