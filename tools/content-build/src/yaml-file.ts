import { readFile } from 'node:fs/promises';
import { isNode, LineCounter, parseDocument, type Document } from 'yaml';
import type { ContentIssue } from './issues';

/** A parsed YAML file that can map document paths back to source lines. */
export interface YamlFile {
  /** Path relative to the content dir, with forward slashes. */
  file: string;
  data: unknown;
  /** 1-based line of the deepest existing node on `path` (undefined if unknown). */
  lineOf(path: readonly PropertyKey[]): number | undefined;
}

export type YamlLoadResult = { ok: true; yaml: YamlFile } | { ok: false; issues: ContentIssue[] };

export async function loadYamlFile(absPath: string, file: string): Promise<YamlLoadResult> {
  const source = await readFile(absPath, 'utf8');
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, { lineCounter, prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length > 0) {
    return {
      ok: false,
      issues: doc.errors.map((error) => ({
        file,
        line: lineCounter.linePos(error.pos[0]).line || 1,
        message: `YAML syntax error: ${error.message.split('\n')[0] ?? error.message}`,
      })),
    };
  }
  return {
    ok: true,
    yaml: { file, data: doc.toJS(), lineOf: (path) => lineOf(doc, lineCounter, path) },
  };
}

function lineOf(
  doc: Document,
  lineCounter: LineCounter,
  path: readonly PropertyKey[],
): number | undefined {
  // Walk up until a node exists (a missing key points at its parent object).
  for (let depth = path.length; depth >= 0; depth--) {
    const node: unknown = depth === 0 ? doc.contents : doc.getIn(path.slice(0, depth), true);
    if (isNode(node) && node.range) return lineCounter.linePos(node.range[0]).line || 1;
  }
  return undefined;
}
