/** R2.3: a small guide of one chain for the unit tests and the trace of the client (no content of the game). */
import type { EventChainGuide } from '@ronnage/content-schema';
import type { EventStateMessage } from '@ronnage/protocol';
import type { EventEntry } from './event-store';

/** The zone of the traces (`testing/fake-room.ts`). */
export const TEST_CHAIN_ZONE = 'zone.trace';
export const TEST_FIRE = 'test_fire';
/** Everything lies in the small world of the traces (200 × 200 m). */
export const TEST_GUIDE: readonly EventChainGuide[] = [
  {
    id: 'event.fire',
    nameKey: 'event.fire.name',
    zone: TEST_CHAIN_ZONE,
    minLevel: 5,
    steps: [
      {
        id: 'smoke',
        kind: 'douse',
        nameKey: 'event.fire.smoke.name',
        place: { x: 80, z: 100, radius: 20 },
        object: {
          id: TEST_FIRE,
          model: 'foreign_fire',
          points: [
            { x: 80, z: 100 },
            { x: 90, z: 100 },
            { x: 80, z: 112 },
          ],
          use_s: 3,
          use_radius_m: 3,
        },
      },
      {
        id: 'trail',
        kind: 'hunt',
        nameKey: 'event.fire.trail.name',
        place: { x: 120, z: 120, radius: 10 },
        target: 'mob.master',
      },
      {
        id: 'store',
        kind: 'defend',
        nameKey: 'event.fire.store.name',
        place: { x: 60, z: 140, radius: 15 },
      },
    ],
    aftermaths: [
      {
        id: 'quiet',
        nameKey: 'event.fire.quiet.name',
        look: 'calm',
        places: [{ x: 120, z: 120, radius: 20 }],
      },
      {
        id: 'smother',
        nameKey: 'event.fire.smother.name',
        look: 'smoke',
        places: [{ x: 60, z: 140, radius: 20 }],
      },
    ],
  },
];

export const chainState = (over: Partial<EventStateMessage> = {}): EventStateMessage => ({
  id: 'event.fire',
  kind: 'chain',
  nameKey: 'event.fire.name',
  phase: 'running',
  step: 'smoke',
  need: 3,
  done: 0,
  out: [],
  remainingMs: 300_000,
  ...over,
});

export const chainEntry = (
  over: Partial<EventStateMessage> = {},
  receivedAtMs = 0,
): EventEntry => ({ state: chainState(over), receivedAtMs });
