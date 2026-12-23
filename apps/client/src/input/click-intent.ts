/**
 * M4.8 mouse scheme (docs/milestones/M4.8.md §4, ADR 0025): what a click in the world means.
 * Pure, tested in node; `pointer.ts` picks the entity, classifies it through the app and
 * dispatches the returned intent.
 *
 * - left click on the ground → walk (`move`);
 * - left click on a living mob (aggressive, neutral or a passive animal) → `attack` in the
 *   `instant` mode (default; the app selects it too), in `second_click` only when it already is
 *   the current target, else `select`;
 * - left click on a dead mob or on another player → `select` (no PvP);
 * - left click on the own character → nothing;
 * - left click on a ground drop (M5 §10.6) → `pickup` (the server walks there first when needed);
 * - left click on a person of the world (M6) → `interact`, like the right one: walk there and talk;
 * - right click without dragging on any entity → `interact` (the app picks up a drop, talks to
 *   a person, otherwise only selects), on the ground → nothing; a right drag turns
 *   the camera and never yields an intent.
 */
import type { ClickAttackMode } from '../settings/settings-schema';

/** `loot`: a ground drop (M5, `state.loot`); `npc`: a person of the world (M6, content, no entity). */
export type ClickEntityKind = 'mob' | 'player' | 'self' | 'loot' | 'npc';

/** The entity under the pointer, classified by the app from the zone state. */
export interface ClickedEntity {
  id: number;
  kind: ClickEntityKind;
  dead: boolean;
}

export type ClickIntent =
  | { kind: 'move'; x: number; z: number }
  | { kind: 'select'; id: number }
  | { kind: 'attack'; id: number }
  | { kind: 'interact'; id: number }
  | { kind: 'pickup'; id: number }
  | { kind: 'none' };

const NONE: ClickIntent = { kind: 'none' };

/**
 * Left button (decided on pointerdown, the left button never drags). An entity wins over the
 * ground behind it; no entity and no ground point (sky) → nothing.
 */
export function leftClickIntent(
  entity: ClickedEntity | null,
  ground: { x: number; z: number } | null,
  targetId: number | null,
  mode: ClickAttackMode,
): ClickIntent {
  if (entity === null) return ground ? { kind: 'move', x: ground.x, z: ground.z } : NONE;
  switch (entity.kind) {
    case 'self':
      return NONE;
    case 'player':
      return { kind: 'select', id: entity.id };
    case 'loot':
      return { kind: 'pickup', id: entity.id };
    case 'npc':
      return { kind: 'interact', id: entity.id };
    case 'mob':
      if (entity.dead) return { kind: 'select', id: entity.id };
      if (mode === 'second_click' && targetId !== entity.id) {
        return { kind: 'select', id: entity.id };
      }
      return { kind: 'attack', id: entity.id };
  }
}

/**
 * Right button (decided on pointerup): a drag (travel over the click threshold, or a cancelled
 * pointer) is the camera; a click on an entity other than the own character interacts.
 */
export function rightClickIntent(entity: ClickedEntity | null, wasDrag: boolean): ClickIntent {
  if (wasDrag || entity === null || entity.kind === 'self') return NONE;
  return { kind: 'interact', id: entity.id };
}
