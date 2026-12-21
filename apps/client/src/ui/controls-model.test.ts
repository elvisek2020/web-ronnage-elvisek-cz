/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultBindings, KEY_ACTIONS, type KeyBindings } from '../input/keymap';
import { controlsI18nKeys, controlsModel, keyCaps } from './controls-model';

/**
 * Keys of content/i18n/cs.yaml, flattened by indentation (the catalog is plain nested maps of
 * scalars; dotted top-level blocks like `ui.keybind:` simply prefix their children). The client
 * must not import the content tools, so the file is read as text.
 */
function catalogKeys(): Set<string> {
  const source = readFileSync(new URL('../../../../content/i18n/cs.yaml', import.meta.url), 'utf8');
  const keys = new Set<string>();
  const stack: Array<{ indent: number; key: string }> = [];
  for (const line of source.split('\n')) {
    const match = /^(\s*)([A-Za-z0-9_.]+):(.*)$/.exec(line);
    if (!match || line.trimStart().startsWith('#')) continue;
    const indent = match[1]?.length ?? 0;
    while (stack.length > 0 && (stack.at(-1)?.indent ?? 0) >= indent) stack.pop();
    const parent = stack.at(-1)?.key;
    const path = parent ? `${parent}.${match[2] ?? ''}` : (match[2] ?? '');
    if ((match[3] ?? '').trim() === '') stack.push({ indent, key: path });
    else keys.add(path);
  }
  return keys;
}

const LABEL_TEXT = (bindings: KeyBindings) =>
  controlsModel(bindings).flatMap((section) => section.rows);

describe('controlsModel', () => {
  it('lists the sections in order, fixed controls first', () => {
    const model = controlsModel(defaultBindings());
    expect(model.map((section) => section.titleKey)).toEqual([
      'ui.controls.section_movement',
      'ui.controls.section_combat',
      'ui.controls.section_camera',
      'ui.controls.section_interface',
    ]);
    expect(model[0]?.rows[0]).toEqual({
      actionKey: 'ui.controls.move',
      keys: [],
      fixedKeysKey: 'ui.controls.move_keys',
    });
    const actionRows = LABEL_TEXT(defaultBindings()).filter((row) => row.fixedKeysKey === null);
    expect(actionRows.map((row) => row.actionKey)).toEqual(KEY_ACTIONS.map((def) => def.labelKey));
  });

  it('shows the current keys and the unbound text', () => {
    const bindings: KeyBindings = {
      ...defaultBindings(),
      map: ['KeyN', null],
      run_toggle: [null, null],
    };
    const rows = LABEL_TEXT(bindings);
    const row = (key: string) => rows.find((entry) => entry.actionKey === key);
    expect(row('ui.keybind.action.map')?.keys).toEqual([{ text: 'N' }]);
    expect(row('ui.keybind.action.run_toggle')?.keys).toEqual([{ i18nKey: 'ui.keybind.unbound' }]);
    expect(row('ui.keybind.action.run_hold')?.keys).toEqual([
      { i18nKey: 'ui.keybind.key.shift_left' },
      { i18nKey: 'ui.keybind.key.shift_right' },
    ]);
  });

  it('uses only keys that exist in cs.yaml', () => {
    const catalog = catalogKeys();
    expect(catalog.size).toBeGreaterThan(200);
    for (const key of controlsI18nKeys()) expect(catalog, key).toContain(key);
    for (const row of LABEL_TEXT(defaultBindings())) {
      for (const label of row.keys)
        if ('i18nKey' in label) expect(catalog).toContain(label.i18nKey);
    }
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
