/**
 * M6.3: light of the lamps and windows on the harbour water for `low`. The other presets draw the same
 * streaks as a part of the town life (`render/town/town-lights.ts`), which `low` leaves out.
 */
import { Group } from 'three';
import { createReflections, planReflections, townLightSources } from '../town/town-lights';
import type { CreateTownPart } from '../town/types';

export const createLowStreaks: CreateTownPart = (context) => {
  const group = new Group();
  group.name = 'town:low_streaks';
  const lights = townLightSources(context.sectors, context);
  const streaks = createReflections(
    planReflections(context.sectors, lights, context),
    context.uniforms,
  );
  if (streaks) group.add(streaks.mesh);
  return {
    group,
    setQuality(quality) {
      group.visible = quality.fogMode === 'linear';
    },
    updateView() {},
    pendingWork: () => 0,
    dispose() {
      streaks?.dispose();
      group.removeFromParent();
    },
  };
};
