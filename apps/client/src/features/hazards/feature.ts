/** Ground that hurts (M4.18, docs/modules/hazards.md): the chip and the edge of the screen (`ui/hazard-hud.ts`). */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toHazardState } from '../../net/hazard-messages';
import { createHazardHud } from '../../ui/hazard-hud';
import { BURNS } from './public';

export const hazardsFeature = defineClientFeature({
  id: 'hazards',
  create({ t, hud, guide, provide }) {
    const ground = createHazardHud({ t, host: hud.element, guide });
    const harmless = () => ground.set(null);
    provide(BURNS, { burned: () => ground.burned() });
    return {
      messages: { hazard_state: on(toHazardState, ({ hazard }) => ground.set(hazard)) },
      hears: { died: harmless },
      // Told again after `self` while it burns.
      roomChanged: harmless,
      frame: () => ground.update(),
      dispose: () => ground.destroy(),
    };
  },
});
