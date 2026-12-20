import { schema, t, type SchemaType } from '@colyseus/schema';

/**
 * Root state of a ZoneRoom: a projection of the sim, never the source of truth.
 * M0 carries only zone metadata; entities (M1/M2) are added as a filtered collection.
 * Changing fields is a protocol change: bump PROTOCOL_VERSION.
 */
export const ZoneState = schema(
  {
    zoneId: t.string(),
    /** Sim tick of the last projected step. */
    tick: t.uint32(),
    playerCount: t.uint16(),
  },
  'ZoneState',
);
export type ZoneState = SchemaType<typeof ZoneState>;
