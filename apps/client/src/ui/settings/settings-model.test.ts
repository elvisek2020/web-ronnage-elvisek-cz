import { describe, expect, it } from 'vitest';
import {
  ClientSettingsSchema,
  DEFAULT_SETTINGS,
  type ClientSettings,
} from '../../settings/settings-schema';
import {
  INTERFACE_TOGGLES,
  interfaceToggles,
  SENSITIVITY_RANGE,
  VOLUME_RANGE,
  keyOverviewModel,
  parseRangeValue,
  settingsPanelModel,
  withAutoFollow,
  withBindings,
  withInterfaceToggle,
  withInvert,
  withMonitor,
  withMuted,
  withQuality,
  withSaveBattery,
  withSensitivity,
  withVolume,
} from './settings-model';
import { scrollEdges } from './settings-layout';

const BASE: ClientSettings = structuredClone(DEFAULT_SETTINGS);

describe('status box toggle (M4.11)', () => {
  it('is the first interface toggle and carries its hint', () => {
    expect(INTERFACE_TOGGLES[0]).toEqual({
      toggle: 'showStatus',
      labelKey: 'ui.status_box.setting',
      hintKey: 'ui.status_box.setting_hint',
    });
    expect(INTERFACE_TOGGLES.map((entry) => entry.toggle)).toEqual([
      'showStatus',
      'showCompass',
      'showMinimap',
      'minimapRotate',
      'hideHead',
    ]);
  });

  it('a phone offers only what is on its screen', () => {
    expect(interfaceToggles(false)).toBe(INTERFACE_TOGGLES);
    expect(interfaceToggles(true).map((entry) => entry.toggle)).toEqual([
      'showMinimap',
      'minimapRotate',
      'hideHead',
    ]);
  });

  it('is on by default and switches interface.showStatus only', () => {
    expect(BASE.interface.showStatus).toBe(true);
    const off = withInterfaceToggle(BASE, 'showStatus', false);
    expect(off.interface).toEqual({ ...BASE.interface, showStatus: false });
    expect(ClientSettingsSchema.safeParse(off).success).toBe(true);
    expect(withInterfaceToggle(off, 'showStatus', true)).toEqual(BASE);
  });
});

describe('camera follow setting (M4.6)', () => {
  it('toggles camera.autoFollow and shows it in the model', () => {
    const off = withAutoFollow(BASE, false);
    expect(off.camera).toEqual({ ...BASE.camera, autoFollow: false });
    expect(ClientSettingsSchema.safeParse(off).success).toBe(true);
    expect(settingsPanelModel(off, BASE).autoFollow).toBe(false);
    expect(settingsPanelModel(BASE, BASE).autoFollow).toBe(true);
  });
});

describe('settings updates', () => {
  it('change one leaf and leave the input untouched', () => {
    const before = structuredClone(BASE);
    const next = withVolume(BASE, 'music', 33);
    expect(next.audio.music).toEqual({ volume: 33, muted: false });
    expect(next.audio.master).toBe(BASE.audio.master);
    expect(BASE).toEqual(before);
  });

  it('round and clamp volumes and ignore NaN', () => {
    expect(withVolume(BASE, 'ui', 12.6).audio.ui.volume).toBe(13);
    expect(withVolume(BASE, 'ui', 500).audio.ui.volume).toBe(100);
    expect(withVolume(BASE, 'ui', -3).audio.ui.volume).toBe(0);
    expect(withVolume(BASE, 'ui', Number.NaN).audio.ui.volume).toBe(BASE.audio.ui.volume);
  });

  it('snap the sensitivity and ignore NaN', () => {
    expect(withSensitivity(BASE, 1.149).camera.sensitivity).toBe(1.15);
    expect(withSensitivity(BASE, 10).camera.sensitivity).toBe(3);
    expect(withSensitivity(BASE, Number.NaN).camera.sensitivity).toBe(1);
  });

  it('set mute, quality, monitor and invert', () => {
    expect(withMuted(BASE, 'master', true).audio.master).toEqual({ volume: 80, muted: true });
    expect(withQuality(BASE, 'low').graphics).toEqual({ quality: 'low', saveBattery: false });
    expect(withSaveBattery(BASE, true).graphics).toEqual({ ...BASE.graphics, saveBattery: true });
    expect(withMonitor(BASE, true).interface).toEqual({ ...BASE.interface, monitor: true });
    expect(withInvert(BASE, true).camera).toEqual({
      sensitivity: 1,
      invert: true,
      autoFollow: true,
    });
  });

  it('always produce settings the schema accepts', () => {
    const all = withInvert(
      withSensitivity(
        withMonitor(
          withQuality(withMuted(withVolume(BASE, 'sfx', 77.7), 'sfx', true), 'medium'),
          true,
        ),
        0.42,
      ),
      true,
    );
    expect(() => ClientSettingsSchema.parse(all)).not.toThrow();
  });
});

describe('parseRangeValue', () => {
  it('parses slider values', () => {
    expect(parseRangeValue('42')).toBe(42);
    expect(parseRangeValue('1.15')).toBe(1.15);
    expect(parseRangeValue('')).toBeNaN();
    expect(parseRangeValue('abc')).toBeNaN();
  });
});

describe('ranges', () => {
  it('come from the schema constants', () => {
    expect(VOLUME_RANGE).toEqual({ min: '0', max: '100', step: '1' });
    expect(SENSITIVITY_RANGE).toEqual({ min: '0.25', max: '3', step: '0.05' });
  });
});

describe('keyOverviewModel (M4.15)', () => {
  it('lists the mouse controls first, then every action of the section with its bound keys', () => {
    const rows = keyOverviewModel(BASE, 'camera');
    expect(rows[0]).toEqual({
      labelKey: 'ui.controls.zoom',
      keysKey: 'ui.controls.zoom_keys',
      cap: false,
      codes: [],
    });
    const left = rows.find((row) => row.codes.includes('ArrowLeft'));
    expect(left?.keysKey).toBeNull();
    expect(left?.codes).toEqual(['ArrowLeft']);
  });

  it('follows a rebinding and leaves out empty slots', () => {
    const { bindings } = BASE.controls;
    const changed = withBindings(BASE, { ...bindings, map: ['KeyN', null] });
    expect(keyOverviewModel(changed, 'interface').map((row) => row.codes)).toContainEqual(['KeyN']);
  });

  it('draws Enter and Esc as key caps, a mouse action as text', () => {
    const rows = keyOverviewModel(BASE, 'interface');
    const cap = (keysKey: string) => rows.find((row) => row.keysKey === keysKey)?.cap;
    expect(cap('ui.keybind.fixed_action.chat_keys')).toBe(true);
    expect(cap('ui.controls.menu_keys')).toBe(true);
    const camera = keyOverviewModel(BASE, 'camera');
    expect(camera.find((row) => row.keysKey === 'ui.controls.zoom_keys')?.cap).toBe(false);
  });
});

describe('scrollEdges', () => {
  it('names the edges that hide more', () => {
    expect(scrollEdges(0, 500, 500)).toBe('');
    expect(scrollEdges(0, 900, 500)).toBe('down');
    expect(scrollEdges(200, 900, 500)).toBe('up down');
    expect(scrollEdges(399.6, 900, 500)).toBe('up');
  });
});

describe('settingsPanelModel', () => {
  it('lists the audio channels in order with their values', () => {
    const model = settingsPanelModel(BASE, BASE);
    expect(model.audio.map((row) => row.channel)).toEqual([
      'master',
      'music',
      'sfx',
      'ui',
      'ambient',
      'voice',
    ]);
    expect(model.audio[1]).toEqual({
      channel: 'music',
      labelKey: 'ui.settings.music',
      volume: 60,
      muted: false,
      dimmed: false,
      valueKey: 'ui.settings.volume_value',
      valueParams: { value: 60 },
    });
  });

  it('M6.5: has a row „Hlasy“', () => {
    expect(settingsPanelModel(BASE, BASE).audio.at(-1)).toMatchObject({
      channel: 'voice',
      labelKey: 'ui.settings.voice',
      volume: 85,
      muted: false,
    });
  });

  it('dims the other rows while master is muted', () => {
    const model = settingsPanelModel(withMuted(BASE, 'master', true), BASE);
    expect(model.audio.map((row) => row.dimmed)).toEqual([false, true, true, true, true, true]);
    expect(model.audio[0]?.muted).toBe(true);
  });

  it('marks the selected quality preset', () => {
    const model = settingsPanelModel(withQuality(BASE, 'medium'), BASE);
    expect(model.quality).toEqual([
      {
        preset: 'low',
        labelKey: 'ui.settings.quality_low',
        textKey: 'ui.settings_panel.quality_low_text',
        checked: false,
      },
      {
        preset: 'medium',
        labelKey: 'ui.settings.quality_medium',
        textKey: 'ui.settings_panel.quality_medium_text',
        checked: true,
      },
      {
        preset: 'high',
        labelKey: 'ui.settings.quality_high',
        textKey: 'ui.settings_panel.quality_high_text',
        checked: false,
      },
    ]);
  });

  it('shows no reload note: since M6.2 every preset switches at runtime', () => {
    expect(settingsPanelModel(BASE, BASE).reloadNote).toBe(false);
    expect(settingsPanelModel(withQuality(BASE, 'medium'), BASE).reloadNote).toBe(false);
    expect(settingsPanelModel(withQuality(BASE, 'low'), BASE).reloadNote).toBe(false);
    const loadedLow = withQuality(BASE, 'low');
    expect(settingsPanelModel(loadedLow, loadedLow).reloadNote).toBe(false);
    expect(settingsPanelModel(BASE, loadedLow).reloadNote).toBe(false);
  });

  it('carries the monitor, camera values and their display params', () => {
    const model = settingsPanelModel(
      withInvert(withSensitivity(withMonitor(BASE, true), 1.5), true),
      BASE,
    );
    expect(model.monitor).toBe(true);
    expect(model.sensitivity).toBe(1.5);
    expect(model.sensitivityValueParams).toEqual({ value: 1.5 });
    expect(model.invert).toBe(true);
  });

  it('uses the ui.settings.* keys of the spec (§9)', () => {
    const model = settingsPanelModel(BASE, BASE);
    expect(model.audio.map((row) => row.labelKey)).toEqual([
      'ui.settings.master',
      'ui.settings.music',
      'ui.settings.sfx',
      'ui.settings.ui',
      'ui.settings.ambient',
      'ui.settings.voice',
    ]);
    expect(model.sensitivityValueKey).toBe('ui.settings.camera_sensitivity_value');
  });
});
