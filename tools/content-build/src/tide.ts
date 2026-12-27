/** P1 (ADR 0095): `zone.tide` and `balance.tide` belong together; a zone that has them gets the layer `map.tide` (`maps/tide-grid.ts`). */
import type { Balance, Zone, ZoneMap } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { compileTideGrid } from './maps/tide-grid';

export interface TideInput {
  zones: ReadonlyMap<string, Loaded<Zone>>;
  maps: ReadonlyMap<string, ZoneMap>;
  balance: Loaded<Balance> | null | undefined;
}

/** The maps with their layers; the same objects where there is no tide. */
export function compileTides({ zones, maps, balance }: TideInput): {
  maps: Map<string, ZoneMap>;
  issues: ContentIssue[];
} {
  const out = new Map(maps);
  const issues: ContentIssue[] = [];
  const rules = balance?.value.tide;
  if (balance && rules) {
    const { player_speed_mps: walk, run_factor: factor } = balance.value.movement;
    for (const [level, step] of Object.entries(rules.step_mps)) {
      if (step >= walk && step <= walk * factor) continue;
      const message = `must lie between walking (${walk}) and running (${walk * factor})`;
      issues.push(issueAt(balance.source, ['tide', 'step_mps', level], message));
    }
  }
  // Without them the game does not know how late it is in the world (`npc.world_clock`, docs/modules/tide.md).
  const somebodyWalks = [...zones.values()].some(({ value }) =>
    value.npcs.some(({ route }) => route !== undefined),
  );
  for (const { value: zone, source } of zones.values()) {
    if (!zone.tide) continue;
    const problem = (message: string) => issues.push(issueAt(source, ['tide'], message));
    if (!somebodyWalks) problem('needs somebody with a `route`: the sea goes by their clock');
    const map = zone.map === undefined ? undefined : maps.get(zone.map);
    if (!rules) {
      if (balance) problem('needs `balance.tide`');
      continue;
    }
    // A map that could not be read has its own message.
    if (zone.map !== undefined && !map) continue;
    const tide = map && compileTideGrid(map, zone.tide, rules);
    if (map && tide) out.set(map.id, { ...map, tide });
    else problem('needs a map with heights and the ground `tideflat` or `gully`');
  }
  return { maps: out, issues };
}
