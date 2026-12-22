/**
 * M6.2 photo mode switch (docs/milestones/M6.2.md §11.10) without dependencies: the entrypoint
 * `main.ts` decides between the game and the photo mode before loading either.
 */

/** True when `?debug=photo` is present (any build; also inside a list like `debug=render,photo`). */
export function photoModeRequested(search: string): boolean {
  return new URLSearchParams(search)
    .getAll('debug')
    .some((value) => value.split(',').includes('photo'));
}
