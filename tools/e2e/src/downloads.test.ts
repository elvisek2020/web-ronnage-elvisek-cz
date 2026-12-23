import { describe, expect, it } from 'vitest';
import { checkDownloads, packagesOf, type Get } from './downloads';

const FILE = 'RonnAge-1.0.0-mac-arm64.dmg';
const LATEST = JSON.stringify({ packages: { 'mac-arm64': { file: FILE, size: 1_000 } } });

/** What nginx answers; `over` replaces single paths. */
function site(over: Record<string, () => Response> = {}): Get {
  const page = () => new Response(null, { status: 302, headers: { location: '/#download' } });
  const paths: Record<string, () => Response> = {
    '/download': page,
    '/download/': page,
    '/download/latest.json': () =>
      new Response(LATEST, { headers: { 'cache-control': 'no-cache' } }),
    [`/download/${FILE}`]: () =>
      new Response(new Uint8Array(100), {
        status: 206,
        headers: {
          'content-range': 'bytes 0-99/1000',
          'content-disposition': `attachment; filename="${FILE}"`,
          'cache-control': 'public, max-age=31536000, immutable',
        },
      }),
    ...over,
  };
  return (path) => Promise.resolve(paths[path]?.() ?? new Response('', { status: 404 }));
}

describe('checkDownloads', () => {
  it('passes with the packages and without the service', async () => {
    expect(await checkDownloads(site())).toBe(1);
    const missing = () => new Response('', { status: 404 });
    expect(await checkDownloads(site({ '/download/latest.json': missing }))).toBe(0);
  });

  it('fails on the SPA fallback, a redirect to an inner port, a wrong size and missing ranges', async () => {
    const spa = () => new Response('<!doctype html>');
    await expect(checkDownloads(site({ '/download/x': spa }))).rejects.toThrow('expected 404');
    await expect(checkDownloads(site({ '/download/latest.json': spa }))).rejects.toThrow();
    const inner = () =>
      new Response(null, { status: 301, headers: { location: 'http://localhost:8080/download/' } });
    await expect(checkDownloads(site({ '/download': inner }))).rejects.toThrow('/#download');
    const whole = () => new Response(new Uint8Array(1_000));
    await expect(checkDownloads(site({ [`/download/${FILE}`]: whole }))).rejects.toThrow('200');
  });

  it('wants a name and a size of every package', () => {
    expect(packagesOf(LATEST)).toEqual([{ file: FILE, size: 1_000 }]);
    expect(() => packagesOf('{"packages":{"win-x64":{"file":"x"}}}')).toThrow('size');
  });
});
