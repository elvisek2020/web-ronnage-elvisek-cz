/** Entity handle. Allocated incrementally from 1 per World, never reused (deterministic). */
export type EntityId = number;

/** Typed component key. `T` is the stored record type; components hold plain data only. */
export interface ComponentDef<T = unknown> {
  readonly name: string;
  /**
   * Number of the def in this process, given by `defineComponent`: a world finds its store by array index instead of by name
   * (a name looked up tens of thousands of times a tick was 8 % of it). It is never stored or sent. Absent = found by name.
   */
  readonly slot?: number;
  /** Phantom field carrying the value type; never set at runtime. */
  readonly __type?: T;
}

export type ComponentValue<D> = D extends ComponentDef<infer T> ? T : never;

let nextSlot = 0;

export function defineComponent<T>(name: string): ComponentDef<T> {
  return { name, slot: nextSlot++ };
}
