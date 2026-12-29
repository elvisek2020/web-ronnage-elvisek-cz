/**
 * Bug report intake (P1, ADR 0019, docs/milestones/P1.md §4.3). HTTP concerns (Bearer, rate
 * limit, body parsing, status codes, metrics) live in http/bug-report-routes.ts; this service
 * verifies the character, redacts the texts, truncates the user agent and stores the row.
 */
import {
  BUG_REPORT_LIMITS,
  redactDiagnosticText,
  sanitizeDiagnosticText,
  type BugReportRequestParsed,
  type ClientErrorEntry,
} from '@ronnage/protocol';
import type { CharacterRepository } from '../characters/types';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { BugReportRecord, BugReportRepository, NewBugReportInput } from './types';

export interface BugReportServiceDeps {
  readonly reports: BugReportRepository;
  readonly characters: Pick<CharacterRepository, 'findOwned'>;
  /** APP_VERSION. */
  readonly serverVersion: string;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
}

export interface SubmitBugReportInput {
  readonly accountId: string;
  /** Parsed and trimmed `BugReportRequestSchema` body. */
  readonly request: BugReportRequestParsed;
  /** Raw `User-Agent` header (truncated to `BUG_REPORT_LIMITS.userAgentMaxLength` before storing). */
  readonly userAgent: string | undefined;
}

export interface BugReportService {
  /**
   * Keeps `context.characterId` only when `characters.findOwned(accountId, id)` finds it (else
   * null, never an error); runs `redactDiagnosticText` over the description and every client error
   * message/source and `sanitizeDiagnosticText` over the client version, zone id and user agent
   * (no U+0000, no lone surrogates: PostgreSQL rejects them); truncates the user agent; inserts; logs info `{ reportId, accountId, category }`
   * (never the description). Repository errors propagate (the route answers 500).
   */
  submit(input: SubmitBugReportInput): Promise<BugReportRecord>;
}

/** First `max` Unicode code points of `value` (never splits a surrogate pair). */
export function truncateCodePoints(value: string, max: number): string {
  // Cheap path: a string of at most `max` UTF-16 units has at most `max` code points.
  if (value.length <= max) return value;
  return Array.from(value).slice(0, max).join('');
}

/** `User-Agent` header → stored value: trimmed, at most `userAgentMaxLength` code points, empty → null. */
export function normalizeUserAgent(userAgent: string | undefined): string | null {
  const trimmed = sanitizeDiagnosticText(userAgent ?? '').trim();
  if (trimmed.length === 0) return null;
  return truncateCodePoints(trimmed, BUG_REPORT_LIMITS.userAgentMaxLength);
}

function redactClientError(entry: ClientErrorEntry): ClientErrorEntry {
  return {
    atMs: entry.atMs,
    kind: entry.kind,
    message: redactDiagnosticText(entry.message),
    ...(entry.source !== undefined ? { source: redactDiagnosticText(entry.source) } : {}),
  };
}

export function createBugReportService(deps: BugReportServiceDeps): BugReportService {
  const { reports, characters, logger } = deps;

  /** A foreign or unknown character id is dropped silently (never an error, ADR 0019). */
  const ownedCharacter = (accountId: string, characterId: string | null) =>
    characterId === null ? null : characters.findOwned(accountId, characterId);

  return {
    async submit({ accountId, request, userAgent }) {
      const { context } = request;
      const character = await ownedCharacter(accountId, context.characterId);
      const input: NewBugReportInput = {
        accountId,
        characterId: character?.id ?? null,
        characterLevel: character?.level ?? null,
        characterClass: character?.classId ?? null,
        category: request.category ?? null,
        description: redactDiagnosticText(request.description),
        // Every client string is sanitised: PostgreSQL rejects U+0000 in text and jsonb.
        clientVersion: sanitizeDiagnosticText(context.clientVersion),
        serverVersion: deps.serverVersion,
        zoneId: context.zoneId === null ? null : sanitizeDiagnosticText(context.zoneId),
        posX: context.position?.x ?? null,
        posZ: context.position?.z ?? null,
        userAgent: normalizeUserAgent(userAgent),
        viewportWidth: context.viewport?.width ?? null,
        viewportHeight: context.viewport?.height ?? null,
        performance:
          context.performance === undefined ? null : redactDiagnosticText(context.performance),
        // Only numbers and ids fit into it (`BugReportViewSchema`).
        view: context.view ?? null,
        clientErrors: context.errors
          .slice(-BUG_REPORT_LIMITS.maxClientErrors)
          .map(redactClientError),
      };
      const record = await reports.insert(input, new Date(deps.now()));
      logger.info(
        { reportId: record.id, accountId, category: record.category },
        'bug report stored',
      );
      return record;
    },
  };
}
