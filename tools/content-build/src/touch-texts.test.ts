import { expect, it } from 'vitest';
import { checkTouchTexts } from './touch-texts';

it('a text for fingers stands in for one that exists and asks for nothing it does not get (M6.7)', () => {
  const catalog = {
    'ui.a': 'Klikni na {name}',
    'touch.ui.a': 'Ťukni na {name}',
    'ui.b': '{key} otevře {n, plural, one {# věc} few {# věci} other {# věcí}}',
    'touch.ui.b': 'Ťuknutím otevřeš {n} věcí',
    'ui.touch.stop': 'Stát',
  };
  expect(checkTouchTexts(catalog)).toEqual([]);
  expect(checkTouchTexts({ ...catalog, 'touch.ui.gone': 'Nic' })).toEqual([
    ['touch.ui.gone', 'stands in for "ui.gone", and there is no such text'],
  ]);
  expect(
    checkTouchTexts({ ...catalog, 'touch.ui.a': '{n, plural, one {{who}} other {{name}}}' }),
  ).toEqual([
    ['touch.ui.a', 'argument "{n}" is not in "ui.a", nobody gives it'],
    ['touch.ui.a', 'argument "{who}" is not in "ui.a", nobody gives it'],
  ]);
});

it('checks a text for a phone in the same way', () => {
  const catalog = { 'ui.a': 'Klikni na {name}', 'touch.ui.a': 'Ťukni', 'phone.ui.a': '{name}' };
  expect(checkTouchTexts(catalog)).toEqual([]);
  expect(checkTouchTexts({ ...catalog, 'phone.ui.a': '{who}', 'phone.ui.gone': 'Nic' })).toEqual([
    ['phone.ui.a', 'argument "{who}" is not in "ui.a", nobody gives it'],
    ['phone.ui.gone', 'stands in for "ui.gone", and there is no such text'],
  ]);
});
