/**
 * V3 (docs/modules/client-buckles.md): the tab „Přezky“ in the talk with whoever tempers buckles, and the step that is asked for there. A build without the rules
 * (asleep, `bakedBuckleRules`) has neither.
 */
import type { EquipSlotName } from '@ronnage/protocol';
import { BuckleNet, type BuckleOutcome } from '../../buckles/buckle-net';
import { bakedBuckleRules } from '../../buckles/buckle-rules';
import { defineClientFeature } from '../../host/context';
import { BAG, PEOPLE } from '../../host/tokens';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { createBuckleTab, type BuckleTab } from '../../ui/buckles';
import { BUCKLES } from '../buckles/public';
import { NPC_TALK } from '../npc/public';

/** For a content without `balance.npc`, as in `ui/npc/npc-windows.ts`. */
const CONFIRM_SHARE = 0.5;

export const smithFeature = defineClientFeature({
  id: 'smith',
  after: ['buckles', 'npc'],
  create(ctx) {
    const { character, me, notice, t } = ctx;
    const rules = bakedBuckleRules();
    if (!rules || !Object.hasOwn(rules.bonus, character.classId)) return {};
    const buckles = ctx.use(BUCKLES);
    const bag = ctx.use(BAG);
    const people = ctx.use(PEOPLE);
    const guide = bakedNpcGuide();
    const smiths = new Set(
      Object.values(guide?.zones ?? {})
        .flat()
        .filter((person) => person.buckles === true)
        .map(({ id }) => id),
    );
    let tab: BuckleTab | null = null;
    /** The next time the tab opens on the place it was left on. */
    let chosen: EquipSlotName | null = null;

    const settled = (outcome: BuckleOutcome) => {
      if (tab) tab.settled(outcome);
      else if (outcome.kind === 'refused') notice(outcome.i18nKey, outcome.params);
    };
    const net = new BuckleNet({
      ...{ send: ctx.send, model: bag.model, inventory: bag.net, budget: bag.budget, settled },
    });
    buckles.onChange(() => {
      const steps = buckles.steps();
      if (steps) net.told(steps);
      tab?.refresh();
    });
    buckles.takeRefusals((message) => net.refused(message));

    ctx.use(NPC_TALK).registerTab({
      id: 'buckles',
      offers: (npcId) => smiths.has(npcId),
      mount(npcId, host) {
        const it = createBuckleTab({
          ...{ t, npcId, rules, host, chosen, net, bag: bag.model, items: ctx.items },
          classId: character.classId,
          level: () => me.level,
          steps: () => buckles.steps(),
          confirmShare: guide?.shop.confirmPriceShare ?? CONFIRM_SHARE,
          tempered() {
            ctx.audio.ui('coins');
            people.layer.gesture(npcId, 'yes');
          },
        });
        tab = it;
        return {
          element: it.element,
          keys: (event) => it.keys(event),
          escape: () => it.escape(),
          focus: () => it.focus(),
          destroy() {
            chosen = it.chosen;
            tab = null;
            it.destroy();
          },
        };
      },
    });

    const forget = () => net.reset();
    return {
      selfReady: forget,
      roomChanged: forget,
      levelChanged: () => tab?.refresh(),
      dispose: forget,
    };
  },
});
