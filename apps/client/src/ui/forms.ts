/**
 * DOM-free validation of the auth and character forms. Mirrors the server rules (shared code from
 * @ronnage/protocol and @ronnage/shared) for instant feedback; the server stays authoritative.
 */
import { HTTP_ERRORS, checkCredentials, type MetaResponse } from '@ronnage/protocol';
import { validateNewCharacterName, type CharacterNameRules } from '@ronnage/shared';
import { isApiError } from '../api';
import type { MessageParams } from '../i18n/translator';

/** A message for the player: i18n key + ICU params. */
export interface FormError {
  i18nKey: string;
  params?: MessageParams;
}

export type AuthMode = 'login' | 'register';

export interface AuthFormInput {
  email: string;
  password: string;
  /** Register only. */
  passwordConfirm?: string;
}

export type AuthFormResult =
  { ok: true; email: string; password: string } | { ok: false; error: FormError };

export const PASSWORDS_MISMATCH_KEY = 'error.passwords_mismatch';

export function validateAuthForm(mode: AuthMode, input: AuthFormInput): AuthFormResult {
  if (mode === 'login') {
    // Login does not hint at the password policy; an empty password can only end like a wrong
    // one on the server (invalid_credentials), so it is answered the same way without a request.
    if (input.email.trim() === '') return fail('email_invalid');
    if (input.password === '') return fail('invalid_credentials');
  }
  const check = checkCredentials({ email: input.email, password: input.password }, mode);
  if (!check.ok) return fail(check.error, check.params);
  if (mode === 'register' && input.password !== input.passwordConfirm) {
    return { ok: false, error: { i18nKey: PASSWORDS_MISMATCH_KEY } };
  }
  return { ok: true, email: check.email, password: check.password };
}

function fail(name: keyof typeof HTTP_ERRORS, params?: MessageParams): AuthFormResult {
  const error: FormError = { i18nKey: HTTP_ERRORS[name].i18nKey };
  if (params) error.params = params;
  return { ok: false, error };
}

/** Character name rules as published by `GET /api/meta`. */
export function nameRulesOf(meta: MetaResponse): CharacterNameRules {
  return {
    minLength: meta.character.nameMinLength,
    maxLength: meta.character.nameMaxLength,
    reservedNames: meta.character.reservedNames,
  };
}

export type CharacterFormResult =
  | { ok: true; name: string; classId: string }
  | { ok: false; field: 'name' | 'class'; error: FormError };

/** Why a name of a character cannot be used. */
export function nameError(reason: 'invalid' | 'reserved', rules: CharacterNameRules): FormError {
  return reason === 'reserved'
    ? { i18nKey: HTTP_ERRORS.character_name_reserved.i18nKey }
    : {
        i18nKey: HTTP_ERRORS.character_name_invalid.i18nKey,
        params: { min: rules.minLength, max: rules.maxLength },
      };
}

/** Validates the create-character form against the rules and classes from `/api/meta`. */
export function validateCharacterForm(
  rawName: string,
  classId: string | null,
  meta: MetaResponse,
): CharacterFormResult {
  const rules = nameRulesOf(meta);
  const name = validateNewCharacterName(rawName, rules);
  if (!name.ok) {
    return {
      ok: false,
      field: 'name',
      error: nameError(name.reason, rules),
    };
  }
  if (!classId || !meta.classes.some((playable) => playable.id === classId)) {
    return { ok: false, field: 'class', error: { i18nKey: HTTP_ERRORS.class_unknown.i18nKey } };
  }
  return { ok: true, name: name.name, classId };
}

/** Message for any thrown error: API errors carry their own key, anything else is generic. */
export function errorOf(error: unknown): FormError {
  if (isApiError(error)) {
    return error.params
      ? { i18nKey: error.i18nKey, params: error.params }
      : { i18nKey: error.i18nKey };
  }
  return { i18nKey: HTTP_ERRORS.server_error.i18nKey };
}
