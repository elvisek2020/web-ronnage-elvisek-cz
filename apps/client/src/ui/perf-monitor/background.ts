/**
 * M6.7: the longest time this page was in the background, for a measurement: a tablet stops such a page after a while, and
 * only the tablet itself can say when (docs/modules/client-touch.md „Rychlost“).
 */
export interface Background {
  /** Seconds, 0 = never away. */
  longestS(): number;
}

export function watchBackground(
  page: Pick<Document, 'hidden' | 'addEventListener'>,
  // The clock of the day: the one of the page may stand still meanwhile.
  now: () => number = Date.now,
): Background {
  let since = page.hidden ? now() : null;
  let longestMs = 0;
  page.addEventListener('visibilitychange', () => {
    if (since !== null) longestMs = Math.max(longestMs, now() - since);
    since = page.hidden ? now() : null;
  });
  return { longestS: () => Math.round(longestMs / 1000) };
}
