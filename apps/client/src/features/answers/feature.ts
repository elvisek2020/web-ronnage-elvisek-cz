/**
 * The answer to „Až se setmí, co uděláš?“ (R3, docs/milestones/R3.md, ADR 0093, docs/modules/client-answers.md): keeps what the server says
 * (`ANSWERS`), knows when a changed button has its moment, and gives staff a card in „Správa hry“. The bar and the book (`skills`) and the
 * button under the thumb (`touch`) ask it; itself it asks nobody while it is created, so it stands before them.
 */
import type { BranchAnswer } from '@ronnage/content-schema';
import type { BranchRejectedMessage, EffectsMessage } from '@ronnage/protocol';
import { bakedBranchGuide } from '../../answers/branch-guide';
import { setOwnBranchKey } from '../../answers/branch-name';
import { BranchStore } from '../../answers/branch-store';
import { isLampFight } from '../../answers/lamp';
import { lessonOf, type Lesson } from '../../answers/learn';
import { bakedMarkBlows } from '../../answers/mark-blows';
import {
  holdsNow,
  NO_RULES,
  type OwnRules,
  POINTS_THAT_CALL,
  RuneCount,
} from '../../answers/moments';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { Signal } from '../../host/signal';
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
    const { around, character, find, hud, me, notice, provide, t, world } = ctx;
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

    /** The last list of the own effects, and when it came: the server tells the whole one whenever it changes. */
    let own: { readonly list: EffectsMessage['list']; readonly atMs: number } | null = null;
    /** P6: what of it belongs to a rule of the own answer. */
    let rules: OwnRules = NO_RULES;
    const readRules = () => {
      if (!own) return void (rules = NO_RULES);
      const { atMs, list } = own;
      const until = (form: string | null) =>
        Math.max(
          0,
          ...list.flatMap(({ kind, remainingMs, skillId }) =>
            kind === 'buff' && skillId === form ? [atMs + remainingMs] : [],
          ),
        );
      rules = {
        oneRuneUntilMs: until(store.formWith('one_rune_is_enough')),
        swiftUntilMs: until(store.formWith('next_cast_at_once')),
      };
    };
    const forgetEffects = () => {
      own = null;
      readRules();
    };
    const ownStats = () => find(OWN_STATS)?.now() ?? null;
    const moments = (nowMs: number, cast: OwnCastNow | null = null): AnswerMoments => {
      const changed = store.changed();
      if (changed.length === 0) return NO_MOMENTS;
      const at = me.dead ? null : me.pose();
      const marks = find(FIGHTS)?.marks.all(nowMs) ?? [];
      const body = ownStats();
      const calls: string[] = [];
      const points: Record<string, number> = {};
      for (const { form, place } of changed) {
        const landsInMs = cast?.skillId === form ? cast.remainingMs : undefined;
        const counted = runes.of(form, around.targetId, nowMs, landsInMs, rules);
        if (counted !== null) points[place] = counted;
        const isTime =
          (counted ?? 0) >= POINTS_THAT_CALL ||
          holdsNow(catalog, blows, form, body, at, marks, nowMs);
        if (isTime) calls.push(place);
      }
      return { calls, points };
    };
    // R3.2: only where somebody can answer at all.
    const strip = store.guide?.question ? createLearnStrip({ t, catalog, own: ownStats }) : null;
    let sp: number | null = null;
    let level: number | null = null;
    const lessons = new Signal<[Lesson | null]>();
    const lesson = () => lessonOf(store.guide, character.classId, store.state(), sp, level);
    const showLesson = () => {
      if (!strip) return;
      const now = lesson();
      strip.show(now);
      lessons.emit(now);
    };
    /** Whoever teaches the buttons (`features/lessons`) says it in the talk. */
    let saysRefusal: (message: BranchRejectedMessage) => boolean = () => false;
    provide(
      ANSWERS,
      Object.assign(store, {
        ...{ moments, lesson, onLesson: lessons.on, strip: strip?.element ?? null },
        takeRefusals: (listener: typeof saysRefusal) => void (saysRefusal = listener),
      }),
    );
    // The panel is built anew whenever it opens; the last card is the one on screen.
    let card: AnswerCard | null = null;
    const noCard = addSuperCard(({ command }) => {
      card = createAnswerCard({ t, answers: store, classId: character.classId, command });
      return card?.element ?? null;
    });
    store.onChange(() => {
      readRules();
      card?.render();
      showLesson();
    });

    return {
      messages: {
        branch_state: on(toBranchState, (state) => store.tell(state)),
        branch_rejected: on(toBranchRejected, (message) => {
          if (!saysRefusal(message)) notice(message.i18nKey);
        }),
        // The core reads it too: level and experience.
        progress: on(toProgress, (progress) => {
          ({ sp, level } = progress);
          showLesson();
        }),
      },
      hears: {
        combat_events({ events }) {
          const nowMs = performance.now();
          for (const event of events) if (event.src === me.id) runes.hit(event, nowMs);
        },
        // The words on the card say what a button does in these hands.
        stats: () => strip?.show(lesson()),
        effects({ entity, list }) {
          if (entity !== me.id) return;
          own = { list, atMs: performance.now() };
          readRules();
        },
        died: forgetEffects,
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
        forgetEffects();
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
