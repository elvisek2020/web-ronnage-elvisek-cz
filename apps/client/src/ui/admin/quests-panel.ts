/**
 * The place of the tab „Úkoly“ in „Správa hry“: the panel is built with every opening, the overview itself (`quests-tab.ts`, its style and the quest
 * catalog) comes with the first look at the tab.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { ownQuestLog } from '../../quests/own-log';
import { loadQuestCatalog } from '../../quests/quest-catalog';
import { el } from '../dom';
import { adminButton, muted } from './admin-dom';
import type { QuestsTab } from './quests-tab';

export interface QuestsPanel {
  readonly element: HTMLElement;
  /** The tab is on screen. */
  show(): void;
  dispose(): void;
}

export function createQuestsPanel(options: {
  t: Translate;
  items: ItemCatalog | null;
}): QuestsPanel {
  const { t } = options;
  const element = el('div', { className: 'admin__tab-panel' });
  let tab: QuestsTab | null = null;
  let isLoading = false;
  let isGone = false;

  const reveal = () => {
    tab?.shown();
    // In a window of the size of a phone the whole tab scrolls: it still begins with the search.
    element.scrollTop = 0;
  };
  const show = async (): Promise<void> => {
    if (tab) {
      reveal();
      return;
    }
    if (isLoading) return;
    isLoading = true;
    element.replaceChildren(muted(t('ui.loading')));
    const [module, catalog] = await Promise.all([
      import('./quests-tab').catch(() => null),
      loadQuestCatalog(),
    ]);
    isLoading = false;
    const log = ownQuestLog();
    if (isGone) return;
    if (!module || !catalog || !log) {
      const retry = adminButton(t('ui.admin.quests.retry'), () => void show());
      element.replaceChildren(
        muted(t('ui.admin.quests.failed')),
        el('div', { className: 'admin__row-actions' }, retry),
      );
      return;
    }
    tab = module.createQuestsTab({ ...options, catalog, log });
    element.replaceChildren(tab.element);
    reveal();
  };

  return {
    element,
    show: () => void show(),
    dispose() {
      isGone = true;
      tab?.dispose();
      tab = null;
    },
  };
}
