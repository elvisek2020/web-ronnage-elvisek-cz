import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GAME_ORIGIN,
  SHELL_PAGE,
  SHELL_RETRY,
  externalUrl,
  forbiddenArguments,
  isAllowedPermission,
  isAllowedRequest,
  navigationDecision,
  resolveGameOrigin,
} from '../src/rules.js';

describe('resolveGameOrigin', () => {
  it('a release build opens only the live game, whatever the environment says', () => {
    for (const url of ['http://127.0.0.1:5173', 'https://evil.example', 'nonsense', '']) {
      const env = { RONNAGE_DESKTOP_URL: url };
      assert.equal(resolveGameOrigin({ development: false, env }), 'https://ronnage.elvisek.cz');
    }
  });

  it('a development build accepts this computer only', () => {
    const of = (/** @type {string} */ url) =>
      resolveGameOrigin({ development: true, env: { RONNAGE_DESKTOP_URL: url } });
    assert.equal(of('http://127.0.0.1:5376/verify-email'), 'http://127.0.0.1:5376');
    assert.equal(of('http://localhost:8080'), 'http://localhost:8080');
    assert.equal(of('http://[::1]:8080'), 'http://[::1]:8080');
    assert.equal(resolveGameOrigin({ development: true, env: {} }), GAME_ORIGIN);
    for (const url of [
      'https://evil.example',
      'http://127.0.0.1.evil.example',
      'http://127.0.0.1@evil.example',
      'file:///etc/passwd',
      'nonsense',
    ]) {
      assert.throws(() => of(url), url);
    }
  });
});

describe('forbiddenArguments', () => {
  it('refuses every Chromium switch, with one dash and a Windows slash too', () => {
    const args = [
      '--remote-debugging-port=9222',
      '-remote-debugging-port=9222',
      '--host-resolver-rules=MAP * 127.0.0.1',
      '--proxy-server=127.0.0.1:1',
      '--ignore-certificate-errors',
      '--inspect',
      '--no-sandbox',
    ];
    assert.deepEqual(forbiddenArguments(args, 'darwin'), args);
    assert.deepEqual(forbiddenArguments(args, 'win32'), args);
    assert.deepEqual(forbiddenArguments(['/proxy-server=x'], 'win32'), ['/proxy-server=x']);
  });

  it('refuses a switch behind white space, which Chromium trims, and anything unknown', () => {
    // U+0085 is white space for Chromium on Windows, but not for `trim()` of JavaScript.
    for (const space of [' ', '\t', '\n', '\r\n', '\v', '\f', '\u0085', '\u00a0', '\u3000']) {
      for (const platform of ['darwin', 'win32']) {
        for (const start of ['--', '-', '/']) {
          const args = [`${space}${start}proxy-server=127.0.0.1:1`];
          assert.deepEqual(forbiddenArguments(args, platform), args, JSON.stringify(args));
        }
      }
      const value = `${space}--proxy-server=127.0.0.1:1`;
      assert.deepEqual(forbiddenArguments(['-NSQuitAlwaysKeepsWindows', value], 'darwin'), [value]);
    }
    for (const arg of ['--', 'https://evil.example', '-NSx=1 --inspect', '-AppleX --inspect']) {
      assert.deepEqual(forbiddenArguments([arg], 'darwin'), [arg]);
      assert.deepEqual(forbiddenArguments([arg], 'win32'), [arg]);
    }
  });

  it('starts from Finder, the Dock and the Windows installer', () => {
    for (const args of [
      [],
      [''],
      ['-psn_0_12345'],
      ['-NSDocumentRevisionsDebugMode', 'YES'],
      ['-AppleLanguages', '(cs, "en-US")', '-NSQuitAlwaysKeepsWindows', '0'],
    ]) {
      assert.deepEqual(forbiddenArguments(args, 'darwin'), []);
    }
    assert.deepEqual(forbiddenArguments([], 'win32'), []);
    assert.deepEqual(forbiddenArguments(['--updated'], 'win32'), []);
    assert.deepEqual(forbiddenArguments(['--updated'], 'darwin'), ['--updated']);
  });
});

describe('navigationDecision', () => {
  const from = `${GAME_ORIGIN}/`;
  const decide = (/** @type {string} */ url, source = from) =>
    navigationDecision(url, { gameOrigin: GAME_ORIGIN, from: source });

  it('keeps pages of the game in the window', () => {
    assert.equal(decide(`${GAME_ORIGIN}/`), 'game');
    assert.equal(decide(`${GAME_ORIGIN}/verify-email#token=x`), 'game');
    assert.equal(decide(`${GAME_ORIGIN}/?debug=photo&view=town`), 'game');
  });

  it('sends plain files and other https sites to the browser', () => {
    assert.equal(decide(`${GAME_ORIGIN}/CREDITS.md`), 'external');
    assert.equal(decide('https://www.elvisek.cz/'), 'external');
    assert.equal(decide('https://ronnage.elvisek.cz.evil.example/'), 'external');
    assert.equal(decide('https://ronnage.elvisek.cz:8443/'), 'external');
  });

  it('denies everything else', () => {
    for (const url of [
      'http://ronnage.elvisek.cz/',
      'http://example.com/',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,x',
      `blob:${GAME_ORIGIN}/1234`,
      'about:blank',
      'chrome://gpu',
      'mailto:a@example.com',
      'ms-settings:',
      'https://name:secret@example.com/',
      `https://name@ronnage.elvisek.cz/`,
      SHELL_PAGE,
      'nonsense',
    ]) {
      assert.equal(decide(url), 'deny', url);
    }
  });

  it('takes the retry link only from a bundled page', () => {
    assert.equal(decide(SHELL_RETRY, `${SHELL_PAGE}?reason=dns`), 'retry');
    assert.equal(decide(SHELL_RETRY), 'deny');
    assert.equal(decide(SHELL_PAGE, SHELL_PAGE), 'deny');
  });
});

describe('externalUrl', () => {
  it('is https without a name and password', () => {
    assert.equal(externalUrl('https://www.elvisek.cz/a b'), 'https://www.elvisek.cz/a%20b');
    assert.equal(externalUrl('http://www.elvisek.cz/'), null);
    assert.equal(externalUrl('https://a:b@www.elvisek.cz/'), null);
    assert.equal(externalUrl('smb://server/share'), null);
  });
});

describe('isAllowedRequest', () => {
  it('loads from the game and the app only', () => {
    for (const url of [
      `${GAME_ORIGIN}/assets/index.js`,
      'wss://ronnage.elvisek.cz/ws/abc',
      `blob:${GAME_ORIGIN}/1234`,
      'data:image/png;base64,AA',
      `${SHELL_PAGE}?reason=start`,
    ]) {
      assert.equal(isAllowedRequest(url, GAME_ORIGIN), true, url);
    }
    for (const url of [
      'ws://ronnage.elvisek.cz/ws/abc',
      'http://ronnage.elvisek.cz/',
      'https://example.com/x.js',
      'wss://example.com/',
      'blob:https://example.com/1',
      'file:///etc/passwd',
      'ronnage-shell://other/index.html',
      'nonsense',
    ]) {
      assert.equal(isAllowedRequest(url, GAME_ORIGIN), false, url);
    }
    assert.equal(isAllowedRequest('ws://127.0.0.1:5376/ws/', 'http://127.0.0.1:5376'), true);
  });
});

describe('isAllowedPermission', () => {
  it('gives the game full screen with its keys and writing to the clipboard, nothing else', () => {
    const allowed = (/** @type {string} */ name, url = `${GAME_ORIGIN}/`) =>
      isAllowedPermission(name, url, GAME_ORIGIN);
    assert.equal(allowed('fullscreen'), true);
    assert.equal(allowed('keyboardLock'), true);
    assert.equal(allowed('keyboardLock', 'https://example.com/'), false);
    assert.equal(allowed('clipboard-sanitized-write', GAME_ORIGIN), true);
    for (const name of [
      'clipboard-read',
      'media',
      'display-capture',
      'geolocation',
      'notifications',
      'midi',
      'hid',
      'usb',
      'serial',
      'openExternal',
      'pointerLock',
      'fileSystem',
      'local-network-access',
      'unknown',
    ]) {
      assert.equal(allowed(name), false, name);
    }
    assert.equal(allowed('fullscreen', 'https://example.com/'), false);
    assert.equal(allowed('fullscreen', ''), false);
    assert.equal(isAllowedPermission('fullscreen', undefined, GAME_ORIGIN), false);
  });
});
