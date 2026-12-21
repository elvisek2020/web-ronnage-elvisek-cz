import { TUTORIAL_KEY_ACTIONS } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { defaultBindings, KEY_ACTION_IDS } from '../../input/keymap';
import { testTutorial } from './test-fixtures';
import { stepKeyParams, tutorialPanelContent } from './tutorial-panel';

const t = createTranslator('cs', {
  'ui.tutorial.title': 'První kroky',
  'ui.tutorial.progress': 'Krok {step} z {total}',
  'ui.tutorial.dismiss': 'Skrýt průvodce',
  'ui.tutorial.done_title': 'Hotovo',
  'ui.tutorial.done_text': 'Základy ovládání znáš.',
  'ui.tutorial.step.move.title': 'Pohyb',
  'ui.tutorial.step.move.text': 'Choď klávesami {forward} {left} {back} {right}.',
  'ui.tutorial.step.run.title': 'Běh',
  'ui.tutorial.step.run.text': 'Podrž {run}, trvalý běh {toggle}.',
  'ui.keybind.key.shift_left': 'Levý Shift',
  'ui.keybind.unbound': 'nepřiřazeno',
});
const tutorial = testTutorial();

describe('tutorial panel content', () => {
  it('every key action of the guide exists in the key registry', () => {
    const ids: readonly string[] = KEY_ACTION_IDS;
    for (const action of TUTORIAL_KEY_ACTIONS) expect(ids).toContain(action);
  });

  it('shows the step with the current key labels and the progress', () => {
    const content = tutorialPanelContent(
      tutorial,
      { kind: 'step', stepIndex: 0 },
      { version: 1, done: [], dismissed: false },
      t,
      defaultBindings(),
    );
    expect(content).toEqual({
      title: 'První kroky',
      heading: 'Pohyb',
      text: 'Choď klávesami W A S D.',
      progress: 'Krok 1 z 6',
      dismiss: 'Skrýt průvodce',
      done: false,
    });
  });

  it('key labels follow rebinding (and an empty binding)', () => {
    const bindings = defaultBindings();
    bindings.move_forward = ['KeyZ', 'KeyW'];
    bindings.run_toggle = [null, null];
    expect(
      tutorialPanelContent(tutorial, { kind: 'step', stepIndex: 0 }, null, t, bindings)?.text,
    ).toBe('Choď klávesami Z A S D.');
    expect(
      tutorialPanelContent(tutorial, { kind: 'step', stepIndex: 1 }, null, t, bindings)?.text,
    ).toBe(`Podrž Levý Shift, trvalý běh nepřiřazeno.`);
    expect(stepKeyParams({ x: 'no_such_action' }, bindings, t)).toEqual({});
    expect(stepKeyParams(undefined, bindings, t)).toEqual({});
  });

  it('done message and hidden view', () => {
    expect(tutorialPanelContent(tutorial, { kind: 'done' }, null, t, defaultBindings())).toEqual({
      title: 'První kroky',
      heading: 'Hotovo',
      text: 'Základy ovládání znáš.',
      progress: null,
      dismiss: null,
      done: true,
    });
    expect(tutorialPanelContent(tutorial, { kind: 'hidden' }, null, t, defaultBindings())).toBe(
      null,
    );
    expect(tutorialPanelContent(null, { kind: 'done' }, null, t, defaultBindings())).toBeNull();
    expect(
      tutorialPanelContent(tutorial, { kind: 'step', stepIndex: 99 }, null, t, defaultBindings()),
    ).toBeNull();
  });
});
