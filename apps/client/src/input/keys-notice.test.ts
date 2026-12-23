import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n/translator';
import { defaultBindings, KEYS_NOTICE_CHANGES, type KeyActionId, type KeySlots } from './keymap';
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
const t = createTranslator('cs', { ...realTexts(), 'ui.keybind.key.space': 'Mezerník' });
const ALL = [...KEYS_NOTICE_CHANGES];
const BACK = 'Původní klávesy vrátíš v Nastavení, v části Ovládání.';

function lines(
  changes: typeof ALL,
  own: Partial<Record<KeyActionId, KeySlots>> = {},
  attackSlot: number | null = 0,
): string[] {
  const bindings = { ...defaultBindings(), ...own };
  return keysNoticeLines(changes, bindings, attackSlot, t).map(({ i18nKey, params }) =>
    t(i18nKey, params),
  );
}

describe('lines of the notice about the new keys', () => {
  it('goes from the old key to the new ones', () => {
    expect(lines(ALL)).toEqual([
      'Mluvit, sebrat, použít: F nebo Mezerník (dřív G).',
      'Útok: 1 nebo kliknutí na tvora (dřív F).',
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

  it('names the keys bound now', () => {
    expect(lines(['pickup'], { pickup: ['KeyG', 'Space'] })).toEqual([
      'Mluvit, sebrat, použít: G nebo Mezerník.', // F was taken: the old key still works
      BACK,
    ]);
    expect(lines(['attack'], { attack: ['KeyZ', null] })[0]).toBe(
      'Útok: Z nebo kliknutí na tvora (dřív F).',
    );
    expect(lines(['attack'], {}, null)[0]).toBe('Útok: kliknutí na tvora (dřív F).');
    expect(
      lines(['always_run'], { run_toggle: [null, null], run_hold: ['AltLeft', null] })[0],
    ).toBe('Běh je zapnutý pořád.');
  });
});
