/**
 * Looks of the actions (docs/modules/client-effects.md): tells the 3D world what nobody else passes on: who struck whom with
 * what, which effects began, and how a quest goes on. It draws nothing itself. R2.1: the own shield counts as one of the own
 * effects; the server tells of it on a way of its own.
 */
import type { FxMoment } from '@ronnage/content-schema';
import type { EffectsMessage, QuestChange } from '@ronnage/protocol';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toQuestUpdate } from '../../net/quest-messages';
import { FIGHTS } from '../fights/public';

const QUEST_MOMENTS: Readonly<Record<QuestChange, FxMoment | null>> = {
  accepted: 'quest_accepted',
  stage: 'quest_step',
  progress: 'quest_count',
  abandoned: null,
};

export const effectsFeature = defineClientFeature({
  id: 'effects',
  after: ['skills'],
  create({ find, me, world }) {
    /** The last list of the own effects, and when it came. */
    let own: { readonly list: EffectsMessage['list']; readonly atMs: number } | null = null;
    /** The skill whose shield is shown. */
    let shielded: string | null = null;
    const shieldNow = () => find(FIGHTS)?.shield() ?? null;
    const showOwn = (entity: number, nowMs: number) => {
      const passedMs = own ? nowMs - own.atMs : 0;
      const list = (own?.list ?? [])
        .map((effect) => ({ ...effect, remainingMs: effect.remainingMs - passedMs }))
        .filter(({ remainingMs }) => remainingMs > 0);
      const shield = shieldNow();
      if (shield !== null && shield.skillId !== null) {
        const { remainingMs, skillId, totalMs } = shield;
        list.push({ skillId, kind: 'buff', remainingMs, totalMs });
      }
      world?.showEffects({ entity, list });
    };
    const forget = () => {
      own = null;
      shielded = null;
    };
    // The server tells of the effects of the chosen target only, so nobody would say when those of another one end.
    let target: number | null = null;
    /** The target, once it carries a sign. */
    let marked: number | null = null;
    return {
      hears: {
        // Before `strikes` shows the swings of the same message.
        combat_events: ({ events }) => world?.showStrikes(events),
        effects(message) {
          if (message.entity !== me.id) {
            // A list of the one before may still have been on its way.
            if (message.entity !== target) return;
            marked = message.list.length > 0 ? target : null;
            return world?.showEffects(message);
          }
          own = { list: message.list, atMs: performance.now() };
          if (shielded === null) world?.showEffects(message);
          else showOwn(message.entity, own.atMs);
        },
        // The shield goes with the next frame: only that one takes its shell away.
        died: () => void (own = null),
      },
      messages: {
        quest_update: on(toQuestUpdate, ({ change }) => {
          const moment = QUEST_MOMENTS[change];
          if (moment) world?.showOwnMoment(moment);
        }),
      },
      targetChanged(id) {
        target = id;
        if (marked === null || marked === id) return;
        world?.showEffects({ entity: marked, list: [] });
        marked = null;
      },
      selfReady: forget,
      roomChanged() {
        forget();
        target = marked = null;
      },
      frame(nowMs) {
        const skillId = shieldNow()?.skillId ?? null;
        if (skillId === shielded || me.id === null) return;
        shielded = skillId;
        showOwn(me.id, nowMs);
      },
    };
  },
});
