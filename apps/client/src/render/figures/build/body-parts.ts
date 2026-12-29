/** Which files of the catalog belong to a body with a build: the bodies themselves (`_lite` too) and the old clothes cut for them. */
import type { BodyFigure } from '@ronnage/content-schema';
import type { RenderCatalog } from '../../assets/catalog';

export interface BodyPart {
  readonly kind: 'body' | 'clothes';
  /** Option id of the slot `body`. */
  readonly body: string;
  readonly figure: BodyFigure;
}

export interface BodyParts {
  of(assetId: string): BodyPart | undefined;
  /** The files of a body, the whole one first; none = it has no build. */
  filesOf(body: string): readonly string[];
}

/** Sets that move, hair and beards are not in it: they hang on one joint and go where it goes; the new clothes hold both bodies (`piece-store.ts`). */
export function bodyParts(catalog: RenderCatalog | null): BodyParts {
  const parts = new Map<string, BodyPart>();
  const files = new Map<string, string[]>();
  const figures = catalog?.visuals.figure?.bodies ?? {};
  for (const [body, figure] of Object.entries(figures)) {
    const own = (id: string) => [id, `${id}_lite`].filter((file) => catalog!.assets[file]);
    const model = catalog!.appearance.options.body?.find(({ id }) => id === body)?.model;
    files.set(body, model ? own(model) : []);
    for (const id of files.get(body)!) parts.set(id, { kind: 'body', body, figure });
    for (const { parts_by_body } of Object.values(catalog!.appearance.outfits)) {
      for (const id of (parts_by_body[body] ?? []).flatMap(own)) {
        parts.set(id, { kind: 'clothes', body, figure });
      }
    }
  }
  return { of: (id) => parts.get(id), filesOf: (body) => files.get(body) ?? [] };
}
