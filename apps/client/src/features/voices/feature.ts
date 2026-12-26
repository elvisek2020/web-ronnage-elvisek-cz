/** Spoken greetings (M6.5, ADR 0086, docs/modules/client-voice.md): who is near is loaded, who greets speaks. */
import { defineClientFeature } from '../../host/context';
import { bakedVoiceCatalog } from '../../voice/catalog';
import { GreetingVoice } from '../../voice/greeting-voice';
import { NPC_TALK } from '../npc/public';

export const voicesFeature = defineClientFeature({
  id: 'voices',
  after: ['npc'],
  create({ audio, use }) {
    const catalog = bakedVoiceCatalog();
    if (!catalog) return {};
    const talk = use(NPC_TALK);
    const voice = new GreetingVoice({ catalog, audio, now: () => performance.now() });
    const stops = [
      talk.onNear((npcId) => voice.near(npcId)),
      talk.onGreetingRead((npcId, textKey) => voice.greet(npcId, textKey)),
      talk.onEnd(() => voice.end()),
    ];
    return {
      // The conversation is closed after this feature, so nobody would say `onEnd`.
      dispose() {
        for (const stop of stops) stop();
        voice.near(null);
        voice.end();
      },
    };
  },
});
