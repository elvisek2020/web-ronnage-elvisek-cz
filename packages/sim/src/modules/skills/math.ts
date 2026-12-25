/** @internal Small sums every file of the module needs. */

/** Seconds from content → whole simulated milliseconds. */
export function msOf(seconds: number): number {
  return Math.round(seconds * 1000);
}

/** Centre-to-centre distance in the XZ plane. */
export function distanceXZ(a: { x: number; z: number }, b: { x: number; z: number }): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dz * dz);
}
