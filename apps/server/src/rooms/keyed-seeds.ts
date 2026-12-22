import { createHmac, randomBytes } from 'node:crypto';
import type { KeyedSeeds } from '@ronnage/sim';

/** Length of the secret per-room key (256 bits). */
export const KEYED_SEED_KEY_BYTES = 32;
/** Shortest key accepted from a caller (tests): 128 bits. */
const MIN_KEY_BYTES = 16;

/**
 * Keyed seed derivation of the zone room (`SimContext.keyedSeeds`, security review of M5 loot):
 * HMAC-SHA256 over `stream:a:b` with a secret key drawn from crypto randomness per room, first
 * 4 bytes as uint32. The key never leaves the process and is never logged, so a client that sees
 * the tick, the entity ids and the outcomes cannot recover it (unlike the 31-bit sim seed) and
 * cannot predict later rolls.
 */
export function createKeyedSeeds(key: Uint8Array = randomBytes(KEYED_SEED_KEY_BYTES)): KeyedSeeds {
  if (key.length < MIN_KEY_BYTES) {
    throw new Error(`keyed seed key must have at least ${MIN_KEY_BYTES} bytes`);
  }
  const secret = Buffer.from(key);
  return {
    seed(stream, a, b) {
      return createHmac('sha256', secret).update(`${stream}:${a}:${b}`).digest().readUInt32BE(0);
    },
  };
}
