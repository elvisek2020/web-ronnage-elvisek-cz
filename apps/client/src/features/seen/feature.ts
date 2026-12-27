/**
 * P2 to P4 (docs/modules/client-shoals.md „Co je vidět“): one line, on the screen and in the diary, right after a point of a quest object was used: what one saw from the
 * lantern, what is cut into the stick, which word the stone says. The words are `quest_seen.<object>.<how many of its points were used>`; an object without them is as
 * silent as ever.
 */
import { defineClientFeature } from '../../host/context';
import { QUESTS_IN_TALK } from '../npc/public';
import { seenKey, usedSince, usesNow, type UseNow } from './model';

export const seenFeature = defineClientFeature({
  id: 'seen',
  after: ['quests'],
  create({ find, journal, notice, t }) {
    let known: readonly UseNow[] | null = null;
    let stop: (() => void) | null = null;
    const look = () => {
      const log = find(QUESTS_IN_TALK)?.store;
      const now = log ? usesNow(log) : null;
      // A closed log says nothing, and the first word of an open one is no news.
      if (!now) return;
      const news = known ? usedSince(known, now) : [];
      known = now;
      for (const one of news) {
        const i18nKey = seenKey(one);
        if (t(i18nKey) === i18nKey) continue;
        notice(i18nKey);
        journal({ i18nKey });
      }
    };
    return {
      selfReady() {
        known = null;
        stop ??= find(QUESTS_IN_TALK)?.store.subscribe(look) ?? null;
        look();
      },
      dispose: () => stop?.(),
    };
  },
});
