import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MetaResponse } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { firstGlbUrl, freshLookPlayer, invalidChoice, pickAppearance } from './look';

const meta: Pick<MetaResponse, 'appearance' | 'classes'> = {
  classes: [
    {
      id: 'class.warden',
      nameKey: 'w',
      descriptionKey: 'w',
      color: '#000000',
      appearanceDefaults: { body: 'sturdy', skin: 'fair', hair: 'short' },
    },
    {
      id: 'class.rune_mage',
      nameKey: 'm',
      descriptionKey: 'm',
      color: '#000000',
      appearanceDefaults: { body: 'slender', skin: 'olive', hair: 'long' },
    },
  ],
  appearance: {
    slots: [
      {
        id: 'body',
        kind: 'body',
        nameKey: 'b',
        options: [
          { id: 'sturdy', nameKey: 'b.s' },
          { id: 'slender', nameKey: 'b.l' },
        ],
      },
      {
        id: 'skin',
        kind: 'tint',
        nameKey: 's',
        options: [
          { id: 'fair', nameKey: 's.f', color: '#eeeeee' },
          { id: 'olive', nameKey: 's.o', color: '#aaaaaa' },
          { id: 'deep', nameKey: 's.d', color: '#333333' },
        ],
      },
      {
        id: 'hair',
        kind: 'part',
        nameKey: 'h',
        options: [
          { id: 'short', nameKey: 'h.s' },
          { id: 'long', nameKey: 'h.l' },
          { id: 'crest', nameKey: 'h.c', classes: ['class.warden'] },
          { id: 'buns', nameKey: 'h.b', classes: ['class.rune_mage'], bodies: ['slender'] },
        ],
      },
    ],
  },
};

describe('freshLookPlayer', () => {
  it('generates a .test e-mail and a letters-only name within 3..16', () => {
    const a = freshLookPlayer('LA', 'class.warden');
    const b = freshLookPlayer('LB', 'class.rune_mage');
    expect(a.email).toMatch(/^e2e-look-[0-9a-f]{12}@ronnage\.test$/);
    expect(a.email).not.toBe(b.email);
    expect(a.characterName).toMatch(/^Vzhled[a-z]{8}$/);
    expect([...a.characterName].length).toBeLessThanOrEqual(16);
    expect(b.classId).toBe('class.rune_mage');
    expect(freshLookPlayer('X', 'class.warden', () => 0).characterName).toBe('Vzhledaaaaaaaa');
  });
});

describe('pickAppearance', () => {
  it('picks a complete, non-default, class-allowed selection', () => {
    expect(pickAppearance(meta, 'class.warden', 'first')).toEqual({
      body: 'slender',
      skin: 'olive',
      hair: 'long',
    });
    expect(pickAppearance(meta, 'class.rune_mage', 'last')).toEqual({
      body: 'sturdy',
      skin: 'deep',
      hair: 'short',
    });
    expect(pickAppearance(meta, 'class.warden', 'last').hair).toBe('crest');
  });

  it('falls back to the default (or the first option) when nothing else is offered', () => {
    const tiny = {
      classes: meta.classes,
      appearance: {
        slots: [
          {
            id: 'body',
            kind: 'body' as const,
            nameKey: 'b',
            options: [{ id: 'sturdy', nameKey: 'x' }],
          },
        ],
      },
    };
    expect(pickAppearance(tiny, 'class.warden', 'first')).toEqual({ body: 'sturdy' });
    expect(pickAppearance(tiny, 'class.unknown', 'last')).toEqual({ body: 'sturdy' });
  });
});

describe('invalidChoice', () => {
  it('names the last slot and an option id it does not have', () => {
    expect(invalidChoice(meta)).toEqual({ slot: 'hair', option: 'e2e_nonexistent' });
    expect(() => invalidChoice({ appearance: { slots: [] } })).toThrow(/no slots/);
  });
});

describe('firstGlbUrl', () => {
  it('returns the first GLB with its cache-busting sha prefix', () => {
    const yaml = `packs:
  some_pack:
    archives:
      - file: x.zip
        sha256: ${'f'.repeat(64)}
files:
  asset.tex_grass:
    file: game/terrain/grass.webp
    sha256: ${'a'.repeat(64)}
  asset.body_sturdy:
    file: game/characters/body_sturdy.glb
    kind: model
    sha256: ${'0123abcd'.repeat(8)}
`;
    expect(firstGlbUrl(yaml)).toBe('/game/characters/body_sturdy.glb?v=0123abcd');
    expect(firstGlbUrl('files: {}\n')).toBeUndefined();
  });

  it('finds a GLB in the committed manifest', () => {
    const yaml = readFileSync(
      fileURLToPath(new URL('../../../content/assets.yaml', import.meta.url)),
      'utf8',
    );
    expect(firstGlbUrl(yaml)).toMatch(/^\/game\/[\w./-]+\.glb\?v=[0-9a-f]{8}$/);
  });
});
