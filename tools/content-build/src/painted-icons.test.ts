import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { missingPaintedIcons } from './painted-icons';

const collection = (...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, {}])) as unknown as ContentBundle['items'] &
    ContentBundle['skills'];

describe('missingPaintedIcons', () => {
  it('lists items and skills without an icon asset', () => {
    expect(
      missingPaintedIcons({
        items: collection('item.oak_cudgel', 'item.new_hat'),
        skills: collection('skill.heavy_blow', 'skill.new_trick'),
        assets: { files: { 'asset.icon_item_oak_cudgel': {}, 'asset.icon_skill_heavy_blow': {} } },
      }),
    ).toEqual(['item.new_hat', 'skill.new_trick']);
  });

  it('lists everything for a bundle without a manifest', () => {
    expect(
      missingPaintedIcons({ items: collection('item.a'), skills: collection('skill.b') }),
    ).toEqual(['item.a', 'skill.b']);
  });
});
