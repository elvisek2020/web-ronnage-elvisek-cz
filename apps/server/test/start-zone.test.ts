/** M4.17 (docs/milestones/M4.17.md §G): a second zone file never starts the server in the wrong world. */
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, PROTOCOL_VERSION } from '@ronnage/protocol';
import { startZoneId } from '../src/content';
import { authenticateZoneJoin } from '../src/rooms/ZoneRoom';
import { TEST_CLASS, TEST_ZONE, testContent, testDeps } from './fixtures';

const STRAY = { ...TEST_ZONE, id: 'zone.aaa_stray' as const };

describe('start zone', () => {
  const content = testContent();

  it('is where the classes start, not the first file of the alphabet', () => {
    expect(startZoneId({ ...content, zones: { [STRAY.id]: STRAY, ...content.zones } })).toBe(
      TEST_ZONE.id,
    );
  });

  it('is refused when classes disagree, when it is missing and without classes', () => {
    const other = { ...TEST_CLASS, id: 'class.other' as const, starting_zone: STRAY.id };
    const classes = { ...content.classes, [other.id]: other };
    expect(() => startZoneId({ ...content, classes })).toThrow(/one start zone/);
    expect(() => startZoneId({ ...content, zones: {} })).toThrow(/Unknown start zone/);
    expect(() => startZoneId({ ...content, classes: {} })).toThrow(/one start zone/);
  });

  it('refuses a character that stands in another existing zone', async () => {
    const characterId = '0b8e2c4a-6f1d-4c1e-9a7b-3d5f8e2a1c90';
    const content = testContent();
    const deps = testDeps({
      content: { ...content, zones: { ...content.zones, [STRAY.id]: STRAY } },
      tokens: { verify: () => Promise.resolve({ accountId: 'account', expiresAtMs: 0 }) },
    });
    const characters = {
      ...deps.characters,
      findOwned: () =>
        Promise.resolve({ id: characterId, accountId: 'account', zoneId: STRAY.id } as never),
    };
    const join = { protocolVersion: PROTOCOL_VERSION, accessToken: 'x', characterId };
    await expect(authenticateZoneJoin({ ...deps, characters }, join)).rejects.toMatchObject({
      code: ERROR_CODES.server_error.code,
    });
  });
});
