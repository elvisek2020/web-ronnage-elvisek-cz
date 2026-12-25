import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n/translator';
import {
  m416Bindings,
  KEYS_NOTICE_CHANGES,
  type KeyActionId,
  type KeySlots,
  type KeysNoticeChange,
} from './keymap';
import { keysNoticeLines } from './keys-notice';

/** The real texts: the block `ui.keys` of content/i18n/cs.owner.yaml. */
function realTexts(): Record<string, string> {
  const source = readFileSync(
    new URL('../../../../content/i18n/cs.owner.yaml', import.meta.url),
    'utf8',
  );
  const [block = ''] = /^ui\.keys:\n(?: .*\n)+/m.exec(source) ?? [];
  return Object.fromEntries(
    [...block.matchAll(/^ {2}(\w+): (?:'(.*)'|(.*))$/gm)].map(([, key = '', quoted, plain]) => [
      `ui.keys.${key}`,
      quoted ?? plain ?? '',
    ]),
  );
}
const t = createTranslator('cs', {
  ...realTexts(),
  'ui.keybind.key.space': 'Mezerník',
  'ui.keybind.key.arrow_left': '←',
  'ui.keybind.key.arrow_right': '→',
});
const ALL: KeysNoticeChange[] = KEYS_NOTICE_CHANGES.filter(
  (change) => change !== 'camera' && change !== 'attack_key',
);
const BACK = 'Původní klávesy vrátíš v Nastavení, v části Ovládání.';

function lines(
  changes: KeysNoticeChange[],
  own: Partial<Record<KeyActionId, KeySlots>> = {},
): string[] {
  const bindings = { ...m416Bindings(), ...own };
  return keysNoticeLines(changes, bindings, t).map(({ i18nKey, params }) => t(i18nKey, params));
}

describe('lines of the notice about the new keys', () => {
  it('goes from the old key to the new ones', () => {
    expect(lines(ALL)).toEqual([
      'Mluvit, sebrat, použít: F nebo Mezerník (dřív G).',
      'Útok: kliknutí na tvora (dřív F).',
      'Běh je zapnutý pořád, Shift už nic nedělá. Na chůzi a zpátky přepíná R.',
      'Batoh: I, nově i B.',
      BACK,
    ]);
  });

  it('says nothing about what did not change for this player', () => {
    // Ran always and keeps Shift for walking; his own keys for the attack and for talking stayed.
    const shift: KeySlots = ['ShiftLeft', 'ShiftRight'];
    expect(lines(['inventory'], { run_hold: shift, attack: ['KeyZ', null] })).toEqual([
      'Batoh: I, nově i B.',
      BACK,
    ]);
    // Another key to hold: running is on, Shift never was his.
    expect(lines(['always_run'], { run_hold: ['AltLeft', null] })).toEqual([
      'Běh je zapnutý pořád. Na chůzi a zpátky přepíná R.',
      BACK,
    ]);
    expect(lines([])).toEqual([BACK]);
  });

  it('E used to turn the camera: says so, and „dřív F“ only to whom F attacked', () => {
    const own: Partial<Record<KeyActionId, KeySlots>> = {
      attack: ['KeyE', null],
      camera_left: ['ArrowLeft', null],
      camera_right: ['ArrowRight', null],
    };
    expect(lines(['attack_key', 'camera'], own)).toEqual([
      'Útok: E nebo kliknutí na tvora.',
      'Kamera: ← a → nebo tažení pravým tlačítkem (dřív Q a E).',
      BACK,
    ]);
    expect(lines(['attack', 'camera'], own)[0]).toBe('Útok: E nebo kliknutí na tvora (dřív F).');
    // The old letters came back by hand meanwhile.
    const classic: Partial<Record<KeyActionId, KeySlots>> = { ...own, camera_left: ['KeyQ', null] };
    expect(lines(['camera'], classic)).toEqual([BACK]);
  });

  it('R2.1: Shift that lost the running turns the page of the bar', () => {
    const said = (page: KeySlots) =>
      keysNoticeLines(
        ['always_run', 'run_hold'],
        { ...m416Bindings(), hotbar_page: page },
        (key) => key,
      ).map(({ i18nKey, params }) => `${i18nKey} ${params?.shift ?? ''}`.trim());
    expect(said(['ShiftLeft', 'ShiftRight'])).toEqual([
      'ui.keys.changed_run own',
      'ui.keys.changed_page',
      'ui.keys.changed_back',
    ]);
    expect(said(['KeyQ', null])).toEqual(['ui.keys.changed_run idle', 'ui.keys.changed_back']);
  });

  it('names the keys bound now', () => {
    expect(lines(['pickup'], { pickup: ['KeyG', 'Space'] })).toEqual([
      'Mluvit, sebrat, použít: G nebo Mezerník.', // F was taken: the old key still works
      BACK,
    ]);
    expect(lines(['attack'], { attack: ['KeyZ', null] })[0]).toBe(
      'Útok: Z nebo kliknutí na tvora (dřív F).',
    );
    expect(lines(['attack'], { attack: ['KeyE', null] })[0]).toBe(
      'Útok: E nebo kliknutí na tvora (dřív F).',
    );
    expect(
      lines(['always_run'], { run_toggle: [null, null], run_hold: ['AltLeft', null] })[0],
    ).toBe('Běh je zapnutý pořád.');
  });
});
