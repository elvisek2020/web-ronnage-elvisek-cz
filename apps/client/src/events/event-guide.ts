/**
 * R2.3 (docs/modules/client-events.md): the chains of events as the content knows them, baked in as `__EVENT_GUIDE__`. What goes on
 * comes from the server (`event_state` of the kind `chain`, `event_aftermath`), by the ids of this guide. Tests pass a guide:
 * the Vite define does not exist under Vitest.
 */
import type { EventAftermathGuide, EventChainGuide, EventStepGuide } from '@ronnage/content-schema';

/** The baked guide; empty outside a Vite build and for a content without chains. */
export function bakedEventGuide(): readonly EventChainGuide[] {
  return typeof __EVENT_GUIDE__ === 'undefined' ? [] : __EVENT_GUIDE__;
}

/** A step of a chain, undefined for ids this build does not know. */
export function stepGuideOf(
  guide: readonly EventChainGuide[],
  chainId: string,
  stepId: string | undefined,
): EventStepGuide | undefined {
  return guide.find(({ id }) => id === chainId)?.steps.find(({ id }) => id === stepId);
}

export function aftermathGuideOf(
  guide: readonly EventChainGuide[],
  chainId: string,
  aftermathId: string,
): EventAftermathGuide | undefined {
  return guide.find(({ id }) => id === chainId)?.aftermaths.find(({ id }) => id === aftermathId);
}
