/**
 * Settings panel (M4.4 §4.5): sliders 0–100 + mute for master/music/sfx/ui/ambient, graphics
 * quality (low/medium/high) with the reload note for antialias, „Monitor výkonu“ (M4.16), camera sensitivity and
 * invert, "Obnovit výchozí". M4.5: "Ovládání" (always run, key rebinding) and "Rozhraní" (UI scale,
 * compass, minimap, ping) from `controls-section.ts`. Every change goes straight to the store
 * (applies at once); the panel re-renders from `store.subscribe`, so two panels or the title
 * toggles stay in sync. The same component is used on the title screen and in the Esc menu; the
 * host puts it into an overlay that owns focus trapping, Esc and the dialog role.
 *
 * M4.11 (docs/milestones/M4.11.md §6, ADR 0043): the sections are tabs. A left vertical
 * `tablist` (Grafika · Zvuk · Rozhraní · Ovládání · Kamera; a horizontal strip when the panel is
 * narrower than 620 px) follows the WAI-ARIA tabs pattern: roving tabindex, automatic activation
 * with the arrow keys, Home/End, labelled tab panels with `tabindex=0`. Every panel is built once
 * and only `hidden` toggles, so rendering and the key capture stay as before; switching the tab
 * cancels a running key capture. The last tab is remembered for the page session
 * (`settings-tabs.ts`), `initialTab` overrides it. The footer (stored note, Obnovit výchozí,
 * Zavřít) is global. The former "Ovládání" panel lives in the Ovládání tab.
 * Round 2 of the polish: every tab panel starts with the tab's name as a visible heading, the
 * sliders of all tabs end on one line, "Obnovit vše na výchozí" names its scope, and the
 * first-steps guide is a small help group after the key table.
 * M4.15 (docs/milestones/M4.15.md §4): 1.7 × bigger; a tab is one or two columns of cards
 * (`settings-layout.ts`), the quality presets are cards with a description, Zvuk shows the state of
 * the sound with the shared sound button, Kamera and Rozhraní list their keys read-only.
 * M4.16 (docs/milestones/M4.16.md §8, §9): „Celá obrazovka“ and how to install the game in Grafika; the footer
 * says when the settings do not reach the account.
 */
import type { AccountSettings } from '../../account-settings/contracts';
import type { GameAudio } from '../../audio/types';
import { hasCompanion } from '../../companions/companion-guide';
import type { Translate } from '../../i18n/translator';
import type { AudioChannel, ClientSettings, QualityPreset } from '../../settings/settings-schema';
import type { SettingsStore } from '../../settings/settings-store';
import { button, el, type Screen } from '../dom';
import type { Fullscreen, InstallHint } from '../fullscreen';
import { icon, type IconName } from '../icons';
import { watchScrollEdges } from '../shell-panel';
import { createSoundButton } from '../sound-button';
import { createControlsSection, createInterfaceSection } from './controls-section';
import { createFullscreenRow } from './fullscreen-row';
import { createKeyOverview, settingsCard, settingsColumns } from './settings-layout';
import {
  SETTINGS_TABS,
  SETTINGS_TABS_LABEL_KEY,
  SETTINGS_TAB_LABEL_KEYS,
  openingSettingsTab,
  rememberSettingsTab,
  tabKeyTarget,
  type SettingsTabId,
} from './settings-tabs';
import { createSwitchRow } from './switch-row';
import '../styles/settings-tabs.css';
import { canRestartTutorial, restartTutorialFromSettings } from './tutorial-restart';
import {
  SENSITIVITY_RANGE,
  VOLUME_RANGE,
  parseRangeValue,
  settingsPanelModel,
  withAutoFollow,
  withInterfaceToggle,
  withInvert,
  withMonitor,
  withMuted,
  withQuality,
  withSaveBattery,
  withSensitivity,
  withVolume,
  type RangeSpec,
} from './settings-model';

export interface SettingsPanelOptions {
  t: Translate;
  store: SettingsStore;
  /** M4.15: state of the sound (Zvuk). */
  audio: GameAudio;
  /** "Zavřít" button; the host closes its overlay. */
  close: () => void;
  /**
   * Optional UI sound when a slider is released (W1 passes `() => audio.ui('click')`), so the
   * player hears the new level. Buttons, checkboxes and radios are not reported here: the
   * HUD-wide delegated click sound (§3.8) already covers them.
   */
  onInteract?: () => void;
  /** M4.16: „Celá obrazovka“ (Grafika); absent = no switch. */
  fullscreen?: Fullscreen;
  /** M4.16: the card „Hra ve vlastním okně“ for this browser; null = none. */
  installHint?: InstallHint | null;
  /** M4.16: whether the settings follow the account now (footer). */
  accountSettings?: Pick<AccountSettings, 'state' | 'onState'>;
  /** M4.11: the tab shown first (overrides the tab remembered for the page session). */
  initialTab?: SettingsTabId;
}

/** M4.11: decorative tab icons (the label carries the meaning). */
const TAB_ICONS: Readonly<Record<SettingsTabId, IconName | null>> = {
  graphics: 'sparkle',
  audio: 'speaker',
  interface: 'menu',
  controls: 'keyboard',
  camera: null,
};

/** The camera tab's icon (an eye: the point of view), drawn like `ui/icons.ts`. */
function eyeIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [name, value] of Object.entries({
    viewBox: '0 0 24 24',
    class: 'icon settings__tab-icon icon--eye',
    'aria-hidden': 'true',
    focusable: 'false',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  })) {
    svg.setAttribute(name, value);
  }
  for (const d of [
    'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z',
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  ]) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function tabIcon(tab: SettingsTabId): SVGSVGElement {
  const name = TAB_ICONS[tab];
  return name ? icon(name, 'icon settings__tab-icon') : eyeIcon();
}

/** Below this panel width the tab list is a horizontal strip (keep in sync with settings-tabs.css). */
const NARROW_PANEL_PX = 620;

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
  const mixer: HTMLElement[] = [];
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
    const mute = createSwitchRow(t('ui.settings.mute'), 'settings__toggle--mute', muteTextId);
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
    mixer.push(element);
    audioRows.set(channel, { row: element, range, value, mute: mute.input });
  }
  // M4.15: what the browser does with the sound right now, with the button of the world HUD.
  const soundText = el('p', { className: 'settings__sound-text', attrs: { role: 'status' } });
  const sound = createSoundButton({
    t,
    audio: options.audio,
    settings: store,
    variant: 'settings',
    onState: (_state, text) => {
      soundText.textContent = text;
    },
  });
  const passing = createSwitchRow(t('ui.settings.passing'));
  const passingHint = el('p', {
    className: 'settings__hint settings__hint--toggle',
    text: t('ui.settings.passing_hint'),
    attrs: { id: `${id}-passing-hint` },
  });
  passing.input.setAttribute('aria-describedby', passingHint.id);
  passing.input.addEventListener('change', () =>
    update((s) => withInterfaceToggle(s, 'passingWords', passing.input.checked)),
  );
  // D2: only once somebody has him; whoever has never met him would not know who that is.
  const companion = createSwitchRow(t('ui.settings.companion'));
  const companionHint = el('p', {
    className: 'settings__hint settings__hint--toggle',
    text: t('ui.settings.companion_hint'),
    attrs: { id: `${id}-companion-hint` },
  });
  companion.input.setAttribute('aria-describedby', companionHint.id);
  companion.input.addEventListener('change', () =>
    update((s) => withInterfaceToggle(s, 'companionWords', companion.input.checked)),
  );
  const companionRow = hasCompanion() ? [companion.element, companionHint] : [];
  const audioSection = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.settings.section_audio') }),
    el(
      'div',
      { className: 'settings__col' },
      settingsCard(t('ui.settings_panel.sound_state'), [
        el('div', { className: 'settings__sound' }, sound.element, soundText),
      ]),
      settingsCard(t('ui.settings_panel.mixer'), [
        ...mixer,
        passing.element,
        passingHint,
        ...companionRow,
      ]),
    ),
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
        el('span', { className: 'settings__option-hint', text: t(option.textKey) }),
      ),
    );
  }
  const reloadNote = el('p', {
    className: 'settings__note',
    text: t('ui.settings.reload_note'),
    attrs: { role: 'status' },
  });
  const savingHintId = `${id}-saving-hint`;
  const saving = createSwitchRow(t('ui.saving.setting'));
  saving.input.setAttribute('data-testid', 'setting-saving');
  saving.input.setAttribute('aria-describedby', savingHintId);
  saving.input.addEventListener('change', () =>
    update((s) => withSaveBattery(s, saving.input.checked)),
  );
  const monitorHintId = `${id}-monitor-hint`;
  const monitor = createSwitchRow(t('ui.monitor.setting'));
  monitor.input.setAttribute('data-testid', 'setting-monitor');
  monitor.input.setAttribute('aria-describedby', monitorHintId);
  monitor.input.addEventListener('change', () =>
    update((s) => withMonitor(s, monitor.input.checked)),
  );
  const fullscreenRow = options.fullscreen
    ? createFullscreenRow(t, options.fullscreen, `${id}-fullscreen`)
    : null;
  const graphicsSection = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.settings.section_graphics') }),
    el(
      'div',
      { className: 'settings__col' },
      settingsCard(t('ui.settings.quality'), [
        el(
          'fieldset',
          { className: 'settings__choices settings__choices--cards' },
          el('legend', { className: 'settings__legend', text: t('ui.settings.quality') }),
          qualityOptions,
        ),
        el('p', { className: 'settings__hint', text: t('ui.settings.quality_hint') }),
        reloadNote,
        saving.element,
        el('p', {
          className: 'settings__hint settings__hint--toggle',
          text: t('ui.saving.setting_hint'),
          attrs: { id: savingHintId },
        }),
      ]),
      settingsCard(t('ui.settings_panel.display'), [
        ...(fullscreenRow?.nodes ?? []),
        // How to give the game a window of its own, right where the player looks for more room.
        ...(options.installHint
          ? [
              el('p', {
                className: 'settings__hint settings__hint--toggle',
                text: t(`ui.fullscreen.install_${options.installHint}`),
                attrs: { 'data-testid': 'install-hint' },
              }),
            ]
          : []),
        monitor.element,
        el('p', {
          className: 'settings__hint settings__hint--toggle',
          text: t('ui.monitor.setting_hint'),
          attrs: { id: monitorHintId },
        }),
      ]),
    ),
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
  const invert = createSwitchRow(t('ui.settings.camera_invert'));
  invert.input.addEventListener('change', () => update((s) => withInvert(s, invert.input.checked)));
  // M4.6: the camera eases behind the character while it moves forward with the keys.
  const autoFollowHintId = `${id}-auto-follow-hint`;
  const autoFollow = createSwitchRow(t('ui.steer.auto_follow'));
  autoFollow.input.setAttribute('aria-describedby', autoFollowHintId);
  // The stick never turns the camera: a phone shows it only beside a keyboard (phone-windows.css).
  autoFollow.element.classList.add('settings__for-keys');
  autoFollow.input.addEventListener('change', () =>
    update((s) => withAutoFollow(s, autoFollow.input.checked)),
  );
  const cameraKeys = createKeyOverview(t, 'camera', () => select('controls', true));
  const cameraSection = el(
    'fieldset',
    { className: 'settings__section' },
    el('legend', { className: 'settings__legend', text: t('ui.settings.section_camera') }),
    settingsColumns(
      [
        settingsCard(t('ui.settings_panel.rotation'), [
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
          el('p', { className: 'settings__hint', text: t('ui.settings_panel.sensitivity_hint') }),
        ]),
        settingsCard(t('ui.settings_panel.options'), [
          invert.element,
          autoFollow.element,
          el('p', {
            className: 'settings__hint settings__hint--toggle settings__for-keys',
            text: t('ui.steer.auto_follow_hint'),
            attrs: { id: autoFollowHintId },
          }),
        ]),
      ],
      [cameraKeys.element],
      'even',
    ),
  );

  // --- M4.5: controls and interface ------------------------------------------------------------
  const controlsSection = createControlsSection(t, store, id);
  const interfaceKeys = createKeyOverview(t, 'interface', () => select('controls', true));
  const interfaceSection = createInterfaceSection(t, store, id, released, interfaceKeys.element);

  // --- M4.6: first-steps guide (inside "Ovládání", where the dismiss notice points) -------------
  const guideDone = el('p', {
    className: 'settings__note',
    text: t('ui.tutorial.restart_done'),
    attrs: { role: 'status' },
  });
  guideDone.hidden = true;
  const guideButton = button(
    t('ui.tutorial.restart'),
    () => {
      if (restartTutorialFromSettings()) guideDone.hidden = false;
    },
    'button button--small',
  );
  guideButton.disabled = !canRestartTutorial();
  const guide = el(
    'div',
    { className: 'settings__guide' },
    el('h3', { className: 'settings__label', text: t('ui.tutorial.section') }),
    guideButton,
    guideDone,
  );
  // M4.11 round 3: the help group sits between the options and the key table (`placeGuide`), so
  // the restart button is in view when the tab opens (after the long key table it was only
  // reachable by scrolling).
  controlsSection.placeGuide(guide);

  // --- M4.11: tabs ------------------------------------------------------------------------------
  const sections: Record<SettingsTabId, HTMLElement> = {
    graphics: graphicsSection,
    audio: audioSection,
    interface: interfaceSection.element,
    controls: controlsSection.element,
    camera: cameraSection,
  };
  let selected: SettingsTabId = openingSettingsTab(options.initialTab);
  const tabs = new Map<SettingsTabId, HTMLButtonElement>();
  const tabPanels = new Map<SettingsTabId, HTMLElement>();
  const tablist = el('div', {
    className: 'settings__tabs',
    attrs: {
      role: 'tablist',
      'aria-orientation': 'vertical',
      'aria-label': t(SETTINGS_TABS_LABEL_KEY),
    },
  });
  const panelsBox = el('div', { className: 'settings__panels' });
  for (const tab of SETTINGS_TABS) {
    const tabId = `${id}-tab-${tab}`;
    const panelId = `${id}-panel-${tab}`;
    const tabButton = el(
      'button',
      {
        className: 'settings__tab',
        attrs: {
          type: 'button',
          role: 'tab',
          id: tabId,
          'aria-controls': panelId,
          'data-testid': `settings-tab-${tab}`,
          'data-tab': tab,
        },
      },
      tabIcon(tab),
      el('span', { className: 'settings__tab-label', text: t(SETTINGS_TAB_LABEL_KEYS[tab]) }),
    );
    tabButton.addEventListener('click', () => select(tab, true));
    tabs.set(tab, tabButton);
    tablist.append(tabButton);
    // Round 2: the active tab's name as the visible heading of its panel. Hidden from assistive
    // technology: the panel is already named by its tab and the section by its legend.
    const heading = el('h3', {
      className: 'settings__tab-heading',
      text: t(SETTINGS_TAB_LABEL_KEYS[tab]),
      attrs: { 'aria-hidden': 'true' },
    });
    const panel = el(
      'div',
      {
        className: `settings__tabpanel settings__tabpanel--${tab}`,
        attrs: {
          role: 'tabpanel',
          id: panelId,
          'aria-labelledby': tabId,
          tabindex: '0',
          'data-testid': `settings-panel-${tab}`,
        },
      },
      heading,
      sections[tab],
    );
    tabPanels.set(tab, panel);
    panelsBox.append(panel);
  }
  // The overlay focuses `[data-autofocus]` first: the selected tab (keyboard users land on it).
  tabs.get(selected)?.setAttribute('data-autofocus', '');

  function select(tab: SettingsTabId, focus: boolean): void {
    if (tab !== selected) {
      controlsSection.cancelCapture();
      panelsBox.scrollTop = 0;
    }
    selected = tab;
    rememberSettingsTab(tab);
    for (const [key, tabButton] of tabs) {
      const active = key === tab;
      tabButton.setAttribute('aria-selected', String(active));
      tabButton.tabIndex = active ? 0 : -1;
      tabButton.classList.toggle('settings__tab--active', active);
    }
    for (const [key, panel] of tabPanels) panel.hidden = key !== tab;
    if (focus) tabs.get(tab)?.focus();
    // Round 3: in the narrow layout the strip scrolls sideways; keep the active tab in view.
    const active = tabs.get(tab);
    if (active && typeof active.scrollIntoView === 'function' && active.isConnected) {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  select(selected, false);

  tablist.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = tabKeyTarget(event.key, selected);
    if (!target) return;
    event.preventDefault();
    select(target, true);
  });
  // Roving tabindex: the overlay's focus trap may wrap onto an unselected tab (it lists every
  // button); focus then goes to the selected one, as the tabs pattern expects.
  tablist.addEventListener('focusin', (event) => {
    const tabButton = event.target instanceof HTMLElement ? event.target : null;
    const tab = tabButton?.dataset.tab;
    if (
      tab &&
      tab !== selected &&
      event.relatedTarget &&
      !tablist.contains(event.relatedTarget as Node)
    ) {
      tabs.get(selected)?.focus();
    }
  });

  // M4.16: where these settings live: in the account, or (signed out, unreachable) here for now.
  const storedNote = el('p', { className: 'settings__stored', attrs: { role: 'status' } });
  const renderStoredNote = () => {
    const state = options.accountSettings?.state ?? 'off';
    // While everything reaches the account there is nothing to say.
    storedNote.textContent =
      state === 'off'
        ? t('ui.settings.stored_note')
        : state === 'offline'
          ? t('ui.account_settings.offline')
          : '';
  };
  renderStoredNote();
  const offState = options.accountSettings?.onState(renderStoredNote);

  // --- layout ---------------------------------------------------------------------------------
  const titleId = `${id}-title`;
  const element = el(
    'section',
    { className: 'settings settings--tabbed', attrs: { 'aria-labelledby': titleId } },
    el('h2', {
      className: 'settings__title',
      text: t('ui.settings.title'),
      attrs: { id: titleId },
    }),
    el('div', { className: 'settings__layout' }, tablist, panelsBox),
    el(
      'div',
      { className: 'settings__footer' },
      storedNote,
      el(
        'div',
        { className: 'settings__actions' },
        // Round 2: the label says it resets every tab ("Obnovit vše na výchozí").
        button(t('ui.settings.reset'), () => store.reset(), 'button button--ghost'),
        button(t('ui.settings.close'), options.close, 'button button--primary'),
      ),
    ),
  );

  // Narrow panel: the CSS container query lays the tabs out as a strip; the orientation follows.
  let resize: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0) return;
      tablist.setAttribute('aria-orientation', width < NARROW_PANEL_PX ? 'horizontal' : 'vertical');
    });
    resize.observe(element);
  }

  // M4.15: a hidden panel has no size, so switching the tab is seen too.
  const stopEdges = watchScrollEdges(panelsBox, tabPanels.values());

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
    passing.input.checked = settings.interface.passingWords;
    companion.input.checked = settings.interface.companionWords;
    for (const option of model.quality) {
      const radio = radios.get(option.preset);
      if (radio) radio.checked = option.checked;
    }
    reloadNote.hidden = !model.reloadNote;
    saving.input.checked = model.saveBattery;
    monitor.input.checked = model.monitor;
    const sensitivityText = t(model.sensitivityValueKey, model.sensitivityValueParams);
    setRangeValue(sensitivity, model.sensitivity);
    sensitivity.setAttribute('aria-valuetext', sensitivityText);
    sensitivityValue.textContent = sensitivityText;
    invert.input.checked = model.invert;
    autoFollow.input.checked = model.autoFollow;
    controlsSection.render(settings);
    interfaceSection.render(settings);
    cameraKeys.render(settings);
    interfaceKeys.render(settings);
  };
  render(store.get());
  const unsubscribe = store.subscribe(render);

  return {
    element,
    destroy() {
      unsubscribe();
      offState?.();
      fullscreenRow?.destroy();
      sound.destroy();
      resize?.disconnect();
      stopEdges();
      controlsSection.destroy();
      interfaceSection.destroy();
    },
  };
}
