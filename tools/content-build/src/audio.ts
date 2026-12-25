/** Checks of content/audio.yaml that need the rest of the content (R2.1): sounds of skills that exist. */
import type { AudioManifest } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export const checkAudio = (
  { value, source }: Loaded<AudioManifest>,
  skills: ReadonlyMap<string, unknown>,
): ContentIssue[] =>
  Object.keys(value.skills ?? {})
    .filter((id) => !skills.has(id))
    .map((id) => issueAt(source, ['skills', id], `unknown skill ${id}`));
