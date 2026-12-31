/**
 * A computer that cannot keep up is offered a lower quality (docs/modules/client-shell.md „Když počítač nestíhá“). Fingers have an offer of their own
 * in `touch`, with other rules for when the picture is slow.
 */
import { defineClientFeature } from '../../host/context';
import { qualityBar } from '../../ui/quality-offer/bar';

export const qualityOfferFeature = defineClientFeature({
  id: 'quality-offer',
  create(ctx) {
    const bar = qualityBar(ctx);
    return {
      frame: (nowMs) => bar.frame(nowMs),
      dispose: () => bar.dispose(),
    };
  },
});
