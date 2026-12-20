import type { EntityId } from '../../core';

declare module '../../core/events' {
  interface SimEvents {
    '_template.pinged': { entity: EntityId; count: number };
  }
}
