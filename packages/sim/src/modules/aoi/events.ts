import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    /** `entity` entered the area of interest of `observer` (also observer == entity on its first update). */
    'aoi.entered': { observer: EntityId; entity: EntityId };
    /**
     * `entity` left the area of interest of `observer` (moved away, or the observer moved). NOT
     * emitted for destroyed entities or observers: they drop out silently (the adapter removes a
     * destroyed entity's state, which removes it from every view).
     */
    'aoi.left': { observer: EntityId; entity: EntityId };
  }
}
