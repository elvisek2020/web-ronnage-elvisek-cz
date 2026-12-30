import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** What Facebook, a chat or a search engine shows of a link to the game. They read index.html as it lies there, no script runs. */
const file = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const page = readFileSync(file('index.html'), 'utf8');
const contentOf = (name: string) =>
  new RegExp(`<meta\\s+(?:name|property)="${name}"\\s+content="([^"]*)"`, 'u').exec(page)?.[1] ??
  '';

/** Width and height a JPEG says about itself. */
function sizeOf(bytes: Buffer): [number, number] {
  for (let at = 2; at < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1] ?? 0;
    if (marker >= 0xc0 && marker <= 0xc3)
      return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
  }
  throw new Error('not a JPEG');
}

describe('a shared link', () => {
  it('says in a few words what the game is', () => {
    for (const name of ['description', 'og:title', 'og:description', 'og:image:alt'])
      expect(contentOf(name), name).not.toBe('');
    expect(contentOf('description').length).toBeLessThanOrEqual(160);
    expect(contentOf('og:title').length).toBeLessThanOrEqual(60);
    expect(contentOf('og:description').length).toBeLessThanOrEqual(110);
    expect(contentOf('og:type')).toBe('website');
    expect(contentOf('og:locale')).toBe('cs_CZ');
    expect(contentOf('twitter:card')).toBe('summary_large_image');
  });

  it('shows a picture that exists, at a whole address and as big as it says', () => {
    const home = contentOf('og:url');
    expect(home).toMatch(/^https:\/\/[^/]+\/$/u);
    const image = contentOf('og:image');
    expect(image.startsWith(home)).toBe(true);
    // A file of `public` lies right under the address: nginx gives it to anybody, without signing in.
    const bytes = readFileSync(file(`public/${image.slice(home.length)}`));
    expect(sizeOf(bytes)).toEqual([
      Number(contentOf('og:image:width')),
      Number(contentOf('og:image:height')),
    ]);
    // WhatsApp leaves a picture over 300 kB out.
    expect(bytes.length).toBeLessThan(300_000);
  });
});
