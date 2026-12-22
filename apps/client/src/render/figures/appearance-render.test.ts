import { describe, expect, it } from 'vitest';
import {
  clipRefCandidates,
  DEFAULT_SKIN_COLOR,
  equippedGearOf,
  lookModelKey,
  multiplyColors,
  resolveClipRef,
  resolveLook,
  rulesOfCatalog,
} from './appearance-render';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { catalogFixture } from './catalog-fixture';

describe('resolveLook', () => {
  const catalog = catalogFixture();

  it('maps a warden selection to body, outfit + hair/beard parts, tints, gear and melee', () => {
    const look = resolveLook(catalog, 'class.warden', '#b5532f', {
      body: 'sturdy',
      skin: 'deep',
      hair: 'short',
      hair_color: 'black',
      beard: 'full',
      outfit_color: 'sky',
    });
    expect(look.body).toBe('asset.body_sturdy');
    expect(look.parts).toEqual([
      'asset.outfit_ranger_sturdy',
      'asset.hair_short_sturdy',
      'asset.beard_full',
    ]);
    expect(look.required).toEqual(['asset.body_sturdy', 'asset.outfit_ranger_sturdy']);
    expect(look.tints).toEqual({ skin: '#5a3b2c', hair: '#2b2522', outfit: '#a6bdd6' });
    expect(look.gear.map((g) => g.assetId)).toEqual(['asset.weapon_cudgel', 'asset.shield_round']);
    expect(look.gear[0]?.mount).toMatchObject({ socket: 'hand_r', rotation_deg: [0, 0, 90] });
    expect(look.attackClip).toBe('attack_melee');
    expect(look.hasHair).toBe(true);
    expect(look.classColor).toBe('#b5532f');
  });

  it('picks parts by body and resolves the encoded wire string', () => {
    const look = resolveLook(
      catalog,
      'class.warden',
      '#b5532f',
      'body=slender;skin=fair;hair=short;hair_color=chestnut;beard=none;outfit_color=natural',
    );
    expect(look.body).toBe('asset.body_slender');
    expect(look.parts).toEqual(['asset.outfit_ranger_slender', 'asset.hair_short_slender']);
    expect(look.appearance.beard).toBe('none');
  });

  it('falls back to the class defaults for missing, unknown or junk input', () => {
    const mage = resolveLook(catalog, 'class.rune_mage', '#3f6fb5', 'junk;;=x;body=giant');
    expect(mage.appearance).toEqual({
      body: 'slender',
      skin: 'fair',
      hair: 'long',
      hair_color: 'black',
      beard: 'none',
      outfit_color: 'sky',
    });
    expect(mage.parts).toEqual(['asset.outfit_peasant_slender', 'asset.hair_long']);
    expect(mage.gear.map((g) => g.assetId)).toEqual(['asset.staff']);
    // The staff has no mount entry: default right-hand mount.
    expect(mage.gear[0]?.mount.socket).toBe('hand_r');
    expect(mage.attackClip).toBe('attack_cast');
    expect(resolveLook(catalog, 'class.rune_mage', '#3f6fb5', null).appearance).toEqual(
      mage.appearance,
    );
  });

  it('does not show a hair cap without hair', () => {
    const look = resolveLook(catalog, 'class.warden', '#b5532f', { hair: 'none' });
    expect(look.hasHair).toBe(false);
    expect(look.parts).toEqual(['asset.outfit_ranger_sturdy', 'asset.beard_full']);
  });

  it('survives an unknown class (first outfit, no gear)', () => {
    const look = resolveLook(catalog, 'class.unknown', '#8a8d91', {});
    expect(look.body).toBe('asset.body_sturdy');
    expect(look.parts[0]).toBe('asset.outfit_ranger_sturdy');
    expect(look.gear).toEqual([]);
  });

  it('carries only colours without a catalog (procedural look before M4.3)', () => {
    const look = resolveLook(null, 'class.warden', '#b5532f', 'body=sturdy');
    expect(look.body).toBeNull();
    expect(look.parts).toEqual([]);
    expect(look.tints.skin).toBe(DEFAULT_SKIN_COLOR);
    expect(look.tints.outfit).toBe('#ffffff');
    expect(look.hasHair).toBe(false);
  });
});

describe('lookModelKey', () => {
  it('ignores tints and changes with parts or gear', () => {
    const catalog = catalogFixture();
    const a = resolveLook(catalog, 'class.warden', '#000000', { skin: 'fair' });
    const b = resolveLook(catalog, 'class.warden', '#000000', {
      skin: 'deep',
      hair_color: 'black',
    });
    const c = resolveLook(catalog, 'class.warden', '#000000', { hair: 'long' });
    const d = resolveLook(catalog, 'class.rune_mage', '#000000', { body: 'sturdy' });
    expect(lookModelKey(a)).toBe(lookModelKey(b));
    expect(lookModelKey(a)).not.toBe(lookModelKey(c));
    expect(lookModelKey(a)).not.toBe(lookModelKey(d));
  });
});

describe('rulesOfCatalog', () => {
  it('builds the shared appearance rules once per catalog', () => {
    const catalog = catalogFixture();
    const rules = rulesOfCatalog(catalog);
    expect(rules.slots.map((slot) => slot.id)).toEqual([
      'body',
      'skin',
      'hair',
      'hair_color',
      'beard',
      'outfit_color',
    ]);
    expect(rules.defaults['class.warden']?.beard).toBe('full');
    expect(rulesOfCatalog(catalog)).toBe(rules);
  });
});

describe('multiplyColors', () => {
  it('multiplies per channel and treats bad input as white', () => {
    expect(multiplyColors('#ffffff', '#a6bdd6')).toBe('#a6bdd6');
    expect(multiplyColors('#808080', '#ff0000')).toBe('#800000');
    expect(multiplyColors('#000000', '#ffffff')).toBe('#000000');
    expect(multiplyColors('nope', '#123456')).toBe('#123456');
  });
});

describe('resolveClipRef (M4.3.1 §6.2)', () => {
  const { animations } = catalogFixture().visuals.characters;
  const visuals = {
    animations,
    animation_overrides: {
      'class.warden': { idle: { asset: 'asset.anim_ual2', clip: 'Idle_Shield_Loop' } },
    },
  } as const;

  it('uses the class override, else the shared clip', () => {
    expect(resolveClipRef(visuals, 'class.warden', 'idle')).toEqual({
      asset: 'asset.anim_ual2',
      clip: 'Idle_Shield_Loop',
    });
    expect(resolveClipRef(visuals, 'class.warden', 'walk')).toBe(animations.walk);
    expect(resolveClipRef(visuals, 'class.rune_mage', 'idle')).toBe(animations.idle);
    expect(resolveClipRef({ animations }, 'class.warden', 'idle')).toBe(animations.idle);
    // Inherited object keys are not classes.
    expect(resolveClipRef(visuals, 'constructor', 'idle')).toBe(animations.idle);
  });

  it('lists the override first and the shared clip as its fallback', () => {
    expect(clipRefCandidates(visuals, 'class.warden', 'idle')).toEqual([
      { asset: 'asset.anim_ual2', clip: 'Idle_Shield_Loop' },
      animations.idle,
    ]);
    expect(clipRefCandidates(visuals, 'class.rune_mage', 'idle')).toEqual([animations.idle]);
    const same = {
      animations,
      animation_overrides: { 'class.warden': { idle: { ...animations.idle } } },
    };
    expect(clipRefCandidates(same, 'class.warden', 'idle')).toEqual([animations.idle]);
  });
});

describe('equipped gear (M5)', () => {
  const catalog = catalogFixture();

  it('maps equipped item ids to their models; empty hands draw nothing', () => {
    expect(equippedGearOf('item.test_club', '', TEST_ITEM_CATALOG)).toEqual({
      weapon: 'asset.weapon_cudgel',
      offhand: null,
    });
    // An item without a model (or unknown to this build) keeps the class default.
    expect(equippedGearOf('item.test_cap', 'item.nope', TEST_ITEM_CATALOG)).toEqual({
      weapon: undefined,
      offhand: undefined,
    });
    expect(equippedGearOf('', '', null)).toEqual({ weapon: null, offhand: null });
  });

  it('replaces the class default gear per hand; the lobby (no override) keeps it', () => {
    const bare = resolveLook(
      catalog,
      'class.warden',
      '#b5532f',
      {},
      { weapon: null, offhand: null },
    );
    expect(bare.gear).toEqual([]);
    const staffOnly = resolveLook(
      catalog,
      'class.warden',
      '#b5532f',
      {},
      {
        weapon: 'asset.staff',
        offhand: null,
      },
    );
    expect(staffOnly.gear.map((g) => g.assetId)).toEqual(['asset.staff']);
    const defaults = resolveLook(catalog, 'class.warden', '#b5532f', {}, {});
    expect(defaults.gear.map((g) => g.assetId)).toEqual([
      'asset.weapon_cudgel',
      'asset.shield_round',
    ]);
    expect(lookModelKey(bare)).not.toBe(lookModelKey(defaults));
  });
});
