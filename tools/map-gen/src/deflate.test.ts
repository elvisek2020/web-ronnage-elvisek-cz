import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { zlibDeflate } from './deflate';
import { mulberry32 } from './random';

describe('zlibDeflate', () => {
  const rand = mulberry32(1);
  const cases: [string, Uint8Array][] = [
    ['empty', new Uint8Array(0)],
    ['one byte', new Uint8Array([7])],
    ['short text', new TextEncoder().encode('Zelená úžlabina, Zelená úžlabina!')],
    ['long run', new Uint8Array(100_000).fill(3)],
    ['random', Uint8Array.from({ length: 50_000 }, () => Math.floor(rand() * 256))],
    [
      'tile-like uint32 gids',
      (() => {
        const bytes = new Uint8Array(512 * 64 * 4);
        for (let i = 0; i < bytes.length; i += 4)
          bytes[i] = 1 + ((i >> 9) % 3 === 0 ? (i >> 2) % 2 : 0);
        return bytes;
      })(),
    ],
  ];

  it.each(cases)('round-trips through node:zlib inflate (%s)', (_name, data) => {
    const compressed = zlibDeflate(data);
    expect(Buffer.from(inflateSync(compressed)).equals(Buffer.from(data))).toBe(true);
  });

  it('is deterministic and compresses runs well', () => {
    const data = new Uint8Array(1 << 20).fill(1);
    const a = zlibDeflate(data);
    expect(Buffer.from(a).equals(Buffer.from(zlibDeflate(data)))).toBe(true);
    expect(a.length).toBeLessThan(10_000);
  });
});
