import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testBranchGuide } from '../answers/answers-fixture';
import { setRenderCatalogForTests } from '../render/assets/catalog';
import { catalogFixture } from '../render/figures/catalog-fixture';
import type { FakeElement } from './admin/test-dom';
import { byClass, byTag, findAll, installFakeDocument } from './admin/test-dom';
import {
  actionArt,
  ART_RETRY_MS,
  artAssetId,
  hasSkillArt,
  itemArt,
  prefetchArt,
  resetArtForTests,
  skillArt,
} from './art-icon';

const icon = (file: string) => ({
  file: `game/icons/${file}.webp`,
  v: '01234567',
  kind: 'texture' as const,
  bytes: 5000,
  group: 'lazy' as const,
});

const fake = (node: HTMLElement) => node as unknown as FakeElement;
const images = (node: HTMLElement) => findAll(fake(node), byTag('img'));
const vectors = (node: HTMLElement) => findAll(fake(node), byClass('art-icon__vector'));
const srcOf = (node: HTMLElement) => (images(node)[0] as unknown as { src?: string })?.src;
const painted = (node: HTMLElement) => fake(node).classList.contains('art-icon--painted');

beforeEach(() => {
  installFakeDocument();
  resetArtForTests();
  const catalog = catalogFixture();
  setRenderCatalogForTests({
    ...catalog,
    assets: {
      ...catalog.assets,
      'asset.icon_item_oak_cudgel': icon('item/oak_cudgel'),
      'asset.icon_skill_heavy_blow': icon('skill/heavy_blow'),
      'asset.icon_skill_attack_cast': icon('skill/attack_cast'),
      'asset.icon_ui_gold': icon('ui/gold'),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  setRenderCatalogForTests(undefined);
});

describe('artAssetId', () => {
  it('maps ids to icon assets', () => {
    expect(artAssetId('item.oak_cudgel')).toBe('asset.icon_item_oak_cudgel');
    expect(artAssetId('skill.heavy_blow')).toBe('asset.icon_skill_heavy_blow');
    expect(artAssetId('action.sit')).toBe('asset.icon_skill_sit');
    expect(artAssetId('currency.gold')).toBe('asset.icon_ui_gold');
    for (const id of ['', 'item', 'item.', '.x', 'mob.wolf', 'constructor.x']) {
      expect(artAssetId(id), id).toBeNull();
    }
  });
});

describe('painted icons', () => {
  it('shows the vector icon at once and swaps it for the loaded picture', () => {
    const art = itemArt('item.oak_cudgel', 'cudgel');
    expect(fake(art).className).toBe('art-icon item-icon');
    expect(vectors(art)).toHaveLength(1);
    expect(srcOf(art)).toBe('/game/icons/item/oak_cudgel.webp?v=01234567');
    expect(painted(art)).toBe(false);

    images(art)[0]?.dispatch('load');
    expect(painted(art)).toBe(true);
    expect(vectors(art)).toHaveLength(0);
    expect(fake(art).classList.contains('art-icon--fade')).toBe(true);
  });

  it('draws a picture that loaded before without the vector icon and without a fade', () => {
    images(skillArt('skill.heavy_blow', 'strike'))[0]?.dispatch('load');
    const again = skillArt('skill.heavy_blow', 'strike');
    expect(painted(again)).toBe(true);
    expect(vectors(again)).toHaveLength(0);
    images(again)[0]?.dispatch('load');
    expect(fake(again).classList.contains('art-icon--fade')).toBe(false);
  });

  it('keeps the vector icon after an error and asks again only later', () => {
    vi.useFakeTimers();
    const art = itemArt('item.oak_cudgel', 'cudgel');
    images(art)[0]?.dispatch('error');
    expect(painted(art)).toBe(false);
    expect(vectors(art)).toHaveLength(1);
    expect(images(art)).toHaveLength(0);

    expect(images(itemArt('item.oak_cudgel', 'cudgel'))).toHaveLength(0);
    vi.advanceTimersByTime(ART_RETRY_MS);
    expect(images(itemArt('item.oak_cudgel', 'cudgel'))).toHaveLength(1);
  });

  it('requests nothing for an item without art or a build without a catalog', () => {
    expect(images(itemArt('item.new_hat', 'hood'))).toHaveLength(0);
    setRenderCatalogForTests(null);
    const art = itemArt('item.oak_cudgel', 'cudgel');
    expect(images(art)).toHaveLength(0);
    expect(vectors(art)).toHaveLength(1);
  });

  it('draws the attack by the class style and money as a coin', () => {
    expect(srcOf(actionArt('attack', 'cast'))).toContain('/skill/attack_cast.webp');
    expect(vectors(actionArt('attack', 'melee'))).toHaveLength(1);
    const gold = itemArt('currency.gold', 'junk');
    expect(srcOf(gold)).toContain('/ui/gold.webp');
    expect(findAll(fake(gold), byClass('art-icon__coin'))).toHaveLength(1);
  });

  it('prefetch resolves when every picture has loaded or failed', async () => {
    const created: FakeElement[] = [];
    const doc = document as unknown as { createElement: (tag: string) => FakeElement };
    const create = doc.createElement;
    doc.createElement = (tag) => {
      const node = create(tag);
      created.push(node);
      return node;
    };
    let done = false;
    const all = prefetchArt([
      'item.oak_cudgel',
      'item.oak_cudgel',
      'skill.heavy_blow',
      'item.none',
    ]).then(() => (done = true));
    expect(created).toHaveLength(2);
    created[0]?.dispatch('load');
    await Promise.resolve();
    expect(done).toBe(false);
    created[1]?.dispatch('error');
    await all;
    expect(painted(itemArt('item.oak_cudgel', 'cudgel'))).toBe(true);
    expect(images(skillArt('skill.heavy_blow', 'strike'))).toHaveLength(0);
  });
});

describe('slot states over a painted icon', () => {
  const css = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('beat the general "disabled" filter of gauges.css, which loads later', () => {
    const classes = (selector: string) => selector.match(/\.[a-z][a-z0-9_-]*/g)?.length ?? 0;
    const selectorOf = (text: string, state: string) =>
      new RegExp(`\\n([^\\n{]*${state} > [^\\n{]*art-icon--painted) \\{`).exec(text)?.[1] ?? '';
    const disabled = selectorOf(css('./styles/gauges.css'), 'action-slot--disabled');
    expect(classes(disabled)).toBe(3);
    const skills = css('./styles/skills.css');
    for (const selector of [
      selectorOf(skills, 'action-slot--locked'),
      selectorOf(skills, 'action-slot--no-mana'),
      selectorOf(css('./styles/hotbar-items.css'), 'action-slot--none-left'),
    ]) {
      expect(classes(selector), selector).toBeGreaterThan(classes(disabled));
    }
  });
});

describe('R3: pictures of the forms', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('without one of its own a form shows the picture of its button', () => {
    vi.stubGlobal(
      '__BRANCH_GUIDE__',
      testBranchGuide('class.a', {
        stay: [['skill.heavy_blow', 'skill.brace']],
        go: [['skill.bare', 'skill.both']],
      }),
    );
    resetArtForTests();
    expect(hasSkillArt('skill.heavy_blow')).toBe(true);
    expect(hasSkillArt('skill.brace')).toBe(false);
    expect(srcOf(skillArt('skill.brace', 'stance'))).toContain('icons/skill/heavy_blow');
    // The bar knows on which button it lies.
    expect(srcOf(skillArt('skill.both', 'stance', '', 'skill.heavy_blow'))).toContain(
      'icons/skill/heavy_blow',
    );
    expect(vectors(skillArt('skill.both', 'stance'))).toHaveLength(1);
    expect(srcOf(skillArt('skill.both', 'stance'))).toBeUndefined();
  });
});
