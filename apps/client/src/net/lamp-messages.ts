/** P3 (docs/milestones/T2.md §4.7): shape check of `lamps`; null = drop the message. */
import type { LampsMessage } from '@ronnage/protocol';

type Group = LampsMessage['groups'][number];

const isLit = (value: unknown): value is Group['lit'][number] => {
  const { point, leftMs } = (value ?? {}) as Record<string, unknown>;
  return (
    Number.isInteger(point) && (point as number) >= 0 && typeof leftMs === 'number' && leftMs >= 0
  );
};
const isGroup = (value: unknown): value is Group => {
  const { id, lit } = (value ?? {}) as Record<string, unknown>;
  return typeof id === 'string' && Array.isArray(lit) && lit.every(isLit);
};

export function toLamps(value: unknown): LampsMessage | null {
  const { groups } = (value ?? {}) as Record<string, unknown>;
  return Array.isArray(groups) && groups.every(isGroup) ? { groups } : null;
}
