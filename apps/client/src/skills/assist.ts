/**
 * M7 (docs/milestones/M7.md §9.9): target helpers from the roadmap. `T` (`target_attacker`)
 * picks the nearest living mob in the area of interest whose auto-attack target
 * (`MobState.targetId`) is the own character; `/assist <name>` takes the target of a visible
 * player (`PlayerState.targetId`). Pure (only the zone snapshots), tested in node.
 */

/** What `nearestAttacker` reads of a mob snapshot. */
export interface AttackerCandidate {
  id: number;
  x: number;
  z: number;
  dead: boolean;
  targetId: number;
}

/** What `assistTarget` reads of a player snapshot. */
export interface AssistCandidate {
  id: number;
  name: string;
  dead: boolean;
  targetId: number;
}

/**
 * The nearest living mob attacking `selfId` (ties: lower id), measured from the own position;
 * without a position the lowest id wins. Null when nobody attacks.
 */
export function nearestAttacker(
  mobs: Iterable<AttackerCandidate>,
  selfId: number,
  self: { x: number; z: number } | null,
): number | null {
  let best: { id: number; d: number } | null = null;
  for (const mob of mobs) {
    if (mob.dead || mob.targetId !== selfId) continue;
    const d = self ? Math.hypot(mob.x - self.x, mob.z - self.z) : 0;
    if (!best || d < best.d || (d === best.d && mob.id < best.id)) best = { id: mob.id, d };
  }
  return best?.id ?? null;
}

/** A chat notice for `/assist` (key + params), or the target to select. */
export type AssistResult = { i18nKey: string; params?: Record<string, string> };

/**
 * The target of the visible player called `name` (case-insensitive, Czech collation of letters):
 * `{targetId}` when it has a visible target, else the notice to show
 * (`ui.skills.assist_not_found`, `ui.skills.assist_no_target`).
 */
export function assistTarget(
  players: Iterable<AssistCandidate>,
  name: string,
  visible: (entityId: number) => boolean,
): { targetId: number } | AssistResult {
  const wanted = name.trim().toLocaleLowerCase('cs');
  let found: AssistCandidate | undefined;
  for (const player of players) {
    if (player.name.toLocaleLowerCase('cs') === wanted) {
      found = player;
      break;
    }
  }
  if (!found) return { i18nKey: 'ui.skills.assist_not_found', params: { name: name.trim() } };
  const targetId = found.targetId;
  if (!Number.isInteger(targetId) || targetId <= 0 || !visible(targetId)) {
    return { i18nKey: 'ui.skills.assist_no_target', params: { name: found.name } };
  }
  return { targetId };
}
