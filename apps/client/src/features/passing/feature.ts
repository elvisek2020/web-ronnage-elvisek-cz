/**
 * What people say when the character walks past them (docs/modules/client-voice.md „Hlášky lidí“): heard, and read over the head. Only the
 * client knows of it; who speaks and when is decided by `voice/passing.ts` with the numbers of content/voices.yaml.
 */
import { defineClientFeature } from '../../host/context';
import { PEOPLE } from '../../host/tokens';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { bakedVoiceCatalog } from '../../voice/catalog';
import { Passing } from '../../voice/passing';
import { NPC_TALK } from '../npc/public';
import { createHush, SMALL_TALK } from './public';

/** Where the character is, is looked at so often (ms). */
const LOOK_MS = 200;
/** No remark is longer than this (ms). */
const REMARK_MS = 5_000;

export const passingFeature = defineClientFeature({
  id: 'passing',
  after: ['npc', 'events', 'encounters'],
  create(ctx) {
    const passing = bakedVoiceCatalog()?.passing;
    if (!passing) return {};
    const { audio, me, settings } = ctx;
    const { layer } = ctx.use(PEOPLE);
    const roles = new Map(
      Object.values(bakedNpcGuide()?.zones ?? {}).flatMap((people) =>
        people.map(({ id, role }) => [id, role] as const),
      ),
    );
    const people = new Passing({
      ...passing,
      roleOf: (npcId) => roles.get(npcId) ?? null,
      world: {
        nearest: (x, z, radiusM) => layer.nearest(x, z, radiusM),
        positionOf: (npcId) => layer.positionOf(npcId),
        seen: (npcId) => layer.maySay(npcId),
      },
      random: Math.random,
      prepare: ({ clip }) => audio.prepareSpeech([clip]),
    });
    let nextLookMs = 0;
    let saidMs = Number.NEGATIVE_INFINITY;
    /** D2: until when the words of the companion stand. */
    let othersMs = Number.NEGATIVE_INFINITY;
    ctx.provide(SMALL_TALK, {
      stands: (nowMs) => nowMs < Math.max(othersMs, saidMs + passing.rules.show_s * 1000),
      begin: (showS, nowMs) => void (othersMs = nowMs + showS * 1000),
    });
    /** Something that matters more: nobody jokes over a fight, an alarm, a talk or what the player reads. */
    const hush = createHush(ctx);

    // Whoever is talked to goes first, also when his greeting is not spoken.
    const stop = ctx.use(NPC_TALK).onGreeting(() => {
      if (performance.now() - saidMs < REMARK_MS) audio.hush();
      saidMs = Number.NEGATIVE_INFINITY;
    });

    return {
      frame(nowMs) {
        if (nowMs < nextLookMs || !settings.get().interface.passingWords) return;
        nextLookMs = nowMs + LOOK_MS;
        const remark = people.step(me.pose(), hush() || nowMs < othersMs, nowMs);
        if (!remark) return;
        saidMs = nowMs;
        layer.say(remark.npcId, ctx.t(remark.textKey), passing.rules.show_s);
        void audio.speak(remark.clip);
      },
      dispose: stop,
    };
  },
});
