import { describe, expect, it } from 'vitest';
import { bundleFilesOf, collectBundleFiles } from './bundle-files';

describe('bundle files', () => {
  it('finds JS and CSS assets of a chunk', () => {
    expect(
      bundleFilesOf(
        'm.f=["assets/main-A_1.js","assets/main-b2.css"];import(`./three-c.js`);"x.js"',
      ),
    ).toEqual(['/assets/main-A_1.js', '/assets/main-b2.css', '/assets/three-c.js']);
  });

  it('follows the entry chunk to the lazily loaded game, each file once', async () => {
    const served: Record<string, string> = {
      '/assets/index.js': '["assets/main.js","assets/main.css"]',
      '/assets/main.js': 'import"./three.js";import"./index.js";const api="/api/auth/login"',
      '/assets/main.css': '.hud{background:url("assets/no.js")}',
      '/assets/three.js': '',
    };
    const loaded: string[] = [];
    const files = await collectBundleFiles(['/assets/index.js'], (path) => {
      loaded.push(path);
      return Promise.resolve(served[path] ?? 'missing');
    });
    expect(loaded).toEqual([
      '/assets/index.js',
      '/assets/main.js',
      '/assets/main.css',
      '/assets/three.js',
    ]);
    expect(files.get('/assets/main.js')).toContain('/api/auth/login');
  });
});
