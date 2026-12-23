/**
 * M4.16: browser and system in short for a measurement („Safari 26.4, macOS“, „aplikace 1.0.0
 * (Chromium 150), macOS“). Only what the User-Agent says; an unknown one is „?“.
 */
import { clientSystem } from '../../desktop/client-system';
import type { Translate } from '../../i18n/translator';

/** First match wins: the others hide behind „Safari“ and „Chrome“. */
const BROWSERS: readonly [name: string, version: RegExp][] = [
  ['Edge', /\bEdg\/(\d+)/],
  ['Opera', /\bOPR\/(\d+)/],
  ['Firefox', /\bFirefox\/(\d+)/],
  ['Chrome', /\bChrome\/(\d+)/],
  ['Safari', /\bVersion\/(\d+(?:\.\d+)?).*\bSafari\//],
];
const SYSTEMS: readonly [name: string, test: RegExp][] = [
  ['Android', /Android/],
  ['iOS', /iPhone|iPad|iPod/],
  ['Windows', /Windows/],
  ['macOS', /Macintosh/],
  ['Linux', /Linux/],
];

export function browserName(userAgent: string, t: Translate): string {
  const system = SYSTEMS.find(([, test]) => test.test(userAgent))?.[0] ?? '?';
  const client = clientSystem({ userAgent, maxTouchPoints: 0 });
  if (client.kind === 'shell') {
    const chromium = /\bChrome\/(\d+)/.exec(userAgent)?.[1] ?? '?';
    return `${t('ui.monitor.app', { version: client.version, chromium })}, ${system}`;
  }
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(userAgent)?.[1];
    if (version) return `${name} ${version}, ${system}`;
  }
  return `?, ${system}`;
}
