import type { z } from 'zod';
import {
  CLIENT_MESSAGE_SCHEMAS,
  JoinOptionsSchema,
  type ClientMessage,
  type ClientMessageType,
  type JoinOptions,
} from './client-messages';
import { ERROR_CODES, type ProtocolError } from './errors';
import { PROTOCOL_VERSION } from './version';

export interface ParseFailure {
  ok: false;
  error: ProtocolError;
  issues?: z.core.$ZodIssue[];
}

/** Discriminated by `type`: narrowing `result.type` narrows `result.data`. */
export type ParseSuccess<K extends ClientMessageType = ClientMessageType> = {
  [T in K]: { ok: true; type: T; data: ClientMessage<T> };
}[K];

export type ParseResult<K extends ClientMessageType = ClientMessageType> =
  ParseSuccess<K> | ParseFailure;

export function isClientMessageType(type: unknown): type is ClientMessageType {
  return typeof type === 'string' && Object.hasOwn(CLIENT_MESSAGE_SCHEMAS, type);
}

/** Validate an untrusted client message; unknown types and schema failures map to `invalid_message`. */
export function parseClientMessage<K extends ClientMessageType>(
  type: K,
  payload: unknown,
): ParseResult<K>;
export function parseClientMessage(type: unknown, payload: unknown): ParseResult;
export function parseClientMessage(type: unknown, payload: unknown): ParseResult {
  if (!isClientMessageType(type)) return { ok: false, error: ERROR_CODES.invalid_message };
  const result = CLIENT_MESSAGE_SCHEMAS[type].safeParse(payload);
  if (!result.success) {
    return { ok: false, error: ERROR_CODES.invalid_message, issues: result.error.issues };
  }
  return { ok: true, type, data: result.data } as ParseSuccess;
}

export type JoinOptionsResult = { ok: true; data: JoinOptions } | ParseFailure;

/**
 * Validate join options. A missing or different `protocolVersion` is `outdated_client`
 * (close/error code 4001) — checked first, so old clients get the right message even if the rest
 * of their options no longer match. Other malformed options are `invalid_message`.
 */
export function parseJoinOptions(options: unknown): JoinOptionsResult {
  const version = (options as { protocolVersion?: unknown } | null | undefined)?.protocolVersion;
  if (version !== PROTOCOL_VERSION) return { ok: false, error: ERROR_CODES.outdated_client };
  const result = JoinOptionsSchema.safeParse(options);
  if (!result.success) {
    return { ok: false, error: ERROR_CODES.invalid_message, issues: result.error.issues };
  }
  return { ok: true, data: result.data };
}
