/** Menu, bundled pages, page probe, diagnostics and the package itself. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import macDev from '../config/mac-dev.js';
import mac from '../config/mac.js';
import win from '../config/win.js';
import texts from '../src/cs.json' with { type: 'json' };
import { EventLog, diagnosticText } from '../src/diagnostics.js';
import { editMenuTemplate, menuTemplate } from '../src/menu.js';
import { MAX_WAKES_PER_PAGE, NO_PAGE, readPageState, shouldWakeSound } from '../src/page-probe.js';
import { shellPageUrl, shellResponse } from '../src/shell-pages.js';

const read = (/** @type {string} */ path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const nothing = () => {};
const actions = {
  about: nothing,
  toggleFullScreen: nothing,
  reload: nothing,
  copyDiagnostics: nothing,
  openInBrowser: nothing,
  popup: nothing,
};

/** @param {string} platform @returns {any[]} */
function menuItems(platform) {
  const flat = (/** @type {any[]} */ items) =>
    items.flatMap((/** @type {any} */ item) => [item, ...flat(item.submenu ?? [])]);
  return flat(menuTemplate({ platform, texts: texts.menu, actions, devTools: false }));
}

describe('menu', () => {
  for (const platform of ['darwin', 'win32']) {
    it(`${platform}: no item that closes, reloads or zooms the game by a usual key`, () => {
      const roles = menuItems(platform).map((item) => item.role?.toLowerCase());
      for (const role of ['close', 'reload', 'forcereload', 'zoomin', 'zoomout', 'resetzoom']) {
        assert.ok(!roles.includes(role), role);
      }
      assert.ok(!roles.includes('toggledevtools'));
      const keys = menuItems(platform).map((item) => item.accelerator);
      for (const key of [
        'CmdOrCtrl+W',
        'CmdOrCtrl+R',
        'Cmd+W',
        'Cmd+R',
        'Ctrl+W',
        'Ctrl+R',
        'F5',
      ]) {
        assert.ok(!keys.includes(key), key);
      }
      assert.ok(keys.includes('F11'));
    });

    it(`${platform}: every item has a Czech label and no mnemonic for Alt`, () => {
      for (const item of menuItems(platform)) {
        if (item.type === 'separator') continue;
        assert.ok(item.label, JSON.stringify(item));
        assert.ok(!item.label.includes('&'), item.label);
      }
    });
  }

  it('edits by the menu on macOS and by the page on Windows', () => {
    const paste = (/** @type {string} */ platform) =>
      menuItems(platform).find((item) => item.role === 'paste');
    assert.equal(paste('darwin').registerAccelerator, true);
    assert.equal(paste('win32').registerAccelerator, false);
  });

  it('the right button opens the edit menu only in text fields', () => {
    const editFlags = { canCut: false, canCopy: true, canPaste: true, canSelectAll: true };
    const items = editMenuTemplate({ isEditable: true, editFlags }, texts.menu) ?? [];
    assert.deepEqual(
      items.map((item) => item.role ?? item.type),
      ['cut', 'copy', 'paste', 'separator', 'selectAll'],
    );
    assert.equal(items[0]?.enabled, false);
    assert.equal(editMenuTemplate({ isEditable: false, editFlags }, texts.menu), null);
  });
});

describe('bundled pages', () => {
  it('serves the listed files with a strict policy and nothing else', async () => {
    const page = await shellResponse(shellPageUrl({ reason: 'dns', code: 'ERR_X' }, 'darwin'));
    assert.equal(page.status, 200);
    assert.match(
      page.headers.get('content-security-policy') ?? '',
      /default-src 'none'.*connect-src 'self'/,
    );
    const html = await page.text();
    assert.doesNotMatch(html, /https?:|<script(?! type="module" src="shell\.js")|style=|onclick/);
    for (const path of ['package.json', 'main.js', '..%2fpackage.json', '../../package.json', '']) {
      const response = await shellResponse(`ronnage-shell://app/${path}`);
      assert.equal(response.status, 404, path);
    }
    assert.equal((await shellResponse('ronnage-shell://other/index.html')).status, 404);
  });

  it('every file the page asks for is served', async () => {
    const html = read('../src/shell/index.html');
    const css = read('../src/shell/shell.css');
    const files = [
      ...[...html.matchAll(/(?:src|href)="(?!ronnage-shell)([^"]+)"/g)].map((match) => match[1]),
      ...[...css.matchAll(/url\('([^']+)'\)/g)].map((match) => match[1]),
      'cs.json',
    ];
    assert.ok(files.length >= 7);
    for (const file of files) {
      assert.equal((await shellResponse(`ronnage-shell://app/${file}`)).status, 200, file);
    }
  });

  it('has a text for every reason of connection.js', () => {
    const source = read('../src/connection.js');
    const reasons = [
      ...(/Reason \*\/|typedef \{(.+)\} Reason/.exec(source)?.[1] ?? '').matchAll(/'(\w+)'/g),
    ];
    assert.equal(reasons.length, 7);
    for (const [, reason = ''] of reasons) {
      const page = /** @type {Record<string, any>} */ (texts.page)[reason];
      assert.ok(page?.title && page?.text, reason);
    }
  });
});

describe('page probe', () => {
  it('trusts nothing but the expected shape', () => {
    assert.deepEqual(readPageState(null), NO_PAGE);
    assert.deepEqual(readPageState({ world: 'yes', sound: 1, started: 1 }), NO_PAGE);
    assert.deepEqual(readPageState({ world: true, sound: 'on', started: true }), {
      world: true,
      sound: 'on',
      started: true,
    });
  });

  it('wakes only a waiting sound of a visible window, a few times', () => {
    const state = (/** @type {string | null} */ sound) => ({ ...NO_PAGE, sound });
    assert.equal(shouldWakeSound(state('waiting'), { visible: true, wakes: 0 }), true);
    assert.equal(shouldWakeSound(state('waiting'), { visible: false, wakes: 0 }), false);
    assert.equal(
      shouldWakeSound(state('waiting'), { visible: true, wakes: MAX_WAKES_PER_PAGE }),
      false,
    );
    for (const sound of ['on', 'muted', 'unavailable', null]) {
      assert.equal(shouldWakeSound(state(sound), { visible: true, wakes: 0 }), false);
    }
  });

  it('reads attributes the game really has', () => {
    const client = '../../apps/client/src/';
    // Only inside the repository (CI of the installer checks out the whole repository too).
    if (!existsSync(new URL(client, import.meta.url))) return;
    assert.match(read(`${client}ui/screens/world-hud.ts`), /'data-testid': 'hud-menu-button'/);
    assert.match(read(`${client}ui/sound-button.ts`), /setAttribute\('data-sound'/);
    assert.match(read(`${client}ui/sound-model.ts`), /'waiting'/);
    assert.match(read('../../apps/client/index.html'), /id="hud"/);
  });
});

describe('diagnostics', () => {
  it('keeps the newest events', () => {
    const log = new EventLog(2);
    for (const text of ['a', 'b', 'c']) log.add(text, new Date(0));
    assert.deepEqual(log.lines(), ['1970-01-01T00:00:00.000Z b', '1970-01-01T00:00:00.000Z c']);
    assert.equal(diagnosticText([['Hra', null]], log.lines()).split('\n')[0], 'Hra: -');
  });
});

describe('package', () => {
  const manifest = JSON.parse(read('../package.json'));

  it('is a release only by its packaging, never by the name of the executable', () => {
    assert.equal(manifest.ronnage.channel, 'development'); // `npm start`
    assert.equal(mac.extraMetadata?.ronnage.channel, 'release');
    assert.equal(win.extraMetadata?.ronnage.channel, 'release');
    assert.equal(macDev.extraMetadata?.ronnage.channel, 'development');
    assert.doesNotMatch(read('../src/main.js').replace(/\/\*[^]*?\*\//g, ''), /isPackaged/);
  });

  it('has exact tools and no runtime dependency', () => {
    assert.equal(manifest.dependencies, undefined);
    for (const version of Object.values(manifest.devDependencies)) {
      assert.match(String(version), /^\d+\.\d+\.\d+$/);
    }
  });
});
