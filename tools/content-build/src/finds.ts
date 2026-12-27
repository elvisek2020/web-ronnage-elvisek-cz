/**
 * P1 (docs/milestones/T1.md §7.3): what the ebb leaves. Its texts follow from the ids (`find.<id>.name`, `.desc`) and are written nowhere in the
 * zone, so somebody has to look whether they are there and fit the card.
 */
import {
  FIND_OBJECT_ID,
  type EventsContent,
  type QuestsContent,
  type Zone,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

/** Longest texts (characters): two lines and four lines of the card on the narrowest screen. */
export const FIND_TEXT_LIMITS = { name: 40, desc: 180 } as const;

export interface FindsInput {
  zones: ReadonlyMap<string, Loaded<Zone>>;
  /** Null = broken or none. */
  quests: Pick<QuestsContent, 'objects'> | null | undefined;
  events: Pick<EventsContent, 'chains'> | null | undefined;
  catalogs: ReadonlyArray<{ catalog: Readonly<Record<string, string>>; file: string }>;
}

export function checkFinds({ zones, quests, events, catalogs }: FindsInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const objects = [
    ...(quests?.objects ?? []).map(({ id }) => id),
    ...(events?.chains ?? []).flatMap(({ steps }) =>
      Object.values(steps).flatMap((step) =>
        'object' in step && step.object ? [step.object.id] : [],
      ),
    ),
  ];
  for (const { value: zone, source } of zones.values()) {
    const ids = zone.tide?.finds?.ids ?? [];
    if (ids.length > 0 && objects.includes(FIND_OBJECT_ID))
      issues.push(
        issueAt(
          source,
          ['tide', 'finds'],
          `an object of a quest or an event is called "${FIND_OBJECT_ID}"`,
        ),
      );
    ids.forEach((id, i) => {
      const at = (message: string) =>
        issues.push(issueAt(source, ['tide', 'finds', 'ids', i], message));
      for (const [text, max] of Object.entries(FIND_TEXT_LIMITS)) {
        const key = `find.${id}.${text}`;
        for (const { catalog, file } of catalogs) {
          const words = Object.hasOwn(catalog, key) ? catalog[key]! : null;
          if (words === null) at(`i18n key "${key}" is missing in ${file}`);
          else if (words.length > max)
            at(`"${key}" has ${words.length} characters, at most ${max} fit`);
        }
      }
    });
  }
  return issues;
}
