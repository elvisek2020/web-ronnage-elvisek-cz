// Everything that measures time runs slower: put before the page (`play.mjs`) and before the server (`--import`). A film of the
// game at half speed, played twice as fast, has every picture, also on a computer that cannot draw and film at once.
{
  const rate = Number(globalThis.process?.env.TRAILER_RATE ?? globalThis.__trailerRate ?? 1);
  // The same start for the page and the server, so both have the same date.
  const from = Number(globalThis.process?.env.TRAILER_FROM ?? globalThis.__trailerFrom ?? 0);
  const MOST_DRIFT_MS = 20;
  if (rate !== 1) {
    const RealDate = Date;
    const realNow = performance.now.bind(performance);
    const began = realNow();
    const now = () => began + (realNow() - began) * rate;
    const dateNow = () => Math.round(from + (RealDate.now() - from) * rate);
    performance.now = now;
    globalThis.Date = class extends RealDate {
      constructor(...given) {
        if (given.length === 0) super(dateNow());
        else super(...given);
      }
      static now() {
        return dateNow();
      }
    };
    for (const name of ['setTimeout', 'setInterval']) {
      const real = globalThis[name];
      globalThis[name] = (callback, ms = 0, ...more) => real(callback, ms / rate, ...more);
    }
    const realFrame = globalThis.requestAnimationFrame?.bind(globalThis);
    // The time of a picture comes from the timeline of the page, which `Animation.setPlaybackRate` slows down as well, but only
    // once it was asked to. So its steps are taken as they are and only led back when they drift from the clock.
    let shift = 0;
    // Only the pictures the film needs: at half speed every second one, so the graphics card has twice the time for each.
    const every = Math.max(1, Math.round(1 / rate));
    let seen = null;
    let beat = 0;
    const isDue = (at) => {
      if (at !== seen) beat++;
      seen = at;
      return beat % every === 0;
    };
    let last = 0;
    const asked = new Map();
    const ask = (id, callback) =>
      asked.set(
        id,
        realFrame((at) => {
          if (!isDue(at)) return void ask(id, callback);
          asked.delete(id);
          const drift = now() - (at + shift);
          if (Math.abs(drift) > MOST_DRIFT_MS) shift += drift;
          callback(at + shift);
        }),
      );
    if (realFrame) {
      const realCancel = globalThis.cancelAnimationFrame.bind(globalThis);
      globalThis.requestAnimationFrame = (callback) => {
        ask(++last, callback);
        return last;
      };
      globalThis.cancelAnimationFrame = (id) => {
        if (asked.has(id)) realCancel(asked.get(id));
        asked.delete(id);
      };
    }
  }
}
