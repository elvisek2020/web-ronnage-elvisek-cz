import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadQuestCatalog } from '../../quests/quest-catalog';
import { keepOwnQuestLog, ownQuestLog } from '../../quests/own-log';
import { spell, testStore } from '../../quests/quest-fixture';
import { createQuestsPanel } from './quests-panel';
import { byClass, byTag, find, findAll, installFakeDocument, type FakeElement } from './test-dom';

beforeEach(installFakeDocument);
const catalog = await loadQuestCatalog();

describe.skipIf(!catalog)('the place of the tab „Úkoly“', () => {
  it('loads with the first look, says when it cannot, and tries again', async () => {
    const panel = createQuestsPanel({ t: spell, items: null });
    const root = panel.element as unknown as FakeElement;
    expect(root.textContent).toBe('');
    panel.show();
    expect(root.textContent).toBe('ui.loading');
    await vi.waitFor(() => expect(root.textContent).toContain('ui.admin.quests.failed'));

    const { store } = testStore({ catalog });
    const forget = keepOwnQuestLog(store);
    find(root, byTag('button')).click();
    await vi.waitFor(() => expect(findAll(root, byClass('admin-quests__row'))).not.toEqual([]));
    const [first] = findAll(root, byClass('admin-quests__row'));
    panel.show();
    expect(findAll(root, byClass('admin-quests__row'))[0]).toBe(first);
    panel.dispose();
    forget();
    expect(ownQuestLog()).toBeNull();
  });
});
