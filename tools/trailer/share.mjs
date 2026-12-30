// Makes the picture a shared link shows (`og:image` in apps/client/index.html): a second of a flight and the logo of the game
// (docs/trailer-tools.md). Usage:
//   node tools/trailer/share.mjs --film <folder>/8.mov --at 2.5 [--out apps/client/public/share.jpg]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { titles } from './titles.mjs';
import { stills } from './video.mjs';

// Only an exit takes the browser and the folder of the work away with it.
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

const { values: given } = parseArgs({
  options: {
    film: { type: 'string' },
    at: { type: 'string', default: '1' },
    text: { type: 'string', default: 'Hraj hned. Bez registrace.' },
    out: {
      type: 'string',
      default: fileURLToPath(new URL('../../apps/client/public/share.jpg', import.meta.url)),
    },
    port: { type: 'string', default: '28350' },
  },
});
if (!given.film) throw new Error('--film <file> is missing');

const folder = mkdtempSync(join(tmpdir(), 'ronnage-share-'));
process.once('exit', () => rmSync(folder, { recursive: true, force: true }));
const picture = join(folder, 'behind.jpg');
stills(given.film, picture, 1, 1920, [Number(given.at)]);
const [file] = await titles([{ kind: 'share', text: given.text, picture }], folder, {
  ...{ width: 1200, height: 630, port: Number(given.port) },
});
execFileSync('sips', [
  ...['-s', 'format', 'jpeg', '-s', 'formatOptions', '82'],
  ...[file, '--out', given.out],
]);
process.exit(0);
