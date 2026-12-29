/**
 * In-game bug report (P1, ADR 0019, docs/milestones/P1.md §4): `POST /api/bug-report` (Bearer).
 * The client sends the player's description plus technical context; the server adds the account,
 * the server version and the User-Agent header and stores the row in `bug_report`. Nothing else
 * personal is collected: no IP address, no e-mail, no free-form client state.
 */
import { z } from 'zod';
import { codePointLength } from './http';

/** Optional category chosen in the dialog (`ui.bug_report.category.<id>` in cs.yaml). */
export const BUG_REPORT_CATEGORIES = [
  'gameplay',
  'graphics',
  'controls',
  'connection',
  'performance',
  'text',
  'other',
] as const;
export type BugReportCategory = (typeof BUG_REPORT_CATEGORIES)[number];

/** Wire limits of a report (lengths of texts count Unicode code points). */
export const BUG_REPORT_LIMITS = {
  descriptionMinLength: 10,
  descriptionMaxLength: 2000,
  /** Newest client errors kept by the client ring buffer and accepted by the server. */
  maxClientErrors: 20,
  clientErrorMessageMaxLength: 300,
  clientErrorSourceMaxLength: 200,
  clientVersionMaxLength: 32,
  zoneIdMaxLength: 64,
  /** M4.16: the measurement of „Monitor výkonu“ as text. */
  performanceMaxLength: 1200,
  /** The server truncates the `User-Agent` header to this many characters before storing it. */
  userAgentMaxLength: 512,
  /** |x|, |z| of the reported position (metres; the zone is 1024 x 1536 m, this only rejects junk). */
  maxAbsCoordinate: 100_000,
  /** Camera distance and height of the floor (metres) and open windows of a reported view. */
  maxCameraDistanceM: 1000,
  maxAbsFloorM: 1000,
  maxOpenWindows: 8,
  /** Viewport size sanity bound (CSS pixels). */
  maxViewportPx: 20_000,
  /**
   * Upper bound of a client error's `atMs` (2100-01-01T00:00:00Z). Also keeps it inside the
   * range of `Date`, so the operator CLI can always format it.
   */
  maxClientErrorAtMs: 4_102_444_800_000,
  /**
   * JSON body cap of this route (the router-wide default is 16 kB, too small for a full report
   * with 20 errors in Czech UTF-8). The route mounts its own `express.json({ limit })`; nginx
   * has `client_max_body_size 32k` on `/api/`. Lengths are limited in code points, so a report
   * with 3–4 byte characters can still exceed it: the client drops the oldest errors until the
   * JSON fits `clientBodyBudgetBytes` (`fitBugReportToBodyLimit`).
   */
  bodyLimitBytes: 32 * 1024,
  /** What the client aims for (body cap minus a margin for headers-free slack and rounding). */
  clientBodyBudgetBytes: 31 * 1024,
} as const;

/** How the client captured an error (`diagnostics/error-buffer.ts`). */
export const CLIENT_ERROR_KINDS = ['error', 'unhandled_rejection', 'console'] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

const L = BUG_REPORT_LIMITS;

const codePoints = (min: number, max: number) =>
  z.string().refine((value) => {
    const length = codePointLength(value);
    return length >= min && length <= max;
  }, `must have ${min}-${max} characters`);

/** One captured client error (already redacted by the client; the server redacts again). */
export const ClientErrorEntrySchema = z.strictObject({
  /** Client wall clock (epoch ms) when the error happened. */
  atMs: z.number().int().nonnegative().max(L.maxClientErrorAtMs),
  kind: z.enum(CLIENT_ERROR_KINDS),
  message: codePoints(0, L.clientErrorMessageMaxLength),
  /** `file:line:col` of the error when known (no query strings: the client strips them). */
  source: codePoints(0, L.clientErrorSourceMaxLength).optional(),
});
export type ClientErrorEntry = z.output<typeof ClientErrorEntrySchema>;

const Coordinate = z.number().min(-L.maxAbsCoordinate).max(L.maxAbsCoordinate);
const ViewportPx = z.number().int().min(0).max(L.maxViewportPx);

const Degrees = z.number().min(0).max(360);
const Share = z.number().min(0).max(1);
/** An id or a word of the client (`mob.ash_stoker`, `rain`): it goes into an address, so nothing else fits. */
const Slug = z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/);

/**
 * What is needed to stand at the same place and see the same: numbers, never a picture (ADR 0019, addition of 29 December
 * 2026: a picture would carry the chat and the names of others). Directions are degrees of a heading: 0 = +z (south), 90 = +x.
 */
export const BugReportViewSchema = z.strictObject({
  /** The player's own turn, tilt below the horizon and distance; hills and walls correct them again. */
  camera: z.strictObject({
    look: Degrees,
    tilt: z.number().min(0).max(90),
    dist: z.number().min(0).max(L.maxCameraDistanceM),
  }),
  /** Where the own character faces. */
  heading: Degrees,
  /** Height of the floor or ground under it (m), as the client draws it. */
  floorM: z.number().min(-L.maxAbsFloorM).max(L.maxAbsFloorM),
  /** Time of day, 0 = midnight, 0.5 = noon. */
  time: Share,
  weather: Slug,
  /** How high the sea stands over the shoals and whether it comes; absent = the zone has no tide. */
  tide: z.strictObject({ share: Share, rising: z.boolean() }).optional(),
  quality: Slug,
  touch: z.boolean(),
  /** Ids of the open windows of the HUD. */
  windows: z.array(Slug).max(L.maxOpenWindows),
  /** Template id of the selected creature. Another player is never named. */
  target: Slug.optional(),
});
export type BugReportView = z.output<typeof BugReportViewSchema>;

/**
 * The address that opens a reported view in the photo mode of the client (docs/modules/client-photo-mode.md), from the root of
 * the game. Null without a place or a view. `classId` = the class of the reporting character, null = unknown. Pure.
 */
export function bugReportViewPath(
  position: { readonly x: number; readonly z: number } | null,
  view: BugReportView | null | undefined,
  classId: string | null = null,
): string | null {
  if (!position || !view) return null;
  const { camera, heading, tide } = view;
  const known = classId !== null && Slug.safeParse(classId).success;
  // Only numbers and `Slug`s: nothing here needs escaping.
  return `/?${[
    'debug=photo',
    `x=${position.x.toFixed(2)}`,
    `z=${position.z.toFixed(2)}`,
    // The camera of the game looks at the feet.
    'h=0',
    `look=${camera.look}`,
    `tilt=${camera.tilt}`,
    `dist=${camera.dist}`,
    `time=${view.time}`,
    `weather=${view.weather}`,
    ...(tide ? [`tide=${tide.share}`] : []),
    ...(tide?.rising ? ['rising=1'] : []),
    `quality=${view.quality}`,
    'people=1',
    'figure=idle',
    `turn=${Math.round(((heading - camera.look + 360) % 360) * 10) / 10}`,
    ...(known ? [`class=${classId.replace(/^class\./, '')}`] : []),
  ].join('&')}`;
}

/** Technical context gathered by the client when the dialog is sent. */
export const BugReportContextSchema = z.strictObject({
  /** `__APP_VERSION__` of the client build (CalVer). */
  clientVersion: codePoints(1, L.clientVersionMaxLength),
  /** The character in the world; the server keeps it only when it belongs to the account. */
  characterId: z.uuid().nullable(),
  /** `welcome.zone` of the current connection, null outside the world. */
  zoneId: codePoints(1, L.zoneIdMaxLength).nullable(),
  /** Last known own position (metres), null outside the world. */
  position: z.strictObject({ x: Coordinate, z: Coordinate }).nullable(),
  viewport: z.strictObject({ width: ViewportPx, height: ViewportPx }).optional(),
  /** Absent from an older client and without a picture of the world. */
  view: BugReportViewSchema.optional(),
  /** M4.16: text of „Zkopírovat měření“ while the performance monitor is on. */
  performance: codePoints(1, L.performanceMaxLength).optional(),
  /** Newest last; at most `maxClientErrors`. */
  errors: z.array(ClientErrorEntrySchema).max(L.maxClientErrors),
});
export type BugReportContext = z.output<typeof BugReportContextSchema>;

/** POST /api/bug-report body (strict; unknown keys → `400 invalid_request`). */
export const BugReportRequestSchema = z.strictObject({
  /** Trimmed by the server before the length check. */
  description: z
    .string()
    .max(L.descriptionMaxLength * 2)
    .transform((value) => sanitizeDiagnosticText(value).trim())
    .pipe(codePoints(L.descriptionMinLength, L.descriptionMaxLength)),
  category: z.enum(BUG_REPORT_CATEGORIES).optional(),
  context: BugReportContextSchema,
});
export type BugReportRequest = z.input<typeof BugReportRequestSchema>;
export type BugReportRequestParsed = z.output<typeof BugReportRequestSchema>;

/** 201 from POST /api/bug-report. The client shows the first 8 characters as the reference. */
export const BugReportResponseSchema = z.object({ id: z.uuid() });
export type BugReportResponse = z.output<typeof BugReportResponseSchema>;

/** Characters of the id shown to the player as the report reference (`ui.bug_report.sent`). */
export const BUG_REPORT_REFERENCE_LENGTH = 8;

export function bugReportReference(id: string): string {
  return id.slice(0, BUG_REPORT_REFERENCE_LENGTH);
}

/**
 * C0 control characters except tab, line feed and carriage return. PostgreSQL rejects U+0000 in
 * `text` and `jsonb`, and JSON escapes the others as 6-byte `\u00XX` sequences.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
/** UTF-16 surrogates without their pair (`jsonb` rejects them as `\udXXX` escapes). */
const LONE_SURROGATE_PATTERN =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Makes any client text storable and compact on the wire: removes C0 control characters (but
 * tab, LF, CR) and replaces lone surrogates with U+FFFD. Pure and idempotent. Part of
 * `redactDiagnosticText`; the server also runs it over the client version, the zone id and the
 * User-Agent.
 */
export function sanitizeDiagnosticText(text: string): string {
  return text.replace(CONTROL_PATTERN, '').replace(LONE_SURROGATE_PATTERN, '\uFFFD');
}

/** UTF-8 byte length of `text` (lone surrogates count 3 bytes, as U+FFFD). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Byte size of the JSON body `request` is sent as. */
export function bugReportBodyBytes(request: BugReportRequest): number {
  return utf8ByteLength(JSON.stringify(request));
}

/**
 * Drops the oldest client errors until the JSON body fits `budgetBytes` (default
 * `clientBodyBudgetBytes`). Returns a copy; the description and the rest of the context are
 * kept. With every error dropped a schema-valid report is at most ~9 kB, far below the cap.
 */
export function fitBugReportToBodyLimit(
  request: BugReportRequest,
  budgetBytes: number = L.clientBodyBudgetBytes,
): BugReportRequest {
  const errors = [...request.context.errors];
  const build = (): BugReportRequest => ({
    ...request,
    context: { ...request.context, errors: [...errors] },
  });
  let fitted = build();
  while (errors.length > 0 && bugReportBodyBytes(fitted) > budgetBytes) {
    errors.shift();
    fitted = build();
  }
  return fitted;
}

const EMAIL_PATTERN = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const BEARER_PATTERN = /\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi;
const TOKEN_PARAM_PATTERN = /([#?&](?:token|access_token|refresh_token)=)[^&#\s]+/gi;
/** Long runs of token-like characters (JWT parts, base64url and hex secrets). */
const LONG_SECRET_PATTERN = /[A-Za-z0-9_-]{32,}/g;

/**
 * Removes personal data and secrets from diagnostic text before it is sent or stored (client
 * ring buffer, server before insert, also the description): e-mail addresses → `[email]`,
 * `Bearer …` → `Bearer [token]`, `token=` URL parameters and runs of 32+ token characters →
 * `[token]`; also `sanitizeDiagnosticText` (control characters, lone surrogates). Pure and
 * idempotent.
 */
export function redactDiagnosticText(text: string): string {
  return sanitizeDiagnosticText(text)
    .replace(BEARER_PATTERN, '$1 [token]')
    .replace(TOKEN_PARAM_PATTERN, '$1[token]')
    .replace(EMAIL_PATTERN, '[email]')
    .replace(LONG_SECRET_PATTERN, '[token]');
}
