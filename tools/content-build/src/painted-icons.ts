/**
 * M4.15 (docs/milestones/M4.15.md §8): items and skills without a painted icon. Only a warning of
 * the CLI: the client then shows the vector icon of `icon:`, and new content may land before its art
 * (`pnpm assets:icons`, docs/assets.md).
 */
import type { ContentBundle } from '@ronnage/content-schema';

/** Ids (`item.*`, `skill.*`, sorted) without an `asset.icon_item_*` / `asset.icon_skill_*` entry. */
export function missingPaintedIcons(
  bundle: Pick<ContentBundle, 'items' | 'skills'> & {
    assets?: { files: Readonly<Record<string, unknown>> } | undefined;
  },
): string[] {
  const files = bundle.assets?.files ?? {};
  return [...Object.keys(bundle.items), ...Object.keys(bundle.skills)]
    .filter((id) => !Object.hasOwn(files, `asset.icon_${id.replace('.', '_')}`))
    .sort();
}
