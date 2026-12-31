/** What the near tiles of each land ask of their shader: nothing a tile cannot show, and nothing left out that it can. */
import { ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { planTerrainChannels } from './terrain-tiles';
import {
  DEFAULT_TERRAIN_DETAIL,
  createFlatTileMaterial,
  createTileMaterial,
  tileChannels,
  type TerrainMaterialOptions,
} from './terrain-world-material';

const uniforms = fakeAtmosphereUniforms();

function compiled(material: ReturnType<typeof createTileMaterial>) {
  const { vertexShader, fragmentShader } = ShaderLib.lambert;
  const shader = { vertexShader, fragmentShader, uniforms: {} as Record<string, unknown> };
  material.onBeforeCompile(shader as never, undefined as never);
  return { ...shader, key: material.customProgramCacheKey() };
}

function land(options: Partial<TerrainMaterialOptions>) {
  const plan = planTerrainChannels(null);
  const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
  return compiled(
    createTileMaterial(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock, {
      uniforms,
      ...options,
    }),
  );
}

/** The blocks around a place of a shader, outermost first: the text before each open brace. */
function around(code: string, place: string): string[] {
  const open: string[] = [];
  let line = 0;
  const end = code.indexOf(place);
  for (let i = 0; i < end; i++) {
    const c = code[i];
    if (c === '\n') line = i + 1;
    else if (c === '{') open.push(code.slice(line, i).trim());
    else if (c === '}') open.pop();
  }
  return open;
}

describe('shader of the near tiles', () => {
  it('knows the volcano and the burning cracks only where they are', () => {
    for (const code of [land({}), compiled(createFlatTileMaterial(uniforms))]) {
      expect(code.fragmentShader).toContain('uCraterNet');
      expect(code.fragmentShader).toContain('uCracks');
      expect(code.uniforms.uCrater).toBeDefined();
    }
    const calm = [land({ fire: false }), compiled(createFlatTileMaterial(uniforms, false))];
    for (const code of calm) {
      expect(code.fragmentShader).not.toMatch(/uCrater|uCracks|uVolcano|crackD|\bcone\b/);
      expect(code.uniforms.uCrater).toBeUndefined();
    }
    expect(calm[0]?.key).not.toBe(land({}).key);
    expect(calm[1]?.key).not.toBe(compiled(createFlatTileMaterial(uniforms)).key);
  });

  it('lets the cracks of the crater glow beyond the warm light on its floor', () => {
    const { fragmentShader } = land({});
    const blocks = around(fragmentShader, 'float craterFray =');
    expect(blocks).toEqual(['void main()', 'if (craterNet.y > 0.0)']);
  });

  it('knows Slaniska and Vraní útesy only where they have a share', () => {
    const coast = { coast: [], works: null };
    expect(land(coast).fragmentShader).toContain('region.x * regionLow');
    const meadow = land({ ...coast, regions: false }).fragmentShader;
    expect(meadow).not.toMatch(/region\.[xy] \* regionLow|rockAlbedo = wRegionRock|filmV/);
    expect(meadow).toContain('meadowK');
  });

  it('asks the broad noise and the clouds in the vertices', () => {
    const { vertexShader, fragmentShader } = land({});
    expect(vertexShader).toContain('vTerrainBroad = vec3(wNoise(');
    expect(fragmentShader).toContain('float terrainMacroNoise = vTerrainBroad.x;');
    expect(fragmentShader).not.toContain('#include <lights_fragment_begin>');
    expect(fragmentShader).toContain('directLight.color *= vCloudShadow;');
  });
});
