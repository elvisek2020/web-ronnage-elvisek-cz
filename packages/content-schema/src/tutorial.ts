/**
 * M4.6 (docs/milestones/M4.6.md §6.2): the first-steps guide, `content/tutorial.yaml` →
 * `ContentBundle.tutorial` (content format 8). Client only: baked into the client build as
 * `__TUTORIAL__` (vite.config.ts), the server ignores it. Progress lives in the browser
 * (localStorage per character), never on the server.
 *
 * FINAL CONTRACT (designer).
 */
import { z } from 'zod';
import { I18nKey, Positive, PositiveInt } from './common';

/**
 * Key actions whose current binding may be shown in a step text (`keys` param map). Every id must
 * exist in the client key registry (`KEY_ACTION_IDS`, apps/client/src/input/keymap.ts; a client
 * test checks it).
 */
export const TUTORIAL_KEY_ACTIONS = [
  'move_forward',
  'move_back',
  'move_left',
  'move_right',
  'run_hold',
  'run_toggle',
  'tab_target',
  'attack',
  'map',
  'character',
  /** M4.8 (docs/milestones/M4.8.md §6.3): sit down / stand up (key registry action `sit`). */
  'sit',
  /** M4.16: slot 1 of the bar (the attack), talk / pick up / use. */
  'hotbar_1',
  'pickup',
] as const;
export type TutorialKeyAction = (typeof TUTORIAL_KEY_ACTIONS)[number];

/**
 * M4.8 (docs/milestones/M4.8.md §6.3): ICU params the client fills from the settings for every
 * step text and title, not from `keys`: `click_attack` = `controls.clickAttack` (`instant` |
 * `second_click`, used in an ICU `select`). A step may use them and need not; `keys` must not
 * reuse their names (content-build `checkTutorial`). M4.16: `always_run` = `controls.alwaysRun`
 * (`yes` | `no`): the character runs by itself, or walks until it is told to run.
 */
export const TUTORIAL_SETTING_PARAMS = ['click_attack', 'always_run'] as const;
export type TutorialSettingParam = (typeof TUTORIAL_SETTING_PARAMS)[number];

/** Panels a step can wait for (`open_panel`). */
export const TUTORIAL_PANELS = ['map', 'character'] as const;
export type TutorialPanel = (typeof TUTORIAL_PANELS)[number];

/**
 * What completes a step (evaluated by the client from what it already knows):
 * - `move`: the own character covered `distance_m` (sum of drawn movement; keys or clicks);
 * - `run`: covered `distance_m` while the server reports running (`run_state.run && !locked`);
 * - `talk`: a dialogue with a person opened (M4.16);
 * - `target`: a target was selected (click or Tab);
 * - `auto_attack`: the server confirmed an auto-attack (`auto_attack.target` not null);
 * - `open_panel`: the zone map or the character panel was opened.
 */
export const TutorialTriggerSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('move'), distance_m: Positive }),
  z.strictObject({ type: z.literal('run'), distance_m: Positive }),
  z.strictObject({ type: z.literal('talk') }),
  z.strictObject({ type: z.literal('target') }),
  z.strictObject({ type: z.literal('auto_attack') }),
  z.strictObject({ type: z.literal('open_panel'), panel: z.enum(TUTORIAL_PANELS) }),
]);
export type TutorialTrigger = z.output<typeof TutorialTriggerSchema>;

/** ICU parameter name of a key placeholder in a step text (`{forward}`). */
const ParamName = z.string().regex(/^[a-z][a-z0-9_]*$/, 'must be a snake_case ICU parameter name');

export const TutorialStepSchema = z.strictObject({
  /** snake_case, unique; the stored progress refers to it. */
  id: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case'),
  title_key: I18nKey,
  /**
   * ICU text; `{param}`s listed in `keys` are filled with the action's primary key label, the
   * `TUTORIAL_SETTING_PARAMS` with the player's settings (M4.8).
   */
  text_key: I18nKey,
  keys: z.record(ParamName, z.enum(TUTORIAL_KEY_ACTIONS)).optional(),
  trigger: TutorialTriggerSchema,
});
export type TutorialStep = z.output<typeof TutorialStepSchema>;

export const TutorialSchema = z
  .strictObject({
    /**
     * Bump to show the guide again to everybody: stored progress of another version is
     * discarded (`ronnage.tutorial.v1.<characterId>`).
     */
    version: PositiveInt,
    /** Characters up to this level get the guide automatically (once per character). */
    auto_start_max_level: PositiveInt,
    steps: z.array(TutorialStepSchema).min(1).max(20),
  })
  .superRefine((tutorial, ctx) => {
    const seen = new Set<string>();
    tutorial.steps.forEach((step, index) => {
      if (seen.has(step.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'id'],
          message: `duplicate step id "${step.id}"`,
        });
      }
      seen.add(step.id);
    });
  });
export type Tutorial = z.output<typeof TutorialSchema>;
