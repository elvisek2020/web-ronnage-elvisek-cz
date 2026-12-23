import type { SystemDef } from '../../core';
import { isExpired, shopStateOf } from './state';

/** How often forgotten buy-back lists are looked for. */
const SWEEP_INTERVAL_MS = 60_000;

/**
 * `shop.sweep` (phase `post_update`, order 30): once a minute drops the buy-back lists of characters
 * that left longer than `balance.shop.buyback_keep_s` ago.
 */
export const sweepSystem: SystemDef = {
  id: 'shop.sweep',
  phase: 'post_update',
  order: 30,
  run({ world, clock, content, tickMs }) {
    if (clock.tick % Math.ceil(SWEEP_INTERVAL_MS / tickMs) !== 0) return;
    const { buyback } = shopStateOf(world);
    for (const [characterId, list] of buyback) {
      if (isExpired(list, clock.nowMs, content.balance.shop.buyback_keep_s)) {
        buyback.delete(characterId);
      }
    }
  },
};
