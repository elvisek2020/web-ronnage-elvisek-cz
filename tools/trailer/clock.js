// Runs in the page before everything else: the page's clock and its frames in the hand of the tool.
(() => {
  const realNow = performance.now.bind(performance);
  const realDate = Date.now.bind(Date);
  const realFrame = globalThis.requestAnimationFrame.bind(globalThis);
  const realCancel = globalThis.cancelAnimationFrame.bind(globalThis);
  let held = null;
  let dateShift = 0;
  let last = 0;
  let waiting = new Map();
  performance.now = () => held ?? realNow();
  Date.now = () => (held === null ? realDate() : Math.round(held + dateShift));
  globalThis.requestAnimationFrame = (callback) => {
    const id = ++last;
    waiting.set(id, callback);
    if (held === null) {
      realFrame((now) => {
        if (held !== null || !waiting.has(id)) return;
        waiting.delete(id);
        callback(now);
      });
    }
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    if (!waiting.delete(id)) realCancel(id);
  };
  globalThis.__clock = {
    /** From now on time stands still unless `step` moves it. */
    hold() {
      dateShift = realDate() - realNow();
      held = realNow();
    },
    /** One picture `ms` later. Everything it draws is on the canvas when this returns. */
    step(ms) {
      held += ms;
      const now = waiting;
      waiting = new Map();
      for (const callback of now.values()) callback(held);
    },
  };
})();
