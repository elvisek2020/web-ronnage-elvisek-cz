/**
 * What people say when the character walks past them (docs/modules/client-voice.md „Hlášky lidí“): heard, and read over the head. Only the
 * client knows of it; who speaks and when is decided by `voice/passing.ts` with the numbers of content/voices.yaml.
 */
import { aftermathGuideOf, bakedEventGuide } from '../../events/event-guide';
import { defineClientFeature } from '../../host/context';
import { PEOPLE } from '../../host/tokens';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { bakedVoiceCatalog } from '../../voice/catalog';
import { Passing } from '../../voice/passing';
import { ENCOUNTERS } from '../encounters/public';
import { EVENTS } from '../events/public';
import { NPC_TALK } from '../npc/public';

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
    const events = ctx.use(EVENTS);
    const guide = bakedEventGuide();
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

    /** Smoke lies over this place because its fight was lost: „Dneska nikdo nehořel“ would mock whoever was there. */
    const inSmoke = () => {
      const at = me.pose();
      return events.aftermaths.some(({ chainId, id }) => {
        const after = at && aftermathGuideOf(guide, chainId, id);
        if (after?.look !== 'smoke') return false;
        return after.places.some(({ x, z, radius }) => Math.hypot(x - at!.x, z - at!.z) <= radius);
      });
    };
    /** Something that matters more: nobody jokes over a fight, an alarm, a talk or what the player reads. */
    const busy = () =>
      !ctx.ready() ||
      me.dead ||
      me.fighting ||
      audio.speaking ||
      ctx.windows.largeOpen ||
      events.invasion !== null ||
      events.chain !== null ||
      inSmoke() ||
      ctx.find(ENCOUNTERS)?.own() != null;

    // Whoever is talked to goes first, also when his greeting is not spoken.
    const stop = ctx.use(NPC_TALK).onGreeting(() => {
      if (performance.now() - saidMs < REMARK_MS) audio.hush();
      saidMs = Number.NEGATIVE_INFINITY;
    });

    return {
      frame(nowMs) {
        if (nowMs < nextLookMs || !settings.get().interface.passingWords) return;
        nextLookMs = nowMs + LOOK_MS;
        const remark = people.step(me.pose(), busy(), nowMs);
        if (!remark) return;
        saidMs = nowMs;
        layer.say(remark.npcId, ctx.t(remark.textKey), passing.rules.show_s);
        void audio.speak(remark.clip);
      },
      dispose: stop,
    };
  },
});
