import { formatPath, type ContentIssue } from './issues';
import type { YamlFile } from './yaml-file';

/** A schema-valid value and the YAML file it came from (for line lookups in issues). */
export interface Loaded<T> {
  value: T;
  source: YamlFile;
}

/** An issue at a document path of `source` (line resolved from the YAML). */
export function issueAt(
  source: YamlFile,
  path: readonly PropertyKey[],
  message: string,
): ContentIssue {
  return { file: source.file, line: source.lineOf(path), path: formatPath(path), message };
}
