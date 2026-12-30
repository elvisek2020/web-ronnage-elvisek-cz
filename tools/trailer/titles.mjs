// The words over the film as pictures with a clear background, set in the fonts of the game (docs/trailer-tools.md).
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withChrome } from '../touch-check/chrome.mjs';

const PUBLIC = fileURLToPath(new URL('../../apps/client/public/', import.meta.url));
const TYPES = { woff2: 'font/woff2', svg: 'image/svg+xml' };
const escape = (text) => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;');

const STYLE = (height, isTall) => `
  @font-face { font-family: Cinzel; src: url(/fonts/cinzel.woff2); font-weight: 400 700; }
  @font-face { font-family: Alegreya; src: url(/fonts/alegreya-sans-bold.woff2); font-weight: 700; }
  * { margin: 0; box-sizing: border-box; }
  html { font-size: ${isTall ? 1080 / 60 : height / 54}px; }
  body { height: 100vh; display: grid; text-align: center; color: #fff8e6; }
  .words { align-self: end; justify-self: center; max-width: ${isTall ? 88 : 72}vw; margin-bottom: ${isTall ? 21 : 7}vh;
    font: 700 ${isTall ? 3.5 : 2.5}rem/1.22 Alegreya; text-wrap: balance; letter-spacing: 0.01em;
    text-shadow: 0 0 0.12em #000, 0 0.05em 0.1em #000, 0 0 0.7em rgb(0 0 0 / 0.85), 0 0 1.4em rgb(0 0 0 / 0.6); }
  .words.friend { color: #ffd98a; }
  /* Over the bars of the game. */
  .words.high { margin-bottom: 21vh; }
  .title { place-self: center; font: 600 ${isTall ? 11 : 13}rem/1 Cinzel; letter-spacing: 0.14em; padding-left: 0.14em;
    margin-bottom: ${isTall ? 34 : 12}vh; color: #fff4d2;
    text-shadow: 0 0 0.25em rgb(20 30 60 / 0.9), 0 0 0.9em rgb(86 230 210 / 0.55), 0 0.04em 0.06em rgb(0 0 0 / 0.8); }
  body.end { place-content: center; gap: ${isTall ? 3.4 : 2.2}rem;
    background: radial-gradient(ellipse at 50% 42%, rgb(16 20 38 / 0.8), rgb(6 8 18 / 0.96) 75%); }
  .end img { width: ${isTall ? 50 : 46}rem; justify-self: center; filter: drop-shadow(0 0.3rem 1.2rem #000); }
  .end p { font: 700 ${isTall ? 4 : 3.3}rem/1.2 Alegreya; }
  .end p.where { color: #ffd98a; font-size: ${isTall ? 4.6 : 4}rem; letter-spacing: 0.02em; }
  body.share { align-content: end; justify-items: start; gap: 1.4rem; padding: 0 0 4rem 4.4rem; text-align: left;
    background: linear-gradient(75deg, rgb(6 8 18 / 0.88) 8%, rgb(6 8 18 / 0.5) 38%, transparent 62%), url(/picture) center / cover; }
  .share img { width: 40rem; filter: drop-shadow(0 0.2rem 0.8rem #000); }
  .share p { font: 700 3.3rem/1.2 Alegreya; text-shadow: 0 0 0.6em #000; }`;

const BODY = {
  words: ({ text, high }) => `<p class="words${high ? ' high' : ''}">${escape(text)}</p>`,
  friend: ({ text }) => `<p class="words friend">${escape(text)}</p>`,
  title: ({ text }) => `<p class="title">${escape(text)}</p>`,
  end: ({ lines: [first, where] }) =>
    `<img src="/art/logo-wordmark.svg"><p>${escape(first)}</p><p class="where">${escape(where)}</p>`,
  share: ({ text }) => `<img src="/art/logo-wordmark.svg"><p>${escape(text)}</p>`,
};

/** Draws every entry `{kind, text | lines, picture?}` (`picture` = what stands behind it) into `<folder>/<n>.png` and answers the files. */
export async function titles(entries, folder, { width, height, port }) {
  const isTall = height > width;
  const server = http.createServer(({ url }, response) => {
    const number = Number(url.slice(1));
    if (Number.isInteger(number) && entries[number]) {
      const { kind } = entries[number];
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(
        `<!doctype html><style>${STYLE(height, isTall)}</style><body class="${kind}">${BODY[kind](entries[number])}`,
      );
      return;
    }
    if (url === '/picture') return void response.end(readFileSync(entries[0].picture));
    // Only the fonts and the logo of the game.
    const name = /^\/((?:fonts|art)\/[\w-]+\.(woff2|svg))$/u.exec(url);
    if (!name) return void response.writeHead(404).end();
    response.setHeader('content-type', TYPES[name[2]]);
    response.end(readFileSync(join(PUBLIC, name[1])));
  });
  await new Promise((up) => server.listen(port, '127.0.0.1', up));
  const files = [];
  await withChrome(async (browser) => {
    const page = await browser.page({ width, height, touch: false });
    await page.call('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });
    for (const n of entries.keys()) {
      await page.goto(`http://127.0.0.1:${port}/${n}`);
      await page.until(
        `location.pathname === '/${n}' && document.readyState === 'complete' && document.fonts.status === 'loaded'`,
        'the words',
      );
      await page.js('Promise.all([...document.images].map((image) => image.decode()))');
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' });
      files.push(join(folder, `${n}.png`));
      writeFileSync(files.at(-1), Buffer.from(data, 'base64'));
    }
    await page.close();
  });
  server.close();
  return files;
}
