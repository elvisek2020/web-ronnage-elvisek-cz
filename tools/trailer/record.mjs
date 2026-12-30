// Films a page of the real game as it runs: the browser records its own tab, words and windows of the game included, and the
// graphics card packs it (docs/trailer-tools.md).
import { rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { wrap } from './video.mjs';

/** `--auto-accept-this-tab-capture`: nobody is there to press „Share this tab“. */
export const RECORD_FLAGS = [
  '--auto-accept-this-tab-capture',
  '--force-device-scale-factor=1',
  '--window-size=1920,1200',
  '--hide-scrollbars',
];

/**
 * Makes the real window as big as the film. The size a page only pretends to have (`Emulation`) is not the one that is recorded:
 * the film then shows a corner of it.
 */
export async function realWindow(page, { width, height }) {
  await page.call('Emulation.clearDeviceMetricsOverride');
  // The page hears of its real size a moment later.
  await page.until(
    `innerHeight !== outerHeight && innerHeight !== ${height}`,
    'the real size of the page',
  );
  const { windowId, bounds } = await page.call('Browser.getWindowForTarget');
  const inside = await page.js('[innerWidth, innerHeight]');
  await page.call('Browser.setWindowBounds', {
    windowId,
    bounds: { width: bounds.width + width - inside[0], height: bounds.height + height - inside[1] },
  });
  await page.until(
    `innerWidth === ${width} && innerHeight === ${height} && devicePixelRatio === 1`,
    'the size of the film',
  );
}

/**
 * Chrome's own recorder writes a film macOS cannot read, so the pictures go straight to the encoder of the graphics card and
 * out as they are (`wrap` in video.swift makes the film). The time of each is the one the browser gave it.
 */
const RECORDER = (width, height, mbit) => `(async () => {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    preferCurrentTab: true, audio: false,
    video: { width: ${width}, height: ${height}, frameRate: { ideal: 60, max: 60 }, cursor: 'never' },
  });
  const [track] = stream.getVideoTracks();
  const parts = [];
  let head = null, first = null, failed = null, skipped = 0;
  const encoder = new VideoEncoder({
    error: (error) => { failed = error; },
    output(chunk, { decoderConfig } = {}) {
      if (decoderConfig?.description) {
        const bytes = new Uint8Array(decoderConfig.description.buffer ?? decoderConfig.description);
        head ??= { width: ${width}, height: ${height}, avcc: btoa(String.fromCharCode(...bytes)) };
      }
      const data = new Uint8Array(13 + chunk.byteLength);
      const view = new DataView(data.buffer);
      view.setBigInt64(0, BigInt(chunk.timestamp - first));
      view.setUint8(8, chunk.type === 'key' ? 1 : 0);
      view.setUint32(9, chunk.byteLength);
      chunk.copyTo(data.subarray(13));
      parts.push(data);
    },
  });
  encoder.configure({
    codec: 'avc1.640033', width: ${width}, height: ${height}, bitrate: ${mbit}e6, framerate: 60,
    hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime', avc: { format: 'avc' },
  });
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 8 }).readable.getReader();
  let started = 0, running = true, count = 0;
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (first === null) { first = value.timestamp; started = performance.now(); }
      if (running && encoder.encodeQueueSize < 12) encoder.encode(value, { keyFrame: count++ % 30 === 0 });
      else if (running) skipped++;
      value.close();
    }
  })();
  while (first === null) await new Promise((next) => requestAnimationFrame(next));
  const frames = [];
  const beat = (now) => { frames.push(now); if (running) requestAnimationFrame(beat); };
  requestAnimationFrame(beat);
  window.__recorder = {
    now: () => performance.now() - started,
    /** The date at the start of the film. */
    date: () => Date.now() - (performance.now() - started),
    async stop(to) {
      running = false;
      track.stop();
      await reading;
      await encoder.flush();
      if (failed) throw failed;
      const answer = await fetch(to, { method: 'POST', body: new Blob([JSON.stringify(head) + '\\n', ...parts]) });
      if (!answer.ok) throw new Error('the film was not taken');
      return { skipped, frames: frames.map((time) => Math.round((time - started) * 100) / 100) };
    },
  };
  return track.getSettings();
})()`;

/** Starts to film. `stop(file)` writes the film and answers when the page drew its pictures (ms from the start). */
export async function record(page, { width, height, mbit = 80, port, rate = 1 }) {
  const asked = await page.call('Runtime.evaluate', {
    expression: RECORDER(width, height, mbit),
    ...{ awaitPromise: true, returnByValue: true, userGesture: true },
  });
  if (asked.exceptionDetails)
    throw new Error(asked.exceptionDetails.exception?.description ?? asked.exceptionDetails.text);
  return {
    settings: asked.result.value,
    /** Milliseconds of the film so far. */
    now: () => page.js('__recorder.now()'),
    date: () => page.js('__recorder.date()'),
    async stop(file) {
      const taker = http.createServer((request, response) => {
        const parts = [];
        request.on('data', (part) => parts.push(part));
        request.on('end', () => {
          writeFileSync(`${file}.packed`, Buffer.concat(parts));
          response.setHeader('access-control-allow-origin', '*');
          response.end();
        });
      });
      await new Promise((up) => taker.listen(port, '127.0.0.1', up));
      const { frames, skipped } = await page.js(`__recorder.stop('http://127.0.0.1:${port}')`);
      taker.close();
      if (skipped === 0) wrap(`${file}.packed`, file, rate);
      rmSync(`${file}.packed`);
      if (skipped > 0) throw new Error(`the graphics card was too slow for ${skipped} pictures`);
      return frames;
    },
  };
}

/**
 * The first moment (ms) from `from` on in which the browser drew a picture, although it says when with a tremble: its pictures
 * come every `step` ms. Whoever counts from here in whole steps meets one picture after the other and never two or none.
 */
export function onBeat(times, step, from) {
  const angle = (ms) => (ms / step) * 2 * Math.PI;
  const [x, y] = [Math.cos, Math.sin].map((f) => times.reduce((sum, ms) => sum + f(angle(ms)), 0));
  const phase = (Math.atan2(y, x) / (2 * Math.PI)) * step;
  return phase + Math.ceil((from - phase) / step) * step;
}

/**
 * Which picture of the browser stands on which place of a film of `count` pictures from `start` (ms), one every `step` ms. As a rule
 * simply the next one: when the browser once loses half a step, its pictures go on just as evenly, only a little later, and the film goes on
 * with them. Only when the next one is far from its time the nearest is taken.
 */
export function choose(times, { start, step, count }) {
  const nearest = (ms, from) => {
    let at = from;
    while (at + 1 < times.length && Math.abs(times[at + 1] - ms) <= Math.abs(times[at] - ms)) at++;
    return at;
  };
  const chosen = [nearest(start, 0)];
  while (chosen.length < count) {
    const wanted = start + chosen.length * step;
    const next = Math.min(chosen.at(-1) + 1, times.length - 1);
    const isNear = Math.abs(times[next] - wanted) < 0.8 * step;
    chosen.push(isNear ? next : nearest(wanted, chosen.at(-1)));
  }
  return chosen;
}

/** `missing` = pictures of the film that repeat the one before, `left` = pictures of the browser it leaves out. */
export function smoothness(chosen) {
  const steps = chosen.slice(1).map((at, n) => at - chosen[n]);
  return {
    pictures: chosen.length,
    missing: steps.filter((by) => by === 0).length,
    left: steps.reduce((sum, by) => sum + Math.max(0, by - 1), 0),
  };
}
