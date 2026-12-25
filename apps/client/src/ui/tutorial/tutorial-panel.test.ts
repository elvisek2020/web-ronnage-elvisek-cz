import { TUTORIAL_KEY_ACTIONS } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { defaultBindings, KEY_ACTION_IDS } from '../../input/keymap';
import { setSecondPageNeeded } from '../../skills/bar-pages';
import { testTutorial } from './test-fixtures';
import { stepKeyParams, stepSettingParams, tutorialPanelContent } from './tutorial-panel';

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
  'ui.tutorial.step.attack.title': 'Útok',
  'ui.tutorial.step.attack.text':
    '{click_attack, select, second_click {Vyber tvora a klikni znovu} other {Klikni na tvora}}, nebo {attack}.',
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
    bindings.run_hold = ['ShiftLeft', null];
    expect(
      tutorialPanelContent(tutorial, { kind: 'step', stepIndex: 0 }, null, t, bindings)?.text,
    ).toBe('Choď klávesami Z A S D.');
    expect(
      tutorialPanelContent(tutorial, { kind: 'step', stepIndex: 1 }, null, t, bindings)?.text,
    ).toBe(`Podrž Levý Shift, trvalý běh nepřiřazeno.`);
    expect(stepKeyParams({ x: 'no_such_action' }, bindings, t)).toEqual({});
    expect(stepKeyParams(undefined, bindings, t)).toEqual({});
  });

  it('M4.8: the attack step names the attack and the sit key (rebindable)', () => {
    const bindings = defaultBindings();
    expect(stepKeyParams({ attack: 'attack', sit: 'sit' }, bindings, t)).toEqual({
      attack: 'E',
      sit: 'V',
    });
    bindings.sit = ['KeyB', null];
    expect(stepKeyParams({ sit: 'sit' }, bindings, t)).toEqual({ sit: 'B' });
  });

  it('M4.8: the attack step text follows controls.clickAttack', () => {
    const view = { kind: 'step', stepIndex: 3 } as const;
    const bindings = defaultBindings();
    expect(tutorialPanelContent(tutorial, view, null, t, bindings)?.text).toBe(
      'Klikni na tvora, nebo E.',
    );
    expect(tutorialPanelContent(tutorial, view, null, t, bindings, 'instant')?.text).toBe(
      'Klikni na tvora, nebo E.',
    );
    expect(tutorialPanelContent(tutorial, view, null, t, bindings, 'second_click')?.text).toBe(
      'Vyber tvora a klikni znovu, nebo E.',
    );
    expect(stepSettingParams('second_click', true)).toEqual({
      click_attack: 'second_click',
      always_run: 'yes',
    });
  });

  it('M4.16: the run step says what the key really does', () => {
    const view = { kind: 'step', stepIndex: 1 } as const;
    const step = 'ui.tutorial.step.run.text';
    const said = createTranslator('cs', {
      'ui.tutorial.title': 'x',
      'ui.tutorial.progress': 'x',
      'ui.tutorial.dismiss': 'x',
      'ui.tutorial.step.run.title': 'Běh',
      [step]: '{always_run, select, no {Teď chodí, {toggle} = běh} other {Běží, {toggle} = chůze}}',
    });
    const text = (alwaysRun: boolean) =>
      tutorialPanelContent(tutorial, view, null, said, defaultBindings(), 'instant', alwaysRun)
        ?.text;
    expect(text(true)).toBe('Běží, R = chůze');
    expect(text(false)).toBe('Teď chodí, R = běh');
  });

  it('R2.1: the step at the buttons beside the bar tells of its second page, only to whom it is of use', () => {
    const steps = testTutorial().steps;
    const stepIndex = steps.findIndex(
      ({ trigger }) => trigger.type === 'open_panel' && trigger.panel === 'character',
    );
    const text = (index = stepIndex) =>
      tutorialPanelContent(
        testTutorial(),
        { kind: 'step', stepIndex: index },
        null,
        (key, params) => `${key}${key === 'ui.skillbar.guide' ? JSON.stringify(params) : ''}`,
        defaultBindings(),
      )?.text;
    const plain = steps[stepIndex]?.text_key;
    expect(text()).toBe(plain);
    setSecondPageNeeded(true);
    expect(text()).toBe(
      `${plain} ui.skillbar.guide{"how":"key","page_key":"ui.keybind.key.shift"}`,
    );
    expect(text(0)).toBe(steps[0]?.text_key);
    setSecondPageNeeded(false);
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
