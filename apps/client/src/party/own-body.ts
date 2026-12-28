/**
 * D1 „Srovnat krok“ (docs/modules/client-party.md): the level the own body has now. Module state like `buckles/own-buckles.ts`, because those who ask
 * (colours of difficulty, the window „Postava“) are not features. Everything else keeps the real level: skills, quests, shops.
 */

export interface OwnStep {
  /** Level of the body. */
  readonly body: number;
  /** With whom. */
  readonly name: string;
}

let own: OwnStep | null = null;
const listeners = new Set<() => void>();

/** Written only by the feature `party`; null = the own strength. */
export function setOwnStep(step: OwnStep | null): void {
  const isSame = own?.body === step?.body && own?.name === step?.name;
  own = step;
  if (!isSame) for (const listener of listeners) listener();
}
/** Called after every change. Returns how to end it. */
export function onOwnStep(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const ownStep = (): OwnStep | null => own;

/** The level a creature is compared with: that of the body while in step, else the own one. */
export const conLevel = (level: number): number => own?.body ?? level;
