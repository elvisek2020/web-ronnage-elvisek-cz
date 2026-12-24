/** M4.18 (docs/milestones/M4.18.md §2): shape checks of what the server says about ground that hurts. */
import type { HazardStateMessage } from '@ronnage/protocol';

/** Ids are ground types; they become part of an i18n key. */
export const isHazardId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z_]{0,31}$/.test(value);

/** `hazard_state`; anything malformed reads as „nothing burns“ rather than a chip that never goes. */
export function toHazardState(value: unknown): HazardStateMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { hazard } = value as { hazard?: unknown };
  return { hazard: isHazardId(hazard) ? hazard : null };
}
