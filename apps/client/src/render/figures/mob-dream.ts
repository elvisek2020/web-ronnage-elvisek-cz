/** V1 (docs/milestones/V1.md §7): which creatures are dreams, and whose thing each of them carries on its back (design §4). Pure. */
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { fightKindOf } from '../../encounters/fight-kind';

export type DreamThing = 'bowl';

export interface DreamLook {
  /** Null = it carries nothing the client knows how to draw. */
  readonly thing: DreamThing | null;
  /** `appearance.model` and its colour, so that its body can be got ready before the state has it. */
  readonly body: { readonly model: string; readonly color: string } | null;
}

export const DREAMS: Readonly<Record<string, DreamLook>> = {
  // „Něco malého“: the small bowl of Blanka.
  'mob.dream_hlaska': { thing: 'bowl', body: { model: 'fox', color: '#2a2422' } },
};

/** Null = no dream, an ordinary creature. A dream without a row is cinder too, only with nothing on its back. */
export function dreamOf(templateId: string): DreamLook | null {
  if (Object.hasOwn(DREAMS, templateId)) return DREAMS[templateId]!;
  const calls = bakedEncounterGuide().some(
    (one) => one.mob === templateId && fightKindOf(one) === 'dream',
  );
  return calls ? { thing: null, body: null } : null;
}
