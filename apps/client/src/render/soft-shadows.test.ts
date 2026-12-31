import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { smoothShadowChunk, smoothShadows, stillShadows } from './soft-shadows';

describe('soft shadows (M6.3): more samples near the camera', () => {
  it('matches the shadow chunk of the installed three', () => {
    const chunk = smoothShadowChunk('defined( RICH )');
    expect(chunk).not.toBeNull();
    expect(chunk).toContain('#if defined( RICH )');
    // Both variants are there: twelve samples in a loop, the five of three behind #else.
    expect(chunk).toContain('vogelDiskSample( i, 12, phi )');
    expect(chunk).toContain('vogelDiskSample( 4, 5, phi )');
    expect((chunk ?? '').length).toBeGreaterThan(ShaderChunk.shadowmap_pars_fragment.length);
  });

  it('asks the rim of the disc first, and the rest only where light and shade meet', () => {
    const chunk = smoothShadowChunk('1') ?? '';
    const [rim, rest] = ['int i = 7; i < 12;', 'int i = 0; i < 7;'].map((loop) =>
      chunk.indexOf(loop),
    );
    expect(rim).toBeGreaterThan(0);
    expect(rest).toBeGreaterThan(rim ?? 0);
    expect(chunk.slice(rim, rest)).toContain('if ( shadow > 0.0 && shadow < 5.0 )');
    // A portrait has all sixteen in one go.
    expect(stillShadows('#include <shadowmap_pars_fragment>')).toContain('int i = 0; i < 16;');
  });

  it('replaces the include once and leaves other shaders alone', () => {
    const shader = 'a\n#include <shadowmap_pars_fragment>\nb';
    const smooth = smoothShadows(shader, 'defined( RICH )');
    expect(smooth.startsWith('a\n')).toBe(true);
    expect(smooth).not.toContain('#include <shadowmap_pars_fragment>');
    expect(smoothShadows('void main() {}', 'defined( RICH )')).toBe('void main() {}');
  });

  it('takes the same places for every pixel of a portrait: no grain', () => {
    const still = stillShadows('#include <shadowmap_pars_fragment>');
    expect(still).toContain('#if ! defined( USE_FOG )');
    expect(still).toContain('vogelDiskSample( i, 16, 0.0 )');
    expect(still).toContain('vogelDiskSample( 4, 5, phi )');
  });
});
