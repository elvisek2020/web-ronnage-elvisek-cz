/**
 * „Novinky“ (docs/modules/client-shell.md): the releases found in the text catalog, `news.v<date>_<time>.title`
 * and `.l1`, `.l2`, … (content/i18n/cs.news.yaml). A new release needs only its texts. Pure.
 */
import type { Translate } from '../i18n/translator';

export interface NewsRelease {
  /** `20261224.0700`, as in the corner of the screen. */
  readonly version: string;
  /** „24. 12. 2026“. */
  readonly date: string;
  readonly title: string;
  readonly lines: readonly string[];
}

const TITLE = /^news\.v(\d{4})(\d{2})(\d{2})_(\d{4})\.title$/;

/** The releases of the catalog, the newest first. */
export function newsReleases(keys: Iterable<string>, t: Translate): NewsRelease[] {
  const known = new Set(keys);
  const releases: NewsRelease[] = [];
  for (const key of known) {
    const [, year, month, day, time] = TITLE.exec(key) ?? [];
    if (!year || !month || !day || !time) continue;
    const lines: string[] = [];
    const line = (n: number) => key.replace(/title$/, `l${n}`);
    for (let n = 1; known.has(line(n)); n++) lines.push(t(line(n)));
    releases.push({
      version: `${year}${month}${day}.${time}`,
      date: `${Number(day)}. ${Number(month)}. ${year}`,
      title: t(key),
      lines,
    });
  }
  return releases.sort((a, b) => (a.version < b.version ? 1 : -1));
}
