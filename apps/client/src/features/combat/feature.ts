/**
 * The auto-attack ended by itself (`auto_attack` with `target_lost`) although the target is alive and in sight: the
 * server found no way to it. Without a word it looks as if the key did nothing.
 */
import { defineClientFeature } from '../../host/context';
import { INTENT_RULES } from '../../host/intents';
import { on } from '../../host/messages';
import { toAutoAttack } from '../../net/combat-messages';

/** A target that died or vanished in the same tick is gone from the state by then. */
const SETTLE_MS = 250;
/** An `attack` is on its way: on something else the server says so first, on the same target it says nothing. */
const ASKED_MS = 1000;
/** Whoever tries it again and again hears it once. */
const QUIET_MS = 5000;

export const combatFeature = defineClientFeature({
  id: 'combat',
  create({ world, notice }) {
    /** Attacked now, as the server says. */
    let target: number | null = null;
    let lost: { readonly id: number; readonly atMs: number } | null = null;
    /** An `attack` went out and no start came since. */
    let asked = false;
    let quietUntilMs = 0;
    const forget = () => {
      target = null;
      lost = null;
      asked = false;
    };
    return {
      // The core reads it first (`onAutoAttack`: the buttons, the music, the next click).
      messages: {
        auto_attack: on(toAutoAttack, (message) => {
          const ended = message.target === null && message.reason === 'target_lost';
          const waitMs = asked ? ASKED_MS : SETTLE_MS;
          lost = ended && target !== null ? { id: target, atMs: performance.now() + waitMs } : null;
          target = message.target;
          if (target !== null) asked = false;
        }),
      },
      // The player ended it himself or attacks something else: the answer to the old one is no news.
      otherIntent(kind) {
        if (INTENT_RULES[kind].endsAttack) forget();
        else if (kind === 'attack') {
          // Not `forget`: a second `attack` on the target of a running one starts nothing new (`startAutoAttack`).
          asked = true;
          lost = null;
        }
      },
      died: forget,
      roomChanged: forget,
      frame(nowMs) {
        if (!lost || nowMs < lost.atMs) return;
        const mob = world?.mobSnapshot(lost.id);
        lost = null;
        if (!mob || mob.dead || nowMs < quietUntilMs) return;
        quietUntilMs = nowMs + QUIET_MS;
        notice('error.target_unreachable');
      },
    };
  },
});
