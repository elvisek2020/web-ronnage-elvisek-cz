import type { NpcGuide } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { RenderCatalog } from '../render/assets/catalog';
import { NO_DIALOGUE_EXTENSION, NO_NEEDED_ITEMS } from './contracts';
import { bakedNpcGuide, npcsOfZone } from './npc-guide';
import { npcPortraitUrl, portraitAssetId } from './portraits';
import { PICK_IDS } from '../render/pick-ids';

describe('NPC contracts of the client (M6)', () => {
  it('maps the people of a zone to pick ids below every entity and waystone id', () => {
    expect([0, 1, 27].map(PICK_IDS.person.id)).toEqual([-1000, -1001, -1027]);
    expect([-1000, -1027].map(PICK_IDS.person.indexOf)).toEqual([0, 27]);
    expect([5, 0, -1, -12, -999, -1000.5].map(PICK_IDS.person.indexOf)).toEqual(
      Array(6).fill(null),
    );
  });

  it('has no quests by default', () => {
    expect(NO_DIALOGUE_EXTENSION.rows('npc.smith')).toEqual([]);
    expect(NO_NEEDED_ITEMS.questFor('item.wolf_pelt')).toBeNull();
  });

  it('finds a painted portrait by NPC id and answers null without one', () => {
    const file = {
      file: 'game/portraits/smith.webp',
      v: '01234567',
      kind: 'texture',
      bytes: 1,
      group: 'region',
    };
    const catalog = {
      assets: { 'asset.portrait_smith': file },
    } as unknown as RenderCatalog;
    expect(portraitAssetId('npc.smith')).toBe('asset.portrait_smith');
    expect(npcPortraitUrl('npc.smith', catalog)).toBe('/game/portraits/smith.webp?v=01234567');
    expect(npcPortraitUrl('npc.other', catalog)).toBeNull();
    expect(npcPortraitUrl('npc.smith', null)).toBeNull();
  });

  it('reads the people of a zone from the guide', () => {
    expect(bakedNpcGuide()).toBeNull();
    const people = [{ id: 'npc.smith' }];
    const guide = { zones: { 'zone.a': people } } as unknown as NpcGuide;
    expect(npcsOfZone(guide, 'zone.a')).toBe(people);
    expect(npcsOfZone(guide, 'zone.b')).toEqual([]);
    expect(npcsOfZone(null, 'zone.a')).toEqual([]);
  });
});
