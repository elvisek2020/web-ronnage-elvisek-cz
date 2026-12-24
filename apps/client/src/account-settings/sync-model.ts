/**
 * M4.16 (ADR 0056 §3, docs/milestones/M4.16.md §9): the rules of following the player, without a browser
 * and without a server. A section without `SectionMeta` has never been compared with the account; what
 * happens to it here is „from before“ and never wins over something the account already has.
 */
import { ACCOUNT_SETTINGS_LIMITS } from '@ronnage/protocol';
import { mergeFogData } from '@ronnage/shared';
import {
  MAX_PARKED_ACCOUNTS,
  type SectionMeta,
  type SyncedSectionName,
  type SyncMeta,
} from './contracts';
import { isDefaultData, sameData, type SectionData } from './sections';

export const emptyMeta = (): SyncMeta => ({ v: 1, owner: null, sections: {}, parked: {} });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseSectionMeta(value: unknown): SectionMeta | null {
  if (!isRecord(value)) return null;
  const { changedAt, dirty, frozen, base } = value;
  const time = (at: unknown) => (typeof at === 'number' && Number.isFinite(at) ? at : null);
  return {
    changedAt: time(changedAt),
    dirty: dirty === true,
    ...(base === undefined ? {} : { base: time(base) }),
    ...(frozen === true ? { frozen } : {}),
  };
}

function entriesOf<T>(value: unknown, parse: (entry: unknown) => T | null): Record<string, T> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const parsed = parse(entry);
      return parsed === null ? [] : [[key, parsed]];
    }),
  );
}

/** Broken data = nobody has signed in here yet. */
export function parseMeta(raw: string | null): SyncMeta {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? 'null');
  } catch {
    return emptyMeta();
  }
  if (!isRecord(value) || value.v !== 1) return emptyMeta();
  return {
    v: 1,
    owner: typeof value.owner === 'string' ? value.owner : null,
    sections: entriesOf(value.sections, parseSectionMeta),
    parked: entriesOf(value.parked, (entry) => {
      if (!isRecord(entry) || typeof entry.at !== 'number') return null;
      const sections = entriesOf(entry.sections, (section) => {
        const meta = parseSectionMeta(section);
        const data = isRecord(section) ? section.data : null;
        return meta && isRecord(data) ? { ...meta, data } : null;
      });
      return { at: entry.at, sections };
    }),
  };
}

/** Keeps the accounts parked last. */
export function pruneParked(parked: SyncMeta['parked']): SyncMeta['parked'] {
  const newest = Object.entries(parked).sort(([, a], [, b]) => b.at - a.at);
  return Object.fromEntries(newest.slice(0, MAX_PARKED_ACCOUNTS));
}

/** Age of a change for the server; „unknown when“ is the greatest one. */
export function ageOf(changedAt: number | null, nowMs: number): number {
  if (changedAt === null) return ACCOUNT_SETTINGS_LIMITS.maxAgeMs;
  return Math.min(ACCOUNT_SETTINGS_LIMITS.maxAgeMs, Math.max(0, Math.round(nowMs - changedAt)));
}

export interface LocalSection {
  meta: SectionMeta | undefined;
  data: SectionData | null;
}
export interface RemoteSection {
  format: number;
  ageMs: number;
  data: SectionData;
}
export interface Resolution {
  meta: SectionMeta;
  /** Goes into the browser. */
  write?: SectionData;
}

/**
 * The age of a record is counted when the answer leaves the server, so the same change looks a little
 * different each time. Two changes closer than this count as the same one.
 */
const SAME_CHANGE_MS = 30_000;

/** Somebody else changed the section after this browser saw it last (`SectionMeta.base`). */
function changedElsewhere(base: number | null, remote: RemoteSection, nowMs: number): boolean {
  return base === null || nowMs - remote.ageMs > base + SAME_CHANGE_MS;
}

/** The world runs, records stay as they are: may this section go out as an ordinary change? */
export function isUpToDate(
  meta: SectionMeta,
  remote: RemoteSection | undefined,
  nowMs: number,
): boolean {
  const base = meta.base === undefined ? meta.changedAt : meta.base;
  return !remote || !changedElsewhere(base, remote, nowMs);
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];

/**
 * The guide of the account and the one a world moved on here without knowing about it: every step done
 * anywhere is done, closed anywhere is closed. A guide started again on one side only wins.
 */
export function mergeGuide(account: SectionData, here: SectionData): SectionData {
  const freshStart = here.restarted === true && strings(here.done).length === 0;
  if (account.version !== here.version || freshStart) return here;
  if ((account.restarted === true) !== (here.restarted === true)) {
    return here.restarted === true ? here : account;
  }
  return {
    ...account,
    done: [...new Set([...strings(account.done), ...strings(here.done)])],
    dismissed: account.dismissed === true || here.dismissed === true,
  };
}

/** What to do with one section after an answer of the server (`remote` undefined = it has none). */
export function resolveSection(
  section: SyncedSectionName,
  format: number,
  local: LocalSection,
  remote: RemoteSection | undefined,
  nowMs: number,
): Resolution {
  const { data } = local;
  const { changedAt, dirty, base } = local.meta ?? { changedAt: null, dirty: false };
  if (!remote) return { meta: { changedAt, dirty: dirty || !isDefaultData(section, data) } };
  if (remote.format > format) return { meta: { changedAt, dirty, frozen: true } };
  const remoteAt = nowMs - remote.ageMs;
  if (section === 'fog') {
    const stored = mergeFogData(remote.data, null);
    const both = mergeFogData(remote.data, data);
    const more = !sameData(section, both, stored);
    return {
      meta: { changedAt: more ? changedAt : remoteAt, dirty: more },
      ...(sameData(section, both, data) ? {} : { write: { ...both } }),
    };
  }
  const overtaken = dirty && base !== undefined && changedElsewhere(base, remote, nowMs);
  if (overtaken && section === 'tutorial' && data) {
    const both = mergeGuide(remote.data, data);
    const more = !sameData(section, both, remote.data);
    return {
      meta: { changedAt: more ? nowMs : remoteAt, dirty: more },
      ...(sameData(section, both, data) ? {} : { write: both }),
    };
  }
  if (dirty && !overtaken && changedAt !== null && changedAt > remoteAt) {
    if (!sameData(section, data, remote.data)) return { meta: { changedAt, dirty } };
  }
  return { meta: { changedAt: remoteAt, dirty: false }, write: remote.data };
}
