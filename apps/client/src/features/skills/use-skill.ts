/** `skill_use` of the own character (M7 §9, M4.16; docs/modules/client-skills.md). */
import type { SkillCatalogEntry } from '@ronnage/content-schema';
import type { WorldContext } from '../../host/context';
import type { Steering } from '../../host/tokens';
import { buttonOf, type FormOf } from '../../skills/catalog';
import type { SkillClientState } from '../../skills/skill-state';
import { skillKnown } from '../../ui/action-bar';
import { READY_SLACK_MS } from './bar';

/** Client side of the rate limit of `skill_use` (server: 5/s). */
const SENDS_PER_SECOND = 4;
/** This much (m) over the range of a skill the character surely walks first. */
const WALK_SLACK_M = 1.5;

/** Whom the skill aims at: a refusal, an enemy, or somebody to help (undefined = the server takes the own character). */
type Aim =
  | { readonly refused: string }
  | { readonly enemy: number; readonly walks: boolean }
  | { readonly friend: number | undefined };

/**
 * Obvious refusals are answered here with the texts of the server's `skill_rejected` (not learned, no or wrong target,
 * casting, cooldown); everything else is decided by the server. Enemy skills aim at the current target (a living mob), ally
 * skills at a selected player, else at the own character. R3: `skillId` is the place of the bar, everything but „is it known?“ and the cooldown is
 * asked of what the button is now.
 */
export function createSkillUse(
  { around, intents, me, notice, send }: WorldContext,
  state: SkillClientState,
  steering: Pick<Steering, 'release'>,
  formOf: FormOf,
): (skillId: string) => void {
  let sentAtMs = Number.NEGATIVE_INFINITY;

  const aimOf = (entry: SkillCatalogEntry): Aim => {
    const { targetId } = around;
    if (entry.target !== 'enemy') {
      // R3 `weakest`: it finds its friend by itself.
      const chooses = entry.target === 'ally' && entry.ally === undefined;
      const player = chooses && targetId !== null && around.player(targetId);
      return { friend: player && !player.dead ? player.id : undefined };
    }
    if (targetId === null) return { refused: 'error.skill_no_target' };
    const target = around.mob(targetId);
    if (!target) return { refused: 'error.skill_invalid_target' };
    if (target.dead) return { refused: 'error.target_dead' };
    // Out of range the character walks there first; the global cooldown counts on arrival.
    const self = me.id === null ? null : around.player(me.id);
    const metres = self ? Math.hypot(target.x - self.x, target.z - self.z) : 0;
    return { enemy: target.id, walks: metres > entry.rangeM + WALK_SLACK_M };
  };

  return (skillId) => {
    if (!me.online || me.id === null) return;
    const entry = buttonOf(state.catalog, skillId, formOf);
    if (!entry) return;
    if (!skillKnown({ known: state.known, level: me.level }, skillId, entry.levelRequired)) {
      notice('error.skill_level');
      return;
    }
    const now = performance.now();
    if (state.castAt(now) !== null) {
      notice('error.skill_casting');
      return;
    }
    const aim = aimOf(entry);
    if ('refused' in aim) {
      notice(aim.refused);
      return;
    }
    if ('enemy' in aim) {
      // On the way already: another press changes nothing.
      const { approach } = state;
      if (
        approach?.skillId === skillId &&
        approach.targetId === aim.enemy &&
        approach.seq === intents.latest
      )
        return;
    }
    const walks = 'enemy' in aim && aim.walks;
    // A little slack: the server's own timer may already have run out.
    const cooldown = state.cooldownOf(skillId, now) ?? (walks ? null : state.gcdAt(now));
    if (cooldown && cooldown.remainingMs > READY_SLACK_MS) {
      notice('error.skill_cooldown');
      return;
    }
    if (now - sentAtMs < 1000 / SENDS_PER_SECOND) return;
    // The server stops the character for the cast anyway.
    if (entry.castTimeS > 0) steering.release();
    if ('enemy' in aim) {
      const { enemy } = aim;
      const sent = intents.start('skill', (seq) =>
        send('skill_use', { skillId, targetId: enemy, seq }),
      );
      if (sent !== null) sentAtMs = now;
      return;
    }
    const { friend } = aim;
    if (!send('skill_use', friend === undefined ? { skillId } : { skillId, targetId: friend }))
      return;
    sentAtMs = now;
    if (entry.castTimeS > 0) state.aidAskedMs = now;
  };
}
