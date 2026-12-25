/**
 * Looks of the actions (docs/modules/client-effects.md): tells the 3D world what the core does not pass on: who struck whom with
 * what, which effects began, and how a quest goes on. It draws nothing itself.
 */
import type { FxMoment } from '@ronnage/content-schema';
import type { QuestChange } from '@ronnage/protocol';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toQuestUpdate } from '../../net/quest-messages';
import { toEffects } from '../../net/skill-messages';

const QUEST_MOMENTS: Readonly<Record<QuestChange, FxMoment | null>> = {
  accepted: 'quest_accepted',
  stage: 'quest_step',
  progress: 'quest_count',
  abandoned: null,
};

export const effectsFeature = defineClientFeature({
  id: 'effects',
  create: ({ world }) => ({
    // Before the core shows the swings of the same message.
    hears: { combat_events: ({ events }) => world?.showStrikes(events) },
    messages: {
      effects: on(toEffects, (message) => world?.showEffects(message)),
      quest_update: on(toQuestUpdate, ({ change }) => {
        const moment = QUEST_MOMENTS[change];
        if (moment) world?.showOwnMoment(moment);
      }),
    },
  }),
});
