/**
 * The real texts under fingers (docs/modules/client-touch.md „Texty“): what names a mouse, a click or a key has a text of its
 * own for the touch mode, or stands below with the reason why nobody meets it there.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { TOUCH_TEXT_PREFIX } from './touch-texts';

const root = new URL('../../../content/', import.meta.url);
const flat = (node: unknown, path: string): [string, string][] =>
  typeof node === 'object' && node !== null
    ? Object.entries(node).flatMap(([key, value]) => flat(value, path ? `${path}.${key}` : key))
    : [[path, String(node)]];
const texts = new Map(
  readdirSync(new URL('i18n/', root))
    .filter((file) => /^cs.*\.yaml$/.test(file))
    .flatMap((file) => flat(parse(readFileSync(new URL(`i18n/${file}`, root), 'utf8')), '')),
);

const MOUSE =
  /(?<!o)klik|klepn|dvojklik|(?<!roz)myš|kolečk|(?:levé|levým|pravé|pravým) tlačítk|najeď|najet/iu;
const KEYS = /kláves|mezerník|\bEnter|\bEsc\b|\bAlt\b|\bShift|\bTab\b|\{key[,}]/iu;

/** Texts about a keyboard or a computer that are right as they are. */
const RIGHT: readonly (readonly [RegExp, string])[] = [
  [/^ui\.keybind\./, 'the table of the keys, for a keyboard beside the tablet'],
  [/^ui\.controls\.(?:clear_target|menu)_keys$/, 'rows of that table'],
  [/^ui\.settings_panel\.change_keys$/, 'the way to that table'],
  [/^ui\.keys\./, 'the sets of keys and the notice that they changed'],
  [/^ui\.steer\.(?:auto_follow|stop_moved)$/, 'the camera follows only the keys; the old key S'],
  [/^ui\.title\.hint_/, 'no line of keys without a mouse (shell.css)'],
  [/^ui\.fullscreen\.hint_/, 'only where a keyboard is: a window of a computer, Esc under a lock'],
  [/^ui\.shop\.sell_hint$/, 'the line of keys, shown once a key was pressed'],
  [/^email\./, 'a mail does not know where it is read'],
  [/^ui\.desktop\./, 'the application for a computer'],
  [/^ui\.phone\.blind(?:_world)?$/, 'the keyboard of the phone itself, which covers the page'],
  [/^find\.lone_handle\./, 'the handle of a door'],
];

describe('texts under fingers', () => {
  it('name no mouse and no key without a reason', () => {
    const wrong = [...texts]
      .filter(([, text]) => MOUSE.test(text) || KEYS.test(text))
      .filter(([key]) => !key.startsWith(TOUCH_TEXT_PREFIX))
      .filter(([key]) => !texts.has(TOUCH_TEXT_PREFIX + key))
      .filter(([key]) => !RIGHT.some(([which]) => which.test(key)));
    expect(wrong).toEqual([]);
  });

  it('never tell a finger to click', () => {
    const own = [...texts].filter(([key]) => /^(?:ui\.)?touch\./.test(key));
    expect(own.length).toBeGreaterThan(80);
    // The wheel is the only way to the distance of the camera, and fingers are told so.
    const rest = own.filter(([key]) => key !== 'touch.ui.controls.zoom_keys');
    expect(rest.filter(([, text]) => MOUSE.test(text))).toEqual([]);
  });

  it('cover every one of the first steps', () => {
    const { steps } = parse(readFileSync(new URL('tutorial.yaml', root), 'utf8')) as {
      steps: { id: string; text_key: string }[];
    };
    expect(steps.filter((step) => !texts.has(TOUCH_TEXT_PREFIX + step.text_key))).toEqual([]);
  });
});
