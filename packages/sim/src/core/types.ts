/** Entity handle. Allocated incrementally from 1 per World, never reused (deterministic). */
export type EntityId = number;

/** Typed component key. `T` is the stored record type; components hold plain data only. */
export interface ComponentDef<T = unknown> {
  readonly name: string;
  /** Phantom field carrying the value type; never set at runtime. */
  readonly __type?: T;
}

export type ComponentValue<D> = D extends ComponentDef<infer T> ? T : never;

export function defineComponent<T>(name: string): ComponentDef<T> {
  return { name };
}
