/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONTROL_SECTIONS, controlsI18nKeys, controlsModel, keyCaps } from './controls-model';

/**
 * The required shell keys (tools/content-build/src/shell-i18n-keys.ts), read as text: the client
 * must not import tools (dependency-cruiser), and content-build checks that cs.yaml has them all.
 */
function shellI18nKeys(): Set<string> {
  const source = readFileSync(
    new URL('../../../../tools/content-build/src/shell-i18n-keys.ts', import.meta.url),
    'utf8',
  );
  return new Set([...source.matchAll(/'(ui\.[a-z_.]+)'/g)].map((match) => match[1] ?? ''));
}

describe('controlsModel', () => {
  it('lists the sections in order with action and keys keys', () => {
    const model = controlsModel();
    expect(model.map((section) => section.titleKey)).toEqual([
      'ui.controls.section_movement',
      'ui.controls.section_combat',
      'ui.controls.section_camera',
      'ui.controls.section_interface',
    ]);
    expect(model[0]?.rows[0]).toEqual({
      actionKey: 'ui.controls.move',
      keysKey: 'ui.controls.move_keys',
    });
    const rows = model.reduce((count, section) => count + section.rows.length, 0);
    expect(rows).toBe(CONTROL_SECTIONS.reduce((count, s) => count + s.actions.length, 0));
  });

  it('uses only keys that content-build requires (so cs.yaml has them)', () => {
    const required = shellI18nKeys();
    expect(required.size).toBeGreaterThan(50);
    for (const key of controlsI18nKeys()) expect(required, key).toContain(key);
  });

  it('covers every ui.controls key (nothing is left unused)', () => {
    const required = [...shellI18nKeys()].filter((key) => key.startsWith('ui.controls.'));
    expect(new Set(controlsI18nKeys())).toEqual(new Set(required));
  });
});

describe('keyCaps', () => {
  it('splits a keys text at commas into key caps', () => {
    expect(keyCaps('Pravé tlačítko na moba, F')).toEqual(['Pravé tlačítko na moba', 'F']);
    expect(keyCaps('Q / E, tažení pravým tlačítkem')).toEqual(['Q / E', 'tažení pravým tlačítkem']);
    expect(keyCaps('Esc')).toEqual(['Esc']);
    expect(keyCaps(' , ')).toEqual([]);
  });
});
