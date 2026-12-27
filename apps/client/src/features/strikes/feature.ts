/**
 * What a blow looks like (M3, M7): the swing, the burst of a skill, the number above whoever was hit, „Nepřítel poražen“. After every
 * feature that hears `combat_events`: the 3D world knows by then who struck with what, and whoever reads has stopped. Sounds
 * are earlier (`features/combat`).
 */
import { defineClientFeature } from '../../host/context';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { on } from '../../host/messages';
import { toLevelUp } from '../../net/progress-messages';
import { floatingTextsFor } from '../../render/combat-fx';
import { skillOf } from '../../skills/catalog';
import { MOVE_NOTICE_MS } from '../../ui';
import { BURNS } from '../hazards/public';
import { SKILLS } from '../skills/public';

export const strikesFeature = defineClientFeature({
  id: 'strikes',
  after: ['combat', 'effects', 'fame', 'hazards', 'skills'],
  create({ around, find, me, notice, t, use, world }) {
    const { catalog } = use(SKILLS);
    const burns = find(BURNS);
    const ownFights = new Set(bakedEncounterGuide().map(({ mob }) => mob));
    /** The notice of a new level stands: the one of the kill in the same tick must not hide it. */
    let levelUpAtMs = Number.NEGATIVE_INFINITY;
    return {
      messages: { level_up: on(toLevelUp, () => void (levelUpAtMs = performance.now())) },
      hears: {
        combat_events({ events }) {
          for (const event of events) {
            // R2.1: a blow that a shield took whole touches no body: like a miss, but for the shell and the number.
            const lands = !event.miss && !(event.dmg <= 0 && (event.absorbed ?? 0) > 0);
            // Ticks over time and heals are no swings, and where the ground burns nobody swung.
            if (event.hazard !== undefined) {
              world?.showBurn(event.dst);
              if (event.dst === me.id) burns?.burned();
            } else if (event.heal !== true && event.periodic !== true)
              world?.showSwing(event.src, event.dst, !lands);
            if (event.skill !== undefined && lands && event.periodic !== true)
              world?.showSkillImpact(event.dst, skillOf(catalog, event.skill)?.vfx ?? 'physical');
            for (const { i18nKey, params, plain, kind } of floatingTextsFor(event, me.id)) {
              const text = i18nKey ? t(i18nKey, params) : (plain ?? '');
              world?.showFloatingText(event.dst, text, kind);
            }
            if (!event.killed || event.src !== me.id) continue;
            const victim = around.mob(event.dst);
            // R2.4: a fight of one's own ends in its own words (`features/encounters`): one notice hides the other.
            if (victim && ownFights.has(victim.templateId)) continue;
            if (victim && performance.now() - levelUpAtMs >= MOVE_NOTICE_MS)
              notice('ui.combat.you_killed', { name: t(victim.nameKey) });
          }
        },
      },
    };
  },
});
