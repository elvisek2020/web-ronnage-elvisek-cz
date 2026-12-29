/**
 * R3 (docs/milestones/R3.md §7.3, docs/modules/client-answers.md): the old lamp on the top of Černá Hláska, one object of two fights. A click or the key opens
 * its card, never a fight; by the rules of a totem (docs/modules/client-fame.md): not in a fight, and a blow, a walk away or an own fight closes
 * it. A content without the lamp (R3.1): nothing. The fights themselves belong to `encounters`, the answer to `answers`.
 */
import type { BranchAnswer } from '@ronnage/content-schema';
import { nextRankOf } from '@ronnage/shared';
import { lampCard, lampOf, type LampCard } from '../../answers/lamp';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { ENDS_READING, readingEnds } from '../../fame/totem-visit';
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { KEY_ORDER } from '../../host/parts';
import { BAG } from '../../host/tokens';
import { metresTo, SpotVisit, type Spot } from '../../input/spot-visit';
import { isTouchMode } from '../../input/touch-mode';
import { LampStage } from '../../render/lamp-stage';
import { PICK_IDS } from '../../render/pick-ids';
import { LAMP_FIGHT_KEYS } from '../../ui/encounter-banner-model';
import { createLampHud } from '../../ui/lamp/lamp-hud';
import { ANSWERS } from '../answers/public';
import { OWN_STATS } from '../combat/public';
import { ENCOUNTERS } from '../encounters/public';
import { QUESTS_IN_TALK } from '../npc/public';
import { SKILLS } from '../skills/public';

/** The card stays open this much farther than the lamp is used from (m). */
const LEAVE_M = 3;
/** How often an open card is compared with the log, the bag and the bar (ms). */
const LOOK_MS = 200;

interface Lamp extends Spot {
  readonly index: number;
}

export const lampFeature = defineClientFeature({
  id: 'lamp',
  after: ['answers', 'encounters', 'quests', 'skills'],
  create(ctx) {
    const { audio, character, find, hud, items, me, notice, send, t, use, walk, world } = ctx;
    const encounters = bakedEncounterGuide();
    if (!encounters.some(({ object }) => object.model === 'old_lamp')) return {};
    const answers = use(ANSWERS);
    const skills = use(SKILLS);
    const bag = use(BAG);
    const fights = use(ENCOUNTERS);
    const log = find(QUESTS_IN_TALK)?.store ?? null;
    const candleId = answers.guide?.question?.candle ?? '';
    let lamp: Lamp | null = null;
    let left = false;

    const candles = () =>
      [...bag.model.entries()].reduce(
        (sum, { itemId, qty }) => sum + (itemId === candleId ? qty : 0),
        0,
      );
    const read = (): LampCard | null =>
      lampCard({
        ...{ guide: answers.guide, classId: character.classId, encounters, log },
        ...{ own: answers.state()?.answer ?? null, rank: answers.state()?.rank ?? 0 },
        ...{ candles: candles(), bar: hud.combat.entries },
      });
    /** It asks this character now: not while his own fight runs. */
    let card: LampCard | null = null;
    const asks = () => (lamp !== null && fights.own() === null && card !== null ? lamp : null);

    const view = createLampHud({
      ...{ t, slot: ctx.slot, catalog: skills.catalog, needsBar: () => !isTouchMode() },
      own: () => find(OWN_STATS)?.now() ?? null,
      candleIcon: items?.items[candleId]?.icon ?? 'gem',
      tryIt: ({ fight }) => void send('encounter_start', { id: fight }),
      answer: (answer: BranchAnswer) => void send('branch_choose', { answer }),
      toBar: (place) => skills.bar.add({ type: 'skill', id: place }),
      sounds: { open: () => audio.ui('menu_open'), close: () => audio.ui('menu_close') },
      changed(open) {
        if (open) ctx.windows.opened('lamp');
        else {
          if (!left) world?.lookAt(null);
          ctx.windows.closed('lamp');
        }
      },
      keysEnabled: ctx.ready,
    });
    const visit = new SpotVisit<Lamp>({
      self: () => me.pose(),
      grid: () => walk.grid(),
      moveTo: (x, z) => walk.to(x, z),
      use(at) {
        card = read();
        if (me.dead || card === null) return false;
        if (me.fighting) {
          notice(LAMP_FIGHT_KEYS.refused.in_combat!);
          return false;
        }
        walk.halt();
        view.open(card);
        world?.lookAt(at);
        // Nothing went to the server: the card may open again at once.
        return false;
      },
    });
    const atHand = (): Lamp | null => {
      const at = asks();
      const self = at && me.pose();
      if (!at || !self || me.dead || me.fighting || world?.questKeyFree() !== true) return null;
      return metresTo(at, self) <= at.useRadiusM ? at : null;
    };
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage =
      world?.addLayer(
        (layers) =>
          new LampStage(layers, {
            label: t('ui.lamp.name'),
            asks,
            atHand: () => atHand() !== null,
            calm,
          }),
      ) ?? null;

    /** What the server knew as the own answer before, undefined = it has not spoken since `self`. */
    let own = answers.state()?.answer ?? null;
    const stopAnswers = answers.onChange(({ isNews }) => {
      const now = answers.state()?.answer ?? null;
      const isOther = now !== own && now !== null;
      own = now;
      if (!isNews || !isOther || !lamp) return;
      // Said for good: the lamp answers, the shadow is behind or ahead of him from now on.
      view.close();
      world?.showMomentAt('awaken', lamp.x, lamp.z);
      audio.soundAt('gate_wake', lamp);
      const hasMore = nextRankOf(answers.guide, character.classId, {
        answer: now,
        rank: answers.state()?.rank ?? 1,
      });
      hud.showNotice(`ui.lamp.said_${now}`, { more: hasMore ? 'yes' : 'no' }, SAID_MS);
    });
    const stopFights = fights.changed((change) => {
      if (change === 'began') view.close();
    });

    const leave = () => {
      visit.cancel();
      view.close();
    };
    let lookedMs = Number.NEGATIVE_INFINITY;

    return {
      ...view.part,
      picks: {
        owns: (pickId) => lamp !== null && PICK_IDS.encounter.indexOf(pickId) === lamp.index,
        interact() {
          const at = asks();
          if (at && !me.dead) visit.interact(at, performance.now());
        },
      },
      keys: [
        {
          order: KEY_ORDER.encounter,
          offer() {
            const at = atHand();
            return at && { take: () => visit.interact(at, performance.now()), at };
          },
        },
      ],
      hears: {
        combat_events({ events }) {
          if (view.isOpen && readingEnds(events, me.id, me.unhurt) !== null) view.close();
        },
      },
      otherIntent(kind) {
        if (endsWalk(kind)) visit.cancel();
        if (ENDS_READING.has(kind)) view.close();
      },
      selfReady: leave,
      roomChanged: leave,
      died: leave,
      zoneChanged() {
        const found = lampOf(encounters, me.zoneId);
        lamp = found && {
          ...{ id: found.guide.id, index: found.index },
          ...{ x: found.guide.object.x, z: found.guide.object.z },
          useRadiusM: found.guide.object.useRadiusM,
        };
      },
      frame(nowMs) {
        visit.update(nowMs);
        if (nowMs - lookedMs < LOOK_MS) return;
        lookedMs = nowMs;
        // A closed log (a quick return, a lost answer) knows nothing: what the lamp asked stays.
        if (log?.who() !== null) card = read();
        const self = me.pose();
        if (!view.isOpen) return;
        if (!lamp || !card || !self || metresTo(lamp, self) > lamp.useRadiusM + LEAVE_M)
          view.close();
        else view.update(card);
      },
      dispose() {
        left = true;
        stopAnswers();
        stopFights();
        if (stage) world?.removeLayer(stage);
        view.destroy();
      },
    };
  },
});

/** Two sentences (ms). */
const SAID_MS = 9000;
