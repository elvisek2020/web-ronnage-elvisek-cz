// What is on the screen, read in the page itself: how big a place each control really gives to a finger, what lies
// outside the page or under something else, and which texts name a key or a mouse (docs/touch-tools.md).

/* global document, window, getComputedStyle, NodeFilter */

/** Least size of anything one taps (docs/milestones/M6.7.md §3). */
export const LEAST_PX = 44;

/** Runs in the page; everything it needs comes in as a parameter. */
function measure() {
  const CONTROLS =
    'button, a[href], input, textarea, select, summary, [role="button"], [role="tab"], [role="slider"], .drag-source';
  const KEY_WORDS =
    /klikn|klik(?!a)|dvojklik|myš|kolečk|kláves|pravým|levým|mezerník|\bEnter\b|\bEsc\b|\bAlt\b|\bShift\b|\bTab\b/iu;
  const { innerWidth: width, innerHeight: height } = window;
  const visible = (node) => {
    const style = getComputedStyle(node);
    return (
      node.getClientRects().length > 0 &&
      style.visibility !== 'hidden' &&
      // A switch may lie unseen over its drawing.
      (Number(style.opacity) > 0.05 || (node.tagName === 'INPUT' && style.pointerEvents !== 'none'))
    );
  };
  const nameOf = (node) => {
    const text = (node.getAttribute('aria-label') || node.textContent || node.title || '').trim();
    const kind = String(node.className.baseVal ?? node.className).split(/\s+/u)[0];
    return `${kind || node.tagName.toLowerCase()} „${text.replace(/\s+/gu, ' ').slice(0, 32)}“`;
  };
  const hits = (node, x, y) => {
    const top = document.elementFromPoint(x, y);
    if (!top) return false;
    if (node === top || node.contains(top)) return true;
    // A label presses its field.
    return top.closest('label')?.contains(node) === true;
  };
  const small = [];
  const outside = [];
  const covered = [];
  for (const node of document.querySelectorAll(CONTROLS)) {
    if (!visible(node) || node.disabled || node.closest('[inert]')) continue;
    if (getComputedStyle(node).pointerEvents === 'none') continue;
    const box = node.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    // Scrolled out of its list: no question of place.
    let clip = node.parentElement;
    for (; clip; clip = clip.parentElement) {
      if (!/auto|scroll|hidden/u.test(getComputedStyle(clip).overflowY)) continue;
      const room = clip.getBoundingClientRect();
      const scrolls = clip.scrollHeight > clip.clientHeight + 2;
      const middle = box.top + box.height / 2;
      if (middle < room.top || middle > room.bottom) break;
      // Cut by the edge of a list that scrolls: a tap there is no question of size either.
      if (scrolls && (box.top < room.top - 1 || box.bottom > room.bottom + 1)) break;
    }
    if (clip) continue;
    const name = nameOf(node);
    if (box.left < -1 || box.top < -1 || box.right > width + 1 || box.bottom > height + 1)
      outside.push(name);
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (!hits(node, x, y)) {
      // Wholly under a window is no question of place, half under something is one.
      const corners = [0.15, 0.85].flatMap((part) => [
        [box.left + box.width * part, box.top + box.height * 0.2],
        [box.left + box.width * part, box.top + box.height * 0.8],
      ]);
      if (corners.some(([cx, cy]) => hits(node, cx, cy))) covered.push(name);
      continue;
    }
    const reach = (dx, dy) => {
      let n = 0;
      while (n < 60 && hits(node, x + dx * (n + 1), y + dy * (n + 1))) n++;
      return n;
    };
    const wide = Math.max(reach(-1, 0) + reach(1, 0) + 1, Math.floor(box.width));
    const high = reach(0, -1) + reach(0, 1) + 1;
    if (wide < 44 || high < 44) small.push(`${name} ${wide}×${high}`);
  }
  // The version is no control, but it may lie over one.
  const version = document.querySelector('.hud__version');
  if (version && visible(version)) {
    const { left, right, top, bottom } = version.getBoundingClientRect();
    for (const node of document.querySelectorAll(CONTROLS)) {
      const box = node.getBoundingClientRect();
      if (!visible(node) || node.closest('[inert]')) continue;
      if (box.left < right && left < box.right && box.top < bottom && top < box.bottom)
        covered.push(`${nameOf(node)} by the version`);
    }
  }
  const keys = new Set();
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode;
    const text = node.data.replace(/\s+/gu, ' ').trim();
    const host = node.parentElement;
    if (!text || !host || !visible(host) || host.closest('script, style')) continue;
    // It speaks of the keyboard of the phone itself.
    if (host.closest('.phone-blind')) continue;
    if (KEY_WORDS.test(text) || /(?:__|-)key\b/u.test(String(host.className)))
      keys.add(text.slice(0, 90));
  }
  for (const node of document.querySelectorAll('[title], [placeholder]')) {
    const text = node.getAttribute('title') || node.getAttribute('placeholder') || '';
    if (!visible(node)) continue;
    for (const line of text.split('\n'))
      if (KEY_WORDS.test(line)) keys.add(`(${line.slice(0, 90)})`);
  }
  return { small, outside, covered, keys: [...keys] };
}

export const MEASURE = `(${measure.toString()})()`;

/** Nothing moves in a picture that is compared: no world, no maps, no animation, no blinking line. */
export const STILL = `(() => {
  const style = document.createElement('style');
  style.id = 'lab-still';
  style.textContent = '#viewport, .hud canvas { visibility: hidden !important }' +
    '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important }';
  document.head.append(style);
})()`;
export const MOVING = `document.querySelector('#lab-still')?.remove()`;
