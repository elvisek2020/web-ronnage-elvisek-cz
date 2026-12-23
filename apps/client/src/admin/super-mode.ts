/**
 * M4.15 (docs/milestones/M4.15.md §6.2): the rules of the staff test mode („Super režim“) shared by
 * the tab of „Správa hry“, the HUD badge and `/gm super`. Pure. The client only asks
 * (`gm_command super_mode`); the state always comes from the server (`super_state`), so nothing here
 * predicts a switch.
 */
import type { GmCommandPayload, GmResultMessage, SuperStateMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';

/** The three switches in display order (also the icons of the badge). */
export const SUPER_SWITCHES = ['speed', 'health', 'oneHit'] as const;
export type SuperSwitch = (typeof SUPER_SWITCHES)[number];

type SuperFlags = Pick<SuperStateMessage, SuperSwitch>;
export type SuperModeCommand = Extract<GmCommandPayload, { cmd: 'super_mode' }>;

/** Name of a switch in i18n keys (`ui.admin.super.<name>`, `ui.super_badge.<name>`). */
export const SUPER_SWITCH_NAMES: Readonly<Record<SuperSwitch, string>> = {
  speed: 'speed',
  health: 'health',
  oneHit: 'one_hit',
};

/** The switches that are on, in display order. */
export function activeSuperSwitches(state: SuperFlags): SuperSwitch[] {
  return SUPER_SWITCHES.filter((id) => state[id]);
}

/**
 * The command for one switch or all of them. `on` null = toggle: a single switch flips; all of them
 * go off when every one is on, else on.
 */
export function superModeCommand(
  target: SuperSwitch | 'all',
  on: boolean | null,
  state: SuperFlags,
): SuperModeCommand {
  if (target === 'all') {
    const next = on ?? !SUPER_SWITCHES.every((id) => state[id]);
    return { cmd: 'super_mode', speed: next, health: next, oneHit: next };
  }
  return { cmd: 'super_mode', [target]: on ?? !state[target] };
}

/**
 * What the panel says after a switch: only what was changed („Jedna rána: zapnuto“). Null for a
 * refusal or another command: then the text of the result counts.
 */
export function superResultText(
  t: Translate,
  result: Pick<GmResultMessage, 'cmd' | 'ok'>,
  payload: GmCommandPayload | null,
): string | null {
  if (!result.ok || result.cmd !== 'super_mode' || payload?.cmd !== 'super_mode') return null;
  const asked = SUPER_SWITCHES.filter((id) => payload[id] !== undefined);
  const [first] = asked;
  if (first === undefined) return null;
  return t('ui.admin.super.changed', {
    what: asked.length === 1 ? SUPER_SWITCH_NAMES[first] : 'all',
    state: payload[first] ? 'on' : 'off',
  });
}
