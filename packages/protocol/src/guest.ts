/**
 * G1 (ADR 0098, docs/milestones/G1.md): playing as a guest, ADDITIVE in protocol v11. A guest is an account without an e-mail and a password
 * (`account.kind = 'guest'`); the click in the verification e-mail makes the SAME account one of a player. The routes stand in `API_ROUTES`,
 * what a guest adds to the views of an account, a character and the meta in http.ts, the command of the staff in gm-guests.ts.
 */
import { z } from 'zod';
import { AppearanceSelectionSchema } from './appearance';
import { PROTOCOL_LIMITS } from './client-messages';
import {
  API_ROUTES,
  AUTH_LIMITS,
  CharacterSummarySchema,
  CredentialsRequestSchema,
  MeResponseSchema,
  SessionResponseSchema,
} from './http';

/**
 * `POST /api/guest` with the header `CSRF_HEADER` (it sets the refresh cookie, like a login): a new guest with his one character, whose name
 * the server gives. Answers: 201 `GuestResponse`, 400 `invalid_request` | `class_unknown` | `appearance_invalid`, 403 `csrf_failed` |
 * `guest_closed` (the door is closed, or this server has no guests), 429 `guest_limit` (new guests of the day, or all that are kept) |
 * `rate_limited {retryAfterS}` (this address).
 */
export const GuestRequestSchema = z.strictObject({
  classId: z.string().max(PROTOCOL_LIMITS.maxContentRefLength),
  /** Like `CreateCharacterRequest.appearance`: missing slots take the defaults of the class. */
  appearance: AppearanceSelectionSchema.optional(),
});
export type GuestRequest = z.output<typeof GuestRequestSchema>;

export const GuestResponseSchema = SessionResponseSchema.extend({
  character: CharacterSummarySchema,
});
export type GuestResponse = z.output<typeof GuestResponseSchema>;

/**
 * `POST /api/guest/account` (Bearer of a guest): he asks for an account. Nothing about the account changes yet: the link in the e-mail does
 * it, whoever opens it. Answers: 202 `GuestAccountResponse` (`account.pendingEmail` = where the link went), 409 `email_taken` |
 * `not_a_guest`, 429 `rate_limited {retryAfterS}` (the address of the client, or mails to this account or this e-mail), the errors of
 * e-mail and password as in register. With EMAIL_VERIFICATION_REQUIRED=false the account is one of a player in this very answer.
 */
export const GuestAccountRequestSchema = CredentialsRequestSchema;
export type GuestAccountRequest = z.output<typeof GuestAccountRequestSchema>;
export const GuestAccountResponseSchema = MeResponseSchema;
export type GuestAccountResponse = z.output<typeof GuestAccountResponseSchema>;

/**
 * `POST /api/characters/:characterId/name` (Bearer of a player): the own name of a character that still has a given one
 * (`CharacterSummary.nameGiven`), once. Answers: 200 `NameCharacterResponse`, 404 `not_found`, 409 `character_online` |
 * `name_already_chosen` | `character_name_taken`, the other errors of a name as in create.
 */
export const NameCharacterRequestSchema = z.strictObject({
  name: z.string().max(AUTH_LIMITS.rawFieldMaxLength),
});
export type NameCharacterRequest = z.output<typeof NameCharacterRequestSchema>;
export const NameCharacterResponseSchema = z.object({ character: CharacterSummarySchema });
export type NameCharacterResponse = z.output<typeof NameCharacterResponseSchema>;

/** Concrete URL of `API_ROUTES.characterName`. */
export function characterNamePath(characterId: string): string {
  return API_ROUTES.characterName.replace(':characterId', encodeURIComponent(characterId));
}
