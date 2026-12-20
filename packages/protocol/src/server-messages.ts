/**
 * Server -> client messages (PRD §9). State itself travels as Colyseus Schema patches; these are
 * discrete events. Texts are never sent: only i18n keys + params, localised on the client.
 */
export interface CombatEventMessage {
  src: number;
  dst: number;
  skill?: string;
  dmg: number;
  crit: boolean;
  miss: boolean;
}

export interface XpGainMessage {
  amount: number;
}

export interface LevelUpMessage {
  level: number;
}

export interface InventoryDeltaMessage {
  added: Array<{ itemId: string; templateId: string; qty: number; slot: number }>;
  removed: string[];
  changed: Array<{ itemId: string; qty: number; slot: number }>;
}

export type I18nParams = Record<string, string | number>;

export interface SystemMessage {
  i18nKey: string;
  params?: I18nParams;
}

export interface ErrorMessage {
  code: number;
  i18nKey: string;
}

/** Sent once right after a successful join. */
export interface WelcomeMessage {
  protocolVersion: number;
  serverVersion: string;
  tickRateHz: number;
}

export interface ServerMessages {
  welcome: WelcomeMessage;
  combat_event: CombatEventMessage;
  xp_gain: XpGainMessage;
  level_up: LevelUpMessage;
  inventory_delta: InventoryDeltaMessage;
  system_msg: SystemMessage;
  error: ErrorMessage;
}

export type ServerMessageType = keyof ServerMessages;
export type ServerMessage<K extends ServerMessageType = ServerMessageType> = ServerMessages[K];
