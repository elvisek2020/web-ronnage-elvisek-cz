/**
 * The seven buckles of Radim (V3, docs/modules/client-buckles.md, ADR 0097): keeps what the server says (`BUCKLES`) and shows a refusal nobody else shows. The
 * tab in the talk is the feature `smith`, so that this one stays in front of everybody and asks nobody. While the content keeps buckles asleep the server says
 * nothing and nothing here happens.
 */
import { BuckleStore } from '../../buckles/buckle-store';
import { setOwnBuckles } from '../../buckles/own-buckles';
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toBuckleRejected, toBuckles } from '../../net/buckle-messages';
import { BUCKLES } from './public';

export const bucklesFeature = defineClientFeature({
  id: 'buckles',
  create({ notice, provide }) {
    const store = new BuckleStore();
    provide(BUCKLES, store);
    store.onChange(() => setOwnBuckles(store.steps()));
    return {
      messages: {
        buckles: on(toBuckles, (message) => store.tell(message)),
        buckle_rejected: on(toBuckleRejected, (message) => {
          if (!store.reject(message)) notice(message.i18nKey, message.params);
        }),
      },
      selfReady: () => store.clear(),
      roomChanged: () => store.clear(),
      dispose: () => setOwnBuckles(null),
    };
  },
});
