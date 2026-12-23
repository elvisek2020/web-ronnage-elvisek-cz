/**
 * The desktop app under /download/ (ADR 0054), part of the scenario `entrypoint`. The service
 * `downloads` is opt-in: without it every address there must be a plain 404, never the SPA; with it
 * the packages must match latest.json and support resumed downloads.
 */
import { E2eError, check } from './assert';

export const DOWNLOAD_LATEST_PATH = '/download/latest.json';

export type Get = (path: string, init?: RequestInit) => Promise<Response>;

interface Package {
  file: string;
  size: number;
}

/** File names and sizes; the full shape belongs to desktop/scripts/release.js and the client. */
export function packagesOf(text: string): Package[] {
  const value = JSON.parse(text) as { packages?: Record<string, Partial<Package>> };
  return Object.values(value.packages ?? {}).map(({ file, size }) => {
    if (typeof file !== 'string' || typeof size !== 'number') {
      throw new E2eError(`${DOWNLOAD_LATEST_PATH}: a package without a file name or size`);
    }
    return { file, size };
  });
}

/** Returns the number of offered packages, 0 when the service does not run. */
export async function checkDownloads(get: Get): Promise<number> {
  for (const path of ['/download', '/download/']) {
    const page = await get(path);
    await page.body?.cancel();
    const target = page.headers.get('location');
    check(
      page.status === 302 && target === '/#download',
      `GET ${path}: ${page.status} "${target}", expected 302 to /#download`,
    );
  }
  for (const path of ['/download/RonnAge-0.0.0-win-x64-setup.exe', '/download/x']) {
    const missing = await get(path);
    await missing.body?.cancel();
    check(missing.status === 404, `GET ${path}: ${missing.status}, expected 404`);
  }

  const latest = await get(DOWNLOAD_LATEST_PATH);
  const text = await latest.text();
  if (latest.status === 404) return 0;
  check(
    latest.status === 200,
    `GET ${DOWNLOAD_LATEST_PATH}: ${latest.status}, expected 200 or 404`,
  );
  const cache = latest.headers.get('cache-control') ?? '';
  check(cache === 'no-cache', `GET ${DOWNLOAD_LATEST_PATH}: Cache-Control "${cache}"`);

  const packages = packagesOf(text);
  check(packages.length > 0, `${DOWNLOAD_LATEST_PATH} offers no package`);
  for (const { file, size } of packages) {
    const path = `/download/${file}`;
    const part = await get(path, { headers: { range: 'bytes=0-99' } });
    const bytes = (await part.arrayBuffer()).byteLength;
    const range = part.headers.get('content-range');
    check(
      part.status === 206 && bytes === 100 && range === `bytes 0-99/${size}`,
      `GET ${path}, first 100 bytes: ${part.status}, ${bytes} bytes, "${range}", size ${size}`,
    );
    const disposition = part.headers.get('content-disposition') ?? '';
    check(
      disposition === `attachment; filename="${file}"`,
      `GET ${path}: Content-Disposition "${disposition}"`,
    );
    check(
      (part.headers.get('cache-control') ?? '').includes('immutable'),
      `GET ${path}: not served with an immutable Cache-Control`,
    );
  }
  return packages.length;
}
