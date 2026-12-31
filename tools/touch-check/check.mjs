#!/usr/bin/env node
// Local check of the touch control in the Chrome of this computer; not part of CI (docs/touch-tools.md).
//
//   node tools/touch-check/check.mjs                         every size and scene, a list of what is wrong
//   node tools/touch-check/check.mjs --sizes 11,13 --scenes hud,bag --out <folder>
//   node tools/touch-check/check.mjs --mouse --still --tree <folder> --out <folder>   pictures to compare
//   node tools/touch-check/check.mjs --fingers               taps, two fingers, a skill under a resting finger
//
//   node tools/touch-check/check.mjs --open-ranks 6 --scenes lesson-open,lesson-all,skills-answer
//
// `--strict` ends with 1 when something is too small, outside, covered or names a key.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withChrome } from './chrome.mjs';
import { newPlayer, say, sleep, startLab, TREE } from './lab/lab.mjs';
import { LEAST_PX, MEASURE, MOVING, STILL } from './measure.mjs';
import { PHONE_SIZES, PHONES, phoneFingers, phoneScenes, phoneSheet } from './phone.mjs';

/** Pages of iPads in Safari and on the home screen (docs/milestones/M6.7.md §3), then computers. */
const TOUCH_SIZES = {
  13: [1373, 889],
  '13-home': [1376, 1000],
  11: [1210, 702],
  '11-air': [1180, 677],
  mini: [1133, 612],
};
/** Upright a sign covers the world (ui/touch/phone/turn-sign.ts): for the screens before it, only by name. */
const UPRIGHT_SIZES = { portrait: [834, 1078] };
/** The game without any bar of Safari, only by name: what the tab „Odpověď“ has to fit into (docs/milestones/P6.md §5.3). */
const FULL_SIZES = { 'full-13': [1373, 922], 'full-11': [1194, 834], 'full-mini': [1133, 744] };
const MOUSE_SIZES = { 1920: [1920, 1080], 1440: [1440, 900], 1280: [1280, 720], 1024: [1024, 768] };

const { values: options } = parseArgs({
  options: {
    tree: { type: 'string', default: TREE },
    port: { type: 'string', default: '5870' },
    out: { type: 'string' },
    sizes: { type: 'string' },
    scenes: { type: 'string' },
    'ui-scale': { type: 'string', default: '1' },
    quality: { type: 'string', default: 'low' },
    safe: { type: 'string', default: '20' },
    'open-ranks': { type: 'string' },
    class: { type: 'string', default: 'class.warden' },
    level: { type: 'string' },
    mouse: { type: 'boolean', default: false },
    still: { type: 'boolean', default: false },
    fingers: { type: 'boolean', default: false },
    sheets: { type: 'boolean', default: false },
    strict: { type: 'boolean', default: false },
  },
});
/** P6: the content of the tree with so many ranks open (`content/branches.yaml` has 3), for the client and the server of the laboratory. */
if (options['open-ranks'] !== undefined) {
  const from = process.env.RONNAGE_CONTENT_BUNDLE;
  const bundle = JSON.parse(
    readFileSync(from ?? join(options.tree, 'content/dist/content.bundle.json'), 'utf8'),
  );
  bundle.branches.open_ranks = Number(options['open-ranks']);
  const dir = mkdtempSync(join(tmpdir(), 'ronnage-ranks-'));
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  process.env.RONNAGE_CONTENT_BUNDLE = join(dir, 'bundle.json');
  writeFileSync(process.env.RONNAGE_CONTENT_BUNDLE, JSON.stringify(bundle));
}

const SIZES = options.mouse
  ? MOUSE_SIZES
  : { ...TOUCH_SIZES, ...UPRIGHT_SIZES, ...FULL_SIZES, ...PHONE_SIZES };

/** Beside the keeper of the chests in Lipovec, with things for the bag, the shop and the chest. */
const PLACE = {
  x: 65,
  z: 121,
  level: 8,
  gold: 500,
  things: [
    ['item.healing_draught', 12],
    ['item.alder_root', 120],
    ['item.beetle_shell_shard', 7],
    ['item.boar_hide', 12],
    ['item.boar_tusk_mace', 1],
  ],
};
if (options.level !== undefined) PLACE.level = Number(options.level);

const WINDOW =
  '.npc-dialogue, .shop-window, .chest-window, .quest-window, .fame-window, .find-shelf, .party-window, .character-window:not([hidden])';
const closeWindow = async (page) => {
  for (let n = 0; n < 4; n++) {
    const close = await page.at('.rl-close, [data-testid="character-window-close"]');
    if (!close) return;
    await page.press(close);
    await sleep(500);
  }
};
/** A button of the HUD; on a phone it lies in the drawer (ui/touch/phone/drawer.ts). */
const hudButton = async (page, testId) => {
  const selector = `[data-testid="${testId}"]`;
  if (!(await page.at(selector)) && (await page.at('[data-testid="phone-menu"]'))) {
    await page.pressOn('[data-testid="phone-menu"]');
    await sleep(250);
  }
  await page.pressOn(selector);
};
const menuButton = (id) => (page) => hudButton(page, `hud-menu-${id}`);
/** On a phone the book covers the button that opened it. */
const closeBook = async (page) => {
  if (await page.at('[data-testid="hud-menu-skills"]')) await menuButton('skills')(page);
  else await overlayGone(page);
};
const overlayGone = async (page) => {
  await page.key('Escape');
  await sleep(500);
};
/** A tap on the words above somebody or something; the character walks there first. */
const plate = async (page, text, opened) => {
  for (let n = 0; n < 4; n++) {
    await page.pressOn('[class*="plate"]', text);
    const shown = await page.until(page.probe(opened, ''), text, 6000).catch(() => false);
    if (shown) return;
  }
  throw new Error(`nobody opened at ${text}`);
};

const panelOf = (words) => async (page) => {
  await page.pressOn('.title__menu button', words);
};

/** Somewhere else in Lipovec, and back again (`PLACE`). */
const goTo = (x, z) => lab.control(`await lab.move(${x}, ${z})`);
const goBack = () => goTo(PLACE.x, PLACE.z);

/** Nobody is signed in yet, one after the other. */
const SIGNED_OUT = {
  // Only a phone has something between „Hrát“ and the choice (ui/touch/phone/welcome.ts).
  welcome: async (page) => {
    await page.pressOn('.title__menu [data-item="play"]');
    // A tree from before guests (`--tree`) has the form right behind „Hrát“.
    await page.until(page.probe('.phone-welcome, .entry, .tabs__tab', ''), 'the choice');
  },
  entry: async (page) => {
    if (!(await page.at('.phone-welcome, .entry, .tabs__tab'))) await SIGNED_OUT.welcome(page);
    if (await page.at('.phone-welcome')) await page.pressOn('[data-testid="phone-play-here"]');
    await page.until(page.probe('.entry, .tabs__tab', ''), 'the choice');
  },
  login: async (page) => {
    if (await page.at('.entry')) await page.pressOn('[data-item="login"]');
    await page.until(page.probe('.tabs__tab', ''), 'the login');
  },
  register: (page) => page.pressOn('.tabs__tab', 'Registrace'),
};
/** Only this server in memory ever sees it. */
const PASSWORD = 'jen-pro-laborator';
const fill = (page, email) =>
  page.js(
    `(() => { for (const [name, value] of ${JSON.stringify([
      ['email', email],
      ['password', PASSWORD],
      ['password_confirm', PASSWORD],
    ])}) document.querySelector(\`[name=\${name}]\`).value = value; })()`,
  );
/** G1: a guest from „Hrát“ until he has an account and a name; the laboratory confirms no address, so he is a player at once. */
const GUEST = {
  'guest-new': async (page) => {
    await page.goto(lab.base);
    await SIGNED_OUT.entry(page);
    await page.pressOn('[data-item="guest"]');
    await page.until(`!!document.querySelector('.lobby-area--guest')`, 'the creation');
    await sleep(2000);
  },
  'guest-hud': async (page) => {
    await page.pressOn('[data-testid="lobby-create-submit"]');
    await page.until(`!!document.querySelector('.chat__silent')`, 'the chat', 90_000);
    await page.until(`!${page.probe('.world-loading__entry', '')}`, 'the world', 90_000);
    if (!options.mouse && !(await page.js(IS_PHONE))) await page.js(SAFE);
    await sleep(6000);
  },
  'guest-menu': (page) => hudButton(page, 'hud-menu-button'),
  'guest-lobby': async (page) => {
    await page.pressOn('.overlay button', 'Opustit svět');
    await page.until(page.probe('.lobby-guest', ''), 'the lobby');
    await sleep(2000);
  },
  'guest-title': async (page) => {
    await page.js(`document.querySelector('[data-testid="lobby-title"]').scrollIntoView()`);
    await page.pressOn('[data-testid="lobby-title"]');
    await page.until(page.probe('.title__account', 'Host'), 'the title of a guest');
  },
  'guest-logout': (page) => page.pressOn('.title__menu button', 'Odhlásit'),
  'guest-form': async (page) => {
    await overlayGone(page);
    await page.pressOn('.title__menu button', 'Založit účet');
    await page.until(page.probe('.auth__guest', ''), 'the form of a guest');
  },
  'guest-question': async (page) => {
    await page.pressOn('.tabs__tab', 'Přihlášení');
    await fill(page, 'nekdo.jiny@ronnage.test');
    await page.pressOn('#auth-form [type="submit"]');
    await page.until(page.probe('.logout-dialog', ''), 'the question');
  },
  'guest-turned': async (page) => {
    await overlayGone(page);
    await page.pressOn('.tabs__tab', 'Registrace');
    await fill(page, `hosta${Math.random().toString(36).slice(2)}@ronnage.test`);
    await page.js(`document.querySelector('#auth-form [type="submit"]').scrollIntoView()`);
    await page.pressOn('#auth-form [type="submit"]');
    await page.until(page.probe('.lobby-new', ''), 'the lobby of a player');
    await sleep(2000);
  },
  'guest-name': async (page) => {
    await page.pressOn('button', 'Vstoupit do světa');
    await page.until(page.probe('.name-dialog', ''), 'the own name');
  },
};
/** Before the world, one after the other. */
const EARLY = {
  title: {
    open: (page) => page.until(page.probe('.title__menu button', ''), 'the title'),
  },
  news: { open: (page) => page.pressOn('.title__news'), close: overlayGone },
  about: { open: panelOf('O hře'), close: overlayGone },
  'title-settings': { open: panelOf('Nastavení'), close: overlayGone },
  logout: { open: panelOf('Odhlásit'), close: overlayGone },
  lobby: {
    open: async (page) => {
      await page.pressOn('.title__menu button');
      await page.until(page.probe('button', 'Vstoupit do světa'), 'the lobby');
    },
  },
  delete: { open: (page) => page.pressOn('.lobby-list__delete'), close: overlayGone },
  create: {
    open: (page) => page.pressOn('.lobby-new'),
    close: async (page) => {
      await page.js(`document.querySelector('.lobby__way-back').scrollIntoView()`);
      await page.pressOn('.lobby__way-back');
    },
  },
};
/** In a small room the bag is a tab of the window. */
const showBag = async (page) => {
  if (await page.at('.shop-tab--bag')) await page.pressOn('.shop-tab--bag');
};
const settingsTab = (tab) => ({
  open: async (page) => {
    await WORLD.settings.open(page);
    await page.pressOn(`[data-tab="${tab}"].settings__tab`);
  },
  close: (page) => WORLD.settings.close(page),
});
/** An answer lent by staff, for as long as the scene lasts. */
const lentAnswer = (answer, rank) => ({
  open: async () => {
    await lab.control(`await lab.lend('${answer}', ${rank})`);
    await sleep(1500);
  },
  close: () => lab.control(`await lab.lend(null)`),
});
/** The tab „Odpověď“ of whoever has learned so much and has so many points. */
const lessonAt = (answer, rank, points) => ({
  open: async (page) => {
    await lab.control(`await lab.answer('${answer}', ${rank}, ${points})`);
    await goTo(75, 129);
    // The wreath of the new levels goes by first.
    await sleep(6000);
    await plate(page, 'Alžběta', '.npc-dialogue');
    await sleep(900);
    await page.pressOn('[data-tab="answer"]');
  },
  close: async (page) => {
    await closeWindow(page);
    await goBack();
  },
});

const shownThing = (page, selector) => page.until(page.probe(selector, ''), selector, 8000);
const SEARCH = '[data-testid="admin-accounts-search"]';
const ACCOUNTS = {
  'accounts-list': {
    open: async (page) => {
      await hudButton(page, 'hud-menu-button');
      await page.pressOn('.overlay button', 'Správa hry');
      await page.pressOn('.admin__tabs button', 'Uživatelé');
      await shownThing(page, '.admin-accounts__row');
    },
  },
  // The one with a deleted character and an answer of everything.
  'accounts-one': {
    open: async (page) => {
      const row = '.admin-accounts__row[data-account="a0000001-0000-4000-8000-000000000000"]';
      await page.js(`document.querySelector('${row}').scrollIntoView({ block: 'center' })`);
      await page.pressOn(row);
      await shownThing(page, '.admin-accounts__character');
    },
  },
  'accounts-bag': {
    open: async (page) => {
      const button = '.admin-accounts__detail [data-action="place-bag"]';
      await page.js(`document.querySelector('${button}').scrollIntoView({ block: 'center' })`);
      await page.pressOn(button);
      await shownThing(page, '.admin-accounts__things');
      await page.js(
        `document.querySelector('.admin-accounts__place').scrollIntoView({ block: 'end' })`,
      );
    },
  },
  'accounts-shared': {
    open: async (page) => {
      const button = '.admin-accounts__detail [data-action="place-shared"]';
      await page.js(`document.querySelector('${button}').scrollIntoView({ block: 'center' })`);
      await page.pressOn(button);
      await page.until(page.probe('.admin-accounts__place', 'V truhle'), 'the chest', 8000);
      await page.js(
        `document.querySelector('.admin-accounts__place').scrollIntoView({ block: 'end' })`,
      );
    },
  },
  // One of the three hits is there because of a deleted character, and its row says so.
  'accounts-search': {
    open: async (page) => {
      await page.js(`document.querySelector('${SEARCH}').scrollIntoView({ block: 'center' })`);
      await page.js(`document.querySelector('${SEARCH}').focus()`);
      await page.call('Input.insertText', { text: 'kvido' });
      await page.key('Enter');
      await shownThing(page, '.admin-accounts__found');
    },
    close: async (page) => {
      await page.js(`document.querySelector('${SEARCH}').value = ''`);
      await page.js(`document.querySelector('${SEARCH}').focus()`);
      await page.key('Enter');
    },
  },
  'accounts-guests': {
    open: async (page) => {
      const guests = '.admin-accounts [data-kind="guest"]';
      await page.js(`document.querySelector('${guests}').scrollIntoView({ block: 'center' })`);
      await page.pressOn(guests);
      await page.until(page.probe('.admin-accounts__row', 'Host'), 'the guests', 8000);
      await page.pressOn('.admin-accounts__row', 'Host');
      await shownThing(page, '.admin-accounts__character');
    },
    close: async (page) => {
      await overlayGone(page);
      await overlayGone(page);
    },
  },
};

const WORLD = {
  // The name of the place has gone by then.
  hud: { open: () => sleep(5000) },
  bag: { open: menuButton('character'), close: closeWindow },
  'bag-thing': {
    open: async (page) => {
      await menuButton('character')(page);
      await page.pressOn('.character-window__grid .inv-slot[data-rarity]');
    },
    close: closeWindow,
  },
  'bag-worn': {
    open: async (page) => {
      await menuButton('character')(page);
      await page.pressOn('.character-window__grid .inv-slot', 'Palcát');
    },
    close: closeWindow,
  },
  'bag-destroy': {
    open: async (page) => {
      await menuButton('character')(page);
      await page.pressOn('.character-window__grid .inv-slot[data-rarity]');
      await page.pressOn('.cw-bag__destroy');
    },
    close: async (page) => {
      await overlayGone(page);
      await closeWindow(page);
    },
  },
  skills: { open: menuButton('skills'), close: closeBook },
  quests: { open: menuButton('quests'), close: closeWindow },
  map: { open: menuButton('map'), close: overlayGone },
  menu: { open: (page) => hudButton(page, 'hud-menu-button'), close: overlayGone },
  settings: {
    open: async (page) => {
      await hudButton(page, 'hud-menu-button');
      await page.pressOn('.overlay button', 'Nastavení');
    },
    close: async (page) => {
      await overlayGone(page);
      await overlayGone(page);
    },
  },
  'settings-audio': settingsTab('audio'),
  'settings-interface': settingsTab('interface'),
  'settings-controls': settingsTab('controls'),
  'settings-camera': settingsTab('camera'),
  feedback: {
    open: async (page) => {
      await hudButton(page, 'hud-menu-button');
      await page.pressOn('.overlay button', 'Zpětná vazba');
    },
    close: async (page) => {
      await overlayGone(page);
      await overlayGone(page);
    },
  },
  // The card of the first steps at its first text, started again from the settings.
  'first-steps': {
    open: async (page) => {
      await WORLD.settings.open(page);
      await page.pressOn('[data-tab="controls"].settings__tab');
      await page.js(`document.querySelector('.settings__guide button').scrollIntoView()`);
      await page.pressOn('.settings__guide button');
      await WORLD.settings.close(page);
    },
    close: (page) => page.pressOn('.tutorial-panel__dismiss'),
  },
  talk: { open: (page) => plate(page, 'Hedvika', '.npc-dialogue'), close: closeWindow },
  shop: {
    open: async (page) => {
      await plate(page, 'Hedvika', '.npc-dialogue');
      await page.pressOn('.dlg-tab[data-tab="shop"]');
      await page.until(page.probe('.shop-window', ''), 'the shop');
    },
    close: closeWindow,
  },
  'shop-sale': {
    open: async (page) => {
      await WORLD.shop.open(page);
      await showBag(page);
      await page.pressOn('[data-testid="sale-open"]');
      // The last tap takes a thing out again: nothing of it may stay lit.
      for (const thing of ['Léčivý odvar', 'Olšový kořen', 'Palcát', 'Kančí kůže'])
        await page.pressOn('.shop-bag .shop-cell', thing);
    },
    close: closeWindow,
  },
  chest: { open: (page) => plate(page, 'Úschova', '.chest-window'), close: closeWindow },
  'chest-thing': {
    open: async (page) => {
      await plate(page, 'Úschova', '.chest-window');
      await showBag(page);
      await page.pressOn('.chest-window .shop-bag .shop-cell.drag-source');
    },
    close: closeWindow,
  },
  'chest-gold': {
    open: async (page) => {
      await plate(page, 'Úschova', '.chest-window');
      await page.pressOn('.chest-window [role="tab"]', 'polečná');
      await page.pressOn('.chest-window [data-testid="chest-gold"]');
    },
    close: closeWindow,
  },
  stone: {
    open: async (page) => {
      await goTo(70, 124);
      await page.until(page.probe('.travel-panel', ''), 'the panel of the stone');
    },
    close: goBack,
  },
  fame: {
    open: async (page) => {
      await goTo(72, 139);
      await plate(page, 'Síň slávy', '.fame-window');
    },
    close: async (page) => {
      await closeWindow(page);
      await goBack();
    },
  },
  // P1: the shelf in Brodec.
  finds: {
    open: async (page) => {
      await goTo(433, 1669.5);
      await plate(page, 'Hubertova sbírka', '.find-shelf');
    },
    close: async (page) => {
      await closeWindow(page);
      await goBack();
    },
  },
  // R3: the buttons of an answer, on the bar and under the thumb; the light of the change is over. P6: with every rule behind them.
  answer: lentAnswer('stay', 3),
  'answer-deep': lentAnswer('stay', 6),
  // R3: the buttons of the own answer at Alžběta. The character is of the highest level from here on.
  lesson: lessonAt('go', 1, 60_000),
  // P6: the same with the rules, one learned, the next one to be learned; and everything learned. Say `--open-ranks 6`.
  'lesson-open': lessonAt('go', 4, 200_000),
  'lesson-all': lessonAt('stay', 6, 0),
  // The book with the card of the own answer.
  'skills-answer': {
    open: async (page) => {
      await lab.control(`await lab.answer('stay', 4, 60000)`);
      await sleep(6000);
      await menuButton('skills')(page);
    },
    close: closeBook,
  },
  // D2: his frame and what can be asked of him; only with a content where companions are awake (`RONNAGE_CONTENT_BUNDLE`).
  companion: {
    open: async (page) => {
      await page.pressOn('[data-testid="companion-frame"]');
      await page.until(
        `document.querySelector('.companion-frame')?.dataset.mood === 'with'`,
        'him',
      );
      await sleep(4000);
      await page.pressOn('[data-testid="companion-menu-button"]');
    },
    close: async (page) => {
      await page.pressOn('[data-wish="home"]');
      await sleep(6000);
    },
  },
  // R3: „Správa hry“, the answer staff lends itself.
  staff: {
    open: async (page) => {
      await hudButton(page, 'hud-menu-button');
      await page.pressOn('.overlay button', 'Správa hry');
      await page.pressOn('.admin__tabs button', 'Super režim');
      await page.js(`document.querySelector('.admin-answer').scrollIntoView({ block: 'end' })`);
    },
    close: async (page) => {
      await overlayGone(page);
      await overlayGone(page);
    },
  },
  // U1: the tab „Uživatelé“ over made-up people, one step after the other; the character belongs to an admin.
  ...ACCOUNTS,
  offer: {
    open: async (page) => {
      await goTo(64, 129);
      await plate(page, 'Matěj', '.npc-dialogue');
      // The window takes nothing in its first moment.
      await sleep(900);
      await page.pressOn('.npc-dialogue .rl-choice');
    },
    close: async (page) => {
      await closeWindow(page);
      await goBack();
    },
  },
  'map-stone': {
    open: async (page) => {
      await WORLD.stone.open(page);
      await menuButton('map')(page);
    },
    close: async (page) => {
      await overlayGone(page);
      await goBack();
    },
  },
  // The character has a quest from here on: always the last one.
  'quests-task': {
    open: async (page) => {
      await WORLD.offer.open(page);
      await sleep(900);
      await page.pressOn('.npc-dialogue .rl-btn', 'Přijmout');
      await sleep(900);
      await closeWindow(page);
      await menuButton('quests')(page);
      // It belongs to the first chapter, the window opens with the next one.
      await page.pressOn('.twig__button');
      await page.pressOn('.jr-row', 'První kroky');
    },
    close: async (page) => {
      await closeWindow(page);
      await goBack();
    },
  },
};

/**
 * D1 „Družina“: what the server would say to somebody with two friends. Only by name, and only over a content where the bond is awake
 * (`RONNAGE_CONTENT_BUNDLE`, docs/touch-tools.md).
 */
const tell = (type, payload) =>
  lab.control(`await lab.tell(${JSON.stringify(type)}, ${JSON.stringify(payload)})`);
const FRIENDS = {
  own: { member: 1, seat: 0 },
  members: [
    {
      ...{ member: 2, seat: 1, name: 'Miki', classId: 'class.rune_mage', level: 20, mine: true },
      ...{ sign: 'fights', hpPct: 82, mpPct: 40, at: { x: 90, z: 60 } },
    },
    {
      ...{ member: 3, seat: 2, name: 'HostMedovýJasan', classId: 'class.warden', level: 4 },
      ...{ mine: true, hpPct: 22, mpPct: 90, at: { x: 410, z: 160 } },
    },
  ],
};
const PEOPLE = ['Anežka', 'Bořek', 'Cyril', 'Dobromila', 'Eliška', 'HostTichýHavran', 'Matouš'];
const alone = () => tell('party_state', { own: null, members: [] });
/** D2: he goes along and stands beside the character. */
const withHim = async (page) => {
  await page.pressOn('[data-testid="companion-frame"]');
  await page.until(`document.querySelector('.companion-frame')?.dataset.mood === 'with'`, 'him');
  await sleep(4000);
};
const homeAgain = async (page) => {
  await page.pressOn('[data-testid="companion-menu-button"]');
  await page.pressOn('[data-wish="home"]');
  await sleep(6000);
};
/** Friends who have left the game: he may go along, so all frames stand there. */
const AWAY = {
  own: FRIENDS.own,
  members: FRIENDS.members.map(({ at: _at, hpPct: _hp, mpPct: _mp, ...member }) => ({
    ...{ ...member, sign: 'away', leftMs: 500_000 },
  })),
};
const PARTY = {
  party: { open: () => tell('party_state', FRIENDS), close: alone },
  'party-steps': {
    open: async (page) => {
      await tell('party_state', FRIENDS);
      await WORLD['first-steps'].open(page);
    },
    close: async (page) => {
      await WORLD['first-steps'].close(page);
      await alone();
    },
  },
  // D2: him alone over the card of the first steps, beside one and two friends who are away, and gone while one is here.
  'companion-steps': {
    open: async (page) => {
      await withHim(page);
      await WORLD['first-steps'].open(page);
    },
    close: async (page) => {
      await WORLD['first-steps'].close(page);
      await homeAgain(page);
    },
  },
  // K1: a loaf flies, and the line of a fight he only watches.
  'companion-food': {
    open: async (page) => {
      await withHim(page);
      await page.pressOn('[data-testid="companion-menu-button"]');
      const own = { id: 'companion.tonik', mood: 'with', watches: true };
      await tell('companion_state', { own });
      await tell('companion_food', { kind: 'loaf', amount: 60 });
      await sleep(150);
    },
    close: homeAgain,
  },
  'companion-away': {
    open: async (page) => {
      await withHim(page);
      await tell('party_state', { ...AWAY, members: AWAY.members.slice(0, 1) });
    },
    close: async (page) => {
      await alone();
      await homeAgain(page);
    },
  },
  'companion-away-steps': {
    open: async (page) => {
      await tell('party_state', AWAY);
      await WORLD['first-steps'].open(page);
    },
    close: async (page) => {
      await WORLD['first-steps'].close(page);
      await alone();
    },
  },
  'companion-bond': { open: () => tell('party_state', FRIENDS), close: alone },
  'party-signs': {
    open: async () => {
      const [first, second] = FRIENDS.members;
      await tell('party_state', {
        own: { ...FRIENDS.own, step: { member: 3, body: 4 } },
        members: [
          { ...first, body: 4, sign: 'lost', leftMs: 14_000 },
          { ...second, sign: 'fell', hpPct: 0 },
        ],
      });
    },
    close: alone,
  },
  'party-menu': {
    open: async (page) => {
      await tell('party_state', FRIENDS);
      await sleep(400);
      await page.pressOn('.party-frame__menu', 'HostMedovýJasan');
    },
    close: async (page) => {
      await page.key('Escape');
      await alone();
    },
  },
  'party-sheet': {
    open: async (page) => {
      const own = { ...FRIENDS.own, step: { member: 3, body: 4 } };
      await tell('party_state', { ...FRIENDS, own });
      await menuButton('character')(page);
    },
    close: async (page) => {
      await closeWindow(page);
      await alone();
    },
  },
  'party-target': {
    open: async (page) => {
      await tell('party_state', FRIENDS);
      if (options.mouse) await page.key('Tab');
      else await page.pressOn('[data-testid="touch-next"]');
    },
    close: async (page) => {
      await page.key('Escape');
      await alone();
    },
  },
  'party-card': {
    open: async () => {
      const card = { id: 1, name: 'HostMedovýJasan', classId: 'class.warden', level: 4 };
      await tell('party_invited', { invite: { ...card, leftMs: 45_000 } });
    },
    close: () => tell('party_invited', { invite: null }),
  },
  'party-window': {
    open: async (page) => {
      await tell('party_state', FRIENDS);
      await hudButton(page, 'party-entry');
      await sleep(300);
      const people = PEOPLE.map((name, n) => ({
        ...{ name, classId: n % 2 ? 'class.warden' : 'class.rune_mage', level: 3 * n + 1 },
        ...(n === 2 && { taken: true }),
      }));
      await tell('party_list', { people });
    },
    close: async (page) => {
      await closeWindow(page);
      await alone();
    },
  },
  'party-alone': {
    open: async (page) => {
      await hudButton(page, 'party-entry');
      await sleep(300);
      const people = PEOPLE.map((name, n) => ({ name, classId: 'class.warden', level: n + 1 }));
      await tell('party_list', { people });
    },
    close: closeWindow,
  },
  // The character is of the highest level from here on.
  'party-offer': {
    open: async () => {
      await lab.control(`await lab.answer('go', 1, 0)`);
      await sleep(6000);
      const [first, second] = FRIENDS.members;
      await tell('party_state', {
        ...FRIENDS,
        members: [first, { ...second, at: { x: 80, z: 60 } }],
      });
    },
    close: alone,
  },
  'party-map': {
    open: async (page) => {
      await tell('party_state', FRIENDS);
      await menuButton('map')(page);
    },
    close: async (page) => {
      await overlayGone(page);
      await alone();
    },
  },
};

/** A finger rests on a round skill until its card is there, and is lifted. */
const holdSkill = (place) => async (page) => {
  const { x, y } =
    (await page.at(`[data-testid="touch-skill-${place}"]`)) ??
    // A small page has only two of them.
    (await page.at('[data-testid="touch-skill-2"]'));
  await page.fingers([[0, x, y], [700, x, y]]); // prettier-ignore
  await page.until(page.probe('.skill-card', ''), 'the card of the skill', 3000);
};
/** Somewhere no button is: the card goes, nobody walks. */
const cardGone = async (page) => {
  const [width, height] = await page.js('[innerWidth, innerHeight]');
  // On an iPad this is over the stick; a phone has the card beside the buttons, left of it only the stick.
  await page.press(height < 500 ? { x: width * 0.1, y: height * 0.96 } : { x: 100, y: 400 });
  await page.until(`!${page.probe('.skill-card', '')}`, 'no card', 3000);
};
const banner = (phase) =>
  tell('event_state', {
    ...{ id: 'event.goblin_raid', kind: 'invasion', nameKey: 'event.foreign_fire.name', phase },
    ...{ wave: 2, waves: 3, mobsLeft: 7, remainingMs: 90_000, endsAt: Date.now() + 90_000 },
  });
/**
 * Three skills under the thumb beside everything that wants the same room: seven tracked quests, Toník, a bond, an event. Only by name; the
 * character has seven quests and Toník from the start.
 */
const THUMB = {
  thumb: { open: () => sleep(500) },
  'thumb-card': { open: holdSkill(1), close: cardGone },
  'thumb-card-3': { open: holdSkill(3), close: cardGone },
  'thumb-card-2': { open: holdSkill(2), close: cardGone },
  'thumb-tonik': { open: withHim, close: homeAgain },
  'thumb-all': {
    open: async (page) => {
      await withHim(page);
      await tell('party_state', AWAY);
      await banner('running');
    },
    close: async (page) => {
      await alone();
      await tell('event_state', {
        ...{ id: 'event.goblin_raid', kind: 'invasion', nameKey: 'event.foreign_fire.name' },
        ...{ phase: 'ended', outcome: 'success' },
      });
      await homeAgain(page);
    },
  },
  'thumb-party': {
    open: async () => {
      await tell('party_state', FRIENDS);
      await banner('running');
    },
    close: async () => {
      await alone();
      await sleep(300);
    },
  },
  'thumb-stone': WORLD.stone,
  'thumb-talk': WORLD.talk,
  'thumb-bag': WORLD.bag,
  'thumb-answer': lentAnswer('stay', 3),
  'thumb-answer-go': lentAnswer('go', 3),
};

/** Only with a size of a phone. */
const PHONE = phoneScenes({
  // The laboratory starts later (at the end of this file).
  lab: { control: (body) => lab.control(body) },
  ...{ tell, scenes: { PARTY, WORLD }, plate, hudButton, closeWindow, cardGone, goTo, goBack },
});

const chosen = (all, names) => {
  if (names === undefined) return Object.keys(all);
  const picked = names.split(',');
  const unknown = picked.filter((name) => !(name in all));
  if (unknown.length > 0)
    throw new Error(`unknown: ${unknown.join(', ')} (there is ${Object.keys(all).join(', ')})`);
  return picked;
};

async function enterWorld(page, base, name, isStaff = false, hasCompanion = false, quests = 0) {
  const player = newPlayer({ classId: options.class, ...(name === undefined ? {} : { name }) });
  await page.goto(`${base}/version.json`);
  await sleep(300);
  const id = await page.js(player.script);
  await lab.control(`return lab.prepare(${JSON.stringify(id)}, ${JSON.stringify(PLACE)})`);
  if (isStaff) await lab.control(`lab.staff(${JSON.stringify(id)}, ${JSON.stringify(isStaff)})`);
  if (isStaff === 'admin') await lab.control(`lab.people(${JSON.stringify(id)})`);
  if (hasCompanion) await lab.control(`lab.companion(${JSON.stringify(id)})`);
  if (quests > 0) await lab.control(`lab.tracked(${JSON.stringify(id)}, ${quests})`);
  const settings = {
    version: 7,
    graphics: { quality: options.quality },
    interface: { uiScale: Number(options['ui-scale']) },
  };
  await page.js(
    `localStorage.setItem('ronnage.settings.v1', ${JSON.stringify(JSON.stringify(settings))})`,
  );
}
/** A phone has its own edges (`safe` in phone.mjs). */
const IS_PHONE = `document.documentElement.classList.contains('is-phone')`;
/** What an iPad keeps for itself at the lower edge; `env(safe-area-inset-bottom)` is 0 in this Chrome. */
const SAFE = `(() => {
  const style = document.createElement('style');
  style.textContent = 'html.is-touch { --safe-b: calc(${Number(options.safe)}px / var(--ui-scale, 1)) !important }';
  document.head.append(style);
})()`;
const inWorld = async (page) => {
  await page.until(
    `globalThis.__ronnageRender?.view?.self?.x > 0 && ${page.probe('[class*="plate"]', '')}`,
    'the world',
    90_000,
  );
  if (!options.mouse && !(await page.js(IS_PHONE))) await page.js(SAFE);
};

let wrong = 0;
/** What was said of this size already: the HUD stands under most windows. */
let said = new Set();
async function look(page, size, scene, keepsFocus = false) {
  if (options.out) {
    if (options.still) await page.js(STILL);
    if (!keepsFocus) await page.js('document.activeElement?.blur()');
    await sleep(100);
    await page.picture(join(options.out, `${size}-${scene}.png`));
    await page.js(MOVING);
  }
  if (options.mouse || options.still) return;
  const { small, outside, covered, keys } = await page.js(MEASURE);
  const count = small.length + outside.length + covered.length + keys.length;
  wrong += count;
  say(`${size} ${scene}: ${count === 0 ? 'in order' : ''}`);
  const list = (title, lines) => {
    const fresh = lines.filter((line) => !said.has(line));
    for (const line of fresh) said.add(line);
    const known = lines.length - fresh.length;
    if (lines.length > 0)
      say(`  ${title} (${lines.length}${known ? `, ${known} known` : ''}): ${fresh.join('; ')}`);
  };
  list(`under ${LEAST_PX} px`, small);
  list('outside the page', outside);
  list('covered', covered);
  list('names a key or a mouse', keys);
  if (options.sheets && size in PHONES) {
    const picture = (name) => page.picture(join(options.out, `${size}-${name}.png`));
    wrong += await phoneSheet(page, scene, options.out ? picture : undefined);
  }
}

/** The pictures of one size: before the world, then every window of it. */
async function visit(page, size, scenes) {
  said = new Set();
  // The same name in every run, so that two runs can be compared.
  const letter = String.fromCharCode(97 + Object.keys(SIZES).indexOf(size));
  if (Object.keys(SIGNED_OUT).some((scene) => scenes.includes(scene))) {
    await page.goto(lab.base);
    for (const [scene, open] of Object.entries(SIGNED_OUT)) {
      await open(page);
      await sleep(900);
      if (scenes.includes(scene)) await look(page, size, scene);
    }
  }
  if (Object.keys(GUEST).some((scene) => scenes.includes(scene))) {
    for (const [scene, open] of Object.entries(GUEST)) {
      await open(page);
      await sleep(900);
      if (scenes.includes(scene)) await look(page, size, scene);
    }
  }
  const [isStaff, hasCompanion] = ['staff', 'companion'].map((kind) =>
    scenes.some((scene) => scene.startsWith(kind)),
  );
  const role = scenes.some((scene) => scene.startsWith('accounts')) ? 'admin' : isStaff && 'gm';
  const isThumb = scenes.some((scene) => scene.startsWith('thumb'));
  await enterWorld(
    ...[page, lab.base, `Dotekov${letter}`, role, hasCompanion || isThumb, isThumb ? 7 : 0],
  );
  // Somebody has played here: the title of an iPhone has the note about its home screen.
  if (size in PHONES) await page.js(`localStorage.setItem('ronnage.played.v1', '1')`);
  await page.goto(`${lab.base}/?debug=render`);
  for (const [scene, { open, close }] of Object.entries(EARLY)) {
    const wanted = scenes.includes(scene);
    // The way to the world leads through these two.
    if (!wanted && scene !== 'title' && scene !== 'lobby') continue;
    await open(page);
    if (wanted) {
      await sleep(900);
      await look(page, size, scene);
    }
    await close?.(page);
  }
  await page.pressOn('button', 'Vstoupit do světa');
  await inWorld(page);
  await sleep(1500);
  const inside = Object.entries({ ...WORLD, ...PARTY, ...THUMB, ...PHONE });
  for (const [scene, { open, close, keepsFocus }] of inside) {
    if (!scenes.includes(scene)) continue;
    try {
      await open(page);
      await sleep(900);
      await look(page, size, scene, keepsFocus);
      await close?.(page);
    } catch (error) {
      wrong += 1;
      say(`${size} ${scene}: FAILED ${error.message}`);
      await closeWindow(page);
    }
    await page.until(`!${page.probe(WINDOW, '')}`, 'no window', 5000).catch(() => undefined);
  }
}

/** What fingers do: one line per question, for a person to read. */
async function fingers(page, size) {
  const [width, height] = SIZES[size];
  await enterWorld(page, lab.base);
  await page.goto(`${lab.base}/?debug=render`);
  await page.pressOn('.title__menu button');
  await page.pressOn('button', 'Vstoupit do světa');
  await inWorld(page);
  await sleep(1500);
  if (size in PHONES) return phoneFingers(page, [width, height], PHONES[size].safe);
  // Bare ground left below the character.
  const x = width * 0.42;
  const y = height * 0.66;
  const state = () =>
    page.js(`(() => { const { view } = __ronnageRender; return { yaw: view.rig.currentYaw,
      x: view.self?.x ?? 0, z: view.self?.z ?? 0, zoom: visualViewport.scale }; })()`);
  const moved = (a, b) => Math.hypot(a.x - b.x, a.z - b.z).toFixed(1);
  const turned = (a, b) => (b.yaw - a.yaw).toFixed(2);
  let before = await state();
  await page.fingers([[0, x, y], [400, x + 160, y]]); // prettier-ignore
  await sleep(800);
  let after = await state();
  say(`one dragged finger: walked ${moved(before, after)} m, turned ${turned(before, after)}`);
  before = after;
  await page.fingers([[0, x, y], [500, x + 160, y]], [[30, x + 90, y], [500, x + 250, y]]); // prettier-ignore
  await sleep(800);
  after = await state();
  say(
    `two dragged fingers: walked ${moved(before, after)} m, turned ${turned(before, after)}, page zoom ${after.zoom}`,
  );
  await page.js(
    `globalThis.__clicks = 0; document.querySelector('.action-bar').addEventListener('click', () => __clicks++, true)`,
  );
  const slot = await page.at('.action-slot');
  before = await state();
  await page.fingers([[0, x, y], [900, x, y]], [[300, slot.x, slot.y], [360, slot.x, slot.y]]); // prettier-ignore
  await sleep(1200);
  after = await state();
  say(
    `a slot tapped while a finger rests on the world: ${await page.js('__clicks')} clicks, walked ${moved(before, after)} m`,
  );
  before = after;
  await page.press({ x, y });
  await sleep(1500);
  say(`a tap on the ground: walked ${moved(before, await state())} m`);
}

if (options.out) mkdirSync(options.out, { recursive: true });
const sizes = chosen(SIZES, options.sizes).filter(
  (size) =>
    options.sizes !== undefined ||
    !(size in UPRIGHT_SIZES || size in FULL_SIZES || size in PHONE_SIZES),
);
const all = { ...SIGNED_OUT, ...GUEST, ...EARLY, ...WORLD, ...PARTY, ...THUMB, ...PHONE };
// Another player for the rest: only by name.
if (options.scenes === undefined) {
  delete all.staff;
  for (const name of Object.keys(ACCOUNTS)) delete all[name];
  delete all.companion;
  for (const name of ['lesson', 'lesson-open', 'lesson-all', 'skills-answer', 'answer-deep'])
    delete all[name];
  for (const scene of Object.keys({ ...PARTY, ...THUMB })) delete all[scene];
  // The server ends with some of them, so those come only by name.
  const isPhone = sizes.every((size) => size in PHONES);
  for (const [scene, { ends, named }] of Object.entries(PHONE))
    if (ends || named || !isPhone) delete all[scene];
}
const scenes = chosen(all, options.scenes);
const lab = await startLab({ tree: options.tree, port: Number(options.port) });
try {
  await withChrome(async (browser) => {
    for (const size of sizes) {
      const [width, height] = SIZES[size];
      const phone = PHONES[size] ?? null;
      const page = await browser.page({ width, height, touch: !options.mouse, phone });
      try {
        if (options.fingers) await fingers(page, size);
        else await visit(page, size, scenes);
      } finally {
        if (page.errors.length > 0) {
          wrong += page.errors.length;
          say(`${size} errors of the page: ${[...new Set(page.errors)].join('\n  ')}`);
        }
        await page.close();
      }
    }
  });
} finally {
  await lab.stop();
}
if (options.strict && wrong > 0) process.exitCode = 1;
