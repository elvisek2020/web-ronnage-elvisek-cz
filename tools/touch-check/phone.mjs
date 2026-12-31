// What a phone needs beside an iPad (docs/touch-tools.md): the devices themselves and the scenes only a phone has.
import { say, sleep } from './lab/lab.mjs';

const IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
/** `safe` = top, right, bottom, left: what the phone keeps for itself. */
const iPhone = (screen, safe) => ({ screen, safe, userAgent: IOS, platform: 'iPhone' });
const BIG = iPhone([956, 440], [0, 62, 20, 62]);

/** Pages: Safari on its side with a row of tabs and without it, the icon on the home screen, a small iPhone, Android, upright. */
export const PHONE_SIZES = {
  'phone-tabs': [956, 330],
  phone: [956, 380],
  'phone-home': [956, 440],
  'phone-small': [812, 325],
  'phone-least': [844, 280],
  'phone-android': [800, 312],
  'phone-upright': [440, 760],
  'phone-upright-small': [390, 664],
};
/** The game asks the screen, not the window, whether it is a phone (input/phone-mode.ts): Chrome alone would tell its own. */
export const PHONES = {
  'phone-tabs': BIG,
  phone: BIG,
  'phone-home': BIG,
  'phone-small': iPhone([812, 375], [0, 47, 20, 47]),
  'phone-least': iPhone([844, 390], [0, 47, 20, 47]),
  'phone-android': {
    screen: [800, 360],
    safe: [0, 0, 0, 0],
    userAgent: ANDROID,
    platform: 'Linux armv81',
  },
  'phone-upright': iPhone([440, 956], [0, 0, 0, 0]),
  'phone-upright-small': iPhone([390, 844], [0, 0, 0, 0]),
};

/**
 * What the keyboard of a phone on its side covers: 288 px measured in Safari on an iPhone 18 Pro Max (docs/modules/client-phone.md „Klávesnice a
 * texty“); for Android a guess.
 */
const KEYBOARD_PX = '(/Android/.test(navigator.userAgent) ? 200 : 288)';

/** The page hears of a keyboard, which is drawn as a grey field: this Chrome has none. */
const keyboard = (page) =>
  page.js(`(() => {
    const px = ${KEYBOARD_PX};
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - px });
    visualViewport.dispatchEvent(new Event('resize'));
    const keys = document.createElement('div');
    keys.id = 'lab-keyboard';
    keys.style.cssText = 'position:fixed;inset:auto 0 0;height:' + px + 'px;background:#8a8f98dd;z-index:99999;pointer-events:none';
    document.body.append(keys);
  })()`);
const noKeyboard = async (page) => {
  await page.js(`document.querySelector('#lab-keyboard')?.remove(); document.activeElement?.blur();
    delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))`);
  await sleep(400);
};

/**
 * `--sheets`: what one does with an open window beside tapping. Every list is dragged with one finger from its lower to its upper edge, every
 * field gets the focus and a keyboard over the page. Says what did not move and what is not seen; the number of faults.
 */
export async function phoneSheet(page, scene, picture) {
  const [width, height] = await page.js('[innerWidth, innerHeight]');
  const wrong = [];
  const LISTS = `[...document.querySelectorAll('.hud *')].filter((e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return /auto|scroll/.test(s.overflowY) && s.visibility !== 'hidden' && e.scrollHeight > e.clientHeight + 4 && r.height > 60 && r.width > 60 &&
      document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('*') && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })`;
  const lists = await page.js(`${LISTS}.length`);
  for (let n = 0; n < lists; n++) {
    const at =
      await page.js(`(() => { const e = ${LISTS}[${n}]; if (!e) return null; e.scrollTop = 0; globalThis.__list = e;
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, top: Math.max(0, r.top), bottom: Math.min(innerHeight, r.bottom), name: String(e.className).split(' ')[0] }; })()`);
    if (!at) continue;
    const [from, to] = [at.bottom - 14, at.top + 14];
    const steps = Array.from({ length: 9 }, (_, i) => [
      i * 30,
      at.x + (i % 2),
      from + ((to - from) * i) / 8,
    ]);
    await page.fingers(steps);
    await sleep(500);
    const [moved, way] = await page.js(
      '[__list.scrollTop, __list.scrollHeight - __list.clientHeight]',
    );
    if (moved < Math.min(10, way - 1)) wrong.push(`one finger does not scroll ${at.name}`);
    await page.js('__list.scrollTop = 0');
  }
  const FIELDS = `[...document.querySelectorAll('.hud input:not([type=checkbox], [type=radio], [type=range]), .hud textarea')].filter((e) => {
    const s = getComputedStyle(e);
    return e.getClientRects().length > 0 && s.visibility !== 'hidden' && !e.disabled && !e.closest('[inert], .chat');
  })`;
  const fields = await page.js(`${FIELDS}.length`);
  for (let n = 0; n < fields; n++) {
    const name =
      await page.js(`(() => { const e = ${FIELDS}[${n}]; if (!e) return null; globalThis.__field = e;
      e.scrollIntoView({ block: 'nearest' }); e.focus({ preventScroll: true });
      return e.getAttribute('aria-label') ?? e.name ?? e.className; })()`);
    if (name === null) continue;
    await keyboard(page);
    await sleep(400);
    const seen =
      await page.js(`(() => { const r = __field.getBoundingClientRect(), free = innerHeight - ${KEYBOARD_PX};
      const top = document.elementFromPoint(r.x + r.width / 2, Math.min(r.y + r.height / 2, free - 4));
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), free,
        focused: document.activeElement === __field, clear: top === __field || __field.closest('label')?.contains(top) === true }; })()`);
    const isSeen = seen.top >= -1 && seen.bottom <= seen.free + 1 && seen.right <= width + 1;
    if (!isSeen || !seen.focused || !seen.clear)
      wrong.push(`the field „${name}“ under a keyboard: ${JSON.stringify(seen)}`);
    await picture?.(`${scene}-field-${n + 1}`);
    await noKeyboard(page);
  }
  const words = `${lists} lists, ${fields} fields, page ${width}×${height}`;
  say(`  ${wrong.length === 0 ? `sheet in order (${words})` : `sheet: ${wrong.join('; ')}`}`);
  return wrong.length;
}

/** `ctx` = what `check.mjs` has: the laboratory, `tell`, and its scenes. */
export function phoneScenes(ctx) {
  const { lab, tell, scenes, plate, hudButton, closeWindow, cardGone, goTo, goBack } = ctx;
  const chat = (n, channel, fromName, text) =>
    tell('chat_message', { id: 90_000 + n, channel, fromName, text, ts: Date.now() });
  const event = (phase, more = {}) =>
    tell('event_state', {
      ...{ id: 'event.goblin_raid', kind: 'invasion', nameKey: 'event.foreign_fire.name', phase },
      ...{ wave: 2, waves: 3, mobsLeft: 7, remainingMs: 90_000, endsAt: Date.now() + 90_000 },
      ...more,
    });
  const noEvent = () => event('ended', { outcome: 'success' });
  const press = (selector) => (page) => page.pressOn(selector);
  /** Beside the nearest wolf, and it is the target. */
  const besideWolf = async (page) => {
    await lab.control(
      `const w = await lab.creature('mob.grey_wolf', { x: 100, z: 170 }); await lab.move(w.x - 5, w.z)`,
    );
    await sleep(3500);
    await page.pressOn('[data-testid="touch-next"]');
  };
  const talkOfTwo = async () => {
    await chat(1, 'zone', 'Miki', 'Ahoj, jde někdo k věži? Potřebuju pomoct s vlkem, je silný.');
    await chat(2, 'say', 'Anežka', 'Já jdu, počkej u brodu.');
  };
  const chatGone = async (page) => {
    if (await page.at('.chat:not(.chat--collapsed)')) await page.pressOn('.chat__fold');
  };
  const refused = () =>
    tell('loot_rejected', {
      ...{ lootId: null, reason: 'inventory_full', i18nKey: 'error.loot.inventory_full' },
    });
  const questTab = (name) => ({
    open: async (page) => {
      await hudButton(page, 'hud-menu-quests');
      await page.pressOn('.quest-window [role="tab"]', name);
    },
    close: closeWindow,
  });
  const invited = (leftMs) =>
    tell('party_invited', {
      invite: leftMs
        ? { id: 1, name: 'HostMedovýJasan', classId: 'class.warden', level: 4, leftMs }
        : null,
    });
  const STONES = 'lipovec,paseky,navrsi,rakosna,blata,hvozd,kotvin,strazov'.split(',');
  const wakeUp = (page) => page.pressOn('.hud__death button');
  const fall = async (page) => {
    await lab.control(`const e = [...(await lab.room()).byEntity.keys()].at(-1);
      const w = await lab.creature('mob.grey_wolf', { x: 100, z: 170 }); await lab.move(w.x - 3, w.z); await lab.weaken(e, 0)`);
    await page.until(page.probe('.hud__death', ''), 'the end of the character', 30_000);
  };

  return {
    // „Zahodit úkol?“ in its footer; the quest is the one of `quests-task`.
    'phone-quest-drop': {
      open: async (page) => {
        await hudButton(page, 'hud-menu-quests');
        await page.pressOn('.jr-foot .rl-link');
      },
      close: async (page) => {
        await page.key('Escape');
        await sleep(300);
        await closeWindow(page);
      },
    },
    'phone-drawer': {
      open: press('[data-testid="phone-menu"]'),
      close: press('[data-testid="phone-menu"]'),
    },
    'phone-bar': { open: press('.phone-more'), close: press('.phone-more') },
    'phone-pick': {
      open: async (page) => {
        await hudButton(page, 'hud-menu-skills');
        await page.pressOn('button', 'Na lištu');
      },
      close: async (page) => {
        await page.key('Escape');
        await sleep(400);
        await page.key('Escape');
      },
    },
    'phone-outer-card': {
      open: async (page) => {
        const { x, y } = await page.at('[data-testid="phone-skill"]');
        await page.fingers([[0, x, y], [700, x, y]]); // prettier-ignore
        await page.until(page.probe('.skill-card', ''), 'the card', 3000);
      },
      close: cardGone,
    },
    'phone-chat': {
      open: async (page) => {
        await talkOfTwo();
        await page.pressOn('.chat__fold');
      },
      close: chatGone,
    },
    'phone-chat-write': {
      keepsFocus: true,
      open: async (page) => {
        await talkOfTwo();
        await page.pressOn('.chat__fold');
        await sleep(300);
        await page.pressOn('.chat__input');
        await keyboard(page);
        await sleep(400);
      },
      close: async (page) => {
        await noKeyboard(page);
        await chatGone(page);
      },
    },
    'phone-event': { open: () => event('running'), close: noEvent },
    'phone-notice': {
      open: () =>
        tell('server_notice', {
          ...{ kind: 'scheduled', i18nKey: 'notice.maintenance.scheduled', params: { minutes: 5 } },
          ...{ shutdownAt: Date.now() + 300_000, remainingMs: 300_000, reason: 'update' },
        }),
      close: () =>
        tell('server_notice', { kind: 'cancelled', i18nKey: 'notice.maintenance.cancelled' }),
    },
    'phone-target': { open: besideWolf },
    'phone-fight': {
      open: async (page) => {
        await besideWolf(page);
        await page.pressOn('[data-testid="touch-attack"]');
        await sleep(2500);
        await page.pressOn('[data-testid="touch-skill-1"]');
      },
    },
    // An announced blow around the character, its own cast, and what the ground calls to it.
    'phone-mark': {
      open: async (page) => {
        await besideWolf(page);
        const at = await page.js('(({ x, z }) => ({ x, z }))(__ronnageRender.view.self)');
        const wolf = await lab.control(
          `return (await lab.creature('mob.grey_wolf', ${JSON.stringify(at)})).entity`,
        );
        await tell('ground_mark', {
          ...{ id: 90_001, source: wolf, skillId: 'skill.ground_stomp', side: 'mob', heading: 0 },
          ...{ ...at, shape: { kind: 'circle', r: 4 }, remainingMs: 6000, totalMs: 7000 },
        });
        await tell('cast', { skillId: 'skill.mend_rune', castMs: 5000, remainingMs: 4000 });
        await sleep(200);
      },
      close: () => sleep(6000),
    },
    'phone-fight-bar': { open: press('.phone-more'), close: press('.phone-more') },
    // Everything that may stand there at once.
    'phone-fight-all': {
      open: async (page) => {
        await scenes.PARTY.party.open(page);
        await event('running');
        await invited(45_000);
        await page.pressOn('[data-testid="touch-next"]');
      },
      close: async (page) => {
        await invited(0);
        await scenes.PARTY.party.close(page);
        await noEvent();
      },
    },
    'phone-stones': {
      open: async (page) => {
        await goTo(70, 124);
        await sleep(800);
        await tell('discoveries', { waystones: STONES, landmarks: [] });
        await page.until(page.probe('.travel-panel', ''), 'the panel of the stone');
        // The name of the place has the lane first.
        await page.until(`!${page.probe('.nav-banner--visible', '')}`, 'the end of the banner');
        await sleep(600);
      },
      close: goBack,
    },
    'phone-tide': {
      open: async () => {
        await goTo(433, 1669);
        await sleep(6000);
      },
      close: goBack,
    },
    'phone-quest-done': {
      open: async () => {
        await tell('quest_completed', {
          ...{ questId: 'quest.first_steps', period: '', xp: 0, sp: 0, currency: 5, next: null },
          items: [{ itemId: 'item.healing_draught', qty: 2 }],
        });
        await sleep(700);
      },
      close: () => sleep(6000),
    },
    'phone-discovery': {
      open: async () => {
        await tell('discovery_found', { kind: 'waystone', id: 'paseky', xp: 120 });
        await sleep(900);
      },
      close: () => sleep(6000),
    },
    'phone-refused': {
      open: () =>
        tell('loot_rejected', {
          ...{
            lootId: 1,
            reason: 'inventory_full',
            i18nKey: 'error.loot.inventory_full',
            auto: true,
          },
        }),
      close: () => sleep(3000),
    },
    'phone-window-toast': {
      open: async (page) => {
        await hudButton(page, 'hud-menu-character');
        await refused();
      },
      close: closeWindow,
    },
    'phone-shop-toast': {
      open: async (page) => {
        await scenes.WORLD.shop.open(page);
        await refused();
      },
      close: closeWindow,
    },
    // Where a quest is handed in, what it brought comes over the talk.
    'phone-talk-done': {
      open: async (page) => {
        await scenes.WORLD.talk.open(page);
        await tell('quest_completed', {
          ...{ questId: 'quest.first_steps', period: '', xp: 0, sp: 0, currency: 5, next: null },
          items: [{ itemId: 'item.healing_draught', qty: 2 }],
        });
        await sleep(700);
      },
      close: async (page) => {
        await closeWindow(page);
        await sleep(6000);
      },
    },
    // Everything of the world that may come while a window is open: nothing of it lies on the window.
    'phone-window-all': {
      open: async (page) => {
        await hudButton(page, 'hud-menu-character');
        await scenes.PARTY.party.open(page);
        await event('running');
        await invited(45_000);
        await talkOfTwo();
        await tell('discovery_found', { kind: 'waystone', id: 'navrsi', xp: 120 });
        await sleep(600);
      },
      close: async (page) => {
        await closeWindow(page);
        await invited(0);
        await scenes.PARTY.party.close(page);
        await noEvent();
        await sleep(6000);
      },
    },
    'phone-quests-side': questTab('Vedlejší'),
    'phone-quests-contracts': questTab('Zakázky'),
    'phone-quests-done': questTab('Splněné'),
    'phone-map-list': {
      open: async (page) => {
        await hudButton(page, 'hud-menu-map');
        await page.pressOn('.phone-map-list');
      },
      close: async (page) => {
        await page.key('Escape');
        await sleep(400);
      },
    },
    // V3: only with a content whose buckles are awake (docs/modules/client-buckles.md). The character is of the highest level from here on.
    'phone-smith': {
      named: true,
      open: async (page) => {
        await lab.control(`await lab.answer('stay', 1, 0)`);
        await goTo(46, 153);
        await sleep(6000);
        await plate(page, 'Radim', '.npc-dialogue');
        await sleep(900);
        await page.pressOn('.dlg-tab', 'Přezky');
      },
      close: async (page) => {
        await closeWindow(page);
        await goBack();
      },
    },
    // R3: the card at the old lamp. The log of the character is another one from here on.
    'phone-lamp': {
      named: true,
      open: async (page) => {
        await goTo(734, 602);
        await sleep(4000);
        await tell('quest_log', {
          ...{ available: true, day: '', resetInS: 0, acceptedToday: 0, active: [], doneToday: [] },
          done: ['quest.two_shadows'],
        });
        await sleep(1500);
        await page.pressOn('[data-testid="touch-take"]');
        await page.until(page.probe('.lamp-window', ''), 'the card of the lamp', 8000);
      },
      close: async (page) => {
        await closeWindow(page);
        await goBack();
      },
    },
    'phone-chat-settings': {
      open: async (page) => {
        await page.pressOn('.chat__fold');
        await sleep(300);
        await page.pressOn('.chat__gear');
      },
      close: async (page) => {
        await page.key('Escape');
        await sleep(400);
        await chatGone(page);
      },
    },
    'staff-give': {
      named: true,
      open: async (page) => {
        await hudButton(page, 'hud-menu-button');
        await page.pressOn('.overlay button', 'Správa hry');
        await page.pressOn('.admin__tabs button', 'Hráči');
        await sleep(900);
        await page.js(
          `[...document.querySelectorAll('.admin button')].find((b) => /předmět/i.test(b.textContent + b.getAttribute('aria-label'))).click()`,
        );
      },
      close: async (page) => {
        for (let n = 0; n < 3; n++) {
          await page.key('Escape');
          await sleep(300);
        }
      },
    },
    // The menu of who wrote a line and the report about them.
    'phone-report': {
      open: async (page) => {
        await talkOfTwo();
        await page.pressOn('.chat__fold');
        await sleep(300);
        await page.pressOn('.chat__line', 'Anežka');
        await sleep(400);
        await page.pressOn('.chat-menu button', 'Nahlásit');
      },
      close: async (page) => {
        await page.key('Escape');
        await sleep(400);
        await chatGone(page);
      },
    },
    ...Object.fromEntries(
      ['Hráči', 'Zpětná vazba', 'Oznámení', 'Události', 'Úkoly', 'Boti', 'Údržba'].map((tab, n) => [
        `staff-tab-${n + 1}`,
        {
          named: true,
          open: async (page) => {
            await hudButton(page, 'hud-menu-button');
            await page.pressOn('.overlay button', 'Správa hry');
            await sleep(300);
            await page.pressOn('.admin__tabs button', tab);
            await sleep(900);
          },
          close: async (page) => {
            await page.key('Escape');
            await sleep(400);
            await page.key('Escape');
          },
        },
      ]),
    ),
    // The character is of the highest level from here on.
    'phone-level': {
      open: async () => {
        await lab.control(`await lab.answer('stay', 1, 0)`);
        await sleep(600);
      },
      close: () => sleep(8000),
    },
    // With an open chat: the button is what counts.
    'phone-dead': {
      open: async (page) => {
        await page.pressOn('.chat__fold');
        await fall(page);
      },
      close: async (page) => {
        await chatGone(page);
        await wakeUp(page);
        await sleep(3000);
      },
    },
    // Always the last ones and with one size: the server ends.
    'phone-lost': {
      ends: true,
      open: async () => {
        await lab.control('setTimeout(() => process.exit(), 50)');
        await sleep(3000);
      },
    },
    'phone-lost-long': { ends: true, open: () => sleep(25_000) },
  };
}

/** What fingers do on a phone: one line per question, for a person to read. */
export async function phoneFingers(page, [width, height], safe = [0, 0, 0, 0]) {
  const state = () =>
    page.js(`(() => { const { view } = __ronnageRender; return { yaw: view.rig.currentYaw, distance: view.rig.currentDistance,
      x: view.self?.x ?? 0, z: view.self?.z ?? 0, zoom: visualViewport.scale }; })()`);
  const walked = (a, b) => Math.hypot(a.x - b.x, a.z - b.z).toFixed(1);
  const box = await page.at('.stick-area');
  say(
    `the stick: ${Math.round(box.width)}×${Math.round(box.height)}, ${Math.round(box.x - box.width / 2)} px from the left edge (${safe[3]} belong to the phone)`,
  );
  const [x, y] = [box.x, box.y + box.height / 4];
  let before = await state();
  const looks = (async () => {
    await sleep(900);
    return page.js(
      `document.querySelector('.stick')?.classList.contains('is-held') + ' ' + document.querySelector('.stick__ring')?.classList.contains('is-running')`,
    );
  })();
  await page.fingers([[0, x, y], [200, x + 20, y - 60], [1500, x + 20, y - 62]]); // prettier-ignore
  let after = await state();
  say(`the stick pushed far: walked ${walked(before, after)} m, held and running: ${await looks}`);
  await sleep(600);

  const attack = await page.at('[data-testid="touch-attack"]');
  const clicks = (selector) =>
    page.js(
      `globalThis.__clicks = 0; document.querySelector(${JSON.stringify(selector)}).addEventListener('click', () => __clicks++, true)`,
    );
  await clicks('[data-testid="touch-attack"]');
  before = await state();
  await page.fingers(
    [[0, x, y], [200, x + 60, y], [1300, x + 62, y]],
    [[700, attack.x, attack.y], [760, attack.x, attack.y]],
  ); // prettier-ignore
  after = await state();
  say(
    `„Útok“ tapped while the stick is held: ${await page.js('__clicks')} clicks, walked ${walked(before, after)} m`,
  );

  // Both thumbs in the free middle.
  const [left, right, middle] = [width * 0.42, width * 0.56, height * 0.72];
  before = await state();
  await page.fingers(
    [[0, left, middle], [500, left + 110, middle]],
    [[30, right, middle], [500, right + 110, middle]],
  ); // prettier-ignore
  await sleep(500);
  after = await state();
  say(
    `two dragged fingers: turned ${(after.yaw - before.yaw).toFixed(2)}, walked ${walked(before, after)} m, page zoom ${after.zoom}`,
  );
  before = after;
  // In steps, as fingers do: what it takes to begin moves nothing.
  const apart = (from, step) =>
    Array.from({ length: 11 }, (_, n) => [n * 50, from + n * step, middle]);
  await page.fingers(apart(left, -9), apart(right, 9));
  await sleep(500);
  after = await state();
  say(
    `two fingers apart: the camera from ${before.distance.toFixed(1)} to ${after.distance.toFixed(1)} m`,
  );

  for (const [name, selector] of [
    ['a skill under the thumb', '[data-testid="touch-skill-1"]'],
    ['the skill of the outer arc', '[data-testid="phone-skill"]'],
  ]) {
    const at = await page.at(selector);
    if (!at) {
      say(`${name}: there is none`);
      continue;
    }
    await page.fingers([[0, at.x, at.y], [700, at.x, at.y]]); // prettier-ignore
    await sleep(200);
    const card = await page.js(
      `(() => { const c = document.querySelector('.skill-card'); return c && [c.scrollHeight - c.clientHeight, c.querySelectorAll('.skill-card__chip').length]; })()`,
    );
    say(
      card
        ? `${name} held: its card with ${card[1]} others, ${card[0]} px of it out of sight`
        : `${name} held: no card`,
    );
    // `Escape` would open the menu as well. This is the lower edge of the stick, where neither a card nor a button is.
    await page.press({ x: width * 0.1, y: height * 0.96 });
    await sleep(300);
  }

  before = await state();
  await page.press({ x: width * 0.5, y: height * 0.8 });
  await sleep(1500);
  say(`a tap on the ground: walked ${walked(before, await state())} m`);
  await page.pressOn('.nav-minimap');
  await sleep(1500);
  const map = () => page.js(`document.querySelector('.world-atlas__scale-text')?.textContent`);
  const wide = await map();
  await page.fingers(apart(left, -9), apart(right, 9));
  await sleep(500);
  say(`two fingers apart on the map: its scale from ${wide} to ${await map()}`);
  await page.key('Escape');
  await sleep(500);
  await page.pressOn('[data-testid="phone-menu"]');
  await sleep(300);
  const drawer = await page.at('.phone-drawer');
  await page.press({ x: width * 0.5, y: height * 0.8 });
  await sleep(700);
  say(
    `the drawer: ${drawer ? 'open' : 'NOT open'}, after a tap beside it ${(await page.at('.phone-drawer')) ? 'STILL open' : 'gone'}`,
  );
}
