/**
 * The answer to „Až se setmí, co uděláš?“ (R3, docs/milestones/R3.md, ADR 0093, docs/modules/client-answers.md): keeps what the server says
 * (`ANSWERS`), knows when a changed button has its moment, and gives staff a card in „Správa hry“. The bar and the book (`skills`) and the
 * button under the thumb (`touch`) ask it; itself it asks nobody while it is created, so it stands before them.
 */
import { bakedBranchGuide } from '../../answers/branch-guide';
import { BranchStore } from '../../answers/branch-store';
import { bakedMarkBlows } from '../../answers/mark-blows';
import { holdsNow, POINTS_THAT_CALL, RuneCount } from '../../answers/moments';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toBranchRejected, toBranchState } from '../../net/branch-messages';
import { addSuperCard } from '../../ui/admin/super-cards';
import { createAnswerCard, type AnswerCard } from '../../ui/admin/answer-card';
import { OWN_STATS } from '../combat/public';
import { FIGHTS } from '../fights/public';
import { ANSWERS, type AnswerMoments, type OwnCastNow } from './public';

const NO_MOMENTS: AnswerMoments = { calls: [], points: {} };

export const answersFeature = defineClientFeature({
  id: 'answers',
  create({ around, character, find, me, notice, provide, skillCatalog: catalog, t }) {
    const store = new BranchStore(bakedBranchGuide(), character.classId);
    const runes = new RuneCount(catalog);
    const blows = bakedMarkBlows();

    const moments = (nowMs: number, cast: OwnCastNow | null = null): AnswerMoments => {
      const changed = store.changed();
      if (changed.length === 0) return NO_MOMENTS;
      const at = me.dead ? null : me.pose();
      const marks = find(FIGHTS)?.marks.all(nowMs) ?? [];
      const body = find(OWN_STATS)?.now() ?? null;
      const calls: string[] = [];
      const points: Record<string, number> = {};
      for (const { form, place } of changed) {
        const landsInMs = cast?.skillId === form ? cast.remainingMs : undefined;
        const counted = runes.of(form, around.targetId, nowMs, landsInMs);
        if (counted !== null) points[place] = counted;
        const isTime =
          (counted ?? 0) >= POINTS_THAT_CALL ||
          holdsNow(catalog, blows, form, body, at, marks, nowMs);
        if (isTime) calls.push(place);
      }
      return { calls, points };
    };
    provide(ANSWERS, Object.assign(store, { moments }));
    // The panel is built anew whenever it opens; the last card is the one on screen.
    let card: AnswerCard | null = null;
    const noCard = addSuperCard(({ command }) => {
      card = createAnswerCard({ t, answers: store, classId: character.classId, command });
      return card?.element ?? null;
    });
    store.onChange(() => card?.render());

    return {
      messages: {
        branch_state: on(toBranchState, (state) => store.tell(state)),
        branch_rejected: on(toBranchRejected, ({ i18nKey }) => notice(i18nKey)),
      },
      hears: {
        combat_events({ events }) {
          const nowMs = performance.now();
          for (const event of events) if (event.src === me.id) runes.hit(event, nowMs);
        },
      },
      selfReady: () => store.clear(),
      roomChanged() {
        store.clear();
        runes.clear();
      },
      dispose: noCard,
    };
  },
});
