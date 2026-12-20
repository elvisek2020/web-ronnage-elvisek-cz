import type { EntityId } from './types';

/**
 * Domain event map. Modules add their events by module augmentation in their events.ts:
 *
 *   declare module '../../core/events' {
 *     interface SimEvents { 'loot.dropped': { mob: EntityId; items: string[] } }
 *   }
 *
 * Event names are `<module_id>.<snake_case>`; payloads are plain serialisable data.
 * Changing an existing event's payload requires a new event name (PRD §11).
 */
export interface SimEvents {
  'entity.created': { entity: EntityId };
  'entity.destroyed': { entity: EntityId };
}

export type SimEventType = Extract<keyof SimEvents, string>;

export type EmittedEvent = {
  [K in SimEventType]: { type: K; payload: SimEvents[K] };
}[SimEventType];

export type EventHandler<K extends SimEventType> = (payload: SimEvents[K]) => void;

/**
 * Typed synchronous event bus. `emit` first calls `onAny` observers, then the typed handlers,
 * each group in subscription order; nested emits dispatch depth-first, so `onAny` observers see
 * events in emission order. Handlers (un)subscribed during a dispatch take effect from the next
 * emit. Handler errors propagate to the emitter.
 */
export interface EventBus {
  on<K extends SimEventType>(type: K, handler: EventHandler<K>): () => void;
  /** Observe every event (server projection/persistence, sim-runner). */
  onAny(handler: (event: EmittedEvent) => void): () => void;
  emit<K extends SimEventType>(type: K, payload: SimEvents[K]): void;
}

type AnyHandler = (payload: never) => void;

/** Copy of `list` without the first occurrence of `item` (one unsubscribe = one subscription). */
function without<T>(list: readonly T[], item: T): T[] {
  const i = list.indexOf(item);
  return i < 0 ? [...list] : [...list.slice(0, i), ...list.slice(i + 1)];
}

export function createEventBus(): EventBus {
  const handlers = new Map<string, AnyHandler[]>();
  let anyHandlers: ((event: EmittedEvent) => void)[] = [];

  return {
    on(type, handler) {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        handlers.set(type, without(handlers.get(type) ?? [], handler));
      };
    },
    onAny(handler) {
      anyHandlers = [...anyHandlers, handler];
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        anyHandlers = without(anyHandlers, handler);
      };
    },
    emit(type, payload) {
      // Lists are replaced (copy-on-write), so iterating the current reference is a snapshot.
      if (anyHandlers.length > 0) {
        const event = { type, payload } as EmittedEvent;
        for (const h of anyHandlers) h(event);
      }
      const list = handlers.get(type);
      if (list) for (const h of list) (h as EventHandler<typeof type>)(payload);
    },
  };
}
