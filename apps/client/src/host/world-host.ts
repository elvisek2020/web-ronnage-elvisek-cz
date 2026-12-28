/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): the features of one world visit. The app tells the host what
 * happened, the host tells every feature, always in the order they stand in. It knows none of them by name.
 */
import type { ServerMessages, ZoneInfo } from '@ronnage/protocol';
import type { MobSnapshot, PlayerSnapshot } from '../net';
import type { IntentKind } from './intents';
import type { HeardMessage, MessageRoute, RawRoutes } from './messages';
import type {
  ClientFeaturePart,
  EscapePart,
  Ground,
  KeyOffer,
  KeyPart,
  Keys,
  PickPart,
} from './parts';
import { HostWindows, type WindowStage } from './windows';

export interface HostedFeature {
  readonly id: string;
  readonly part: ClientFeaturePart;
}

export class WorldHost implements Keys {
  readonly windows: HostWindows;
  /** What `Esc` may do in the world, in the order it is asked. */
  readonly escapes: readonly EscapePart[];
  /** Messages the features read, for the connection. */
  readonly routes: RawRoutes;
  private readonly watchers: readonly HostedFeature[];
  private readonly keyParts: readonly (KeyPart & { readonly id: string })[];

  /** `failed`: a hook of one feature threw; the others have heard it all the same. */
  constructor(
    private readonly features: readonly HostedFeature[],
    stage: WindowStage,
    private readonly failed: (error: Error) => void,
  ) {
    const twice = features.find(({ id }, at) => features.findIndex((it) => it.id === id) !== at);
    if (twice) throw new Error(`feature "${twice.id}" is there twice`);
    this.windows = new HostWindows(
      features.flatMap(({ part }) => part.windows ?? []),
      stage,
    );
    // Stable: what has the same order stays as the features stand.
    this.escapes = features
      .flatMap(({ part }) => part.escape ?? [])
      .sort((a, b) => a.order - b.order);
    this.keyParts = features
      .flatMap(({ id, part }) => (part.keys ?? []).map((key) => ({ ...key, id })))
      .sort((a, b) => a.order - b.order);
    this.watchers = features.filter(({ part }) => part.bodyChanged !== undefined);
    this.routes = this.readRoutes();
  }

  otherIntent(kind: IntentKind): void {
    this.each('otherIntent', (part) => part.otherIntent?.(kind));
  }

  selfReady(): void {
    this.each('selfReady', (part) => part.selfReady?.());
  }

  roomChanged(connected: boolean): void {
    this.each('roomChanged', (part) => part.roomChanged?.(connected));
  }

  zoneChanged(zone: ZoneInfo): void {
    this.each('zoneChanged', (part) => part.zoneChanged?.(zone));
  }

  died(): void {
    this.each('died', (part) => part.died?.());
  }

  selfChanged(self: PlayerSnapshot): void {
    this.each('selfChanged', (part) => part.selfChanged?.(self));
  }

  /** Hundreds of times a second in a crowd: only who listens is asked. */
  bodyChanged(body: PlayerSnapshot | MobSnapshot): void {
    this.each('bodyChanged', (part) => part.bodyChanged?.(body), this.watchers);
  }

  bodyGone(id: number): void {
    this.each('bodyGone', (part) => part.bodyGone?.(id));
  }

  targetChanged(id: number | null): void {
    this.each('targetChanged', (part) => part.targetChanged?.(id));
  }

  levelChanged(level: number): void {
    this.each('levelChanged', (part) => part.levelChanged?.(level));
  }

  frame(nowMs: number): void {
    this.each('frame', (part) => part.frame?.(nowMs));
  }

  /** The core has read this message; it calls at the place where the features have to hear of it. */
  hear<K extends HeardMessage>(type: K, message: ServerMessages[K]): void {
    this.each(type, (part) => part.hears?.[type]?.(message));
  }

  dispose(): void {
    this.each('dispose', (part) => part.dispose?.(), this.features.toReversed());
  }

  // --- things in the world ---------------------------------------------------------------------------

  /** Whose thing a click hit, null = nobody's: an entity of the server, a waystone, the ground. */
  picked(pickId: number): PickPart | null {
    return this.features.find(({ part }) => part.picks?.owns(pickId))?.part.picks ?? null;
  }

  /** The key `F`: true = somebody took it, false = it only picks up. */
  takeKey(): boolean {
    for (const { id, offer } of this.keyParts) {
      const found = offer();
      if (!found) continue;
      this.guard(id, 'keys', () => found.take());
      return true;
    }
    return false;
  }

  taken(order: number): boolean {
    return this.keyParts.some((part) => part.order < order && part.offer() !== null);
  }

  nextAt(order: number): Ground | null {
    for (const part of this.keyParts) {
      const found = part.order > order ? part.offer() : null;
      if (found) return found.at ?? null;
    }
    return null;
  }

  says(): KeyOffer['says'] | null {
    for (const { offer } of this.keyParts) {
      const found = offer();
      if (found) return found.says ?? null;
    }
    return null;
  }

  // --- internals ----------------------------------------------------------------------------------------

  private readRoutes(): RawRoutes {
    const routes = new Map<string, (payload: unknown) => void>();
    for (const { id, part } of this.features) {
      for (const [type, route] of Object.entries(part.messages ?? {})) {
        if (routes.has(type)) throw new Error(`two features read the message "${type}"`);
        // Each route fits its own message; here only the payload of that type gets in.
        const { parse, handle } = route as MessageRoute<unknown>;
        routes.set(type, (payload) => {
          const message = parse(payload);
          if (message !== null) this.guard(id, `message ${type}`, () => handle(message));
        });
      }
    }
    return routes;
  }

  private each(
    hook: string,
    run: (part: ClientFeaturePart) => void,
    features = this.features,
  ): void {
    for (const { id, part } of features) this.guard(id, hook, () => run(part));
  }

  private guard(id: string, hook: string, run: () => void): void {
    try {
      run();
    } catch (cause) {
      this.failed(new Error(`${id} ${hook} failed: ${String(cause)}`, { cause }));
    }
  }
}
