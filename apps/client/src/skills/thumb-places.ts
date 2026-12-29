/**
 * Which skill lies on which of the three round buttons under the right thumb (docs/modules/client-touch.md „Tři dovednosti pod
 * palcem“). Pure. A skill is named by its place of the bar, never by the form an answer (R3) gives it.
 *
 * The class says what each place wants (`ClassSchema.thumb`), the best one that is known lies there. With an answer its first
 * button lies on the first place, where it has been since R3, and what it pushed away takes the place the button came from, else
 * the third one. The choices of the player lie over all that: a place he did not touch never changes because of them.
 */

/** Places from the one nearest to the bar up along the arc of the thumb. */
export const THUMB_PLACES = 3;

/** What lies on the places, null = nothing and no button. */
export type ThumbRow = readonly (string | null)[];

export interface ThumbWish {
  /** What each place wants, best one first (`SkillCatalog.thumb`). */
  readonly wanted: readonly (readonly string[])[];
  readonly isKnown: (skillId: string) => boolean;
  /** The place of the bar behind the first button of the answer that counts now, null = none. */
  readonly answer: string | null;
  /** What the player put there; null = he left it to the class. */
  readonly chosen: ThumbRow | null;
  /** How many of the places there is room for on this page (a small iPad has two); absent = all. */
  readonly room?: number;
}

const places = <T>(make: (place: number) => T): T[] =>
  Array.from({ length: THUMB_PLACES }, (_, place) => make(place));

export function thumbRow(wish: ThumbWish): ThumbRow {
  const { room = THUMB_PLACES } = wish;
  return pageRow(wish).map((id, place) => (place < room ? id : null));
}

/** What the player himself put on the places, as far as he knows it. */
const ownRow = ({ chosen, isKnown }: ThumbWish): (string | null)[] =>
  places((place) => {
    const id = chosen?.[place] ?? null;
    return id !== null && isKnown(id) ? id : null;
  });

/** What the class and the answer put there while the player touched nothing. */
function classRow({ wanted, isKnown, answer }: ThumbWish): (string | null)[] {
  const row: (string | null)[] = places(() => null);
  for (const place of row.keys())
    row[place] = wanted[place]?.find((id) => isKnown(id) && !row.includes(id)) ?? null;
  if (answer === null || !isKnown(answer) || row[0] === answer) return row;
  const from = row.indexOf(answer);
  const pushed = row[0] ?? null;
  row[0] = answer;
  if (from > 0) row[from] = pushed;
  else if (pushed !== null) row[THUMB_PLACES - 1] = pushed;
  return row;
}

/** All places, also those without room: the choices of the player laid over the row of the class. */
function wholeRow(wish: ThumbWish): (string | null)[] {
  const { wanted, isKnown } = wish;
  const own = ownRow(wish);
  const row = classRow(wish).map(
    (id, place) => own[place] ?? (id !== null && own.includes(id) ? null : id),
  );
  // Its skill lies elsewhere now: the next one the class wants there.
  return row.map((id, place) => {
    if (id !== null) return id;
    const next = wanted[place]?.find((one) => isKnown(one) && !row.includes(one)) ?? null;
    row[place] = next;
    return next;
  });
}

/**
 * The first button of an answer is in a hurry: where its place does not fit on the page, it changes with the first one, unless
 * the player put something there himself.
 */
function pageRow(wish: ThumbWish): (string | null)[] {
  const { answer, room = THUMB_PLACES } = wish;
  const row = wholeRow(wish);
  const at = answer === null ? -1 : row.indexOf(answer);
  if (at < room || ownRow(wish)[0] !== null) return row;
  row[at] = row[0] ?? null;
  row[0] = answer;
  return row;
}

/**
 * The choice after the player put `skillId` on `place` of what he sees; one that lies on another place changes with it, and no
 * other circle does. What he did not touch stays with the class: a place of a young character still gets its better skill with a
 * new level.
 */
export function withSkill(wish: ThumbWish, place: number, skillId: string): ThumbRow {
  const row = pageRow(wish);
  const from = row.indexOf(skillId);
  const moved = from < 0 ? null : (row[place] ?? null);
  return settled(
    wish,
    places((n) => {
      if (n === place) return skillId;
      if (n === from) return moved;
      const id = wish.chosen?.[n] ?? null;
      return id === skillId || id === moved ? null : id;
    }),
    [place, from],
  );
}

/**
 * The choice of whoever answers while the button already lies under the thumb (`answer` is still what counted before): it stays
 * where he found it, and so does everything beside it.
 */
export function withAnswer(wish: ThumbWish, answer: string): ThumbRow {
  const at = pageRow(wish).indexOf(answer);
  const chosen = places((n) => (n === at ? answer : (wish.chosen?.[n] ?? null)));
  return settled(wish, chosen, [at], answer);
}

/** `chosen`, and a place that would change by it although nobody touched it is chosen as it was. */
function settled(
  wish: ThumbWish,
  chosen: (string | null)[],
  touched: readonly number[],
  answer = wish.answer,
): ThumbRow {
  const before = thumbRow(wish);
  const after = pageRow({ ...wish, answer, chosen });
  return chosen.map((id, n) => {
    const was = before[n] ?? null;
    const isKept = touched.includes(n) || was === null || was === after[n];
    return isKept || touched.some((one) => chosen[one] === was) ? id : was;
  });
}
