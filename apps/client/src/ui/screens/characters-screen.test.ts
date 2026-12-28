/** M6.5: whose clothes the lobby shows and fetches; the rest of the screen is `lobby-model.test.ts`. */
import type { CharacterSummary, MetaResponse } from '@ronnage/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CharacterPreviewSubject } from '../../render/character-preview';
import { type ClientSettings, DEFAULT_SETTINGS } from '../../settings';
import { installFakeDocument } from '../admin/test-dom';
import { createCharactersScreen } from './characters-screen';

const shown: (CharacterPreviewSubject | null)[] = [];
vi.mock('../../render/character-preview', () => ({
  createCharacterPreview: () => ({
    show: (subject: CharacterPreviewSubject | null) => shown.push(subject),
    setLabel: () => {},
    faceFront: () => {},
    look: () => {},
    prepare: () => {},
    dispose: () => {},
  }),
}));

beforeEach(() => {
  shown.length = 0;
  installFakeDocument();
  Object.assign(document, {
    createTextNode: (text: string) => text,
    documentElement: document.createElement('html'),
  });
  vi.stubGlobal('window', {
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { document?: unknown }).document;
});

it('takes the helmet off when the settings of the account come after the lobby', () => {
  const withHead = (hideHead: boolean): ClientSettings => ({
    ...DEFAULT_SETTINGS,
    interface: { ...DEFAULT_SETTINGS.interface, hideHead },
  });
  let settings = withHead(false);
  const listeners = new Set<(next: ClientSettings) => void>();
  const change = (next: ClientSettings) => {
    settings = next;
    for (const listener of listeners) listener(next);
  };
  const lada: CharacterSummary = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Lada',
    classId: 'class.warden',
    level: 3,
    zoneId: 'zone.greenhollow',
    appearance: {},
    gear: { weapon: '', offhand: '', worn: 'guild_helm,guild_armor,,,' },
  };
  const fetched: string[] = [];
  const screen = createCharactersScreen({
    t: (key: string) => key,
    meta: { classes: [], appearance: { slots: [] }, character: {} } as unknown as MetaResponse,
    characters: [lada],
    maxCharacters: 1,
    create: () => Promise.resolve(),
    enter: () => {},
    settings: {
      get: () => settings,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    onShown: ({ name }) => fetched.push(name),
  });
  expect(shown.map((subject) => subject?.worn)).toEqual(['guild_helm,guild_armor,,,']);
  change({ ...withHead(false) });
  expect(shown).toHaveLength(1);
  change(withHead(true));
  expect(shown.at(-1)?.worn).toBe(',guild_armor,,,');
  // The app fetches the clothes anew, without the helmet.
  expect(fetched).toEqual(['Lada', 'Lada']);
  screen.destroy?.();
  expect(listeners.size).toBe(0);
});
