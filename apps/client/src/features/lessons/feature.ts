/**
 * R3 (docs/modules/client-answers.md „Záložka Odpověď“, ADR 0093, addendum): the next button of the own answer is learned from whoever teaches it, today
 * Alžběta: the tab in the talk with her, the button that is asked for there, the sign over her head while the points are enough, and one notice in the moment
 * they become so (P6: for a rule behind a button points and level). Without such a person in the build (nobody is asked) there is none of it.
 */
import { becameEnough, isAffordable, type Lesson, nextRuleOf } from '../../answers/learn';
import { LessonNet, type LessonOutcome } from '../../answers/lesson-net';
import { defineClientFeature } from '../../host/context';
import { BAG, PEOPLE } from '../../host/tokens';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { createLessonTab, type LessonTab } from '../../ui/answers';
import { ANSWERS } from '../answers/public';
import { OWN_STATS } from '../combat/public';
import { NPC_TALK } from '../npc/public';

/** Two sentences (ms). */
const ENOUGH_MS = 8000;

export const lessonsFeature = defineClientFeature({
  id: 'lessons',
  after: ['answers', 'npc'],
  create(ctx) {
    const { hud, notice, t } = ctx;
    const teachers = new Set(
      Object.values(bakedNpcGuide()?.zones ?? {})
        .flat()
        .filter((person) => person.answers === true)
        .map(({ id }) => id),
    );
    if (teachers.size === 0) return {};
    const answers = ctx.use(ANSWERS);
    const bag = ctx.use(BAG);
    const people = ctx.use(PEOPLE);
    let tab: LessonTab | null = null;
    let seen: Lesson | null = null;

    const settled = (outcome: LessonOutcome) => {
      if (tab) tab.settled(outcome);
      else if (outcome.kind === 'refused') notice(outcome.i18nKey);
    };
    const net = new LessonNet({
      ...{ send: ctx.send, inventory: bag.net, budget: bag.budget, settled },
    });
    answers.takeRefusals((message) => net.refused(message));
    const stop = answers.onLesson((lesson) => {
      net.told(answers.state());
      tab?.refresh();
      for (const npcId of teachers) people.layer.setTeaches(npcId, isAffordable(lesson));
      if (lesson && becameEnough(seen, lesson)) {
        // P6: a rule is no button.
        const what = nextRuleOf(lesson) ? 'enough_deeper' : 'enough';
        hud.showNotice(`ui.branch.learn.${what}`, {}, ENOUGH_MS);
      }
      seen = lesson;
    });

    ctx.use(NPC_TALK).registerTab({
      id: 'answer',
      offers: (npcId) => teachers.has(npcId) && answers.lesson() !== null,
      calls: () => (isAffordable(answers.lesson()) ? t('ui.branch.learn.next') : null),
      mount(npcId, host) {
        const it = createLessonTab({
          ...{ t, npcId, host, net, catalog: ctx.skillCatalog, lesson: answers.lesson },
          own: () => ctx.find(OWN_STATS)?.now() ?? null,
          learned() {
            ctx.audio.ui('quest_progress');
            people.layer.gesture(npcId, 'yes');
          },
        });
        tab = it;
        return Object.assign(it, { destroy: () => void (tab = null) });
      },
    });

    const forget = () => net.reset();
    return {
      selfReady: forget,
      roomChanged: forget,
      dispose() {
        stop();
        forget();
      },
    };
  },
});
