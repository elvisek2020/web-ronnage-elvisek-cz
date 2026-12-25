// Both bodies of a family in lockstep: the sturdy build writes down every decision that changes the list of triangles
// (filter, simplify, pieces), the slender build repeats them, so both end with the same triangles in the same order.
// A triangle is known by its `tag`. Cull and "buried" do not drop anything here, they mark (`soup.cut`), each body for itself.
export const lock = { mode: 'off', log: [], at: 0, batch: 0, lost: 0 };
export function startLock(mode) {
  if (mode === 'record') lock.log = [];
  Object.assign(lock, { mode, at: 0, batch: 0, lost: 0 });
}
export function next(kind) {
  const entry = lock.log[lock.at];
  lock.at += 1;
  if (entry?.kind !== kind)
    throw new Error(`lockstep: slender asks for ${kind}, sturdy did ${entry?.kind} (${lock.at})`);
  return entry;
}
