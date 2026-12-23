import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { smoothShadowChunk, smoothShadows } from './soft-shadows';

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

  it('replaces the include once and leaves other shaders alone', () => {
    const shader = 'a\n#include <shadowmap_pars_fragment>\nb';
    const smooth = smoothShadows(shader, 'defined( RICH )');
    expect(smooth.startsWith('a\n')).toBe(true);
    expect(smooth).not.toContain('#include <shadowmap_pars_fragment>');
    expect(smoothShadows('void main() {}', 'defined( RICH )')).toBe('void main() {}');
  });
});
