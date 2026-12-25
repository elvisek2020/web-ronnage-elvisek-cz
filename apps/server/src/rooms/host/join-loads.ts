/** M4.20 (ADR 0082): what the features read for a character that joins (`ServerFeature.load`). */
import { loggableError } from '../../logger';
import type { FeatureJoin, FeatureLoadDeps, ServerFeature } from './room-host';

/** By feature id, as `stageJoin` hands it out; null = the load failed. */
export type JoinLoads = Readonly<Record<string, unknown>>;

/**
 * One after another in calling order. A load that fails is that feature's own trouble, never a refused join.
 * `idle` = `RoomHost.idle` of the room, absent before there is one.
 */
export async function loadJoin(
  features: readonly ServerFeature[],
  deps: FeatureLoadDeps,
  join: FeatureJoin,
  idle?: (featureId: string) => Promise<void>,
): Promise<JoinLoads> {
  const loaded: Record<string, unknown> = {};
  for (const feature of features) {
    if (!feature.load) continue;
    try {
      await idle?.(feature.id);
      loaded[feature.id] = await feature.load(deps, join);
    } catch (err) {
      loaded[feature.id] = null;
      deps.log.error(
        { err: loggableError(err), feature: feature.id, characterId: join.character.id },
        `${feature.id} load failed`,
      );
    }
  }
  return loaded;
}
