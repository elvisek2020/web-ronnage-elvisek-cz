/**
 * Files of the built client. Since M6.2 `index.html` references only a small entry chunk
 * (`src/entry.ts`) that loads the game (`main`) and its stylesheet dynamically, so bundle checks
 * must follow the asset paths inside the chunks instead of reading index.html alone.
 */

/** `/assets/…` paths of JS and CSS files named by string literals of a Vite chunk. Pure. */
export function bundleFilesOf(code: string): string[] {
  const paths = new Set<string>();
  for (const match of code.matchAll(
    /["'`](?:\.\/|\/assets\/|assets\/)([\w.-]+\.(?:js|css))["'`]/g,
  )) {
    paths.add(`/assets/${match[1] as string}`);
  }
  return [...paths];
}

/** Every file reachable from `entries` through JS chunks, in discovery order: path → body. */
export async function collectBundleFiles(
  entries: readonly string[],
  load: (path: string) => Promise<string>,
): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const queue = [...entries];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (files.has(path)) continue;
    const body = await load(path);
    files.set(path, body);
    if (path.endsWith('.js')) queue.push(...bundleFilesOf(body));
  }
  return files;
}
