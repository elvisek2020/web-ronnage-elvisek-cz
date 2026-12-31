/**
 * Pure helpers behind the settings panel (M4.4 §4.5): immutable updates of `ClientSettings` and
 * the view model the panel renders. No DOM, tested in node.
 * M4.5 (docs/milestones/M4.5.md §7.7): "Ovládání" (always run, key rebinding with the capture
 * state machine idle → capturing → conflict → idle) and "Rozhraní" (UI scale, compass, minimap,
 * ping).
 * M4.8 (docs/milestones/M4.8.md §7.3): "Útok levým tlačítkem" (`controls.clickAttack`) in
 * "Ovládání"; the attack-click fixed row text follows it.
 * M4.11 (docs/milestones/M4.11.md §5.2, §6): the panel is split into tabs (`settings-tabs.ts`);
 * "Rozhraní" starts with the status box toggle (`interface.showStatus`).
 */
import {
  AUDIO_CHANNELS,
  CAMERA_SENSITIVITY_MAX,
  CAMERA_SENSITIVITY_MIN,
  CAMERA_SENSITIVITY_STEP,
  CLICK_ATTACK_MODES,
  QUALITY_PRESETS,
  VOLUME_MAX,
  VOLUME_MIN,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
  type AudioChannel,
  type ClickAttackMode,
  type ClientSettings,
  type QualityPreset,
} from '../../settings/settings-schema';
import {
  normalizeSensitivity,
  normalizeUiScale,
  normalizeVolume,
} from '../../settings/settings-store';
import {
  BINDING_SLOTS,
  CONTROL_SECTION_IDS,
  FIXED_CONTROLS,
  KEY_ACTION_IDS,
  shownKeyActions,
  KEY_SETS,
  keySet,
  m416Bindings,
  isBindableCode,
  type ControlSectionId,
  type KeyActionId,
  type KeyBindings,
  type KeySetId,
  type KeySlots,
} from '../../input/keymap';
import { isPhoneMode } from '../../input/phone-mode';
import { needsReload } from '../../settings/quality';
import { fixedControlKeysKey, isFixedKey } from '../controls-model';
import type { MessageParams } from '../../i18n/translator';
import { bakedPartyRules } from '../../party/party-rules';

export function withVolume(
  settings: ClientSettings,
  channel: AudioChannel,
  volume: number,
): ClientSettings {
  const value = Number.isFinite(volume) ? normalizeVolume(volume) : settings.audio[channel].volume;
  return {
    ...settings,
    audio: { ...settings.audio, [channel]: { ...settings.audio[channel], volume: value } },
  };
}

export function withMuted(
  settings: ClientSettings,
  channel: AudioChannel,
  muted: boolean,
): ClientSettings {
  return {
    ...settings,
    audio: { ...settings.audio, [channel]: { ...settings.audio[channel], muted } },
  };
}

export function withQuality(settings: ClientSettings, quality: QualityPreset): ClientSettings {
  return { ...settings, graphics: { ...settings.graphics, quality } };
}

/** „Šetřit baterii“ (Grafika). */
export function withSaveBattery(settings: ClientSettings, saveBattery: boolean): ClientSettings {
  return { ...settings, graphics: { ...settings.graphics, saveBattery } };
}

/** M4.16: „Monitor výkonu“ (Grafika → Zobrazení). */
export function withMonitor(settings: ClientSettings, monitor: boolean): ClientSettings {
  return { ...settings, interface: { ...settings.interface, monitor } };
}

export function withSensitivity(settings: ClientSettings, sensitivity: number): ClientSettings {
  const value = Number.isFinite(sensitivity)
    ? normalizeSensitivity(sensitivity)
    : settings.camera.sensitivity;
  return { ...settings, camera: { ...settings.camera, sensitivity: value } };
}

export function withInvert(settings: ClientSettings, invert: boolean): ClientSettings {
  return { ...settings, camera: { ...settings.camera, invert } };
}

/** M4.6: camera follow while moving with the keys (`camera.autoFollow`). */
export function withAutoFollow(settings: ClientSettings, autoFollow: boolean): ClientSettings {
  return { ...settings, camera: { ...settings.camera, autoFollow } };
}

/** `<input type=range>` value → number (NaN for an empty or broken value). */
export function parseRangeValue(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

/** Slider attributes (strings for `setAttribute`). */
export interface RangeSpec {
  min: string;
  max: string;
  step: string;
}

export const VOLUME_RANGE: RangeSpec = {
  min: String(VOLUME_MIN),
  max: String(VOLUME_MAX),
  step: '1',
};

export const SENSITIVITY_RANGE: RangeSpec = {
  min: String(CAMERA_SENSITIVITY_MIN),
  max: String(CAMERA_SENSITIVITY_MAX),
  step: String(CAMERA_SENSITIVITY_STEP),
};

export interface AudioRowModel {
  channel: AudioChannel;
  labelKey: string;
  volume: number;
  muted: boolean;
  /** The master channel is muted: the other rows are shown dimmed (still editable). */
  dimmed: boolean;
  valueKey: 'ui.settings.volume_value';
  valueParams: MessageParams;
}

export interface QualityOptionModel {
  preset: QualityPreset;
  labelKey: string;
  /** M4.15: what the preset draws. */
  textKey: string;
  checked: boolean;
}

export interface SettingsPanelModel {
  audio: AudioRowModel[];
  quality: QualityOptionModel[];
  /** The canvas antialiasing differs from page load (`needsReload`): show `reload_note`. */
  reloadNote: boolean;
  saveBattery: boolean;
  monitor: boolean;
  sensitivity: number;
  sensitivityValueKey: 'ui.settings.camera_sensitivity_value';
  sensitivityValueParams: MessageParams;
  invert: boolean;
  /** M4.6 */
  autoFollow: boolean;
}

/** Everything the panel shows for `current`; `loaded` = the settings at page load. */
export function settingsPanelModel(
  current: ClientSettings,
  loaded: ClientSettings,
): SettingsPanelModel {
  const masterMuted = current.audio.master.muted;
  return {
    audio: AUDIO_CHANNELS.map((channel) => {
      const { volume, muted } = current.audio[channel];
      return {
        channel,
        labelKey: `ui.settings.${channel}`,
        volume,
        muted,
        dimmed: masterMuted && channel !== 'master',
        valueKey: 'ui.settings.volume_value',
        valueParams: { value: volume },
      };
    }),
    quality: QUALITY_PRESETS.map((preset) => ({
      preset,
      labelKey: `ui.settings.quality_${preset}`,
      textKey: `ui.settings_panel.quality_${preset}_text`,
      checked: current.graphics.quality === preset,
    })),
    reloadNote: needsReload(loaded.graphics.quality, current.graphics.quality),
    saveBattery: current.graphics.saveBattery,
    monitor: current.interface.monitor,
    sensitivity: current.camera.sensitivity,
    sensitivityValueKey: 'ui.settings.camera_sensitivity_value',
    sensitivityValueParams: { value: current.camera.sensitivity },
    invert: current.camera.invert,
    autoFollow: current.camera.autoFollow,
  };
}

// --- M4.5: controls and interface ---------------------------------------------------------------

export function withAlwaysRun(settings: ClientSettings, alwaysRun: boolean): ClientSettings {
  return { ...settings, controls: { ...settings.controls, alwaysRun } };
}

/** M4.10: „Automaticky sbírat kořist“ (`controls.autoLoot`). */
export function withAutoLoot(settings: ClientSettings, autoLoot: boolean): ClientSettings {
  return { ...settings, controls: { ...settings.controls, autoLoot } };
}

/** „Po zabití přejít na dalšího útočníka“ (`controls.nextAttacker`). */
export function withNextAttacker(settings: ClientSettings, nextAttacker: boolean): ClientSettings {
  return { ...settings, controls: { ...settings.controls, nextAttacker } };
}

/** M4.8: what a left click on a creature does. */
export function withClickAttack(
  settings: ClientSettings,
  clickAttack: ClickAttackMode,
): ClientSettings {
  return { ...settings, controls: { ...settings.controls, clickAttack } };
}

/** M4.8: the click-attack options in display order with their labels. */
export const CLICK_ATTACK_OPTIONS: ReadonlyArray<{ mode: ClickAttackMode; labelKey: string }> =
  CLICK_ATTACK_MODES.map((mode) => ({ mode, labelKey: `ui.mouse.click_attack_${mode}` }));

export function withBindings(settings: ClientSettings, bindings: KeyBindings): ClientSettings {
  return { ...settings, controls: { ...settings.controls, bindings } };
}

/** One of the boolean `interface` toggles (M4.11: `showStatus`, the top-left status box). */
export type InterfaceToggle =
  | 'showStatus'
  | 'showCompass'
  | 'showMinimap'
  | 'minimapRotate'
  | 'hideHead'
  | 'passingWords'
  | 'companionWords';

export function withInterfaceToggle(
  settings: ClientSettings,
  toggle: InterfaceToggle,
  value: boolean,
): ClientSettings {
  return { ...settings, interface: { ...settings.interface, [toggle]: value } };
}

export function withUiScale(settings: ClientSettings, uiScale: number): ClientSettings {
  const value = Number.isFinite(uiScale) ? normalizeUiScale(uiScale) : settings.interface.uiScale;
  return { ...settings, interface: { ...settings.interface, uiScale: value } };
}

export const UI_SCALE_RANGE: RangeSpec = {
  min: String(UI_SCALE_MIN),
  max: String(UI_SCALE_MAX),
  step: String(UI_SCALE_STEP),
};

/** Interface checkboxes in display order with their labels and optional hints under them. */
export const INTERFACE_TOGGLES: ReadonlyArray<{
  toggle: InterfaceToggle;
  labelKey: string;
  hintKey?: string;
}> = [
  // M4.11 (docs/milestones/M4.11.md §5.2): first, with a hint naming what the box shows.
  {
    toggle: 'showStatus',
    labelKey: 'ui.status_box.setting',
    hintKey: 'ui.status_box.setting_hint',
  },
  { toggle: 'showCompass', labelKey: 'ui.interface.show_compass' },
  { toggle: 'showMinimap', labelKey: 'ui.interface.show_minimap' },
  { toggle: 'minimapRotate', labelKey: 'ui.interface.minimap_rotate' },
  // M6.5: also at the head place of the window „Postava“.
  { toggle: 'hideHead', labelKey: 'ui.armour.hide_head', hintKey: 'ui.armour.hide_head_hint' },
];

/** The status box and the compass are not on the screen of a phone (ui/touch/phone/parts.ts). */
const NOT_ON_A_PHONE: ReadonlySet<InterfaceToggle> = new Set(['showStatus', 'showCompass']);

export const interfaceToggles = (phone = isPhoneMode()): typeof INTERFACE_TOGGLES =>
  phone ? INTERFACE_TOGGLES.filter(({ toggle }) => !NOT_ON_A_PHONE.has(toggle)) : INTERFACE_TOGGLES;

/** A binding slot: action and slot index (0 = primary, 1 = secondary). */
export interface SlotRef {
  action: KeyActionId;
  slot: 0 | 1;
}

/** Rows of the key table: fixed (read-only) controls first, then the rebindable actions. */
export interface KeybindSectionModel {
  id: ControlSectionId;
  titleKey: string;
  fixed: Array<{ id: string; labelKey: string; keysKey: string }>;
  actions: Array<{ action: KeyActionId; labelKey: string; slots: KeySlots }>;
}

export function keybindModel(
  bindings: KeyBindings,
  clickAttack: ClickAttackMode = 'instant',
  partyAwake = bakedPartyRules() !== null,
): KeybindSectionModel[] {
  return CONTROL_SECTION_IDS.map((id) => ({
    id,
    titleKey: `ui.controls.section_${id}`,
    fixed: FIXED_CONTROLS.filter((control) => control.section === id).map((control) => ({
      id: control.id,
      labelKey: control.labelKey,
      keysKey: fixedControlKeysKey(control, clickAttack),
    })),
    actions: shownKeyActions(partyAwake)
      .filter((def) => def.section === id)
      .map((def) => ({
        action: def.id,
        labelKey: def.labelKey,
        slots: [bindings[def.id][0], bindings[def.id][1]],
      })),
  }));
}

/** M4.15: sections listed read-only in the tabs Kamera and Rozhraní. */
export type KeyOverviewSection = Extract<ControlSectionId, 'camera' | 'interface'>;

export interface KeyOverviewRow {
  labelKey: string;
  /** Fixed controls (mouse, Enter, Esc): the text of the keys; null for a rebindable action. */
  keysKey: string | null;
  /** A fixed control on one key of the keyboard: drawn as a key cap like the others. */
  cap: boolean;
  /** Bound codes of a rebindable action, primary first. */
  codes: string[];
}

/** Read-only rows of one key section for the current bindings. */
export function keyOverviewModel(
  settings: ClientSettings,
  section: KeyOverviewSection,
): KeyOverviewRow[] {
  const model = keybindModel(settings.controls.bindings, settings.controls.clickAttack).find(
    ({ id }) => id === section,
  );
  if (!model) return [];
  return [
    ...model.fixed.map((row) => ({
      labelKey: row.labelKey,
      keysKey: row.keysKey,
      cap: isFixedKey(row.id),
      codes: [],
    })),
    ...model.actions.map((row) => ({
      labelKey: row.labelKey,
      keysKey: null,
      cap: true,
      codes: row.slots.filter((code) => code !== null),
    })),
  ];
}

/** Slot index labels (`ui.keybind.primary` / `secondary`). */
export const SLOT_LABEL_KEYS = ['ui.keybind.primary', 'ui.keybind.secondary'] as const;

/**
 * Codes the capture refuses although the schema could store them: their own keydown carries a
 * modifier flag (Ctrl/Alt), which the world input ignores, so the binding would never fire.
 */
const CAPTURE_REFUSED: ReadonlySet<string> = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'AltGraph',
]);

/** Capture state of the rebinding UI. */
export type CaptureState =
  | { kind: 'idle' }
  /** Waiting for a key; `refused` = the last key could not be bound (message shown). */
  | { kind: 'capturing'; target: SlotRef; refused: string | null }
  /** The key is bound elsewhere: offer to swap (Prohodit) or cancel (Zrušit). */
  | { kind: 'conflict'; target: SlotRef; code: string; other: SlotRef };

export const IDLE: CaptureState = { kind: 'idle' };

export function startCapture(target: SlotRef): CaptureState {
  return { kind: 'capturing', target, refused: null };
}

export interface CaptureResult {
  state: CaptureState;
  /** New bindings when something changed, else null. */
  bindings: KeyBindings | null;
}

function setSlot(bindings: KeyBindings, ref: SlotRef, code: string | null): KeyBindings {
  const slots: KeySlots = [bindings[ref.action][0], bindings[ref.action][1]];
  slots[ref.slot] = code;
  return { ...bindings, [ref.action]: slots };
}

/** The first slot (registry order) other than `except` holding `code`. */
function slotWith(bindings: KeyBindings, code: string, except: SlotRef): SlotRef | null {
  // A key of an action nobody can see is free.
  for (const def of shownKeyActions(bakedPartyRules() !== null)) {
    for (let slot = 0; slot < BINDING_SLOTS; slot += 1) {
      const ref: SlotRef = { action: def.id, slot: slot as 0 | 1 };
      if (ref.action === except.action && ref.slot === except.slot) continue;
      if (bindings[def.id][slot] === code) return ref;
    }
  }
  return null;
}

/**
 * A key pressed while capturing: Esc cancels, Backspace clears the slot, a reserved or refused
 * code stays in capture with a message, a code bound elsewhere opens the conflict, else the code
 * is assigned. Other states ignore keys (Esc cancels a conflict).
 */
export function captureKey(
  state: CaptureState,
  code: string,
  bindings: KeyBindings,
): CaptureResult {
  if (state.kind === 'conflict') {
    return code === 'Escape' ? { state: IDLE, bindings: null } : { state, bindings: null };
  }
  if (state.kind !== 'capturing') return { state, bindings: null };
  const { target } = state;
  if (code === 'Escape') return { state: IDLE, bindings: null };
  if (code === 'Backspace') {
    const current = bindings[target.action][target.slot];
    return { state: IDLE, bindings: current === null ? null : setSlot(bindings, target, null) };
  }
  if (!isBindableCode(code) || CAPTURE_REFUSED.has(code)) {
    return { state: { kind: 'capturing', target, refused: code }, bindings: null };
  }
  if (bindings[target.action][target.slot] === code) return { state: IDLE, bindings: null };
  const other = slotWith(bindings, code, target);
  if (other) return { state: { kind: 'conflict', target, code, other }, bindings: null };
  return { state: IDLE, bindings: setSlot(bindings, target, code) };
}

/**
 * Answer to a conflict: `swap` puts the new code into the target slot and the target's previous
 * code (possibly none) into the other slot; `cancel` changes nothing.
 */
export function resolveConflict(
  state: CaptureState,
  choice: 'swap' | 'cancel',
  bindings: KeyBindings,
): CaptureResult {
  if (state.kind !== 'conflict') return { state, bindings: null };
  if (choice === 'cancel') return { state: IDLE, bindings: null };
  const previous = bindings[state.target.action][state.target.slot];
  const swapped = setSlot(setSlot(bindings, state.other, previous), state.target, state.code);
  return { state: IDLE, bindings: swapped };
}

const sameKeys = (a: Readonly<KeySlots>, b: Readonly<KeySlots>) => a[0] === b[0] && a[1] === b[1];

/** M4.16: the set the keys are exactly those of (whatever the way of running), else `own`. */
export function activeKeySet(bindings: KeyBindings): KeySetId | 'own' {
  const is = (id: KeySetId) => {
    const set = keySet(id).bindings;
    return KEY_ACTION_IDS.every((action) => sameKeys(bindings[action], set[action]));
  };
  return KEY_SETS.find(is) ?? 'own';
}

/** M4.16: some keys are in no set, the player chose them: taking a set would lose them. */
export function hasOwnKeys(bindings: KeyBindings): boolean {
  // The defaults of the release before count as untouched, too.
  const sets = [...KEY_SETS.map((id) => keySet(id).bindings), m416Bindings()];
  return KEY_ACTION_IDS.some((action) =>
    sets.every((set) => !sameKeys(bindings[action], set[action])),
  );
}

/**
 * M4.16: „Výchozí klávesy“ and „Původní klávesy“: all keys and the way of running of that set. Who picks a
 * set knows about the change, so the notice about it is not needed any more.
 */
export function withKeySet(settings: ClientSettings, id: KeySetId): ClientSettings {
  const { bindings, alwaysRun } = keySet(id);
  return {
    ...settings,
    controls: { ...settings.controls, bindings, alwaysRun, keysNotice: [] },
  };
}
