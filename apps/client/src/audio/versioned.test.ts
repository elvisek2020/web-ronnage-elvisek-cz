import { describe, expect, it } from 'vitest';
import { audioFileUrl } from './manifest';
import { withAudioVersions } from './versioned';

const files = [
  { file: 'audio/music/title.m4a', sha256: 'abcdef0123456789' },
  { file: 'audio/sfx/hit.ogg', sha256: '0011223344556677' },
  { file: 'game/music/title.m4a', sha256: 'ffffffffffffffff' },
];

describe('versions of sounds', () => {
  it('gives every shipped path its version, however deep, and touches nothing else', () => {
    const manifest = {
      rules: { crossfade_s: 2.5, note: 'music' },
      music: { title: { file: 'music/title.m4a', volume: 0.8 }, port: null },
      sfx: { hit: { files: ['sfx/hit.ogg', 'sfx/not_shipped.ogg'] } },
    };
    expect(withAudioVersions(manifest, files)).toEqual({
      rules: { crossfade_s: 2.5, note: 'music' },
      music: { title: { file: 'music/title.m4a?v=abcdef01', volume: 0.8 }, port: null },
      sfx: { hit: { files: ['sfx/hit.ogg?v=00112233', 'sfx/not_shipped.ogg'] } },
    });
  });

  it('changes the address when the sound changes', () => {
    const url = (sha256: string) =>
      audioFileUrl(
        '/',
        withAudioVersions('music/title.m4a', [{ file: 'audio/music/title.m4a', sha256 }]),
      );
    expect(url('aaaaaaaa1')).toBe('/audio/music/title.m4a?v=aaaaaaaa');
    expect(url('bbbbbbbb1')).not.toBe(url('aaaaaaaa1'));
  });

  it('leaves a manifest that is not there alone', () => {
    expect(withAudioVersions(null, files)).toBeNull();
  });
});
