/**
 * The two pictures of the lobby stage: the whole figure and its face. The camera glides between them; which one a choice
 * asks for says `shotForChange`. Pure.
 */
export type PreviewShot = 'whole' | 'face';

/** How long the camera travels (s). lobby.css moves the painting behind it for the same time, on the same curve. */
export const SHOT_GLIDE_S = 1.05;

/** What is chosen on the face. Everything else (body, clothes, class) is seen on the whole figure. */
const FACE_SLOTS: ReadonlySet<string> = new Set(['skin', 'hair', 'hair_color', 'beard']);

/** Slow in, slow out: the glide of the camera. */
export function glide(share: number): number {
  const t = Math.min(Math.max(share, 0), 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * The picture for a look after a change: the face when only things of the face changed, the whole figure for anything else,
 * `current` when nothing did.
 */
export function shotForChange(
  before: Readonly<Record<string, string>> | null,
  after: Readonly<Record<string, string>>,
  current: PreviewShot,
): PreviewShot {
  if (!before) return 'whole';
  const slots = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...slots].filter((slot) => before[slot] !== after[slot]);
  if (changed.length === 0) return current;
  return changed.every((slot) => FACE_SLOTS.has(slot)) ? 'face' : 'whole';
}
