/**
 * DOM-free logic of the „Zpětná vazba“ dialog (P1, ADR 0019, docs/milestones/P1.md §8):
 * description validation and counter (Unicode code points of the trimmed text, like the server),
 * the request body with the technical context, and how a failed send is shown.
 */
import {
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_LIMITS,
  BugReportViewSchema,
  HTTP_ERRORS,
  codePointLength,
  fitBugReportToBodyLimit,
  sanitizeDiagnosticText,
  type BugReportCategory,
  type BugReportRequest,
  type BugReportView,
  type ClientErrorEntry,
} from '@ronnage/protocol';
import { isApiError } from '../api';
import { truncateCodePoints } from '../diagnostics/error-buffer';
import { errorOf, type FormError } from './forms';

const L = BUG_REPORT_LIMITS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Sent when the build has no version (never happens with a Vite build; keeps the body valid). */
export const UNKNOWN_CLIENT_VERSION = 'unknown';

/** Code points the server will count (it trims first). */
export function descriptionLength(text: string): number {
  return codePointLength(text.trim());
}

/** `too_short {min}` / `too_long {max}`, or null when the description can be sent. */
export function validateDescription(text: string): FormError | null {
  const length = descriptionLength(text);
  if (length < L.descriptionMinLength) {
    return { i18nKey: 'ui.bug_report.too_short', params: { min: L.descriptionMinLength } };
  }
  if (length > L.descriptionMaxLength) {
    return { i18nKey: 'ui.bug_report.too_long', params: { max: L.descriptionMaxLength } };
  }
  return null;
}

/** "123 / 2000" under the text area; `over` marks the counter as an error. */
export function descriptionCounter(text: string): FormError & { over: boolean } {
  const count = descriptionLength(text);
  return {
    i18nKey: 'ui.bug_report.counter',
    params: { count, max: L.descriptionMaxLength },
    over: count > L.descriptionMaxLength,
  };
}

/** The `<select>` value of a category: '' = none. Unknown values count as none. */
export function categoryFromValue(value: string): BugReportCategory | null {
  return (BUG_REPORT_CATEGORIES as readonly string[]).includes(value)
    ? (value as BugReportCategory)
    : null;
}

export interface BugReportInput {
  description: string;
  category: BugReportCategory | null;
  /** `__APP_VERSION__`. */
  clientVersion: string;
  /** The character in the world, null outside it. */
  characterId: string | null;
  /** `welcome.zone.id`, null outside the world. */
  zoneId: string | null;
  /** Last known own position (metres), null when unknown. */
  position: { x: number; z: number } | null;
  /** What the player sees (`diagnostics/report-view.ts`), null or absent = nothing is drawn. */
  view?: BugReportView | null;
  /** CSS pixel size of the window, null when unknown. */
  viewport: { width: number; height: number } | null;
  /** Ring buffer entries (`diagnostics/error-buffer.ts`), newest last. */
  errors: readonly ClientErrorEntry[];
  /** M4.16: the measurement of „Monitor výkonu“, null or absent = off. */
  performance?: string | null;
}

function coordinate(value: number): number | null {
  return Number.isFinite(value) && Math.abs(value) <= L.maxAbsCoordinate ? value : null;
}

function viewportPx(value: number): number {
  return Math.min(L.maxViewportPx, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
}

/**
 * The `POST /api/bug-report` body. Context values that would not pass the wire schema are dropped
 * (null / omitted) instead of failing the whole report: the description is what matters. The
 * oldest client errors are dropped while the JSON exceeds `clientBodyBudgetBytes` (the route and
 * nginx cap the body at 32 kB, lengths are counted in code points).
 */
export function buildBugReport(input: BugReportInput): BugReportRequest {
  const clientVersion =
    truncateCodePoints(
      sanitizeDiagnosticText(input.clientVersion).trim(),
      L.clientVersionMaxLength,
    ) || UNKNOWN_CLIENT_VERSION;
  const zoneId = input.zoneId
    ? truncateCodePoints(sanitizeDiagnosticText(input.zoneId), L.zoneIdMaxLength)
    : null;
  const x = input.position ? coordinate(input.position.x) : null;
  const z = input.position ? coordinate(input.position.z) : null;
  const request: BugReportRequest = {
    description: input.description.trim(),
    context: {
      clientVersion,
      characterId:
        input.characterId !== null && UUID_PATTERN.test(input.characterId)
          ? input.characterId
          : null,
      zoneId: zoneId === '' ? null : zoneId,
      position: x !== null && z !== null ? { x, z } : null,
      errors: input.errors.slice(-L.maxClientErrors).map((entry) => ({ ...entry })),
    },
  };
  if (input.category !== null) request.category = input.category;
  const view = BugReportViewSchema.safeParse(input.view);
  if (view.success) request.context.view = view.data;
  const performance = truncateCodePoints(
    sanitizeDiagnosticText(input.performance ?? '').trim(),
    L.performanceMaxLength,
  );
  if (performance !== '') request.context.performance = performance;
  if (input.viewport) {
    request.context.viewport = {
      width: viewportPx(input.viewport.width),
      height: viewportPx(input.viewport.height),
    };
  }
  return fitBugReportToBodyLimit(request);
}

/** How a failed send is shown in the dialog (429 per account → "Příliš mnoho pokusů"). */
export function bugReportFailure(error: unknown): FormError {
  if (isApiError(error) && error.status === 429) {
    return { i18nKey: HTTP_ERRORS.rate_limited.i18nKey };
  }
  return errorOf(error);
}
