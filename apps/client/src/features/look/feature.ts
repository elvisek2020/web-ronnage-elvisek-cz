/**
 * How others see the own clothes (M6.5, ADR 0084): `interface.hideHead` goes to the server after every `self` (it does not
 * store it) and on a change, below its limit; the own figure follows at once.
 */
import { defineClientFeature } from '../../host/context';
import { Throttle } from '../../input/pointer';

/** Below the server's limit of `set_look` (2/s). */
const SENDS_PER_SECOND = 1.5;

export const lookFeature = defineClientFeature({
  id: 'look',
  create({ settings, send, world }) {
    const throttle = new Throttle<boolean>(SENDS_PER_SECOND);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let hideHead = settings.get().interface.hideHead;
    let joined = false;

    const say = (value: boolean | null) => {
      if (value !== null) send('set_look', { hideHead: value });
    };
    /** Only the last of quick changes is said. */
    const later = () => {
      const wait = throttle.nextDueInMs(performance.now());
      if (timer !== null || wait === null) return;
      timer = setTimeout(() => {
        timer = null;
        if (joined) say(throttle.due(performance.now()));
        later();
      }, wait);
    };
    const tell = () => {
      say(throttle.offer(hideHead, performance.now()));
      later();
    };
    const unsubscribe = settings.subscribe((next) => {
      if (next.interface.hideHead === hideHead) return;
      hideHead = next.interface.hideHead;
      world?.setOwnHeadHidden(hideHead);
      if (joined) tell();
    });
    world?.setOwnHeadHidden(hideHead);

    return {
      selfReady() {
        joined = true;
        tell();
      },
      // Another room says `self` first, and with it comes the wish.
      roomChanged() {
        joined = false;
        throttle.clear();
      },
      dispose() {
        unsubscribe();
        if (timer !== null) clearTimeout(timer);
      },
    };
  },
});
