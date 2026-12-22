import { TutorialSchema, type Tutorial } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Loaded } from './loaded';
import { checkTutorial, icuArgumentNames } from './tutorial';

const source = { file: 'tutorial.yaml', data: null, lineOf: () => 7 };

function loaded(steps: unknown[]): Loaded<Tutorial> {
  return {
    value: TutorialSchema.parse({ version: 1, auto_start_max_level: 3, steps }),
    source,
  };
}

const step = (keys: Record<string, string> | undefined) => ({
  id: 'move',
  title_key: 'ui.tutorial.step.move.title',
  text_key: 'ui.tutorial.step.move.text',
  ...(keys ? { keys } : {}),
  trigger: { type: 'move', distance_m: 8 },
});

const catalog = (text: string, title = 'Pohyb') => [
  {
    locale: 'cs' as const,
    file: 'i18n/cs.yaml',
    catalog: { 'ui.tutorial.step.move.title': title, 'ui.tutorial.step.move.text': text },
  },
];

describe('icuArgumentNames', () => {
  it('collects plain, formatted and plural/select arguments, nested ones too', () => {
    expect(icuArgumentNames('Bez argumentů.')).toEqual(new Set());
    expect(icuArgumentNames('{a} a {b, number} a {a}')).toEqual(new Set(['a', 'b']));
    expect(
      icuArgumentNames('{n, plural, one {# krok {key}} few {# kroky} other {# kroků}}'),
    ).toEqual(new Set(['n', 'key']));
    expect(icuArgumentNames('{who, select, a {{x}} other {y}}')).toEqual(new Set(['who', 'x']));
    expect(icuArgumentNames('{broken')).toBeUndefined();
  });
});

describe('checkTutorial', () => {
  it('accepts texts that use exactly the keys params', () => {
    const tutorial = loaded([step({ forward: 'move_forward', back: 'move_back' })]);
    expect(checkTutorial(tutorial, catalog('Jdi {forward} nebo {back}.'))).toEqual([]);
    expect(checkTutorial(loaded([step(undefined)]), catalog('Klikni do terénu.'))).toEqual([]);
  });

  it('reports a text argument missing in keys', () => {
    const tutorial = loaded([step({ forward: 'move_forward' })]);
    expect(checkTutorial(tutorial, catalog('Jdi {forward} nebo {back}.'))).toEqual([
      {
        file: 'tutorial.yaml',
        line: 7,
        path: 'steps.0.keys',
        message:
          'ui.tutorial.step.move.text in i18n/cs.yaml uses {back}, which step "move" does not list in keys',
      },
    ]);
    expect(checkTutorial(loaded([step(undefined)]), catalog('Jdi {forward}.'))).toHaveLength(1);
  });

  it('reports keys the text does not use', () => {
    const tutorial = loaded([step({ forward: 'move_forward', run: 'run_hold' })]);
    expect(checkTutorial(tutorial, catalog('Jdi {forward}.'))).toEqual([
      {
        file: 'tutorial.yaml',
        line: 7,
        path: 'steps.0.keys',
        message:
          'keys {run} of step "move" are not used by ui.tutorial.step.move.text in i18n/cs.yaml',
      },
    ]);
  });

  it('titles may use a subset of the keys, but nothing else', () => {
    const tutorial = loaded([step({ forward: 'move_forward' })]);
    expect(checkTutorial(tutorial, catalog('Jdi {forward}.', 'Klávesa {forward}'))).toEqual([]);
    expect(checkTutorial(tutorial, catalog('Jdi {forward}.', 'Klávesa {other}'))).toEqual([
      expect.objectContaining({
        path: 'steps.0.keys',
        message:
          'ui.tutorial.step.move.title in i18n/cs.yaml uses {other}, which step "move" does not list in keys',
      }),
    ]);
  });

  it('allows the params filled from the settings, but not as keys (M4.8)', () => {
    const tutorial = loaded([step({ forward: 'move_forward' })]);
    const text =
      '{click_attack, select, second_click {Klikni dvakrát} other {Klikni}} a jdi {forward}.';
    expect(checkTutorial(tutorial, catalog(text))).toEqual([]);
    expect(checkTutorial(tutorial, catalog('Jdi {forward}.', '{click_attack}'))).toEqual([]);
    const clash = loaded([step({ click_attack: 'attack' })]);
    expect(checkTutorial(clash, catalog('Útok {click_attack}.'))).toEqual([
      expect.objectContaining({
        path: 'steps.0.keys',
        message: 'keys {click_attack} of step "move" clash with params filled from the settings',
      }),
    ]);
  });

  it('skips missing catalog keys and broken messages (reported elsewhere)', () => {
    const tutorial = loaded([step({ forward: 'move_forward' })]);
    expect(checkTutorial(tutorial, [{ locale: 'cs', file: 'i18n/cs.yaml', catalog: {} }])).toEqual(
      [],
    );
    expect(checkTutorial(tutorial, catalog('Jdi {forward'))).toEqual([]);
  });
});
