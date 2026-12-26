/**
 * The answer to „Až se setmí, co uděláš?“ (R3, docs/milestones/R3.md, ADR 0093, docs/modules/client-answers.md): keeps what the server says
 * (`ANSWERS`), knows when a changed button has its moment, and gives staff a card in „Správa hry“. The bar and the book (`skills`) and the
 * button under the thumb (`touch`) ask it; itself it asks nobody while it is created, so it stands before them.
 */
import type { BranchAnswer } from '@ronnage/content-schema';
import { bakedBranchGuide } from '../../answers/branch-guide';
import { setOwnBranchKey } from '../../answers/branch-name';
import { BranchStore } from '../../answers/branch-store';
import { isLampFight } from '../../answers/lamp';
import { learnStrip } from '../../answers/learn';
import { bakedMarkBlows } from '../../answers/mark-blows';
import { holdsNow, POINTS_THAT_CALL, RuneCount } from '../../answers/moments';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toBranchRejected, toBranchState } from '../../net/branch-messages';
import { toProgress } from '../../net/progress-messages';
import { renderCatalog } from '../../render/assets/catalog';
import { setMirrored } from '../../render/figures/mirror-state';
import { SecondShadows, type ShadowOwner } from '../../render/second-shadow';
import { createLearnStrip } from '../../ui/learn-strip';
import { addSuperCard } from '../../ui/admin/super-cards';
import { createAnswerCard, type AnswerCard } from '../../ui/admin/answer-card';
import { OWN_STATS } from '../combat/public';
import { FIGHTS } from '../fights/public';
import { ANSWERS, type AnswerMoments, type OwnCastNow } from './public';

const NO_MOMENTS: AnswerMoments = { calls: [], points: {} };

export const answersFeature = defineClientFeature({
  id: 'answers',
  create(ctx) {
    const { around, character, find, hud, me, notice, provide, send, t, world } = ctx;
    const catalog = ctx.skillCatalog;
    /** Some creature of this build is the shadow of whoever fights it. */
    const hasShadowFight = bakedEncounterGuide().some(isLampFight);
    const store = new BranchStore(bakedBranchGuide(), character.classId);
    const runes = new RuneCount(catalog);
    const blows = bakedMarkBlows();

    /** Everybody in sight with an answer, as the state has it: also one that staff lent itself, never one of the trial. */
    const answered = new Map<number, BranchAnswer>();
    const nameKeyOf = (classId: string, answer: BranchAnswer) =>
      store.guide?.classes[classId]?.[answer].name_key ?? null;
    const showTarget = (id: number | null) => {
      const player = id === null || id === me.id ? null : around.player(id);
      const key = player?.answer ? nameKeyOf(player.classId, player.answer) : null;
      const className = player ? t(`${player.classId}.name`) : '';
      hud.combat.setTargetBranch(key && t('ui.branch.of_class', { className, name: t(key) }));
    };
    let shadows: SecondShadows | null = null;
    /** Made with the first answer in sight. */
    const showShadows = () => {
      const palette = renderCatalog()?.visuals.effects?.palettes.second_shadow;
      if (shadows || !palette || answered.size === 0) return;
      const owners = () => [...answered].flatMap(([id, answer]) => ownerOf(id, answer) ?? []);
      shadows = world?.addLayer((ctx) => new SecondShadows(ctx, { owners, palette })) ?? null;
    };
    const ownerOf = (id: number, answer: BranchAnswer): ShadowOwner | null => {
      const body = around.player(id);
      if (!body || body.dead) return null;
      const own = id === me.id;
      const { heading, x, z } = (own && me.pose()) || body;
      return { id, answer, x, z, heading, own };
    };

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
    // R3.2: only where somebody can answer at all.
    const strip = store.guide?.question
      ? createLearnStrip({ t, catalog, learn: (rank) => void send('branch_learn', { rank }) })
      : null;
    let sp: number | null = null;
    const showStrip = () =>
      strip?.show(learnStrip(store.guide, character.classId, store.state(), sp), sp);
    provide(ANSWERS, Object.assign(store, { moments, strip: strip?.element ?? null }));
    // The panel is built anew whenever it opens; the last card is the one on screen.
    let card: AnswerCard | null = null;
    const noCard = addSuperCard(({ command }) => {
      card = createAnswerCard({ t, answers: store, classId: character.classId, command });
      return card?.element ?? null;
    });
    store.onChange(() => {
      card?.render();
      showStrip();
    });

    return {
      messages: {
        branch_state: on(toBranchState, (state) => store.tell(state)),
        branch_rejected: on(toBranchRejected, ({ i18nKey }) => notice(i18nKey)),
        // The core reads it too: level and experience.
        progress: on(toProgress, (progress) => {
          ({ sp } = progress);
          showStrip();
        }),
      },
      hears: {
        combat_events({ events }) {
          const nowMs = performance.now();
          for (const event of events) if (event.src === me.id) runes.hit(event, nowMs);
        },
      },
      bodyChanged(body) {
        if ('templateId' in body) return;
        const { answer, classId, id } = body;
        if (id === me.id) {
          setOwnBranchKey(answer ? nameKeyOf(classId, answer) : null);
          if (hasShadowFight) setMirrored(body);
        }
        if (answered.get(id) === answer) return;
        if (answer) answered.set(id, answer);
        else answered.delete(id);
        showShadows();
        if (id === around.targetId) showTarget(id);
      },
      bodyGone: (id) => void answered.delete(id),
      targetChanged: showTarget,
      selfReady: () => store.clear(),
      roomChanged() {
        store.clear();
        runes.clear();
        answered.clear();
      },
      dispose() {
        noCard();
        if (shadows) world?.removeLayer(shadows);
        setOwnBranchKey(null);
        setMirrored(null);
      },
    };
  },
});
