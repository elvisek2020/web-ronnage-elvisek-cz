import { afterEach, expect, it, vi } from 'vitest';
import { byTestId, FakeElement, find, installFakeDocument } from '../admin/test-dom';
import { createTargetButtons } from './target-buttons';

afterEach(() => vi.unstubAllGlobals());

it('× lets the target go, „⋯“ is there only for a player and names him (M6.7)', () => {
  installFakeDocument();
  const said: string[] = [];
  const frame = new FakeElement('div');
  const buttons = createTargetButtons(
    (key, params) => `${key} ${String(params?.name ?? '')}`.trim(),
    {
      clearTarget: () => void said.push('clear'),
      playerMenu: (name) => void said.push(`menu ${name}`),
    },
    frame as unknown as HTMLElement,
  );
  const menu = find(frame, byTestId('target-menu'));
  buttons.show({ name: 'Vlk', kind: 'mob' });
  expect(menu.hidden).toBe(true);
  buttons.show({ name: 'Pocestný', kind: 'player', bot: true });
  expect(menu.hidden).toBe(true);
  buttons.show({ name: 'Vlasta', kind: 'player' });
  expect(menu.hidden).toBe(false);
  expect(menu.getAttribute('aria-label')).toBe('ui.touch.player_menu Vlasta');
  menu.click();
  find(frame, byTestId('target-clear')).click();
  expect(said).toEqual(['menu Vlasta', 'clear']);
});
