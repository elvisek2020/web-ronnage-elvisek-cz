/**
 * M4.20 (ADR 0082): what the hosts of the client and of the server have in common: the order of the features and the
 * tokens by which they reach each other without importing classes.
 */
export interface Ordered {
  readonly id: string;
  /** Ids of the features that run before this one, in every hook. */
  readonly after?: readonly string[];
}

/**
 * Sorted by `after`, ties by id, never by the order of the list. A double id, an unknown or a circular `after` is an
 * error, never a silent order.
 */
export function resolveFeatures<T extends Ordered>(features: readonly T[]): readonly T[] {
  const byId = new Map<string, T>();
  for (const feature of features) {
    if (byId.has(feature.id)) throw new Error(`feature "${feature.id}" is registered twice`);
    byId.set(feature.id, feature);
  }
  const sorted: T[] = [];
  const done = new Set<string>();
  const visit = (feature: T, path: readonly string[]): void => {
    if (done.has(feature.id)) return;
    const next = [...path, feature.id];
    if (path.includes(feature.id)) throw new Error(`circular order: ${next.join(' > ')}`);
    for (const id of [...(feature.after ?? [])].sort()) {
      const other = byId.get(id);
      if (!other) throw new Error(`feature "${feature.id}" wants to run after unknown "${id}"`);
      visit(other, next);
    }
    done.add(feature.id);
    sorted.push(feature);
  };
  for (const id of [...byId.keys()].sort()) visit(byId.get(id)!, []);
  return sorted;
}

/** Names a service: its owner provides it once, the others ask for it. */
export interface ServiceToken<T> {
  readonly id: string;
  /** Only for the compiler: what the token stands for. */
  readonly _type?: T;
}

export const serviceToken = <T>(id: string): ServiceToken<T> => ({ id });

/** Services by token, each with exactly one owner. */
export class TokenMap {
  private readonly values: Map<string, unknown>;

  constructor(from?: TokenMap) {
    this.values = new Map(from?.values);
  }

  set<T>(token: ServiceToken<T>, value: T): this {
    if (this.values.has(token.id)) throw new Error(`"${token.id}" is provided twice`);
    this.values.set(token.id, value);
    return this;
  }

  get<T>(token: ServiceToken<T>): T {
    if (!this.values.has(token.id)) {
      throw new Error(`nobody provides "${token.id}": is its owner in \`after\`?`);
    }
    return this.values.get(token.id) as T;
  }

  find<T>(token: ServiceToken<T>): T | null {
    return this.values.has(token.id) ? this.get(token) : null;
  }
}
