/** @internal R2.1: roots and slowness as parts of a debuff that can be taken off or kept away (`cleanse`). */
import type { ActiveEffectKind, EffectSpec, Hold } from './types';

type Part = Pick<EffectSpec, 'root' | 'modifiers' | 'stagger' | 'halts'> & {
  kind: ActiveEffectKind;
};

/** The effect without the given holds; the same object when it has none of them. Only debuffs hold anybody. */
export function withoutHolds<T extends Part>(effect: T, what: readonly Hold[]): T {
  if (effect.kind !== 'debuff') return effect;
  const isSlow = (m: Part['modifiers'][number]) => m.stat === 'move_speed' && m.factor < 1;
  const root = effect.root && !what.includes('root');
  const slows = what.includes('slow') && effect.modifiers.some(isSlow);
  if (root === effect.root && !slows) return effect;
  const modifiers = slows ? effect.modifiers.filter((m) => !isSlow(m)) : effect.modifiers;
  return { ...effect, root, modifiers };
}

/** A debuff nothing is left of. */
export function isSpent({ kind, root, modifiers, stagger, halts }: Part): boolean {
  const holds = root || stagger === true || halts === true;
  return kind === 'debuff' && !holds && modifiers.length === 0;
}
