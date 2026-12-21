/**
 * Settings panel (M4.4 §4.5): sliders 0–100 + mute for master/music/sfx/ui/ambient, graphics
 * quality (low/medium/high) with the reload note for antialias, show FPS, camera sensitivity and
 * invert, "Obnovit výchozí". Every change goes straight to the store (applies at once); the panel
 * re-renders from `store.subscribe`, so two panels or the title toggles stay in sync.
 * The same component is used on the title screen and in the Esc menu; the host (W1) puts it into
 * an overlay that owns focus trapping, Esc and the dialog role.
 */
import type { Translate } from '../../i18n/translator';
import type { AudioChannel, ClientSettings, QualityPreset } from '../../settings/settings-schema';
import type { SettingsStore } from '../../settings/settings-store';
import { button, el, type Screen } from '../dom';
import {
  SENSITIVITY_RANGE,
  VOLUME_RANGE,
  parseRangeValue,
  settingsPanelModel,
  withInvert,
  withMuted,
  withQuality,
  withSensitivity,
  withShowFps,
  withVolume,
  type RangeSpec,
} from './settings-model';

export interface SettingsPanelOptions {
  t: Translate;
  store: SettingsStore;
  /** "Zavřít" button; the host closes its overlay. */
  close: () => void;
  /**
   * Optional UI sound when a slider is released (W1 passes `() => audio.ui('click')`), so the
   * player hears the new level. Buttons, checkboxes and radios are not reported here: the
   * HUD-wide delegated click sound (§3.8) already covers them.
   */
  onInteract?: () => void;
}

/** Unique ids per panel instance (label `for`, `aria-labelledby`, radio group name). */
let panelCounter = 0;

interface AudioRowView {
  row: HTMLElement;
  range: HTMLInputElement;
  value: HTMLElement;
  mute: HTMLInputElement;
}

function rangeInput(id: string, spec: RangeSpec): HTMLInputElement {
  return el('input', {
    className: 'settings__range',
    attrs: { id, type: 'range', min: spec.min, max: spec.max, step: spec.step },
  });
}

function checkbox(className: string, text: string, attrs: Record<string, string> = {}) {
  const input = el('input', { className: 'settings__checkbox', attrs: { type: 'checkbox' } });
  const label = el('span', { className: 'settings__toggle-text', text, attrs });
  return { input, element: el('label', { className }, input, label) };
}

function setRangeValue(input: HTMLInputElement, value: number): void {
  const text = String(value);
  if (input.value !== text) input.value = text;
}

/** A `Screen`-like component: `element` to mount, `destroy` unsubscribes from the store. */
export function createSettingsPanel(options: SettingsPanelOptions): Screen {
  const { t, store } = options;
  const id = `settings-${++panelCounter}`;
  const update = (change: (current: ClientSettings) => ClientSettings) =>
    store.set(change(store.get()));
  const released = () => options.onInteract?.();

  // --- audio ----------------------------------------------------------------------------------
  const audioRows = new Map<AudioChannel, AudioRowView>();
  const audioSection = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.settings.section_audio') }),
  );
  for (const row of settingsPanelModel(store.get(), store.loaded).audio) {
    const channel = row.channel;
    const labelId = `${id}-${channel}-label`;
    const muteTextId = `${id}-${channel}-mute`;
    const range = rangeInput(`${id}-${channel}`, VOLUME_RANGE);
    range.addEventListener('input', () =>
      update((s) => withVolume(s, channel, parseRangeValue(range.value))),
    );
    range.addEventListener('change', released);
    const value = el('span', { className: 'settings__value', attrs: { 'aria-hidden': 'true' } });
    const mute = checkbox('settings__toggle settings__toggle--mute', t('ui.settings.mute'), {
      id: muteTextId,
    });
    // "Hudba Ztlumit": the row label gives the checkbox its context for screen readers.
    mute.input.setAttribute('aria-labelledby', `${labelId} ${muteTextId}`);
    mute.input.addEventListener('change', () =>
      update((s) => withMuted(s, channel, mute.input.checked)),
    );
    const element = el(
      'div',
      { className: `settings__row settings__row--${channel}` },
      el('label', {
        className: 'settings__label',
        text: t(row.labelKey),
        attrs: { id: labelId, for: range.id },
      }),
      range,
      value,
      mute.element,
    );
    audioSection.append(element);
    audioRows.set(channel, { row: element, range, value, mute: mute.input });
  }
  audioSection.append(
    el('p', { className: 'settings__hint', text: t('ui.settings.audio_locked') }),
  );

  // --- graphics -------------------------------------------------------------------------------
  const radios = new Map<QualityPreset, HTMLInputElement>();
  const qualityOptions = el('div', { className: 'settings__options' });
  for (const option of settingsPanelModel(store.get(), store.loaded).quality) {
    const radio = el('input', {
      className: 'settings__radio',
      attrs: { type: 'radio', name: `${id}-quality`, value: option.preset },
    });
    radio.addEventListener('change', () => {
      if (radio.checked) update((s) => withQuality(s, option.preset));
    });
    radios.set(option.preset, radio);
    qualityOptions.append(
      el(
        'label',
        { className: 'settings__option' },
        radio,
        el('span', { className: 'settings__option-text', text: t(option.labelKey) }),
      ),
    );
  }
  const reloadNote = el('p', {
    className: 'settings__note',
    text: t('ui.settings.reload_note'),
    attrs: { role: 'status' },
  });
  const showFps = checkbox('settings__toggle', t('ui.settings.show_fps'));
  showFps.input.addEventListener('change', () =>
    update((s) => withShowFps(s, showFps.input.checked)),
  );
  const graphicsSection = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.settings.section_graphics') }),
    el(
      'fieldset',
      { className: 'settings__choices' },
      el('legend', { className: 'settings__label', text: t('ui.settings.quality') }),
      qualityOptions,
    ),
    el('p', { className: 'settings__hint', text: t('ui.settings.quality_hint') }),
    reloadNote,
    showFps.element,
  );

  // --- camera ---------------------------------------------------------------------------------
  const sensitivity = rangeInput(`${id}-sensitivity`, SENSITIVITY_RANGE);
  sensitivity.addEventListener('input', () =>
    update((s) => withSensitivity(s, parseRangeValue(sensitivity.value))),
  );
  sensitivity.addEventListener('change', released);
  const sensitivityValue = el('span', {
    className: 'settings__value',
    attrs: { 'aria-hidden': 'true' },
  });
  const invert = checkbox('settings__toggle', t('ui.settings.camera_invert'));
  invert.input.addEventListener('change', () => update((s) => withInvert(s, invert.input.checked)));
  const cameraSection = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.settings.section_camera') }),
    el(
      'div',
      { className: 'settings__row settings__row--camera' },
      el('label', {
        className: 'settings__label',
        text: t('ui.settings.camera_sensitivity'),
        attrs: { for: sensitivity.id },
      }),
      sensitivity,
      sensitivityValue,
    ),
    invert.element,
  );

  // --- layout ---------------------------------------------------------------------------------
  const titleId = `${id}-title`;
  const element = el(
    'section',
    { className: 'settings', attrs: { 'aria-labelledby': titleId } },
    el('h2', {
      className: 'settings__title',
      text: t('ui.settings.title'),
      attrs: { id: titleId },
    }),
    el('div', { className: 'settings__body' }, audioSection, graphicsSection, cameraSection),
    el(
      'div',
      { className: 'settings__footer' },
      el('p', { className: 'settings__stored', text: t('ui.settings.stored_note') }),
      el(
        'div',
        { className: 'settings__actions' },
        button(t('ui.settings.reset'), () => store.reset(), 'button button--ghost'),
        button(t('ui.settings.close'), options.close, 'button button--primary'),
      ),
    ),
  );

  const render = (settings: ClientSettings) => {
    const model = settingsPanelModel(settings, store.loaded);
    for (const row of model.audio) {
      const view = audioRows.get(row.channel);
      if (!view) continue;
      const valueText = t(row.valueKey, row.valueParams);
      setRangeValue(view.range, row.volume);
      view.range.setAttribute('aria-valuetext', valueText);
      view.value.textContent = valueText;
      view.mute.checked = row.muted;
      view.row.classList.toggle('settings__row--muted', row.muted);
      view.row.classList.toggle('settings__row--dimmed', row.dimmed);
    }
    for (const option of model.quality) {
      const radio = radios.get(option.preset);
      if (radio) radio.checked = option.checked;
    }
    reloadNote.hidden = !model.reloadNote;
    showFps.input.checked = model.showFps;
    const sensitivityText = t(model.sensitivityValueKey, model.sensitivityValueParams);
    setRangeValue(sensitivity, model.sensitivity);
    sensitivity.setAttribute('aria-valuetext', sensitivityText);
    sensitivityValue.textContent = sensitivityText;
    invert.input.checked = model.invert;
  };
  render(store.get());
  const unsubscribe = store.subscribe(render);

  return { element, destroy: unsubscribe };
}
