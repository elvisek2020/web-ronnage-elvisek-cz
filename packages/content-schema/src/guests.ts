/**
 * G1 (ADR 0098, docs/milestones/G1.md): `content/guests.yaml` becomes the OPTIONAL bundle part `guests` (no `CONTENT_FORMAT_VERSION` bump).
 * Without it this server has no guests, whatever GUESTS_MAX says. Only the server reads it.
 */
import { z } from 'zod';

/** One capital, then small letters: only so are the words of `HostTichýRys` told apart. */
const Word = z.string().regex(/^\p{Lu}\p{Ll}+$/u, 'must be one capitalised word');
const Words = z.array(Word).min(1).max(100);

export const GuestsContentSchema = z.strictObject({
  /**
   * A guest is called `<prefix><adjective><noun>`. Words are only ever ADDED: whether a name is a given one is asked of this list, so a word
   * that changes or goes away would let whoever is called by it write. content-build checks every combination.
   */
  names: z.strictObject({ prefix: Word, adjectives: Words, nouns: Words }),
  /** Most guests the database keeps; then nobody new starts until somebody registers or is removed. */
  kept_max: z.number().int().min(1).max(100_000),
  /** Whoever stands on one spot for so long makes room for others. */
  idle_s: z.number().int().min(60).max(86_400),
  /** A guest who never got past level 1 goes this many days after he was seen last; the others go with their key (REFRESH_TOKEN_TTL_S). */
  novice_keep_days: z.number().int().min(1).max(30),
  /** Ledger rows that cost nothing (clothes, buyback, chests, all from one budget): `burst` at once, then `per_s` more each second. */
  ledger: z.strictObject({
    burst: z.number().int().min(1).max(10_000),
    per_s: z.number().gt(0).max(10),
  }),
});
export type GuestsContent = z.output<typeof GuestsContentSchema>;
