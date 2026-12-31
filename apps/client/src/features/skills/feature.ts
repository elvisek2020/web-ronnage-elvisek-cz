/**
 * The own skills (M7, ADR 0031/0032, docs/modules/client-skills.md): what is known, the bar, cooldowns, the own cast, effects of
 * the own character and of the target, the skill book. `skills/skill-state.ts` holds it, the HUD and the book show it.
 */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { ESCAPE_ORDER, oneWindow } from '../../host/parts';
import { BAG, PLAYER_ACTIONS, QUEST_CASTING, QUEST_GUIDE, STEERING } from '../../host/tokens';
import { isKeyboardWidget, isTypingTarget } from '../../input';
import { HOTBAR_KEY_ACTIONS, type KeyActionId } from '../../input/keymap';
import { bindPageKey, pageKeyName } from '../../input/page-key';
import { isPhoneMode } from '../../input/phone-mode';
import {
  toCast,
  toCastEnd,
  toCooldowns,
  toHotbar,
  toHotbarRejected,
  toSkillApproach,
  toSkillRejected,
  toSkills,
} from '../../net/skill-messages';
import { renderCatalog } from '../../render/assets/catalog';
import { BarPages, pagesOf, secondPageLevel, setSecondPageNeeded } from '../../skills/bar-pages';
import { SkillClientState } from '../../skills/skill-state';
import { attackStyleOf } from '../../ui/action-bar';
import { SIT_STAND_FIRST_KEY } from '../../ui/rest-model';
import { createSkillBook } from '../../ui/skill-book';
import { createPlacePicker } from '../../ui/touch/phone/place-picker';
import { ANSWERS } from '../answers/public';
import { OWN_STATS } from '../combat/public';
import { FIGHTS } from '../fights/public';
import { createBar } from './bar';
import { createHudSource } from './hud-source';
import { createNewSkills } from './new-skills';
import { SKILLS } from './public';
import { createSkillUse } from './use-skill';

/** R3: how long a button that is another one, or ready again before its time, lights up (ms; `answer-flash` in answers.css). */
const FLASH_MS = 1000;

export const skillsFeature = defineClientFeature({
  id: 'skills',
  after: ['answers'],
  create(ctx) {
    const { character, hud, intents, items, keyText, me, notice, settings, t, world } = ctx;
    const bag = ctx.use(BAG);
    const quests = ctx.use(QUEST_GUIDE);
    const steering = ctx.use(STEERING);
    const answers = ctx.use(ANSWERS);
    const formOf = (place: string) => answers.formOf(place);
    const deeperOf = (form: string) => answers.deeperOf(form); // P6
    const state = new SkillClientState(ctx.skillCatalog, character.classId);
    /** Entities with a ring of a root. */
    const rooted = new Set<number>();
    /**
     * The movement keys ended because nobody can walk: `waiting` until the own effects show a root (`effects` may come
     * before or after the `steer_ack`), `rooted` while it lasts; once it is lifted, held keys walk on (M7 §9.10).
     */
    let restart: 'none' | 'waiting' | 'rooted' = 'none';

    const pages = new BarPages(pagesOf(state.slotCount), (page) =>
      hud.combat.setSkillContext({ page }),
    );
    const pageKeyText = () => pageKeyName(settings.get().controls.bindings, t);
    const fresh = createNewSkills(
      ctx,
      state,
      quests,
      () => ({
        slots: HOTBAR_KEY_ACTIONS.map(keyText),
        page: pageKeyText(),
      }),
      formOf,
    );
    const useSkill = createSkillUse(ctx, state, steering, formOf);
    const press = (skillId: string) => {
      fresh.used(skillId);
      useSkill(skillId);
    };
    const bar = createBar({
      ctx,
      state,
      pages,
      bag,
      actions: ctx.use(PLAYER_ACTIONS),
      useSkill: press,
      shown: () => barShown(),
    });
    // The bar of a phone lies under every window: „Na lištu“ of the book and of the bag asks for the place.
    const picker = isPhoneMode()
      ? createPlacePicker({
          t,
          screen: hud.element,
          combat: hud.combat,
          place(slot, entry, name) {
            if (!me.online) return;
            bar.drop(slot, { entry });
            notice('ui.phone_bar.placed', { name });
          },
          clear: (slot) => bar.clear(slot),
        })
      : null;
    if (picker) bar.add = (entry) => picker.open(entry);
    const book = createSkillBook({
      t,
      addToBar: (entry) => bar.add(entry),
      drag: hud.drag,
      close: () => toggleBook(),
      ...(answers.strip ? { head: answers.strip } : {}),
    });
    hud.mountSkillBook(book.element);

    /** The class skills, the learned ones and where they lie on the bar. */
    const refreshBook = () => {
      if (!book.shown) return;
      book.update({
        catalog: state.catalog,
        classId: character.classId,
        attackStyle: attackStyleOf(character.classId, renderCatalog()?.classes),
        known: state.known,
        level: me.level,
        hotbar: state.hotbar,
        formOf,
        deeperOf,
        keys: { attack: keyText('attack'), sit: keyText('sit') },
        items: { items: bag.model.entries(), catalog: items },
        // An open book follows with its next change: a buff that ends must not build it anew under a finger that carries something.
        own: ctx.find(OWN_STATS)?.now() ?? null,
      });
    };
    const toggleBook = () => {
      ctx.windows.makeWay('skills');
      if (book.toggle()) {
        refreshBook();
        ctx.windows.opened('skills');
      } else ctx.windows.closed('skills');
    };
    const barShown = () => {
      hud.combat.setSkillContext({ entries: state.hotbar });
      refreshBook();
    };
    /** Keys under the places, and the one of the book in the hint of an empty place. */
    const showKeys = () => {
      const text = (action: KeyActionId) => keyText(action) ?? t('ui.keybind.unbound');
      hud.combat.setSkillContext({
        slotKeys: HOTBAR_KEY_ACTIONS.map(text),
        skillBookKey: text('skill_book'),
        pageKey: pageKeyText(),
      });
      refreshBook(); // it names the keys of attack and sit
    };
    /** Item slots of the bar follow the bag (counts, first stack). */
    const showItems = () =>
      hud.combat.setSkillContext({ items: { items: bag.model.entries(), catalog: items } });

    // R3: buttons that light up once.
    let dark: ReturnType<typeof setTimeout> | null = null;
    const flash = (places: readonly string[]) => {
      if (dark !== null) clearTimeout(dark);
      dark = places.length > 0 ? setTimeout(() => flash([]), FLASH_MS) : null;
      hud.combat.setSkillContext({ flash: places });
    };
    const noAnswers = answers.onChange(({ places, isNews }) => {
      if (places.length === 0) return;
      hud.combat.setSkillContext({ formOf, deeperOf });
      refreshBook();
      if (isNews) flash(places);
    });

    hud.combat.setSkillContext({
      catalog: state.catalog,
      entries: state.hotbar,
      known: null,
      level: character.level,
      turnPage(page, how) {
        if (how === 'keep') pages.keep(page);
        else pages.carry(how === 'carry' ? page : null);
      },
    });
    const secondFrom = secondPageLevel(state.catalog, character.classId);
    /** The guide and „Prsty“ say nothing of the second page to whom it is of no use yet. */
    const levelIs = (level: number) =>
      setSecondPageNeeded(pages.count > 1 && secondFrom !== null && level >= secondFrom);
    levelIs(character.level);
    /** R2.1: the key of the other page (`input/page-key.ts`); a bar of one page needs none. */
    const pageKey =
      pages.count > 1
        ? bindPageKey(window, document, {
            bindings: () => settings.get().controls.bindings,
            ready: ctx.ready,
            held: (on) => pages.hold(on),
            isTyping: isTypingTarget,
            isWidget: isKeyboardWidget,
          })
        : null;
    showKeys();
    showItems();
    hud.combat.setSkillSource(
      createHudSource(
        ctx,
        state,
        bag,
        ctx.use(QUEST_CASTING),
        () => ctx.find(FIGHTS)?.casts ?? null,
        answers,
      ),
    );
    let { bindings } = settings.get().controls;
    const stops = [
      bag.model.subscribe(showItems),
      settings.subscribe(({ controls }) => {
        if (controls.bindings === bindings) return;
        ({ bindings } = controls);
        showKeys();
      }),
    ];
    ctx.provide(SKILLS, {
      catalog: state.catalog,
      bar,
      use: press,
      toggleBook,
      cooldown: (skillId) => state.cooldownOf(skillId, performance.now()),
      get moveFactor() {
        return state.moveFactor;
      },
      helping: () => state.helping(performance.now()),
      steeringHeld() {
        restart = state.rooted(me.id, performance.now()) ? 'rooted' : 'waiting';
      },
      obeying: (nowMs) =>
        state.approach !== null || state.castAt(nowMs) !== null || state.rooted(me.id, nowMs),
    });

    const setRooted = (entity: number, on: boolean) => {
      if (on === rooted.has(entity)) return;
      if (on) rooted.add(entity);
      else rooted.delete(entity);
      world?.setRooted(entity, on);
    };

    const own = oneWindow(
      { id: 'skills', group: 'large', isOpen: () => book.shown, close: () => book.hide() },
      toggleBook,
    );
    return {
      ...own,
      ...(picker && {
        escape: [
          { order: ESCAPE_ORDER.question, active: () => picker.isOpen, run: () => picker.close() },
          ...(own.escape ?? []),
        ],
      }),
      messages: {
        skills: on(toSkills, (message) => {
          const learned = state.setKnown(message.known);
          hud.combat.setSkillContext({ known: state.known });
          refreshBook();
          // The default bar follows what is known until the stored one is here.
          if (!state.hotbarFromServer) barShown();
          // Skills unlocked by a level-up (the first list of a room is the state after spawn).
          fresh.learned(learned);
        }),
        cooldowns: on(toCooldowns, (message) => {
          const early = state.setCooldowns(message, performance.now());
          if (early.length > 0 && answers.now()) flash(early);
        }),
        skill_rejected: on(toSkillRejected, ({ i18nKey }) => {
          // M4.16: seated and out of reach: the hint with the sit key.
          if (i18nKey === SIT_STAND_FIRST_KEY) ctx.walk.standFirst();
          else notice(i18nKey);
        }),
        // M4.16: the server walks the character into the range of a skill (its `path` comes next), or that is over. An
        // answer from before a newer intent of the player is ignored.
        skill_approach: on(toSkillApproach, ({ approach }) => {
          if (approach && intents.isOld(approach.seq)) return;
          state.approach = approach;
          if (approach) intents.began('skill_walk', approach.seq);
        }),
        cast: on(toCast, (message) => {
          state.startCast(message, performance.now());
          if (message.castMs > 0) intents.began('cast');
        }),
        cast_end: on(toCastEnd, (message) => state.endCast(message, performance.now())),
        hotbar: on(toHotbar, ({ slots }) => {
          const arrived = state.setHotbar(slots);
          barShown();
          fresh.arrived(arrived);
        }),
        hotbar_rejected: on(toHotbarRejected, ({ slot, i18nKey }) => {
          state.hotbarRejected(slot);
          barShown();
          notice(i18nKey);
        }),
      },
      hears: {
        effects(message) {
          const now = performance.now();
          const before = state.moveFactor;
          state.setEffects(message, now, me.id);
          const held = state.rooted(message.entity, now);
          setRooted(message.entity, held);
          if (message.entity !== me.id) return;
          // M7 §9.10: a slow changes the predicted speed; a lifted root lets held keys go on.
          if (steering.active && state.moveFactor !== before) steering.speedChanged();
          if (held && restart === 'waiting') restart = 'rooted';
          else if (!held && restart === 'rooted') {
            restart = 'none';
            if (!me.dead) steering.resume();
          }
        },
        died() {
          picker?.close();
          // The server says `cast_end died` too.
          state.cast = null;
          state.approach = null;
          restart = 'none';
        },
      },
      bodyGone: (id) => void rooted.delete(id),
      targetChanged(id) {
        // The server sends the effects of the new target; the list and the ring of the old one go.
        state.keepEffectsOf(me.id, id);
        for (const entity of [...rooted])
          if (entity !== me.id && entity !== id) setRooted(entity, false);
      },
      // A cast that ended during a drop sent no `cast_end` we could receive; one that still runs comes back.
      selfReady: () => state.resyncOwner(),
      // Everything comes again from the new room.
      roomChanged() {
        picker?.close();
        state.resetRoom();
        fresh.forget();
        rooted.clear();
        restart = 'none';
        hud.combat.setSkillContext({ entries: state.hotbar, known: null });
        refreshBook();
      },
      // Locks on the bar and in the book (until `skills` arrives).
      frame() {
        pageKey?.check();
        fresh.check();
      },
      levelChanged(level) {
        levelIs(level);
        hud.combat.setSkillContext({ level });
        refreshBook();
      },
      dispose() {
        picker?.close();
        bar.dispose();
        pageKey?.dispose();
        fresh.forget();
        setSecondPageNeeded(false);
        noAnswers();
        if (dark !== null) clearTimeout(dark);
        for (const stop of stops) stop();
      },
    };
  },
});
