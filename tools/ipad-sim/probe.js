/* The page's end of the tool (docs/touch-tools.md): comes in through Vite before the game, says what Safari does with
   fingers, the keyboard and the page, and runs what the Mac asks. No file of the client knows about it. */
/* global document, window, visualViewport, innerWidth, innerHeight, scrollY, location, addEventListener */
(() => {
  // The secret of the hub is in the path of this script.
  const hub = document.currentScript.src.replace(/\/probe\.js.*$/, '');
  const id = Math.random().toString(36).slice(2, 8);
  let queue = Promise.resolve();
  const say = (line) => {
    queue = queue.then(() =>
      fetch(`${hub}/log`, { method: 'POST', body: `${id} ${line}` }).catch(() => undefined),
    );
  };
  const view = () => {
    const { width, height, offsetTop, scale } = visualViewport;
    const seen = [width, height, offsetTop, scale].map((n) => +n.toFixed(2)).join(' ');
    return `page ${innerWidth}×${innerHeight}, seen ${seen}, scrolled ${Math.round(scrollY)}`;
  };
  let started = 0;
  const POINTS =
    'pointerdown pointerup pointercancel click dblclick contextmenu selectstart gesturestart';
  for (const type of POINTS.split(' '))
    addEventListener(
      type,
      (event) => {
        if (type === 'pointerdown' && event.isPrimary) started = event.timeStamp;
        const at = event.clientX === undefined ? '' : `${event.clientX | 0},${event.clientY | 0}`;
        const finger = event.pointerId === undefined ? '' : `finger ${event.pointerId}`;
        const second = event.isPrimary === false ? 'second' : '';
        const on = event.target?.id || event.target?.tagName || '?';
        const ms = Math.round(event.timeStamp - started);
        say([type, `${ms} ms`, finger, second, at, `on ${on}`].filter(Boolean).join(' '));
      },
      { capture: true, passive: true },
    );
  for (const [target, type] of [
    [document, 'visibilitychange'],
    [window, 'pagehide'],
    [window, 'pageshow'],
    [document, 'focusin'],
    [document, 'focusout'],
    [visualViewport, 'resize'],
    [window, 'resize'],
  ])
    target.addEventListener(type, () => say(`~${type} ${document.visibilityState}, ${view()}`));
  addEventListener('error', (event) => say(`ERROR ${event.message}`));
  addEventListener('unhandledrejection', (event) =>
    say(`ERROR ${event.reason?.stack ?? event.reason}`),
  );
  say(`ready ${location.pathname}${location.search}, ${view()}`);

  const AsyncFunction = (async () => {}).constructor;
  void (async () => {
    for (;;) {
      try {
        const mark = encodeURIComponent(location.search);
        const asked = await fetch(`${hub}/script?page=${id}&mark=${mark}`);
        if (asked.status !== 200) continue;
        const { id: question, body } = await asked.json();
        const answer = await new AsyncFunction(body)().then(
          (value) => ({ value: value ?? null }),
          (error) => ({ error: String(error?.stack ?? error) }),
        );
        await fetch(`${hub}/answer?id=${question}`, {
          method: 'POST',
          body: JSON.stringify(answer),
        });
      } catch {
        await new Promise((done) => setTimeout(done, 300));
      }
    }
  })();
})();
