/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultBindings, FIXED_CONTROLS, keyLabel } from '../input/keymap';
import {
  controlsI18nKeys,
  FINGER_GESTURES,
  fingerGestures,
  fixedControlKeysKey,
} from './controls-model';
import { keybindModel } from './settings/settings-model';

/**
 * Keys of content/i18n/cs.yaml, flattened by indentation (the catalog is plain nested maps of
 * scalars; dotted top-level blocks like `ui.keybind:` simply prefix their children). The client
 * must not import the content tools, so the file is read as text.
 */
function catalogKeys(): Set<string> {
  // M6.1: the quests have a catalog of their own, M6.7: the fingers, R2.1: the pages of the bar, D1: the bond, too.
  const source = ['cs.yaml', 'cs.quests.yaml', 'cs.touch.yaml', 'cs.skillbar.yaml', 'cs.party.yaml']
    .map((file) =>
      readFileSync(new URL(`../../../../content/i18n/${file}`, import.meta.url), 'utf8'),
    )
    .join('\n');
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

const combat = (mode?: 'instant' | 'second_click') =>
  keybindModel(defaultBindings(), mode).find((section) => section.id === 'combat');

describe('controls texts (key table of the Ovládání tab)', () => {
  it('lists the ten action bar slots in the combat section with 1–9, 0 (M4.9)', () => {
    const slots = (combat()?.actions ?? []).filter((row) => /^hotbar_\d/.test(row.action));
    expect(slots.map((row) => row.labelKey)).toEqual(
      Array.from({ length: 10 }, (_, i) => `ui.skills.action_hotbar_${i + 1}`),
    );
    expect(slots.map((row) => row.slots[0])).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit) => `Digit${digit}`),
    );
  });

  it('M4.8: the attack-click text follows the click-attack mode; right click interacts', () => {
    const attackClick = (mode?: 'instant' | 'second_click') =>
      combat(mode)?.fixed.find((row) => row.id === 'attack_click');
    expect(attackClick()?.keysKey).toBe('ui.mouse.attack_click_keys_instant');
    expect(attackClick('second_click')?.keysKey).toBe('ui.mouse.attack_click_keys_second_click');
    expect(combat()?.fixed.find((row) => row.id === 'interact')).toEqual({
      id: 'interact',
      labelKey: 'ui.mouse.interact',
      keysKey: 'ui.mouse.interact_keys',
    });
    const attackRow = FIXED_CONTROLS.find((control) => control.id === 'attack_click');
    const moveRow = FIXED_CONTROLS.find((control) => control.id === 'move');
    if (!attackRow || !moveRow) throw new Error('fixed rows missing');
    expect(fixedControlKeysKey(moveRow, 'second_click')).toBe('ui.controls.move_keys');
    expect(fixedControlKeysKey(attackRow, 'instant')).toBe('ui.mouse.attack_click_keys_instant');
  });

  it('M4.8: sit is listed under movement with its default key V', () => {
    const movement = keybindModel(defaultBindings()).find((section) => section.id === 'movement');
    const sit = movement?.actions.find((row) => row.labelKey === 'ui.rest.action_sit');
    expect(sit?.slots[0]).toBe('KeyV');
    expect(keyLabel('KeyV')).toEqual({ text: 'V' });
  });

  it('collects the static keys including every click-attack text', () => {
    expect(controlsI18nKeys()).toEqual(
      expect.arrayContaining([
        'ui.keybind.unbound',
        'ui.controls.section_movement',
        'ui.mouse.attack_click_keys_instant',
        'ui.mouse.attack_click_keys_second_click',
        'ui.mouse.interact',
        'ui.mouse.interact_keys',
        'ui.rest.action_sit',
      ]),
    );
    // M4.11: the panel title and close button went with the separate panel.
    expect(controlsI18nKeys()).not.toContain('ui.controls.title');
    expect(controlsI18nKeys()).not.toContain('ui.controls.close');
  });

  it('M6.7: every gesture of „Prsty“ has its name and what it does', () => {
    const catalog = catalogKeys();
    for (const id of FINGER_GESTURES) {
      expect(catalog).toContain(`ui.touch.keys_${id}`);
      expect(catalog).toContain(`ui.touch.keys_${id}_text`);
    }
  });

  it('R2.1: „Prsty“ name the switch of the bar only to whom the second page is of use', () => {
    expect(fingerGestures(false)).not.toContain('page');
    expect(fingerGestures(true)).toEqual([...FINGER_GESTURES]);
  });

  it('R2.1: the key of the second page stands under those of its places', () => {
    const rows = combat()?.actions.map((row) => row.action) ?? [];
    expect(rows[rows.indexOf('hotbar_10') + 1]).toBe('hotbar_page');
  });

  it('uses only keys that exist in cs.yaml', () => {
    const catalog = catalogKeys();
    expect(catalog.size).toBeGreaterThan(200);
    for (const key of controlsI18nKeys()) expect(catalog, key).toContain(key);
  });
});
