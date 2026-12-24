/**
 * M4.19 (ADR 0065, docs/milestones/M4.19.md §7): „Síň slávy“, the best living characters of real players.
 * `GET /api/hall-of-fame?character=<uuid>` (Bearer). One cached query serves everybody; the answer carries
 * names, classes, levels and counts, never an account, an e-mail or a bot.
 *
 * FINAL CONTRACT (designer).
 */
import { z } from 'zod';

export const HALL_OF_FAME_BOARDS = ['level', 'quests', 'discoveries'] as const;
export type HallOfFameBoard = (typeof HALL_OF_FAME_BOARDS)[number];

export const HALL_OF_FAME_LIMITS = {
  /** Rows of one board. */
  top: 50,
  /** The boards are computed at most once in this time. */
  cacheS: 60,
} as const;

/** One character of a board. */
export const HallOfFameRowSchema = z.object({
  /** From 1; equal results share a rank (1, 2, 2, 4). */
  rank: z.number().int().min(1),
  name: z.string(),
  classId: z.string(),
  level: z.number().int().min(1),
  /** Whole percents of the way to the next level, 0–99; 100 on the highest level. */
  xpPct: z.number().int().min(0).max(100),
  /** Finished quests (without daily contracts). */
  quests: z.number().int().min(0),
  /** Found waystones and places. */
  discoveries: z.number().int().min(0),
});
export type HallOfFameRow = z.output<typeof HallOfFameRowSchema>;

const Rows = z.array(HallOfFameRowSchema);

export const HallOfFameResponseSchema = z.object({
  /** Age of the numbers in seconds (0 … `cacheS`, more when the database is slow). */
  ageS: z.number().int().min(0),
  /** Characters that take part. */
  total: z.number().int().min(0),
  /** Best first, at most `top` rows. `quests` and `discoveries` leave out characters with none. */
  boards: z.object({ level: Rows, quests: Rows, discoveries: Rows }),
  /**
   * The asking character in each board, also outside the top; null = not in that board. The whole field is
   * null without `character`, for a character of somebody else and for one newer than the numbers.
   */
  own: z
    .object({
      level: HallOfFameRowSchema.nullable(),
      quests: HallOfFameRowSchema.nullable(),
      discoveries: HallOfFameRowSchema.nullable(),
    })
    .nullable(),
});
export type HallOfFameResponse = z.output<typeof HallOfFameResponseSchema>;
