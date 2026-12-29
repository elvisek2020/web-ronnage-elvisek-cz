/**
 * What belongs to the own fight and draws nothing: the sounds of the blows; the next attacker takes the place of the own target
 * that died (`next-target.ts`); a fight that began with a skill goes on (`opener.ts`); whether an attack is the player's own, for the first-steps guide; and why the auto-attack ended
 * by itself (`auto_attack` with `target_lost`) although the target is alive and in sight: the server found no way to it, and
 * without a word it looks as if the key did nothing.
 */
import type { StatsMessage } from '@ronnage/protocol';
import { defineClientFeature } from '../../host/context';
import { INTENT_RULES } from '../../host/intents';
import { on } from '../../host/messages';
import { AIM, FIRST_STEPS } from '../../host/tokens';
import { toAutoAttack } from '../../net/combat-messages';
import { renderCatalog } from '../../render/assets/catalog';
import { goesHow } from '../../render/figures/mob-person';
import { toStats } from '../../net/progress-messages';
import { collectHudOccluders } from '../../ui/hud-occluders';
import { attackerOrder } from '../../util/tab-target';
import { NextTarget } from './next-target';
import { Opener } from './opener';
import { OWN_STATS } from './public';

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
  create({ around, audio, world, notice, me, hud, provide, settings, use }) {
    const aim = use(AIM);
    const guide = use(FIRST_STEPS);
    let attackRangeM = 0;
    let stats: StatsMessage | null = null;
    provide(OWN_STATS, { now: () => stats });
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
    let casting = false;
    const opener = new Opener({
      ...aim,
      on: () => !me.dead,
      now: () => performance.now(),
      casting: () => casting || aim.helping(),
      fighting: () => me.fighting,
      reach(id) {
        const mob = world?.mobSnapshot(id);
        const own = me.pose();
        if (!mob || !own || mob.dead) return null;
        return Math.hypot(mob.x - own.x, mob.z - own.z) <= attackRangeM + STEP_M ? 'near' : 'far';
      },
    });
    /** Attacked now, as the server says. */
    let target: number | null = null;
    let lost: { readonly id: number; readonly atMs: number } | null = null;
    /** An `attack` went out and no start came since. */
    let asked = false;
    let quietUntilMs = 0;
    /**
     * The player ordered an attack or a skill and nothing else since. The server attacks again by itself after a step aside
     * out of a mark (R2.1, docs/milestones/R2.md §2.3): that is not the first attack of a beginner.
     */
    let ordered = false;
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
          if (target !== null && ordered) guide.attacked();
          next.autoAttack(message);
          opener.autoAttack(message.target);
        }),
        stats: on(toStats, (message) => {
          stats = message;
          attackRangeM = message.attackRange;
          // The words on the buttons say what a skill does in these hands.
          hud.combat.setSkillContext({ own: message });
        }),
      },
      hears: {
        path: () => next.path(),
        combat_events: (message) => {
          const { events } = message;
          // M7: heals have no sound of a hit.
          const heard = events.filter(({ heal }) => heal !== true);
          // R2.2: whoever runs off beaten (or goes out like a fire, R2.4) does not die: no cry.
          const runsOff = ({ dst, killed }: (typeof events)[number]) => {
            const mob = killed ? around.mob(dst) : null;
            return mob !== null && goesHow(renderCatalog(), mob) !== null;
          };
          const told = heard.map((event) => (runsOff(event) ? { ...event, killed: false } : event));
          if (told.length > 0)
            audio.combatEvents(
              { ...message, events: told },
              me.id,
              (id) => around.player(id) ?? around.mob(id),
            );
          const dead = events.filter(({ killed }) => killed).map(({ dst }) => dst);
          if (dead.length > 0) next.killed(dead);
          const own = events.filter(
            ({ src, skill, killed }) => src === me.id && skill !== undefined && !killed,
          );
          if (own.length > 0) opener.struck(own.map(({ dst }) => dst));
        },
      },
      // The player ended it himself or attacks something else: the answer to the old one is no news.
      otherIntent(kind) {
        next.intent(kind);
        opener.intent(kind);
        if (kind === 'attack' || kind === 'skill' || kind === 'skill_walk') ordered = true;
        else if (INTENT_RULES[kind].endsAttack) ordered = false;
        if (INTENT_RULES[kind].endsAttack) forget();
        else if (kind === 'attack') {
          // Not `forget`: a second `attack` on the target of a running one starts nothing new (`startAutoAttack`).
          asked = true;
          lost = null;
        }
      },
      selfReady() {
        casting = false;
        next.reset();
        opener.reset();
      },
      selfChanged(self) {
        casting = self.casting !== '';
      },
      died() {
        forget();
        opener.reset();
        next.died();
      },
      roomChanged() {
        forget();
        casting = false;
        next.reset();
        opener.reset();
      },
      frame(nowMs) {
        next.frame(nowMs);
        opener.frame(nowMs);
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
