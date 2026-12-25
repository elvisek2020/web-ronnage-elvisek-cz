/** Where the page runs, as far as the desktop app cares (ADR 0054). */
export type DesktopSystem = 'mac' | 'win';

export type ClientSystem =
  /** Inside the app itself; it names itself in the User-Agent. */
  | { kind: 'shell'; version: string }
  /** A browser on a computer the app exists for. */
  | { kind: 'browser'; system: DesktopSystem }
  /** Phones, tablets, Linux, anything unknown: nothing to offer. */
  | { kind: 'other' };

/** The development build is „RonnAge Dev“; Electron leaves the space out. */
const SHELL = /\bRonnAge(?: ?Dev)?\/(\d+\.\d+\.\d+)/;

/** A tablet or a phone, by what the device is and not by who touches it: a notebook with a touch screen is none. */
export const isTablet = (client: { userAgent: string; maxTouchPoints: number }): boolean =>
  client.maxTouchPoints > 1 &&
  clientSystem(client).kind === 'other' &&
  !/X11|CrOS|Windows/.test(client.userAgent);

/** An iPad or an iPhone: every browser there is Safari inside. */
export const isPad = (client: { userAgent: string; maxTouchPoints: number }): boolean =>
  isTablet(client) && !/Android/.test(client.userAgent);

export function clientSystem(client: { userAgent: string; maxTouchPoints: number }): ClientSystem {
  const { userAgent, maxTouchPoints } = client;
  const shell = SHELL.exec(userAgent)?.[1];
  if (shell) return { kind: 'shell', version: shell };
  if (/Android|iPhone|iPad|iPod|Mobile/.test(userAgent)) return { kind: 'other' };
  if (/Windows NT 1\d/.test(userAgent)) return { kind: 'browser', system: 'win' };
  // An iPad calls itself a Mac; no Mac has a touch screen.
  if (/Macintosh/.test(userAgent) && maxTouchPoints <= 1) return { kind: 'browser', system: 'mac' };
  return { kind: 'other' };
}
