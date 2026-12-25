/**
 * Two things around the own fight. When the own target dies, the next attacker takes its place (`next-target.ts`). And
 * why the auto-attack ended by itself (`auto_attack` with `target_lost`) although the target is alive and in sight: the
 * server found no way to it; without a word it looks as if the key did nothing.
 */
import { defineClientFeature } from '../../host/context';
import { INTENT_RULES } from '../../host/intents';
import { on } from '../../host/messages';
import { AIM } from '../../host/tokens';
import { toAutoAttack } from '../../net/combat-messages';
import { toStats } from '../../net/progress-messages';
import { collectHudOccluders } from '../../ui/hud-occluders';
import { attackerOrder } from '../../util/tab-target';
import { NextTarget } from './next-target';

/** A target that died or vanished in the same tick is gone from the state by then. */
const SETTLE_MS = 250;
/** An `attack` is on its way: on something else the server says so first, on the same target it says nothing. */
const ASKED_MS = 1000;
/** Whoever tries it again and again hears it once. */
const QUIET_MS = 5000;
/** The game itself attacks an attacker at most this far (m) beyond the reach of the character. */
const STEP_M = 4;

export const combatFeature = defineClientFeature({
  id: 'combat',
  create({ world, notice, me, hud, settings, use }) {
    const aim = use(AIM);
    let attackRangeM = 0;
    const next = new NextTarget({
      ...aim,
      on: () => settings.get().controls.nextAttacker && !me.dead,
      now: () => performance.now(),
      fighting: () => me.fighting,
      attackers: (without) => {
        const root = hud.element.closest('.hud') ?? hud.element;
        const seen = world?.tabView(collectHudOccluders(root));
        return seen ? attackerOrder(seen.candidates, seen.view, without) : [];
      },
      hasBody: (id) => !!world?.mobSnapshot(id),
      reach(id) {
        const mob = world?.mobSnapshot(id);
        const own = me.pose();
        if (!mob || !own || mob.dead || mob.targetId !== me.id) return null;
        return Math.hypot(mob.x - own.x, mob.z - own.z) <= attackRangeM + STEP_M ? 'near' : 'far';
      },
    });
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
          next.autoAttack(message);
        }),
        stats: on(toStats, ({ attackRange }) => void (attackRangeM = attackRange)),
      },
      hears: {
        path: () => next.path(),
        combat_events: ({ events }) => {
          const dead = events.filter(({ killed }) => killed).map(({ dst }) => dst);
          if (dead.length > 0) next.killed(dead);
        },
      },
      // The player ended it himself or attacks something else: the answer to the old one is no news.
      otherIntent(kind) {
        next.intent(kind);
        if (INTENT_RULES[kind].endsAttack) forget();
        else if (kind === 'attack') {
          // Not `forget`: a second `attack` on the target of a running one starts nothing new (`startAutoAttack`).
          asked = true;
          lost = null;
        }
      },
      selfReady: () => next.reset(),
      died() {
        forget();
        next.died();
      },
      roomChanged() {
        forget();
        next.reset();
      },
      frame(nowMs) {
        next.frame(nowMs);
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
