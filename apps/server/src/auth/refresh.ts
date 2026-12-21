/** Opaque refresh tokens (ADR 0005): 32 random bytes, base64url; only the SHA-256 hex is stored. */
import { createHash, randomBytes } from 'node:crypto';

export const REFRESH_TOKEN_BYTES = 32;
/** base64url of 32 bytes is 43 characters; anything far longer is not one of ours. */
export const REFRESH_TOKEN_MAX_LENGTH = 128;

export function generateRefreshToken(): string {
  return randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
