/**
 * Pure helpers behind the settings panel (M4.4 §4.5): immutable updates of `ClientSettings` and
 * the view model the panel renders. No DOM, tested in node.
 */
import {
  AUDIO_CHANNELS,
  CAMERA_SENSITIVITY_MAX,
  CAMERA_SENSITIVITY_MIN,
  CAMERA_SENSITIVITY_STEP,
  QUALITY_PRESETS,
  VOLUME_MAX,
  VOLUME_MIN,
  type AudioChannel,
  type ClientSettings,
  type QualityPreset,
} from '../../settings/settings-schema';
import { normalizeSensitivity, normalizeVolume } from '../../settings/settings-store';
import { needsReload } from '../../settings/quality';
import type { MessageParams } from '../../i18n/translator';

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

export function withShowFps(settings: ClientSettings, showFps: boolean): ClientSettings {
  return { ...settings, graphics: { ...settings.graphics, showFps } };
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
  checked: boolean;
}

export interface SettingsPanelModel {
  audio: AudioRowModel[];
  quality: QualityOptionModel[];
  /** Antialias differs from the renderer created at page load: show `ui.settings.reload_note`. */
  reloadNote: boolean;
  showFps: boolean;
  sensitivity: number;
  sensitivityValueKey: 'ui.settings.camera_sensitivity_value';
  sensitivityValueParams: MessageParams;
  invert: boolean;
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
      checked: current.graphics.quality === preset,
    })),
    reloadNote: needsReload(loaded.graphics.quality, current.graphics.quality),
    showFps: current.graphics.showFps,
    sensitivity: current.camera.sensitivity,
    sensitivityValueKey: 'ui.settings.camera_sensitivity_value',
    sensitivityValueParams: { value: current.camera.sensitivity },
    invert: current.camera.invert,
  };
}
