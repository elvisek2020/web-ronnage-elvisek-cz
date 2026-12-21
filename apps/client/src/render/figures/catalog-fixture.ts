/**
 * A small render catalog shaped like the real content (two classes, the six appearance slots, a
 * wolf creature) for unit tests of the figure code. Imported by tests only.
 */
import type { RenderAsset, RenderCatalog } from '../assets/catalog';

const model = (file: string, group: RenderAsset['group'] = 'lobby'): RenderAsset => ({
  file,
  v: '0123abcd',
  kind: 'model',
  bytes: 1000,
  group,
});

export function catalogFixture(): RenderCatalog {
  return {
    assets: {
      'asset.body_sturdy': model('game/characters/body_sturdy.glb'),
      'asset.body_slender': model('game/characters/body_slender.glb'),
      'asset.hair_short_sturdy': model('game/characters/hair_short_sturdy.glb'),
      'asset.hair_short_slender': model('game/characters/hair_short_slender.glb'),
      'asset.hair_long': model('game/characters/hair_long.glb'),
      'asset.beard_full': model('game/characters/beard_full.glb'),
      'asset.outfit_ranger_sturdy': model('game/characters/outfit_ranger_sturdy.glb'),
      'asset.outfit_ranger_slender': model('game/characters/outfit_ranger_slender.glb'),
      'asset.outfit_peasant_sturdy': model('game/characters/outfit_peasant_sturdy.glb'),
      'asset.outfit_peasant_slender': model('game/characters/outfit_peasant_slender.glb'),
      'asset.weapon_cudgel': model('game/gear/cudgel.glb'),
      'asset.shield_round': model('game/gear/shield.glb'),
      'asset.staff': model('game/gear/staff.glb'),
      'asset.anim_ual1': {
        ...model('game/animations/ual1.glb'),
        kind: 'animations',
        clips: ['Death01', 'Hit_Chest', 'Idle_Loop', 'Jog_Fwd_Loop', 'Walk_Loop'],
      },
      'asset.anim_ual2': {
        ...model('game/animations/ual2.glb'),
        kind: 'animations',
        clips: ['Sword_Regular_A'],
      },
      'asset.creature_wolf': { ...model('game/creatures/wolf.glb', 'lazy') },
      'asset.tex_grass_a': {
        file: 'game/textures/grass_a.webp',
        v: '89abcdef',
        kind: 'texture',
        bytes: 500,
        group: 'world',
      },
    },
    packs: [],
    appearance: {
      slots: [
        { id: 'body', kind: 'body', name_key: 'ui.appearance.slot.body' },
        { id: 'skin', kind: 'tint', target: 'skin', name_key: 'ui.appearance.slot.skin' },
        { id: 'hair', kind: 'part', name_key: 'ui.appearance.slot.hair' },
        {
          id: 'hair_color',
          kind: 'tint',
          target: 'hair',
          name_key: 'ui.appearance.slot.hair_color',
        },
        { id: 'beard', kind: 'part', name_key: 'ui.appearance.slot.beard' },
        {
          id: 'outfit_color',
          kind: 'tint',
          target: 'outfit',
          name_key: 'ui.appearance.slot.outfit_color',
        },
      ],
      options: {
        body: [
          {
            id: 'sturdy',
            name_key: 'appearance.body.sturdy',
            deprecated: false,
            model: 'asset.body_sturdy',
          },
          {
            id: 'slender',
            name_key: 'appearance.body.slender',
            deprecated: false,
            model: 'asset.body_slender',
          },
        ],
        skin: [
          { id: 'fair', name_key: 'appearance.skin.fair', deprecated: false, color: '#ecc7ab' },
          { id: 'deep', name_key: 'appearance.skin.deep', deprecated: false, color: '#5a3b2c' },
        ],
        hair: [
          { id: 'none', name_key: 'appearance.hair.none', deprecated: false },
          {
            id: 'short',
            name_key: 'appearance.hair.short',
            deprecated: false,
            parts_by_body: {
              sturdy: ['asset.hair_short_sturdy'],
              slender: ['asset.hair_short_slender'],
            },
          },
          {
            id: 'long',
            name_key: 'appearance.hair.long',
            deprecated: false,
            parts: ['asset.hair_long'],
          },
        ],
        hair_color: [
          {
            id: 'black',
            name_key: 'appearance.hair_color.black',
            deprecated: false,
            color: '#2b2522',
          },
          {
            id: 'chestnut',
            name_key: 'appearance.hair_color.chestnut',
            deprecated: false,
            color: '#7b4b2d',
          },
        ],
        beard: [
          { id: 'none', name_key: 'appearance.beard.none', deprecated: false },
          {
            id: 'full',
            name_key: 'appearance.beard.full',
            deprecated: false,
            parts: ['asset.beard_full'],
          },
        ],
        outfit_color: [
          {
            id: 'natural',
            name_key: 'appearance.outfit_color.natural',
            deprecated: false,
            color: '#ffffff',
          },
          {
            id: 'sky',
            name_key: 'appearance.outfit_color.sky',
            deprecated: false,
            color: '#a6bdd6',
          },
        ],
      },
      outfits: {
        ranger: {
          parts_by_body: {
            sturdy: ['asset.outfit_ranger_sturdy'],
            slender: ['asset.outfit_ranger_slender'],
          },
        },
        peasant: {
          parts_by_body: {
            sturdy: ['asset.outfit_peasant_sturdy'],
            slender: ['asset.outfit_peasant_slender'],
          },
        },
      },
    },
    classes: {
      'class.warden': {
        color: '#b5532f',
        outfit: 'ranger',
        weapon: 'asset.weapon_cudgel',
        offhand: 'asset.shield_round',
        attack_anim: 'melee',
        defaults: {
          body: 'sturdy',
          skin: 'fair',
          hair: 'short',
          hair_color: 'chestnut',
          beard: 'full',
          outfit_color: 'natural',
        },
      },
      'class.rune_mage': {
        color: '#3f6fb5',
        outfit: 'peasant',
        weapon: 'asset.staff',
        attack_anim: 'cast',
        defaults: {
          body: 'slender',
          skin: 'fair',
          hair: 'long',
          hair_color: 'black',
          beard: 'none',
          outfit_color: 'sky',
        },
      },
    },
    visuals: {
      characters: {
        animations: {
          idle: { asset: 'asset.anim_ual1', clip: 'Idle_Loop' },
          walk: { asset: 'asset.anim_ual1', clip: 'Walk_Loop' },
          run: { asset: 'asset.anim_ual1', clip: 'Jog_Fwd_Loop' },
          attack_melee: { asset: 'asset.anim_ual2', clip: 'Sword_Regular_A' },
          attack_cast: { asset: 'asset.anim_ual1', clip: 'Spell_Simple_Shoot' },
          hit: { asset: 'asset.anim_ual1', clip: 'Hit_Chest' },
          death: { asset: 'asset.anim_ual1', clip: 'Death01' },
        },
        gear: {
          'asset.weapon_cudgel': {
            socket: 'hand_r',
            position: [0, 0.05, 0],
            rotation_deg: [0, 0, 90],
            scale: 1,
          },
          'asset.shield_round': {
            socket: 'hand_l',
            position: [0, 0, 0],
            rotation_deg: [0, 0, 0],
            scale: 1,
          },
        },
        creatures: {
          wolf: {
            asset: 'asset.creature_wolf',
            height_m: 0.95,
            radius_m: 0.6,
            yaw_deg: 0,
            tint: false,
            clips: { idle: 'Idle', walk: 'Walk', run: 'Gallop', attack: 'Attack', death: 'Death' },
          },
          boar: { yaw_deg: 0, tint: false },
          spider: { yaw_deg: 0, tint: false },
          beetle: { yaw_deg: 0, tint: false },
          critter: { yaw_deg: 0, tint: false },
        },
        rules: {
          run_speed_mps: 3,
          idle_speed_mps: 0.2,
          crossfade_s: 0.18,
          attack_max_speedup: 2.5,
          character_height_m: 1.8,
        },
      },
      world: {
        terrain: { tile_m: 4, layers: {}, outer: 'asset.tex_grass_a' },
        water: { texture: 'asset.tex_grass_a', flow_mps: 0.2, color: '#5b8fb0', opacity: 0.8 },
        props: {},
      },
    },
  };
}
