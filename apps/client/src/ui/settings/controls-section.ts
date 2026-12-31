/**
 * M4.5 settings sections (docs/milestones/M4.5.md §7.7): "Ovládání" (always run, the key table
 * generated from the registry with two slots per action, capture mode, reserved-key and conflict
 * messages with Prohodit/Zrušit, default keys, read-only fixed controls) and "Rozhraní" (UI scale,
 * compass, minimap, minimap rotation). M4.8: "Útok levým tlačítkem" (radio group,
 * `controls.clickAttack`); the attack-click fixed row text follows it. M4.10: „Automaticky sbírat
 * kořist“ (`controls.autoLoot`) with the radius from the baked item catalog. M4.11: both are tabs
 * of the settings panel (ADR 0043); the separate "Ovládání" panel is gone, "Rozhraní" starts with
 * the status box toggle (with a hint) and a tab change cancels a running key capture
 * (`cancelCapture`). The rules live in `settings-model.ts` (pure, tested); this file is the thin
 * DOM glue.
 *
 * Capture: clicking a slot starts it; a window `keydown` listener in the capture phase takes the
 * next key and consumes it (Esc cancels: `beginKeyCapture` keeps the global Esc handler away,
 * Backspace clears the slot). Keys with Ctrl/Alt/Meta held go to the browser untouched.
 */
import type { Translate } from '../../i18n/translator';
import { bakedItemCatalog } from '../../inventory/item-catalog';
import { beginKeyCapture } from '../../input/key-capture';
import { isPhoneMode } from '../../input/phone-mode';
import { isTouchMode } from '../../input/touch-mode';
import {
  KEY_SETS,
  keyActionDef,
  keyText,
  primaryKeyText,
  type KeyBindings,
  type KeySetId,
} from '../../input/keymap';
import type { ClientSettings } from '../../settings/settings-schema';
import type { SettingsStore } from '../../settings/settings-store';
import { secondPageNeeded } from '../../skills/bar-pages';
import { fingerGestures, isFixedKey } from '../controls-model';
import { button, el } from '../dom';
import './finger-guide.css';
import { settingsCard, settingsColumns } from './settings-layout';
import { createRadioRow, createSwitchRow } from './switch-row';
import {
  CLICK_ATTACK_OPTIONS,
  IDLE,
  interfaceToggles,
  SLOT_LABEL_KEYS,
  UI_SCALE_RANGE,
  activeKeySet,
  captureKey,
  hasOwnKeys,
  keybindModel,
  parseRangeValue,
  resolveConflict,
  startCapture,
  withAlwaysRun,
  withAutoLoot,
  withBindings,
  withClickAttack,
  withNextAttacker,
  withInterfaceToggle,
  withKeySet,
  withUiScale,
  type CaptureResult,
  type CaptureState,
  type InterfaceToggle,
  type SlotRef,
} from './settings-model';

/** Modifier keys: their own keydown carries the modifier flag, the capture still sees them. */
const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'AltGraph',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
]);

export interface SettingsSection {
  readonly element: HTMLElement;
  render(settings: ClientSettings): void;
  destroy(): void;
}

/** M4.11: the "Ovládání" section can drop a running key capture (the tab was switched away). */
export interface ControlsSettingsSection extends SettingsSection {
  /** Ends a running capture or conflict without changing a binding and without moving focus. */
  cancelCapture(): void;
  /** M4.11 round 3: puts `guide` between the options and the key table (replaces any earlier). */
  placeGuide(guide: HTMLElement): void;
}

const slotId = (ref: SlotRef) => `${ref.action}:${ref.slot}`;

/** M6.7 „Prsty“: what the fingers do, read-only (docs/modules/client-touch.md). */
function fingerGuide(t: Translate): HTMLElement {
  const guide = settingsCard(t('ui.touch.keys_title'), [
    el(
      'dl',
      { className: 'finger-guide' },
      ...fingerGestures(secondPageNeeded()).flatMap((id) => [
        el('dt', { text: t(`ui.touch.keys_${id}`) }),
        el('dd', { text: t(`ui.touch.keys_${id}_text`) }),
      ]),
    ),
  ]);
  guide.setAttribute('data-testid', 'finger-guide');
  return guide;
}

/** "Ovládání": always run + key bindings. */
export function createControlsSection(
  t: Translate,
  store: SettingsStore,
  idPrefix: string,
): ControlsSettingsSection {
  const update = (change: (current: ClientSettings) => ClientSettings) =>
    store.set(change(store.get()));

  const alwaysRun = createSwitchRow(t('ui.interface.always_run'));
  alwaysRun.input.addEventListener('change', () =>
    update((s) => withAlwaysRun(s, alwaysRun.input.checked)),
  );

  // M4.10: automatic loot pickup (server side; the client sends `set_auto_loot` after `self`).
  const autoLoot = createSwitchRow(t('ui.auto_loot.setting'));
  autoLoot.input.setAttribute('data-testid', 'setting-auto-loot');
  autoLoot.input.addEventListener('change', () =>
    update((s) => withAutoLoot(s, autoLoot.input.checked)),
  );
  const autoLootRadius = bakedItemCatalog()?.loot.autoPickupRadiusM ?? null;
  const autoLootHint = el('p', {
    className: 'settings__hint settings__hint--toggle',
    text: autoLootRadius === null ? '' : t('ui.auto_loot.setting_hint', { radius: autoLootRadius }),
  });
  autoLootHint.hidden = autoLootRadius === null;

  // The next attacker after a kill (`features/combat/next-target.ts`).
  const nextAttacker = createSwitchRow(t('ui.next_attacker.setting'));
  nextAttacker.input.setAttribute('data-testid', 'setting-next-attacker');
  nextAttacker.input.addEventListener('change', () =>
    update((s) => withNextAttacker(s, nextAttacker.input.checked)),
  );

  // M4.8: left click on a creature attacks at once or on the second click.
  const clickAttackName = `${idPrefix}-click-attack`;
  const clickAttackInputs = CLICK_ATTACK_OPTIONS.map(({ mode, labelKey }) => {
    const { input, element } = createRadioRow(t(labelKey), clickAttackName, mode);
    input.addEventListener('change', () => {
      if (input.checked) update((s) => withClickAttack(s, mode));
    });
    return { mode, input, element };
  });
  const clickAttack = el(
    'fieldset',
    { className: 'settings__choices settings__choices--stack' },
    el('legend', { className: 'settings__legend', text: t('ui.mouse.click_attack') }),
    ...clickAttackInputs.map((option) => option.element),
    el('p', { className: 'settings__hint', text: t('ui.mouse.click_attack_hint') }),
  );
  /** Fixed rows whose keys text depends on the click-attack mode (`attack_click`). */
  const fixedKeys = new Map<string, HTMLElement>();

  let state: CaptureState = IDLE;
  let endCapture: (() => void) | null = null;
  const slots = new Map<string, { ref: SlotRef; button: HTMLButtonElement; label: string }>();
  /** Row element per action: the capture message and the conflict box appear right below it. */
  const rows = new Map<string, HTMLElement>();

  const message = el('p', {
    className: 'keybind__message',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  message.hidden = true;
  const conflictText = el('p', { className: 'keybind__conflict-text' });
  const conflict = el(
    'div',
    { className: 'keybind__conflict', attrs: { role: 'alert' } },
    conflictText,
    el(
      'div',
      { className: 'keybind__conflict-actions' },
      button(
        t('ui.keybind.conflict_swap'),
        () => apply(resolveConflict(state, 'swap', bindings())),
        'button button--small button--primary',
      ),
      button(
        t('ui.keybind.conflict_cancel'),
        () => apply(resolveConflict(state, 'cancel', bindings())),
        'button button--small',
      ),
    ),
  );
  conflict.hidden = true;

  const bindings = (): KeyBindings => store.get().controls.bindings;

  // --- M4.16: the two whole sets of keys ---
  /** The set that waits for „Přepsat“, null = nothing is asked. */
  let asked: KeySetId | null = null;
  /** The set just taken: the line under the buttons says so. */
  let taken: KeySetId | null = null;
  const takeSet = (id: KeySetId) => {
    asked = null;
    taken = id;
    update((s) => withKeySet(s, id));
    renderSets();
    setButtons[id].focus();
  };
  const chooseSet = (id: KeySetId) => {
    setState(IDLE);
    if (!hasOwnKeys(bindings())) {
      takeSet(id);
      return;
    }
    asked = id;
    taken = null;
    renderSets();
    keepKeys.focus();
  };
  const setButton = (id: KeySetId, label: string) => {
    const element = button(t(label), () => chooseSet(id), 'button button--small button--ghost');
    element.setAttribute('data-testid', `keys-${id}`);
    return element;
  };
  const setButtons: Record<KeySetId, HTMLButtonElement> = {
    default: setButton('default', 'ui.keybind.reset'),
    classic: setButton('classic', 'ui.keys.classic'),
  };
  const activeSet = el('p', {
    className: 'settings__hint keybind__active-set',
    attrs: { role: 'status' },
  });
  const keepKeys = button(
    t('ui.keybind.conflict_cancel'),
    () => {
      const id = asked;
      asked = null;
      renderSets();
      if (id) setButtons[id].focus();
    },
    'button button--small',
  );
  const askSet = el(
    'div',
    { className: 'keybind__conflict', attrs: { role: 'alert' } },
    el('p', { className: 'keybind__conflict-text', text: t('ui.keys.overwrite_question') }),
    el(
      'div',
      { className: 'keybind__conflict-actions' },
      button(
        t('ui.keys.overwrite'),
        () => {
          if (asked) takeSet(asked);
        },
        'button button--small button--primary',
      ),
      keepKeys,
    ),
  );
  const renderSets = () => {
    const active = activeKeySet(bindings());
    if (active !== taken) taken = null;
    for (const id of KEY_SETS) {
      setButtons[id].setAttribute('aria-pressed', String(active === id));
      setButtons[id].classList.toggle('keybind__set--active', active === id);
    }
    const text = t('ui.keys.active_set', { set: active, taken: taken ? 'yes' : 'no' });
    if (activeSet.textContent !== text) activeSet.textContent = text;
    askSet.hidden = asked === null;
  };

  const consume = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (state.kind === 'idle') return;
    const modified = event.ctrlKey || event.altKey || event.metaKey;
    if (modified && !MODIFIER_CODES.has(event.code)) return; // browser shortcuts stay intact
    if (state.kind === 'conflict') {
      // Only Esc answers a conflict from the keyboard; Tab/Enter/Space reach the buttons.
      if (event.code === 'Escape') {
        consume(event);
        apply(captureKey(state, 'Escape', bindings()));
      }
      return;
    }
    consume(event);
    if (event.repeat) return;
    apply(captureKey(state, event.code, bindings()));
  };

  const setState = (next: CaptureState) => {
    const focusBack = state.kind !== 'idle' && next.kind === 'idle' ? slotId(state.target) : null;
    state = next;
    if (state.kind !== 'idle' && !endCapture) {
      endCapture = beginKeyCapture();
      window.addEventListener('keydown', onKeyDown, { capture: true });
    } else if (state.kind === 'idle' && endCapture) {
      endCapture();
      endCapture = null;
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    }
    renderCapture();
    if (focusBack) slots.get(focusBack)?.button.focus();
  };

  /** Back to idle without focusing the slot (tab switch, panel closed). */
  const stopCapture = () => {
    if (state.kind === 'idle') return;
    state = IDLE;
    endCapture?.();
    endCapture = null;
    window.removeEventListener('keydown', onKeyDown, { capture: true });
  };

  const apply = (result: CaptureResult) => {
    if (result.bindings) update((s) => withBindings(s, result.bindings ?? s.controls.bindings));
    setState(result.state);
  };

  const sections = keybindModel(bindings(), store.get().controls.clickAttack).map((section) => {
    const list = el('div', { className: 'keybind__list', attrs: { role: 'group' } });
    for (const row of section.fixed) {
      const cap = isFixedKey(row.id);
      const keys = el(cap ? 'kbd' : 'span', {
        className: cap ? 'kbd' : 'keybind__fixed-keys',
        text: t(row.keysKey),
      });
      fixedKeys.set(row.id, keys);
      list.append(
        el(
          'div',
          { className: 'keybind__row keybind__row--fixed' },
          el('span', { className: 'keybind__action', text: t(row.labelKey) }),
          cap ? el('span', { className: 'keybind__fixed-keys' }, keys) : keys,
          el('span', { className: 'keybind__fixed', text: t('ui.keybind.fixed') }),
        ),
      );
    }
    for (const row of section.actions) {
      const label = t(row.labelKey);
      const cells = ([0, 1] as const).map((slot) => {
        const ref: SlotRef = { action: row.action, slot };
        const slotButton = el('button', {
          className: 'button button--small keybind__slot',
          attrs: { type: 'button' },
        });
        slotButton.addEventListener('click', () => {
          if (state.kind === 'capturing' && slotId(state.target) === slotId(ref)) setState(IDLE);
          else setState(startCapture(ref));
        });
        slots.set(slotId(ref), {
          ref,
          button: slotButton,
          label: t('ui.keybind.slot_label', { action: label, slot: t(SLOT_LABEL_KEYS[slot]) }),
        });
        return slotButton;
      });
      const rowElement = el(
        'div',
        { className: 'keybind__row' },
        el('span', { className: 'keybind__action', text: label }),
        ...cells,
      );
      rows.set(row.action, rowElement);
      list.append(rowElement);
    }
    return el(
      'div',
      { className: 'keybind__section' },
      el('h4', { className: 'keybind__heading', text: t(section.titleKey) }),
      list,
    );
  });

  const renderCapture = () => {
    const current = bindings();
    for (const { ref, button: slotButton, label } of slots.values()) {
      const capturing = state.kind !== 'idle' && slotId(state.target) === slotId(ref);
      const code = current[ref.action][ref.slot];
      const text =
        capturing && state.kind === 'capturing'
          ? t('ui.keybind.press_key')
          : code === null
            ? t('ui.keybind.unbound')
            : keyText(code, t);
      slotButton.textContent = text;
      slotButton.setAttribute('aria-label', `${label}, ${text}`);
      slotButton.setAttribute('aria-pressed', capturing ? 'true' : 'false');
      slotButton.classList.toggle('keybind__slot--capturing', capturing);
      slotButton.classList.toggle('keybind__slot--empty', code === null);
    }
    if (state.kind === 'capturing' && state.refused !== null) {
      message.hidden = false;
      message.textContent = t('ui.keybind.reserved', { key: keyText(state.refused, t) });
    } else {
      message.hidden = true;
      message.textContent = '';
    }
    conflict.hidden = state.kind !== 'conflict';
    // Show the message and the conflict next to the slot being edited (the table is long).
    const row = state.kind === 'idle' ? undefined : rows.get(state.target.action);
    if (row && row.nextElementSibling !== message) row.after(message, conflict);
    conflictText.textContent =
      state.kind === 'conflict'
        ? t('ui.keybind.conflict', {
            key: keyText(state.code, t),
            action: t(keyActionDef(state.other.action).labelKey),
          })
        : '';
  };

  // Names the key bound to `run_hold` (rebindable), refreshed on every render.
  const alwaysRunHint = el('p', { className: 'settings__hint settings__hint--toggle' });
  const renderAlwaysRunHint = () => {
    // M4.16: without a key to hold (the default) the hint names the switch.
    const held = bindings().run_hold.some((code) => code !== null);
    alwaysRunHint.textContent = held
      ? t('ui.interface.always_run_hint', { key: primaryKeyText(bindings(), 'run_hold', t) })
      : t('ui.keys.always_run_toggle', { key: primaryKeyText(bindings(), 'run_toggle', t) });
  };
  renderAlwaysRunHint();

  // M4.11 round 3: where the settings panel puts the first-steps guide (`placeGuide`).
  const guideSlot = el('div', { className: 'settings__guide-slot' });
  const element = el(
    'fieldset',
    { className: 'settings__section keybind', attrs: { id: `${idPrefix}-controls` } },
    el('legend', { className: 'settings__legend', text: t('ui.interface.section_controls') }),
    // M4.15: options and guide | key table (one column below 1000 px panel width).
    settingsColumns(
      [
        ...(isTouchMode() ? [fingerGuide(t)] : []),
        settingsCard(t('ui.settings_panel.options'), [
          alwaysRun.element,
          alwaysRunHint,
          autoLoot.element,
          autoLootHint,
          nextAttacker.element,
          el('p', {
            className: 'settings__hint settings__hint--toggle',
            text: t('ui.next_attacker.setting_hint'),
          }),
        ]),
        settingsCard(t('ui.mouse.click_attack'), [clickAttack]),
        guideSlot,
      ],
      [
        settingsCard(t('ui.keybind.title'), [
          el('p', { className: 'settings__hint', text: t('ui.keybind.hint') }),
          // M4.16: above the long table, so the way back to the old keys is in view.
          el(
            'div',
            { className: 'keybind__actions' },
            setButtons.default,
            setButtons.classic,
            activeSet,
          ),
          askSet,
          el('p', { className: 'settings__hint', text: t('ui.keys.sets_hint') }),
          message,
          conflict,
          ...sections,
        ]),
      ],
      'wide-side',
    ),
  );

  return {
    element,
    render(settings) {
      alwaysRun.input.checked = settings.controls.alwaysRun;
      autoLoot.input.checked = settings.controls.autoLoot;
      nextAttacker.input.checked = settings.controls.nextAttacker;
      for (const option of clickAttackInputs) {
        option.input.checked = option.mode === settings.controls.clickAttack;
      }
      for (const section of keybindModel(
        settings.controls.bindings,
        settings.controls.clickAttack,
      )) {
        for (const row of section.fixed) {
          const keys = fixedKeys.get(row.id);
          if (keys) keys.textContent = t(row.keysKey);
        }
      }
      renderAlwaysRunHint();
      renderCapture();
      renderSets();
    },
    placeGuide(guide) {
      guideSlot.replaceChildren(guide);
    },
    cancelCapture() {
      asked = null;
      taken = null;
      renderSets();
      if (state.kind === 'idle') return;
      stopCapture();
      renderCapture();
    },
    destroy() {
      stopCapture();
    },
  };
}

/** "Rozhraní": UI scale and the orientation HUD toggles. */
export function createInterfaceSection(
  t: Translate,
  store: SettingsStore,
  idPrefix: string,
  onRelease: () => void,
  /** M4.15: the read-only keys of the windows (`createKeyOverview`). */
  keys: HTMLElement,
): SettingsSection {
  const update = (change: (current: ClientSettings) => ClientSettings) =>
    store.set(change(store.get()));

  const scale = el('input', {
    className: 'settings__range',
    attrs: {
      id: `${idPrefix}-ui-scale`,
      type: 'range',
      min: UI_SCALE_RANGE.min,
      max: UI_SCALE_RANGE.max,
      step: UI_SCALE_RANGE.step,
    },
  });
  // Applied on release: the panel itself is scaled, so live dragging would move the slider away.
  scale.addEventListener('change', () => {
    update((s) => withUiScale(s, parseRangeValue(scale.value)));
    onRelease();
  });
  const scaleValue = el('span', { className: 'settings__value', attrs: { 'aria-hidden': 'true' } });
  scale.addEventListener('input', () => {
    const value = parseRangeValue(scale.value);
    if (Number.isFinite(value))
      scaleValue.textContent = t('ui.interface.ui_scale_value', { value });
  });

  const toggles = new Map<InterfaceToggle, HTMLInputElement>();
  const toggleElements = interfaceToggles().flatMap(({ toggle: id, labelKey, hintKey }) => {
    const view = createSwitchRow(t(labelKey));
    view.input.setAttribute('data-testid', `setting-${id}`);
    view.input.addEventListener('change', () =>
      update((s) => withInterfaceToggle(s, id, view.input.checked)),
    );
    toggles.set(id, view.input);
    if (!hintKey) return [view.element];
    // M4.11: a hint under the toggle (the status box: what it shows), read with the checkbox.
    const hintId = `${idPrefix}-${id}-hint`;
    view.input.setAttribute('aria-describedby', hintId);
    const hint = el('p', {
      className: 'settings__hint settings__hint--toggle',
      text: t(hintKey),
      attrs: { id: hintId },
    });
    return [view.element, hint];
  });

  const scaleCard = settingsCard(t('ui.interface.ui_scale'), [
    el(
      'div',
      { className: 'settings__row settings__row--camera' },
      el('label', {
        className: 'settings__label',
        text: t('ui.interface.ui_scale'),
        attrs: { for: scale.id },
      }),
      scale,
      scaleValue,
    ),
    el('p', { className: 'settings__hint', text: t('ui.settings_panel.ui_scale_hint') }),
  ]);
  const element = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.interface.section_interface') }),
    settingsColumns(
      [
        // On a phone it is always 1 (main.ts).
        ...(isPhoneMode() ? [] : [scaleCard]),
        settingsCard(t('ui.settings_panel.display'), [
          el('div', { className: 'settings__toggles' }, ...toggleElements),
        ]),
      ],
      [keys],
      'even',
    ),
  );

  return {
    element,
    render(settings) {
      const value = settings.interface.uiScale;
      const text = String(value);
      if (scale.value !== text) scale.value = text;
      const valueText = t('ui.interface.ui_scale_value', { value });
      scale.setAttribute('aria-valuetext', valueText);
      scaleValue.textContent = valueText;
      for (const [id, input] of toggles) input.checked = settings.interface[id];
    },
    destroy() {},
  };
}
