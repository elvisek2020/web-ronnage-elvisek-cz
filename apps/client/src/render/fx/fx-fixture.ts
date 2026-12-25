/** Test only: a small set of looks, one of every layer, played by every moment. */
import { EffectsVisualsSchema, FX_MOMENTS, type EffectsVisuals } from '@ronnage/content-schema';
import type { Body } from './fx-stage';

export function looksFixture(over: Record<string, unknown> = {}): EffectsVisuals {
  return EffectsVisualsSchema.parse({
    pool: { motes: 128, marks: 16, ribbons: 16 },
    few_motes: 0.5,
    flight: { speed_mps: 40, max_s: 0.25, contact_s: 0.1 },
    palettes: { one: { light: '#ffffff', deep: '#ff0000', matter: '#806040' } },
    looks: {
      all: {
        palette: 'one',
        layers: [
          { as: 'mark', draw: 'flash', radius_m: 1, life_s: 0.5 },
          { as: 'motes', draw: 'spark', count: 4, size_m: [0.1, 0], life_s: [0.3, 0.5] },
          { as: 'ribbon', draw: 'slash', life_s: 0.3 },
          { as: 'light', intensity: 10, life_s: 0.4 },
        ],
      },
      lasts: {
        palette: 'one',
        layers: [
          { as: 'mark', draw: 'runes', radius_m: 1, hold: true, write_s: 'cast', out_s: 0.3 },
          {
            as: 'motes',
            draw: 'glow',
            count: 1,
            size_m: [0.1, 0.1],
            life_s: [0.2, 0.2],
            every_s: 0.1,
          },
        ],
      },
      fly: { palette: 'one', layers: [{ as: 'ribbon', draw: 'bolt', out_s: 0.1 }] },
      rich: {
        palette: 'one',
        layers: [
          { as: 'mark', draw: 'wave', radius_m: 2, life_s: 0.5 },
          { as: 'motes', draw: 'smoke', count: 10, size_m: [1, 1], life_s: [1, 1], rich: true },
        ],
      },
    },
    families: {
      physical: { release: 'all', hit: 'all' },
      arcane: { cast: 'lasts', fly: 'fly', hit: 'all', gain: 'all', heal: 'all', tick: 'all' },
      frost: {},
      nature: {},
      guard: {},
    },
    skills: { 'skill.ward': { gain: 'all', aura: 'lasts' } },
    moments: Object.fromEntries(FX_MOMENTS.map((moment) => [moment, 'all'])),
    ...over,
  });
}

export const person = (x = 0, z = 0): Body => ({ x, y: 0, z, top: 1.9, radius: 0.6 });
