/**
 * M4.20 (ADR 0082, docs/modules/host.md): the check before the server listens. Colyseus creates the room only at
 * the first join: a feature that cannot start would refuse every player while `/health` says ok. So every
 * feature is created and subscribed once before, against a simulation nobody steps and stores nobody hears.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { ClientMessageType } from '@ronnage/protocol';
import { createSimulation, type GameModule } from '@ronnage/sim';
import type { Logger } from '../../logger';
import type { ServerMetrics } from '../../metrics';
import { ZoneState } from '../zone-state';
import { RoomHost, type ServerFeature } from './room-host';
import type { ServiceToken, StoreMap, TokenMap } from './tokens';

/** Everything asked of it is itself, called or not. Awaited it never answers: nothing is read or written. */
const SILENT: object = new Proxy(() => {}, { get: () => SILENT, apply: () => SILENT });

/** Only what a feature declares, so that `requireStores` knows all of them. */
function silentStores(features: readonly ServerFeature[], stores: StoreMap): StoreMap {
  const declared = new Set(features.flatMap((feature) => feature.stores ?? []).map(({ id }) => id));
  const find = <T>(token: ServiceToken<T>): T | null => {
    if (!declared.has(token.id)) throw new Error(`no feature declares "${token.id}" in \`stores\``);
    return stores.find(token) === null ? null : (SILENT as T);
  };
  return { find, get: (token) => find(token) ?? stores.get(token) };
}

/** A production server never plays from memory: a store nobody handed in is an error. */
export function requireStores(features: readonly ServerFeature[], stores: StoreMap): void {
  const missing = features.flatMap(({ id, stores: declared }) =>
    (declared ?? [])
      .filter((token) => stores.find(token) === null)
      .map((token) => `"${token.id}" (${id})`),
  );
  if (missing.length > 0) throw new Error(`stores are missing: ${missing.join(', ')}`);
}

/** Throws what the creation of the room would throw because of a feature, or a message without one owner. */
export function rehearse(
  features: readonly ServerFeature[],
  zone: {
    readonly zoneId: string;
    readonly content: ContentBundle;
    readonly modules: readonly GameModule[];
    readonly tickRateHz: number;
  },
  stores: StoreMap,
  servicesOf: (stores: StoreMap) => TokenMap,
  roomMessages: readonly ClientMessageType[],
): void {
  const { zoneId, content, modules } = zone;
  const tickMs = 1000 / zone.tickRateHz;
  const host = new RoomHost(
    features,
    {
      zoneId,
      content,
      sim: createSimulation({ modules, content, seed: 1, tickMs }),
      state: new ZoneState({ zoneId, tick: 0, playerCount: 0, characterCount: 0 }),
      metrics: SILENT as ServerMetrics,
      log: SILENT as Logger,
      tickMs,
      now: () => Date.now(),
      sendToEntity: () => false,
      broadcast: () => {},
      ownerOf: () => undefined,
      characterIdOf: () => undefined,
      played: () => [],
      isBotCharacter: () => false,
      pushCombatEvent: () => {},
      setInterval: () => ({ clear: () => {} }),
      isClosed: () => false,
    },
    servicesOf(silentStores(features, stores)),
  );
  host.checkOwners(roomMessages);
  host.subscribe();
  host.dispose();
}
