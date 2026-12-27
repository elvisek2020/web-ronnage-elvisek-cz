/**
 * The sea that comes and goes (P1, ADR 0095, docs/modules/tide.md). It asks the clock and the map, never the server; the one message it hears is that a
 * current is about to take the character along. The work is in `motion.ts` and `picture.ts`, this file only joins them. A content without a tide:
 * nothing is made, the message has a listener that does nothing.
 */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toTideCarry } from '../../net/tide-messages';
import { TideLayer } from '../../render/tide';
import { bakedTideGuide, TideWorld } from '../../tide/tide-now';
import { tideMotion } from './motion';
import { tidePicture } from './picture';
import { TIDE } from './public';
import { tideQuests } from './quests';

export const tideFeature = defineClientFeature({
  id: 'tide',
  // It knows how fast the character is. Not `walkers`, whose clock everybody has (`ctx.clock`): the features behind it would change their places.
  after: ['skills'],
  create(ctx) {
    const guide = bakedTideGuide();
    if (!guide) return { messages: { tide_carry: on(toTideCarry, () => undefined) } };
    const tide = new TideWorld(guide, () => ctx.clock.worldMs());
    ctx.provide(TIDE, tide);
    const layer =
      ctx.world?.addLayer(
        (layers) => new TideLayer(layers, { tide, setScene: (scene) => tide.setScene(scene) }),
      ) ?? null;
    const parts = [tideMotion(ctx, tide), tideQuests(ctx, tide), tidePicture(ctx, tide, layer)];
    return {
      messages: {
        tide_carry: on(toTideCarry, ({ carry }) => parts.forEach((part) => part.carry?.(carry))),
      },
      hears: {
        path: (message) => parts.forEach(({ hears }) => hears?.path?.(message)),
        combat_events: (message) => parts.forEach(({ hears }) => hears?.combat_events?.(message)),
        effects: (message) => parts.forEach(({ hears }) => hears?.effects?.(message)),
      },
      zoneChanged(zone) {
        tide.enter(ctx.me.zoneId);
        for (const part of parts) part.zoneChanged?.(zone);
      },
      roomChanged: (connected) => parts.forEach((part) => part.roomChanged?.(connected)),
      selfReady: () => parts.forEach((part) => part.selfReady?.()),
      selfChanged: (self) => parts.forEach((part) => part.selfChanged?.(self)),
      bodyChanged: (body) => parts.forEach((part) => part.bodyChanged?.(body)),
      bodyGone: (id) => parts.forEach((part) => part.bodyGone?.(id)),
      levelChanged: (level) => parts.forEach((part) => part.levelChanged?.(level)),
      otherIntent: (kind) => parts.forEach((part) => part.otherIntent?.(kind)),
      died: () => parts.forEach((part) => part.died?.()),
      frame: (nowMs) => parts.forEach((part) => part.frame?.(nowMs)),
      dispose() {
        for (const part of parts) part.dispose?.();
        if (layer) ctx.world?.removeLayer(layer);
      },
    };
  },
});
