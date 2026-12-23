/**
 * Chat and moderation rules (M4.7, docs/milestones/M4.7.md §5, ADR 0023): `content/moderation.yaml`
 * becomes the OPTIONAL bundle part `moderation` (added without a `CONTENT_FORMAT_VERSION` bump, like
 * `audio`; the format bump of the combined release belongs to M4.6). The server's chat service
 * reads every number from here; the client reads the masking part of `filter` (`leet`,
 * `profanity`, `allow`; Vite define `__CHAT_FILTER__`) and `gm.context_mute_minutes`
 * (`__GM_CONTEXT_MUTE_MINUTES__`). A bundle without the part: the server disables chat (every
 * `chat` is answered `chat_rejected invalid`) and logs a warning; content-build always emits it
 * when the file exists.
 *
 * Word lists are written by the project (Czech + English), never copied from third-party lists.
 * Entries are in NORMALISED form (`normalizeChatToken` in @ronnage/shared): lower case ASCII
 * letters without diacritics, leetspeak already mapped; a trailing `*` matches every token that
 * starts with the stem, otherwise the whole token must match.
 */
import { z } from 'zod';
import { Positive, PositiveInt } from './common';

/** A token bucket: refills `per_s` tokens per second up to `burst`; one message costs one token. */
export const ChatRateSchema = z.strictObject({
  per_s: Positive,
  burst: z.number().int().min(1).max(20),
});
export type ChatRate = z.output<typeof ChatRateSchema>;

export const ChatRulesSchema = z.strictObject({
  /**
   * Okolí (`say`) reaches players within this distance of the sender (and inside the sender's
   * AOI). content-build checks it does not exceed the guaranteed AOI coverage
   * (`balance.aoi.cell_size_m × balance.aoi.radius_cells`).
   */
  say_radius_m: Positive,
  /** Every channel together. */
  rate: ChatRateSchema,
  /** `zone` additionally consumes from this bucket. */
  zone_rate: ChatRateSchema,
  /** Characters younger than `age_minutes` (since `character.created_at`) use these buckets. */
  new_character: z.strictObject({
    age_minutes: PositiveInt,
    rate: ChatRateSchema,
    zone_rate: ChatRateSchema,
  }),
  /**
   * Spam: a message whose normalised text equals one of the sender's messages of the last
   * `window_s` seconds is accepted at most `max_same` times in that window (then `repeated`).
   */
  repeat: z.strictObject({ window_s: Positive, max_same: z.number().int().min(1).max(10) }),
  /** Runs of the same character longer than this are collapsed to this length ("aaaaaaa"). */
  max_repeated_chars: z.number().int().min(2).max(20),
  /** In-memory chat lines kept per zone for report context (never persisted). */
  ring_buffer_lines: z.number().int().min(50).max(10_000),
});
export type ChatRules = z.output<typeof ChatRulesSchema>;

export const ReportRulesSchema = z.strictObject({
  /** At most this many of the target's recent lines are attached to a report. */
  context_lines: z.number().int().min(1).max(100),
  /** Lines older than this are not attached. */
  context_max_age_s: Positive,
  /** Reports per reporting account per rolling hour (then `social_result limit`). */
  max_per_hour: z.number().int().min(1).max(100),
});
export type ReportRules = z.output<typeof ReportRulesSchema>;

export const BlockRulesSchema = z.strictObject({
  /** Accounts one account can block (then `social_result limit`). */
  max_per_account: z.number().int().min(1).max(1000),
});
export type BlockRules = z.output<typeof BlockRulesSchema>;

/** A list entry: normalised stem (`[a-z]{2,}`), optional trailing `*` for prefix matching. */
export const FilterWord = z
  .string()
  .regex(/^[a-z]{2,40}\*?$/, 'must be a normalised lower-case word, optionally ending with "*"');

export const ChatFilterSchema = z.strictObject({
  /** Leetspeak and look-alike characters mapped before matching (single character -> letter). */
  leet: z.record(z.string().length(1), z.string().regex(/^[a-z]$/)),
  /** Severe words (slurs, hate, threats): the message is refused (`chat_rejected blocked_word`). */
  blocked: z.array(FilterWord),
  /** Mild profanity: delivered; the client masks it when the player's filter is on (default). */
  profanity: z.array(FilterWord),
  /** Whole normalised tokens that never match (false positives of the stems above). */
  allow: z.array(z.string().regex(/^[a-z]{2,40}$/)),
  links: z.strictObject({
    /** Refuse messages with a web address (`chat_rejected link`). */
    block: z.boolean(),
    /** Top-level domains recognised in bare addresses like `example.cz` (besides `http(s)://`, `www.`). */
    tlds: z.array(z.string().regex(/^[a-z]{2,12}$/)).min(1),
  }),
});
export type ChatFilter = z.output<typeof ChatFilterSchema>;

/** In-game GM tools (ADR 0024). */
export const GmRulesSchema = z.strictObject({
  /**
   * Minutes of the GM quick mute in the chat name context menu (baked into the client as
   * `__GM_CONTEXT_MUTE_MINUTES__`). At most 7 days = the wire bound `CHAT_LIMITS.maxMuteMinutes`.
   */
  context_mute_minutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60),
  /**
   * M4.12 (docs/milestones/M4.12.md §5): duration presets of the mute dialog in „Správa hry“
   * (minutes, ascending, 1–6 entries, each ≤ 7 days = `CHAT_LIMITS.maxMuteMinutes`). Optional:
   * absent = the dialog offers `context_mute_minutes` and the custom field only. Baked into the
   * client through `__ADMIN_CATALOG__` (`adminCatalogOf`).
   */
  mute_presets_minutes: z
    .array(
      z
        .number()
        .int()
        .min(1)
        .max(7 * 24 * 60),
    )
    .min(1)
    .max(6)
    .refine((list) => list.every((value, i) => i === 0 || value > (list[i - 1] ?? 0)), {
      error: 'must be strictly ascending',
    })
    .optional(),
  /**
   * M4.12: duration presets of the ban dialog (days, ascending, 1–6 entries, each ≤ 3650 =
   * `ADMIN_TOOLS_LIMITS.maxBanDays`). „Natrvalo“ and a custom number are always offered. Optional:
   * absent = custom field and „Natrvalo“ only.
   */
  ban_presets_days: z
    .array(z.number().int().min(1).max(3650))
    .min(1)
    .max(6)
    .refine((list) => list.every((value, i) => i === 0 || value > (list[i - 1] ?? 0)), {
      error: 'must be strictly ascending',
    })
    .optional(),
  /**
   * M4.12 round 2: lead-time presets of the maintenance form in „Správa hry“ (minutes, ascending,
   * 1–6 entries, each ≤ 1440 = 24 h = `MAINTENANCE_LIMITS.maxLeadS`). Optional: absent = the
   * minutes field only.
   */
  maintenance_presets_minutes: z
    .array(
      z
        .number()
        .int()
        .min(1)
        .max(24 * 60),
    )
    .min(1)
    .max(6)
    .refine((list) => list.every((value, i) => i === 0 || value > (list[i - 1] ?? 0)), {
      error: 'must be strictly ascending',
    })
    .optional(),
  /**
   * M4.15 (docs/milestones/M4.15.md §6): movement speed multiplier of the staff test mode („Super
   * režim“). Optional: absent = `DEFAULT_SUPER_SPEED_FACTOR` (admin-catalog.ts). The server hands it
   * to the sim (source `gm`), the client reads it from `super_state` and shows it from
   * `__ADMIN_CATALOG__`.
   */
  super_speed_factor: z.number().min(1.1).max(4).optional(),
});
export type GmRules = z.output<typeof GmRulesSchema>;

export const ModerationSchema = z.strictObject({
  chat: ChatRulesSchema,
  reports: ReportRulesSchema,
  blocks: BlockRulesSchema,
  gm: GmRulesSchema,
  filter: ChatFilterSchema,
});
export type Moderation = z.output<typeof ModerationSchema>;
