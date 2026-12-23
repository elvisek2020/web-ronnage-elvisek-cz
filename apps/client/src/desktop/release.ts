/**
 * The desktop app offered by this server (ADR 0054, docs/modules/desktop.md): `latest.json` next to
 * the packages, written by desktop/scripts/release.js and served by the opt-in service `downloads`.
 * Without that service, or with anything unexpected in the file, there is simply no offer.
 */
import { z } from 'zod';

const DOWNLOAD_DIR = '/download/';
export const DESKTOP_LATEST_URL = `${DOWNLOAD_DIR}latest.json`;
/** The title screen with the panel open; `/download/` leads here and so does the app's notice. */
export const DESKTOP_PAGE = '/#download';

export const isDesktopPage = (location: { pathname: string; hash: string }): boolean =>
  `${location.pathname}${location.hash}` === DESKTOP_PAGE;

const TIMEOUT_MS = 4_000;
const MAX_LENGTH = 4_096;

const packageSchema = (end: RegExp) =>
  z.object({
    // The name goes into a link: a plain file name, never a path or an address.
    file: z.string().regex(new RegExp(`^RonnAge-[0-9.]+-${end.source}$`)),
    size: z.int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  });

export const DesktopReleaseSchema = z.object({
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  date: z.iso.date(),
  packages: z.object({
    'mac-arm64': packageSchema(/mac-arm64\.dmg/),
    'mac-x64': packageSchema(/mac-x64\.dmg/),
    'win-x64': packageSchema(/win-x64-setup\.exe/),
  }),
});

export type DesktopRelease = z.infer<typeof DesktopReleaseSchema>;
export type DesktopPackageId = keyof DesktopRelease['packages'];

export const packageUrl = (file: string): string => `${DOWNLOAD_DIR}${file}`;

/** Null for everything but a valid file; `vite dev` and old servers answer with index.html. */
export function parseDesktopRelease(text: string): DesktopRelease | null {
  if (text.length > MAX_LENGTH) return null;
  try {
    return DesktopReleaseSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/** Never rejects: a missing offer is not an error of the game. */
export async function loadDesktopRelease(
  fetchFile: typeof fetch = (input, init) => fetch(input, init),
): Promise<DesktopRelease | null> {
  try {
    const response = await fetchFile(DESKTOP_LATEST_URL, {
      cache: 'no-cache',
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? parseDesktopRelease(await response.text()) : null;
  } catch {
    return null;
  }
}

/** `x.y.z` only; false when either is something else. */
export function isNewerVersion(offered: string, current: string): boolean {
  const parts = (version: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  const [a, b] = [parts(offered), parts(current)];
  if (!a || !b) return false;
  const at = a.findIndex((part, index) => part !== b[index]);
  return at >= 0 && (a[at] ?? 0) > (b[at] ?? 0);
}
