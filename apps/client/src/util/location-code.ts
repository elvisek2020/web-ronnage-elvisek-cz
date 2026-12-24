/**
 * M4.18 (docs/milestones/M4.18.md §7): a place as two numbers in whole metres, `x-z` („412-188“): what staff reads by the chat
 * and at the mouse in the atlas, writes into a report and finds in `content/zones/*.yaml` and on the map.
 */
export function locationCode(at: { x: number; z: number }): string {
  return `${Math.round(at.x)}-${Math.round(at.z)}`;
}
