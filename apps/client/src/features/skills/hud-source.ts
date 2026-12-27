/** What the combat HUD reads while it animates: cooldowns, casts, effect rows (M7 §9.4-§9.7). */
import { breaksCasts, type CastsView } from '../../fights/casts';
import type { ShieldView } from '../../fights/shield';
import type { WorldContext } from '../../host/context';
import type { Bag, QuestCasting } from '../../host/tokens';
import { renderCatalog } from '../../render/assets/catalog';
import { goesHow, mobPersonOf } from '../../render/figures/mob-person';
import {
  effectRowModel,
  type ActiveEffect,
  type SkillClientState,
  type Timer,
} from '../../skills/skill-state';
import type { SkillHudSource } from '../../ui/combat-hud';
import { ITEM_COOLDOWN_KEY } from '../../ui/hotbar-item-slot';
import { skillOf } from '../../skills/catalog';
import type { Answers } from '../answers/public';
import { EVENT_WORK } from '../event-chains/public';
import { FIGHTS } from '../fights/public';

/** The skill cooldowns and the shared one of the things under `ITEM_COOLDOWN_KEY` (M4.10). */
const withItems = (
  cooldowns: Readonly<Record<string, Timer>>,
  item: Timer | null,
): Readonly<Record<string, Timer>> =>
  item ? { ...cooldowns, [ITEM_COOLDOWN_KEY]: item } : cooldowns;

const NONE: readonly string[] = [];
const ASKS_NOTHING = { calls: NONE, waits: NONE };

/** R2.1: the shield is one of the own effects, one icon for a skill that also does something else. */
export function withShield(
  effects: readonly ActiveEffect[],
  shield: ShieldView | undefined,
  nowMs: number,
): readonly ActiveEffect[] {
  if (!shield || shield.points <= 0 || shield.skillId === null) return effects;
  const { skillId, remainingMs, totalMs } = shield;
  const endsAtMs = nowMs + remainingMs;
  const same = effects.find((effect) => effect.skillId === skillId);
  if (same && same.endsAtMs >= endsAtMs) return effects;
  return [
    ...effects.filter((effect) => effect !== same),
    { skillId, kind: 'buff', endsAtMs, totalMs, root: false },
  ];
}

export function createHudSource(
  { around, find, me }: Pick<WorldContext, 'around' | 'find' | 'me'>,
  state: SkillClientState,
  bag: Pick<Bag, 'cooldown'>,
  quest: Pick<QuestCasting, 'viewAt'>,
  /** Known once every feature is there. */
  casts: () => CastsView | null,
  /** R3: what a button is now; everything the bar is told goes by its place. */
  answers: Pick<Answers, 'formOf' | 'moments'>,
): SkillHudSource {
  /** The selected entity, null = none or the own character. */
  const target = () => (around.targetId === me.id ? null : around.targetId);
  /**
   * R2.1: the known interrupts, while the target casts something they break. The HUD asks once while the features are created:
   * nobody knows of casts then, and who is around must not be asked yet.
   */
  const calls = (nowMs: number): readonly string[] => {
    const all = casts();
    const id = all && target();
    if (!all || id === null || all.of(id, nowMs)?.interruptible !== true) return NONE;
    return (state.known ?? []).filter((place) => breaksCasts(state.catalog, answers.formOf(place)));
  };
  /**
   * R2.2: the known skills that ask something of the target (`only_if`, a run that needs room): which of them it is ready for now,
   * and which not yet. Weak = by the state, so a moment later than the server knows.
   */
  const asked = (nowMs: number): { calls: readonly string[]; waits: readonly string[] } => {
    const known = (state.known ?? []).flatMap((skillId) => {
      const entry = skillOf(state.catalog, answers.formOf(skillId));
      const run = entry?.effects.find((effect) => effect.kind === 'dash');
      return entry && (entry.onlyIf || run) ? [{ skillId, onlyIf: entry.onlyIf, run }] : [];
    });
    if (known.length === 0) return ASKS_NOTHING;
    const id = target();
    const mob = id === null ? null : around.mob(id);
    if (!mob || mob.dead) return ASKS_NOTHING;
    const [calls, waits]: [string[], string[]] = [[], []];
    for (const { skillId, onlyIf, run } of known) {
      if (onlyIf) {
        // The state rounds up (`hpPercent`): 34.1 % is told as 35.
        const weak = mob.hpPct <= onlyIf.hpBelow * 100;
        const staggers =
          onlyIf.orStaggered && state.effectsOf(id, nowMs).some(({ stagger }) => stagger === true);
        (weak || staggers ? calls : waits).push(skillId);
      } else if (run?.kind === 'dash') {
        const own = me.pose();
        if (own && Math.hypot(mob.x - own.x, mob.z - own.z) < run.minM) waits.push(skillId);
      }
    }
    return { calls, waits };
  };
  const holds = (skillId: string | null): boolean =>
    skillId !== null &&
    skillOf(state.catalog, skillId)?.effects.some(
      (effect) => effect.kind === 'shield' && effect.holdsStaggerS !== undefined,
    ) === true;
  /** R3: a shield that takes whole marks is up, or its button calls and can be pressed: „Uhni!“ would say the opposite. */
  const mayStay = (nowMs: number): boolean => {
    const own = find(FIGHTS)?.shield();
    if (own && own.points > 0 && holds(own.skillId)) return true;
    const waiting = state.cooldownsAt(nowMs);
    return answers
      .moments(nowMs)
      .calls.some(
        (place) =>
          holds(answers.formOf(place)) &&
          state.known?.includes(place) === true &&
          waiting[place] === undefined,
      );
  };
  return {
    shield: () => find(FIGHTS)?.shield().points ?? 0,
    word(nowMs) {
      const word = find(FIGHTS)?.word() ?? null;
      // V1: no shield lasts as long as a glow, onto the crust one goes with it as well.
      return word === 'dodge' && mayStay(nowMs) ? null : word;
    },
    targetGoes() {
      const id = target();
      const mob = id === null ? null : around.mob(id);
      if (mob?.dead !== true) return null;
      const catalog = renderCatalog();
      const how = goesHow(catalog, mob);
      // R3: a shadow is no fire.
      return how === 'fades' && mobPersonOf(catalog, mob.templateId)?.mirror ? 'lies' : how;
    },
    timers(nowMs) {
      const { calls: ready, waits } = asked(nowMs);
      const cast = state.castBarAt(nowMs);
      const own = answers.moments(nowMs, cast?.interrupted === false ? cast : null);
      const now = [...calls(nowMs), ...ready, ...own.calls];
      return {
        cooldowns: withItems(state.cooldownsAt(nowMs), bag.cooldown.at(nowMs)),
        gcd: state.gcdAt(nowMs),
        casting: state.castAt(nowMs)?.skillId ?? null,
        approaching: state.approach?.skillId ?? null, // M4.16
        calls: now,
        waits,
        points: own.points,
      };
    },
    ownCast(nowMs) {
      const cast = state.castBarAt(nowMs);
      const { approach } = state;
      // M4.16: „jdeš na dosah“ where the cast bar will be (an interrupted cast is old news then).
      if (approach && (cast === null || cast.interrupted)) {
        const skillId = answers.formOf(approach.skillId);
        return { skillId, fraction: 1, remainingMs: 0, interrupted: false, walking: true };
      }
      if (cast) return cast;
      const work = quest.viewAt(nowMs); // M6.1
      if (!work || work.interrupted || work.label !== '') return work;
      // R2.3: the quests know no name for the object of an event.
      return { ...work, label: find(EVENT_WORK)?.label() ?? '' };
    },
    selfEffects: (nowMs) =>
      effectRowModel(
        withShield(state.effectsOf(me.id, nowMs), find(FIGHTS)?.shield(), nowMs),
        nowMs,
      ),
    targetEffects: (nowMs) => effectRowModel(state.effectsOf(target(), nowMs), nowMs),
    targetCast(nowMs) {
      const id = target();
      const all = id === null ? null : casts();
      if (id === null || !all) return null;
      const cast = all.of(id, nowMs);
      if (cast) {
        const { skillId, castMs, seenAtMs, interruptible } = cast;
        // Gold or grey only for creatures: nobody interrupts another player.
        const creature = around.mob(id) !== null;
        const breaks = creature ? { interruptible } : {};
        const elapsed = Math.max(nowMs - seenAtMs, 0);
        return {
          skillId,
          fraction: Math.min(elapsed / castMs, 1),
          remainingMs: Math.max(castMs - elapsed, 0),
          interrupted: false,
          ...breaks,
          ...(creature && all.held(id, nowMs) ? { held: true } : {}),
        };
      }
      // R2.1: „Přerušeno“ for a moment.
      const broken = all.brokenOf(id, nowMs);
      if (!broken) return null;
      const { skillId, interruptible } = broken;
      return { skillId, fraction: 1, remainingMs: 0, interrupted: true, interruptible };
    },
  };
}
