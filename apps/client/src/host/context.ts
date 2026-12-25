/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): what a feature of the world gets, and how it comes to life. A new
 * member needs two features that use it; for one there is a token (`tokens.ts`).
 */
import type { ItemCatalog, SkillCatalog, WorldGuide } from '@ronnage/content-schema';
import type { CharacterSummary, ClientMessage, ClientMessageType } from '@ronnage/protocol';
import type { CollisionGrid, Ordered, ServiceToken, TokenMap } from '@ronnage/shared';
import type { ApiClient } from '../api';
import type { GameAudio } from '../audio';
import type { JournalEntry } from '../chat/journal';
import type { MessageParams, Translate } from '../i18n/translator';
import type { KeyActionId } from '../input/keymap';
import type { MobSnapshot, PlayerSnapshot } from '../net';
import type { WorldView } from '../render';
import type { SettingsStore } from '../settings';
import type { NavHud } from '../ui/nav';
import type { WorldHud } from '../ui/screens/world-hud';
import type { Clock } from './clock';
import type { Intents } from './intents';
import type { ClientFeaturePart, Ground, Keys } from './parts';
import type { WindowStage, Windows } from './windows';
import { WorldHost } from './world-host';

/** The own character as the server last said it. */
export interface Me {
  /** Entity id, null = not in the world (yet, or between two rooms). */
  readonly id: number | null;
  readonly level: number;
  readonly dead: boolean;
  readonly zoneId: string;
  /** What he orders reaches the server now (false while a lost connection comes back). */
  readonly online: boolean;
  /** Blows fell a moment ago (the lockout of running). */
  readonly fighting: boolean;
  /** Staff test mode: a blow does nothing. */
  readonly unhurt: boolean;
  /** Where its figure is drawn. */
  pose(): (Ground & { readonly heading: number }) | null;
}

/** Who is in sight, as the state last said it (null = not there), and whom the player selected. */
export interface Around {
  player(id: number): PlayerSnapshot | null;
  mob(id: number): MobSnapshot | null;
  readonly targetId: number | null;
}

/** Own steps a feature asks for. */
export interface Walk {
  /** Ordinary `move_to`; false = refused at once (seated: the hint is shown already). */
  to(x: number, z: number): boolean;
  /** Stops a character that walks or attacks. */
  halt(): void;
  /** The server refused an own intent with this number: the walk before it goes on, and so does its marker. */
  refused(seq: number): void;
  /** „Nejdřív vstaň“, with the key: something was too far for a seated character. */
  standFirst(): void;
  /** Null until it is loaded. */
  grid(): CollisionGrid | null;
}

/** What the app gives, free functions; the host adds the rest of `WorldContext`. */
export interface CoreContext {
  readonly t: Translate;
  readonly character: Readonly<CharacterSummary>;
  readonly me: Me;
  readonly around: Around;
  /** The time of the world, never `Date.now()` and never the ticks of the state (they fall behind). */
  readonly clock: Clock;
  readonly intents: Intents;
  readonly walk: Walk;
  readonly hud: WorldHud;
  /** Layer of the large windows (`.hud__character-slot`). */
  readonly slot: HTMLElement;
  readonly nav: NavHud;
  /** Null without WebGL. */
  readonly world: WorldView | null;
  readonly audio: GameAudio;
  readonly settings: SettingsStore;
  readonly items: ItemCatalog | null;
  readonly skillCatalog: SkillCatalog | null;
  readonly guide: WorldGuide | null;
  /** False = nothing went out (no room, or a wrong payload). */
  readonly send: <K extends ClientMessageType>(type: K, payload: ClientMessage<K>) => boolean;
  /** Keys and clicks belong to the world: joined, and nothing modal lies above it. */
  readonly ready: () => boolean;
  readonly notice: (i18nKey: string, params?: MessageParams) => void;
  /** Line of the Deník. */
  readonly journal: (entry: JournalEntry) => void;
  /** Text of the first key bound to an action, null = none. */
  readonly keyText: (action: KeyActionId) => string | null;
  /** A request with the token of the account. */
  readonly api: <T>(call: (api: ApiClient, accessToken: string) => Promise<T>) => Promise<T>;
}

export interface WorldContext extends CoreContext {
  /** Only once something happens: while the features are created there are no windows and keys yet. */
  readonly windows: Windows;
  readonly keys: Keys;
  /** Once per token, while the feature is created. */
  readonly provide: <T>(token: ServiceToken<T>, service: T) => void;
  /** Throws when nobody provided it: name the owner in `after`. */
  readonly use: <T>(token: ServiceToken<T>) => T;
  /** Null = nobody provided it (yet). */
  readonly find: <T>(token: ServiceToken<T>) => T | null;
}

export interface ClientFeature extends Ordered {
  /** Once per visit of the world. */
  readonly create: (ctx: WorldContext) => ClientFeaturePart;
}

export const defineClientFeature = (feature: ClientFeature): ClientFeature => feature;

/**
 * Creates the features in their order (`resolveFeatures`) and their host. One that cannot be created is reported and
 * the world runs without it; in a test that is a failure (`reportLater`).
 */
export function startFeatures(
  features: readonly ClientFeature[],
  core: CoreContext,
  services: TokenMap,
  stage: WindowStage,
  failed: (error: Error) => void,
): WorldHost {
  const ctx: WorldContext = {
    ...core,
    get windows() {
      return host.windows;
    },
    get keys() {
      return host;
    },
    provide: (token, service) => void services.set(token, service),
    use: (token) => services.get(token),
    find: (token) => services.find(token),
  };
  const parts = features.flatMap(({ id, create }) => {
    try {
      return [{ id, part: create(ctx) }];
    } catch (cause) {
      failed(new Error(`${id} could not start: ${String(cause)}`, { cause }));
      return [];
    }
  });
  const host: WorldHost = new WorldHost(parts, stage, failed);
  return host;
}
