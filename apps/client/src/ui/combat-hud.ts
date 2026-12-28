/**
 * Combat part of the world HUD (M3 §7): own vitals, the target frame, the attack control and the
 * death overlay with the respawn button. All texts via i18n keys.
 * M4.8 (ADR 0025): sit / stand driven by `sit_state` (`rest-model.ts`; M4.9: the regeneration
 * indicator chip was removed, the seated label sits on the nameplate).
 * M4.8.1: the bottom vitals panel became a red HP orb (left), the action bar (attack, sit,
 * three empty skill slots; `action-bar.ts`) and a blue MP orb (right), with the level badge above
 * the bar centre. M4.9 (docs/milestones/M4.9.md §5.4–§5.5): the orbs became rune-crystal gauges
 * (`vital-gauge.ts`, styles/gauges.css) and the bar has ten slots (keys 1–9, 0).
 * M7 (docs/milestones/M7.md §9.4–§9.7): the configurable action bar (hotbar entries, skill slots
 * with cooldown sweep, GCD shading, no-mana tint, level lock), the own cast bar above the bar,
 * the own effect icons above the HP gauge and the target's cast bar and effect icons in the target
 * frame. Time-dependent parts are read from a `SkillHudSource` on every animation frame (cast
 * bars) and ten times a second (bar, effect rows).
 * M4.11 (docs/milestones/M4.11.md §3–§4, ADR 0043): the vitals became one row of two horizontal
 * mirrored bars above the action bar with the level medallion between them, and the window
 * buttons (`hud-menu.ts`: inventory, character, skills, map) continue the bar in one row on its
 * right. Low health (`LOW_HP_PCT`) also tints the screen edges red (`.low-hp-vignette`, behind
 * every HUD panel; static with reduced motion).
 * M4.13 (docs/milestones/M4.13.md §4.1): the vitals row spans the bar and the window buttons
 * (gauges.css `--row-width`), the medallion in its middle.
 * M4.18 (docs/milestones/M4.18.md §8): attack and sit stand in their own group left of the bar
 * (`basic-actions.ts`), the vitals row spans all three groups.
 * R2.1 (docs/milestones/R2.md §6, styles/fights.css): the shield on the bar of health, „Uhni!“ over the own cast bar.
 */
import type { ConBand } from '@ronnage/content-schema';
import { CON_BANDS, HOTBAR_PAGE_SLOTS } from '@ronnage/content-schema';
import type { SitStateMessage, VitalsMessage } from '@ronnage/protocol';
import type { FightWord } from '../fights/dodge-word';
import type { Translate } from '../i18n/translator';
import { primaryKeyText, type KeyBindings } from '../input/keymap';
import { isTouchMode } from '../input/touch-mode';
import {
  boundKeyText,
  createActionBar,
  initialActionBarState,
  type ActionBarState,
  type AttackStyle,
  type SkillBarContext,
} from './action-bar';
import { createBasicActions } from './basic-actions';
import { botSign } from './bot-sign';
import type { PlayerActions } from '../input/player-actions';
import { button, el } from './dom';
import type { DragLayer, DragPayload } from './drag';
import { createHudMenu, type HudMenu, type HudMenuItemId } from './hud-menu';
import { createCastBar, createEffectRow, type CastBarView } from './skill-hud';
import type { EffectIconModel, Timer } from '../skills/skill-state';
import { isFrameDue } from '../util/frame-pace';
import './styles/gauges.css';
import './styles/skills.css';
import './styles/fights.css';
import { targetOfLine, type TargetOf } from './target-model';
import { createTargetButtons, type TargetButtons } from './touch/target-buttons';
import { createVitalGauge } from './vital-gauge';

/** V1: a word that says „leave“, and one that says „get onto it“ (cs.dreams-ui.yaml). */
const WORD_KEYS: Readonly<Record<FightWord, string>> = {
  dodge: 'ui.fights.dodge',
  crust: 'ui.dream.onto_crust',
};

/** What the target frame shows. */
export interface TargetInfo {
  /** Display name (already translated for mobs). */
  name: string;
  level: number;
  hpPct: number;
  dead: boolean;
  kind: 'mob' | 'player';
  /** M4.5: difficulty band for the own level (mobs; null = none shown). */
  con: ConBand | null;
  /** M4.5: the mob attacks on sight. */
  aggressive: boolean;
  /** M4.5: who the mob attacks (null = nobody or not a mob). */
  targetOf: TargetOf | null;
  /** M4.19: a bot of the server. */
  bot?: boolean;
}

export interface CombatHudOptions {
  t: Translate;
  /** Attack button: auto-attack the current target. */
  attack: () => void;
  /** Death overlay button: return to town. */
  respawn: () => void;
  /** M4.8: the sit / stand button (the server decides, `sit_state` answers). */
  toggleSit: () => void;
  /** M4.8.1: icon of the attack slot (sword / staff); default melee. */
  attackStyle?: AttackStyle;
  /**
   * M7: a slot (0-based) was activated by a click; absent = attack / sit slots call `attack` /
   * `toggleSit` (the M4.8.1 behaviour).
   */
  activateSlot?: (slot: number) => void;
  /** M7: right click on a slot (clear it). */
  clearSlot?: (slot: number) => void;
  /** M7: something dropped onto a slot (skill book row or another slot). */
  dropOnSlot?: (slot: number, payload: DragPayload) => void;
  /** M4.16: dragging of this world visit (`ui/drag`). */
  drag?: DragLayer;
  /** M7: number of bar slots (`balance.skills.hotbar_slots`; default `ACTION_BAR_SLOTS`, 10). */
  slots?: number;
  /** M4.11: a window button next to the bar was clicked (absent = the buttons do nothing). */
  openWindow?: (id: HudMenuItemId) => void;
  /** M6.7: what the buttons beside the target frame order (clear it, the menu of a player); only for fingers. */
  actions?: Pick<PlayerActions, 'clearTarget' | 'playerMenu'>;
}

/** M6.7: buttons elsewhere that show the same state as the bar (attack, target, seated, dead). */
export interface BarView {
  /** After every change and ten times a second while timers run: write only what differs. */
  render(state: Readonly<ActionBarState>): void;
}

/** What the frame of a beaten target says of one who does not simply lie there. */
const GONE = {
  flees: 'ui.combat.target_fled',
  fades: 'ui.encounter.target_faded',
  lies: 'ui.lamp.fight.target_lies',
  stills: 'ui.shoals.stone.target',
  sleeps: 'ui.dream.target',
  kneels: 'ui.trials.armour.target',
  listens: 'ui.trials.stag.target',
} as const;

/** M7: time-dependent skill state, read by the HUD while it animates. */
export interface SkillHudSource {
  /** Running cooldowns, the GCD and the own cast's skill at `nowMs`. */
  timers(nowMs: number): {
    cooldowns: Readonly<Record<string, Timer>>;
    gcd: Timer | null;
    casting: string | null;
    /** M4.16: skill the character walks into range for. */
    approaching?: string | null;
    /** R2.1: skills whose moment it is. */
    calls?: readonly string[];
    /** R2.2: skills the target is not ready for yet. */
    waits?: readonly string[];
    /** R3: runes that a changed button counts. */
    points?: Readonly<Record<string, number>>;
  };
  ownCast(nowMs: number): CastBarView | null;
  selfEffects(nowMs: number): EffectIconModel[];
  targetEffects(nowMs: number): EffectIconModel[];
  targetCast(nowMs: number): CastBarView | null;
  /** R2.1: damage the own shield still takes, 0 = none. */
  shield?(nowMs: number): number;
  /** R2.1: the word that is wanted now: `dodge` = „Uhni!“, V1 `crust` = „Na kůru!“. */
  word?(nowMs: number): FightWord | null;
  /** R2.2: the beaten target is one who runs off, (R2.4) goes out like a fire (`goesHow`) (R3) is a shadow or (V1) a dream, so nobody calls it lifeless. */
  targetGoes?(): keyof typeof GONE | null;
}

export interface CombatHud {
  readonly elements: HTMLElement[];
  /** M4.11: the window buttons right of the action bar (keys, pressed state). */
  readonly hudMenu: HudMenu;
  setVitals(vitals: VitalsMessage): void;
  /**
   * Level of the own character shown in the medallion (M4, from `progress`); M4.11 round 3: with
   * the XP of the level (`xp`, `xpToNext`; 0 = top level) the tooltip names both.
   */
  setLevel(level: number, xp?: { xp: number; xpToNext: number }): void;
  setTarget(target: TargetInfo | null): void;
  /** HN, PV1: the target is shown somewhere else (the banner of its fight), so its panel is away. */
  setTargetElsewhere(away: boolean): void;
  /** R3: „Strážce · Hradba“ of the selected player, null = nothing to say. */
  setTargetBranch(text: string | null): void;
  /** P4: what the bar of the target counts when it is no health (the voice of a stone), null = nothing to say. */
  setTargetBarName(text: string | null): void;
  setAutoAttacking(active: boolean): void;
  /** M4.8: the last `sit_state` (null = none yet in this room). */
  setSitState(state: SitStateMessage | null): void;
  /** Keys of attack and sit: caps and tooltips of their buttons (M4.18), hints of old bar slots. */
  setActionKeys(bindings: KeyBindings): void;
  /** M7: hotbar entries, slot keys, catalog, known skills, level (re-renders the bar). */
  setSkillContext(context: SkillBarContext): void;
  /** M7: where cooldowns, casts and effects are read from (null = none: static bar). */
  setSkillSource(source: SkillHudSource | null): void;
  /** M6.7: one more view of the state of the bar, drawn at once. Returns how to take it away. */
  addView(view: BarView): () => void;
  /** M7: the current bar entries (what a slot key activates). */
  readonly entries: ActionBarState['entries'];
  /**
   * Shows the death overlay; `killedBy` is the killer's display name if known, `line` (M4.18) a whole sentence instead
   * (the ground did it).
   */
  showDeath(killedBy: string | null, line?: string): void;
  hideDeath(): void;
  readonly deathShown: boolean;
}

/**
 * M4.11 round 3: tooltip and accessible name of the level medallion: "Úroveň 3 · zkušenosti
 * 120 / 400", on the top level (`xpToNext` 0) "Úroveň 20 (nejvyšší)", without XP data the M4.11
 * "Úroveň postavy: 3".
 */
export function levelMedallionTooltip(
  t: Translate,
  level: number,
  xp?: { xp: number; xpToNext: number },
): string {
  if (!xp) return t('ui.action_bar.level_label', { level });
  if (!(xp.xpToNext > 0)) return t('ui.hud_level.tooltip_max', { level });
  return t('ui.hud_level.tooltip', {
    level,
    xp: Math.max(0, Math.round(xp.xp)),
    next: Math.round(xp.xpToNext),
  });
}

/** Fill of a bar in percent (0..100), 0 for a non-positive maximum. */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(value)) return 0;
  return Math.min(Math.max((value / max) * 100, 0), 100);
}

function bar(className: string, label: string) {
  const fill = el('div', { className: 'bar__fill' });
  const value = el('span', { className: 'bar__value' });
  const name = el('span', { className: 'bar__label', text: label });
  const element = el('div', { className: `bar ${className}` }, fill, name, value);
  return { element, fill, value, label: name };
}

export function createCombatHud(options: CombatHudOptions): CombatHud {
  const { t } = options;

  const hp = createVitalGauge('hp', t);
  const mp = createVitalGauge('mp', t);
  const slots: ActionBarState = initialActionBarState(
    options.attackStyle ?? 'melee',
    options.slots,
  );
  const activate = (slot: number) => {
    if (options.activateSlot) {
      options.activateSlot(slot);
      return;
    }
    const entry = slots.entries[slot];
    if (entry?.type === 'action') (entry.id === 'attack' ? options.attack : options.toggleSit)();
  };
  const actionBar = createActionBar({
    t,
    activate,
    ...(options.clearSlot ? { clear: options.clearSlot } : {}),
    ...(options.dropOnSlot ? { drop: options.dropOnSlot } : {}),
    ...(options.drag ? { drag: options.drag } : {}),
    ...(options.slots ? { slots: options.slots } : {}),
  });
  // M7: own cast bar (above the vitals), own effects (above the HP bar), target cast + effects.
  const ownCast = createCastBar(t, 'own');
  const selfEffects = createEffectRow(t, 'self');
  const targetCast = createCastBar(t, 'target');
  const targetEffects = createEffectRow(t, 'target');
  // M4.11: the level medallion between the two bars. Round 3: a small "Úr." caption over the
  // number (a bare "1" right above slot 1 read as a key hint) and a tooltip with the XP.
  const ownLevelValue = el('span', { className: 'action-bar__level-value' });
  const ownLevel = el(
    'span',
    { className: 'action-bar__level', attrs: { role: 'img', 'data-testid': 'level-medallion' } },
    el('span', {
      className: 'action-bar__level-caption',
      text: t('ui.hud_level.short'),
      attrs: { 'aria-hidden': 'true' },
    }),
    ownLevelValue,
  );
  ownLevel.hidden = true;
  // R2.1: hung on the vitals over the place of the own cast bar, so nothing moves when it comes and no cast moves it.
  const dodge = el('div', {
    className: 'dodge-word',
    text: t(WORD_KEYS.dodge),
    attrs: { role: 'alert', 'data-hud-solid': '' },
  });
  dodge.hidden = true;
  let word: FightWord = 'dodge';
  const showWord = (next: FightWord | null) => {
    if (next !== null && next !== word) {
      word = next;
      dodge.textContent = t(WORD_KEYS[next]);
      dodge.classList.toggle('dodge-word--crust', next === 'crust');
    }
    if (dodge.hidden === (next !== null)) dodge.hidden = next === null;
  };
  const vitals = el(
    'div',
    { className: 'vitals', attrs: { 'data-testid': 'vitals' } },
    hp.element,
    ownLevel,
    mp.element,
    dodge,
  );
  const basics = createBasicActions({ t, attack: options.attack, toggleSit: options.toggleSit });
  // M4.11: window buttons right of the bar (the App toggles the panels).
  const hudMenu = createHudMenu({ t, activate: (id) => options.openWindow?.(id) });
  // M4.9: the M4.8 rest chip ("Odpočíváš (regenerace ×N)") is gone; a seated character shows
  // "Odpočíváš" / "Odpočívá" on its nameplate (render/players.ts, `sittingLabelKey`).
  const own = el(
    'div',
    { className: 'combat-hud', attrs: { 'data-testid': 'combat-hud' } },
    basics.element,
    el('div', { className: 'combat-hud__center' }, ownCast.element, vitals, actionBar.element),
    hudMenu.element,
    hp.note,
    selfEffects.element,
  );

  const targetName = el('strong', { className: 'target__name' });
  const targetLevel = el('span', { className: 'target__level' });
  const targetBar = bar('bar--target', '');
  const targetDead = el('span', { className: 'target__dead', text: t('ui.combat.target_dead') });
  // M4.5: aggression marker (glyph from controls.css), target of target.
  const targetAggro = el('span', {
    className: 'target__aggro',
    attrs: {
      role: 'img',
      'aria-label': t('ui.target.aggressive'),
      title: t('ui.target.aggressive'),
    },
  });
  targetAggro.hidden = true;
  const targetOf = el('span', { className: 'target__of' });
  targetOf.hidden = true;
  // M4.19: „Pocestný“, on one line with the target of the target.
  const targetBotHint = el('span', {
    className: 'target__bot-hint',
    text: t('ui.bots.target_hint'),
  });
  const targetSign = botSign(t);
  targetSign.setAttribute('aria-hidden', 'true'); // the word stands next to it
  const targetBot = el(
    'span',
    { className: 'target__bot', attrs: { 'data-testid': 'target-bot' } },
    targetSign,
    el('span', { text: t('ui.bots.name') }),
    targetBotHint,
  );
  targetBot.hidden = true;
  // R3: on the same line, and it gives way to the target of the target.
  const targetBranch = el('span', { className: 'target__branch' });
  targetBranch.hidden = true;
  let branchText: string | null = null;
  const targetLine = el('div', { className: 'target__line' }, targetBot, targetBranch, targetOf);
  targetLine.hidden = true;
  // R2.1: one row for both, always kept (styles/fights.css): in a fight the cast lies over „Cílí na tebe!“ and nothing jumps.
  const targetNow = el('div', { className: 'target__now' }, targetLine, targetCast.element);
  const target = el(
    'div',
    { className: 'hud__panel hud__target', attrs: { 'aria-live': 'polite' } },
    el('div', { className: 'target__head' }, targetAggro, targetName, targetLevel),
    targetBar.element,
    targetDead,
    targetNow,
    targetEffects.element,
  );
  target.hidden = true;
  /** Somebody he aims at, or the sign of a bot. */
  let ofShown = false;
  let hasTarget = false;
  let elsewhere = false;
  const showBranch = () => {
    targetBranch.textContent = branchText ?? '';
    targetBranch.hidden = branchText === null || ofShown;
    targetLine.hidden = !ofShown && branchText === null;
  };
  let targetButtons: TargetButtons | null = null;

  const deathText = el('p', { className: 'death__text' });
  const respawnButton = button(
    t('ui.death.respawn'),
    options.respawn,
    'button button--primary death__respawn',
  );
  const death = el(
    'div',
    { className: 'hud__panel hud__death', attrs: { role: 'alertdialog' } },
    el('h2', { className: 'death__title', text: t('ui.death.title') }),
    deathText,
    el('p', { className: 'death__hint', text: t('ui.death.hint') }),
    respawnButton,
  );
  death.hidden = true;

  // M4.9: the real slot count for the bar width (gauges.css `--bar-width`), of one page.
  own.style.setProperty('--bar-slots', String(Math.min(slots.entries.length, HOTBAR_PAGE_SLOTS)));
  const unbound = t('ui.keybind.unbound');
  let source: SkillHudSource | null = null;
  const views = new Set<BarView>([basics]);
  const render = () => {
    if (source) Object.assign(slots, source.timers(performance.now()));
    actionBar.render(slots);
    for (const view of views) view.render(slots);
    own.classList.toggle('combat-hud--attacking', slots.autoAttacking && !slots.dead);
    own.classList.toggle('combat-hud--sitting', slots.sitState?.sitting === true && !slots.dead);
    own.classList.toggle('combat-hud--dead', slots.dead);
  };
  render();

  // M7: the animation loop (cast bars every frame, bar and effect rows ten times a second). It
  // runs while the HUD is in the document and stops for good once it was removed.
  const SLOW_MS = 100;
  let lastSlow = Number.NEGATIVE_INFINITY;
  let mounted = false;
  let wasActive = false;
  let waited = '|';
  const frame = (time = 0) => {
    if (own.isConnected) mounted = true;
    else if (mounted) return;
    const now = performance.now();
    if (source && isFrameDue(time)) {
      ownCast.set(source.ownCast(now), slots.catalog);
      targetCast.set(target.hidden ? null : source.targetCast(now), slots.catalog);
      hp.setShield(source.shield?.(now) ?? 0);
      showWord(source.word?.(now) ?? null);
      if (now - lastSlow >= SLOW_MS) {
        lastSlow = now;
        const timers = source.timers(now);
        const active =
          timers.gcd !== null ||
          timers.casting !== null ||
          (timers.approaching ?? null) !== null ||
          (timers.calls?.length ?? 0) > 0 ||
          Object.keys(timers.cooldowns).length > 0;
        const waits = `${timers.waits?.join() ?? ''}|${Object.values(timers.points ?? {}).join()}`;
        // Re-render while timers run and once more when they stopped (clears the sweep).
        if (active || wasActive || waits !== waited) render();
        wasActive = active;
        waited = waits;
        selfEffects.set(source.selfEffects(now), slots.catalog);
        targetEffects.set(target.hidden ? [] : source.targetEffects(now), slots.catalog);
      }
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);

  // Low health: a faint red edge around the screen (behind the HUD panels, never takes input).
  const vignette = el('div', { className: 'low-hp-vignette', attrs: { 'aria-hidden': 'true' } });

  return {
    elements: [vignette, own, target, death],
    hudMenu,
    setVitals(vitals) {
      hp.set(vitals.hp, vitals.maxHp);
      mp.set(vitals.mp, vitals.maxMp);
      slots.mp = vitals.mp;
      render();
      const low = hp.model?.low === true;
      own.classList.toggle('combat-hud--low-hp', low);
      vignette.classList.toggle('low-hp-vignette--on', low);
    },
    setLevel(level, xp) {
      ownLevel.hidden = false;
      ownLevelValue.textContent = String(level);
      ownLevel.title = levelMedallionTooltip(t, level, xp);
      ownLevel.setAttribute('aria-label', ownLevel.title);
    },
    setTarget(info) {
      slots.hasTarget = info !== null;
      slots.attackable = info !== null && info.kind === 'mob' && !info.dead;
      slots.targetDead = info?.dead === true;
      render();
      hasTarget = info !== null;
      target.hidden = !hasTarget || elsewhere;
      if (!info) return;
      if (options.actions && isTouchMode()) {
        targetButtons ??= createTargetButtons(t, options.actions, target);
        targetButtons.show(info);
      }
      target.dataset.kind = info.kind;
      targetName.textContent = info.name;
      targetLevel.textContent = t('ui.combat.nameplate_level', { level: info.level });
      for (const band of CON_BANDS) {
        targetLevel.classList.toggle(`target__level--con-${band}`, info.con === band);
      }
      if (info.con) {
        const label = t('ui.target.con_label', { band: t(`ui.target.con.${info.con}`) });
        targetLevel.title = label;
        targetLevel.setAttribute('aria-label', `${targetLevel.textContent}, ${label}`);
      } else {
        targetLevel.removeAttribute('title');
        targetLevel.removeAttribute('aria-label');
      }
      targetAggro.hidden = !info.aggressive;
      const ofLine = info.dead ? null : targetOfLine(info.targetOf);
      targetOf.hidden = ofLine === null;
      targetOf.textContent = ofLine ? t(ofLine.key, ofLine.params) : '';
      targetOf.classList.toggle('target__of--self', info.targetOf?.kind === 'self');
      targetBot.hidden = !info.bot;
      targetBotHint.hidden = ofLine !== null;
      ofShown = ofLine !== null || info.bot === true;
      showBranch();
      targetBar.fill.style.width = `${barPercent(info.hpPct, 100)}%`;
      targetBar.value.textContent = t('ui.combat.bar_value', {
        value: Math.round(info.hpPct),
        max: 100,
      });
      targetDead.hidden = !info.dead;
      if (info.dead) {
        const how = source?.targetGoes?.();
        targetDead.textContent = t(how ? GONE[how] : 'ui.combat.target_dead');
      }
      targetBar.element.hidden = info.dead;
    },
    setTargetElsewhere(away) {
      if (elsewhere === away) return;
      elsewhere = away;
      target.hidden = !hasTarget || elsewhere;
    },
    setTargetBranch(text) {
      if (branchText === text) return;
      branchText = text;
      showBranch();
    },
    setTargetBarName(text) {
      targetBar.label.textContent = text ?? '';
    },
    setAutoAttacking(active) {
      slots.autoAttacking = active;
      render();
    },
    setSitState(state) {
      slots.sitState = state;
      render();
    },
    setActionKeys(bindings) {
      basics.setKeys(bindings);
      slots.attackKey = boundKeyText(primaryKeyText(bindings, 'attack', t), unbound);
      slots.sitKey = boundKeyText(primaryKeyText(bindings, 'sit', t), unbound);
      render();
    },
    setSkillContext(context) {
      const { slotKeys, skillBookKey, ...rest } = context;
      Object.assign(slots, rest);
      if (slotKeys) slots.slotKeys = slotKeys.map((key) => boundKeyText(key, unbound));
      if (skillBookKey !== undefined) slots.skillBookKey = boundKeyText(skillBookKey, unbound);
      render();
    },
    setSkillSource(next) {
      source = next;
      if (!next) {
        slots.cooldowns = {};
        slots.gcd = null;
        slots.casting = null;
        slots.approaching = null;
        ownCast.set(null, slots.catalog);
        targetCast.set(null, slots.catalog);
        selfEffects.set([], slots.catalog);
        targetEffects.set([], slots.catalog);
        hp.setShield(0);
        showWord(null);
      }
      render();
    },
    addView(view) {
      views.add(view);
      view.render(slots);
      return () => void views.delete(view);
    },
    get entries() {
      return slots.entries;
    },
    showDeath(killedBy, line) {
      slots.dead = true;
      render();
      deathText.textContent =
        line ??
        (killedBy === null ? t('ui.death.killed') : t('ui.death.killed_by', { name: killedBy }));
      if (death.hidden) {
        death.hidden = false;
        respawnButton.focus();
      }
    },
    hideDeath() {
      slots.dead = false;
      render();
      death.hidden = true;
    },
    get deathShown() {
      return !death.hidden;
    },
  };
}
