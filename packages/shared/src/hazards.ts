/**
 * M4.18 (docs/milestones/M4.18.md §2, ADR 0070): numbers of ground that hurts. Pure; the simulation burns with them and
 * the client words them.
 */

/** HP one burn takes: the share of `intervalMs`, at least 1, never a fraction. */
export function hazardBurn(maxHp: number, hpPctPerS: number, intervalMs: number): number {
  if (!(maxHp > 0) || !(hpPctPerS > 0) || !(intervalMs > 0)) return 0;
  return Math.max(1, Math.round((maxHp * hpPctPerS * intervalMs) / 1000));
}

/** Spacing of the points at which a walked segment is looked at (m): half a navigation cell. */
export const HAZARD_PROBE_M = 0.25;

/**
 * Points of the way from `from` (exclusive) to `to` (inclusive), at most `HAZARD_PROBE_M` apart: at 9 m/s one tick is
 * 0.9 m, so looking only at its end would jump over a crack one metre wide. A segment longer than `maxM` is a jump
 * (teleport, landing): only its end counts.
 */
export function* hazardProbes(
  from: { x: number; z: number },
  to: { x: number; z: number },
  maxM: number,
): Generator<{ x: number; z: number }> {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.sqrt(dx * dx + dz * dz);
  const steps = length > maxM ? 1 : Math.max(1, Math.ceil(length / HAZARD_PROBE_M));
  for (let i = 1; i < steps; i++)
    yield { x: from.x + (dx * i) / steps, z: from.z + (dz * i) / steps };
  yield { x: to.x, z: to.z };
}
