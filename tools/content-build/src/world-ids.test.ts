import { ClassSchema, ZoneSchema, type CharacterClass, type Zone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { checkWorldIds } from './world-ids';
import type { YamlFile } from './yaml-file';

const source: YamlFile = { file: 'zones/test.yaml', data: null, lineOf: () => undefined };
const loaded = <T>(value: T) => ({ value, source });

const zone = (id: string, stone: string): Zone =>
  ZoneSchema.parse({
    id,
    name_key: `${id}.name`,
    size: { width: 100, depth: 100 },
    spawn_point: { x: 10, z: 10 },
    spawns: [],
    npcs: [],
    waystones: [{ id: stone, name_key: 'waystone.x.name', x: 1, z: 1, known_by_default: true }],
  });

const startsIn = (id: string, starting_zone: string): CharacterClass =>
  ({ id, starting_zone }) as CharacterClass;

describe('guard rail for a second zone (M4.17)', () => {
  it('knows the schema of a class', () => {
    expect(Object.keys(ClassSchema.shape)).toContain('starting_zone');
  });

  it('accepts zones with ids of their own and one start zone', () => {
    const zones = [loaded(zone('zone.a', 'first')), loaded(zone('zone.b', 'second'))];
    const classes = [loaded(startsIn('class.x', 'zone.b')), loaded(startsIn('class.y', 'zone.b'))];
    expect(checkWorldIds(zones, classes)).toEqual([]);
  });

  it('refuses an id used in two zones and classes that start in different ones', () => {
    const zones = [loaded(zone('zone.a', 'same')), loaded(zone('zone.b', 'same'))];
    const classes = [loaded(startsIn('class.x', 'zone.a')), loaded(startsIn('class.y', 'zone.b'))];
    const issues = checkWorldIds(zones, classes);
    expect(issues.map(({ path }) => path)).toEqual(['waystones.0.id', 'starting_zone']);
    expect(issues[0]?.message).toContain('zone.a');
  });
});
