/**
 * The buttons under the right thumb: attack, next target, take or talk, stop (docs/modules/client-touch.md „Tlačítka pod
 * palci“). They order what the keys order (`PLAYER_ACTIONS`) and show the state of the bar (`CombatHud.addView`). „Vzít“
 * and „Stát“ come and go in their places, nothing else moves.
 */
import type { Ground, Keys } from '../../host/parts';
import { KEY_ORDER } from '../../host/parts';
import { DROPS, PLAYER_ACTIONS } from '../../host/tokens';
import { timerFraction } from '../../skills/skill-state';
import type { ActionBarState } from '../action-bar';
import { actionArt } from '../art-icon';
import { basicActionModel, basicActionTooltip } from '../basic-actions';
import { el } from '../dom';
import { HOLD_MS } from '../drag/contracts';
import { touchIcon, type TouchIconName } from './icons';
import type { TouchPart } from './part';
import { pressable, setAttr } from './press';
import './action-grid.css';

/** A walk to a place farther than this (m) has a button that ends it. */
export const LONG_WALK_M = 20;
/** „Vzít“ held shows the names of all drops for this long (ms). */
export const LABELS_SHOWN_MS = 3000;
/** The click that comes after a hold is no order (ms after the finger is up). */
const AFTER_HOLD_MS = 500;
/** How often it is asked what is at hand (ms). */
const LOOK_MS = 100;

/** What `F` would do now, as the button says it. */
export type GrabKind = 'use' | 'talk' | 'read' | 'take';

/** `App.pickupOrTalk` in words: first what the features offer, by its place in their order, then an own drop. */
export function grabKind(keys: Pick<Keys, 'taken'>, dropNear: () => boolean): GrabKind | null {
  if (keys.taken(KEY_ORDER.person)) return 'use';
  if (keys.taken(KEY_ORDER.place)) return 'talk';
  if (keys.taken(KEY_ORDER.in_sight)) return 'read';
  if (keys.taken(Number.POSITIVE_INFINITY)) return 'use';
  return dropNear() ? 'take' : null;
}

/**
 * Is there a long walk to end? Once shown for a place it stays until the character is there: a button that goes away
 * under the thumb would let the tap through to the ground.
 */
export class LongWalk {
  private to: Ground | null = null;
  private long = false;

  at(from: Ground | null, to: Ground | null): boolean {
    const same = to !== null && this.to !== null && to.x === this.to.x && to.z === this.to.z;
    this.to = to && { x: to.x, z: to.z };
    if (to === null || from === null) this.long = false;
    else this.long = (same && this.long) || Math.hypot(to.x - from.x, to.z - from.z) > LONG_WALK_M;
    return this.long;
  }
}

type RoundId = 'attack' | 'next' | 'take' | 'stop';
interface Round {
  readonly button: HTMLButtonElement;
  readonly face: HTMLElement;
  readonly word: HTMLElement;
}

/** Comes or goes in its place. `data-hud-solid` only while it is there: the names of the world go from under it. */
function show({ button }: Round, on: boolean): void {
  button.classList.toggle('is-off', !on);
  setAttr(button, 'data-hud-solid', on ? '' : null);
}

export const actionGrid: TouchPart = (ctx) => {
  const { t, me } = ctx;
  const actions = ctx.use(PLAYER_ACTIONS);
  const drops = ctx.use(DROPS);

  const round = (id: RoundId, label: string, run: () => void, picture?: TouchIconName): Round => {
    const face = el(
      'span',
      { className: 'round__face' },
      picture && touchIcon(picture, 'round__icon'),
    );
    const word = el('span', { className: 'round__word', text: label });
    const button = el(
      'button',
      {
        className: `round round--${id}`,
        attrs: { type: 'button', 'data-testid': `touch-${id}`, 'data-hud-solid': '' },
      },
      face,
      word,
    );
    pressable(button, run);
    return { button, face, word };
  };

  // --- attack -----------------------------------------------------------------------------------------------
  let refusal: string | null = null;
  const attack = round('attack', t('ui.basics.attack'), () => {
    if (refusal === null) actions.attack();
    else ctx.notice(refusal);
  });
  const sweep = el('span', { className: 'round__sweep', attrs: { 'aria-hidden': 'true' } });
  sweep.hidden = true;
  attack.button.append(sweep);
  const next = round('next', t('ui.touch.next_target'), () => actions.nextTarget(), 'sight');

  // --- take, talk, use, read ----------------------------------------------------------------------------------
  /** When the finger of a hold was lifted, `Infinity` = it still rests: the second finger clicks before that. */
  let heldAt: number | null = null;
  let holding: ReturnType<typeof setTimeout> | null = null;
  let labels: ReturnType<typeof setTimeout> | null = null;
  const hideLabels = () => {
    if (labels === null) return;
    clearTimeout(labels);
    labels = null;
    ctx.world?.setAllDropLabels(false);
  };
  const take = round('take', t('ui.touch.take'), () => {
    const after = heldAt === null ? Number.POSITIVE_INFINITY : performance.now() - heldAt;
    heldAt = null;
    if (after > AFTER_HOLD_MS) actions.takeOrTalk();
  });
  /** `timeStamp` of the press. */
  let pressedAt = 0;
  const letGo = () => {
    if (holding !== null) clearTimeout(holding);
    holding = null;
    if (heldAt !== null) heldAt = performance.now();
  };
  take.button.addEventListener('pointerdown', (event) => {
    letGo();
    heldAt = null;
    pressedAt = event.timeStamp;
    holding = setTimeout(() => {
      holding = null;
      heldAt = Number.POSITIVE_INFINITY;
      hideLabels();
      ctx.world?.setAllDropLabels(true);
      labels = setTimeout(hideLabels, LABELS_SHOWN_MS);
    }, HOLD_MS);
  });
  take.button.addEventListener('pointerup', (event) => {
    // Lifted in time on a page that stood still: a tap, although the timer came first.
    if (heldAt !== null && event.timeStamp - pressedAt < HOLD_MS) {
      heldAt = null;
      hideLabels();
    }
  });
  for (const over of ['pointerup', 'pointercancel', 'pointerleave'] as const)
    take.button.addEventListener(over, letGo);
  let grab: string | null = null;
  const showGrab = (kind: GrabKind | null) => {
    const own = kind === 'read' ? (ctx.keys.says?.() ?? null) : null;
    const word = own?.key ?? (kind && `ui.touch.${kind}`);
    if (word === grab) return;
    grab = word;
    show(take, kind !== null);
    // While it fades out it keeps its last word.
    if (kind === null || word === null) return;
    take.face.replaceChildren(touchIcon(own?.picture ?? kind, 'round__icon'));
    take.word.textContent = t(word);
  };
  show(take, false);

  // --- stop -------------------------------------------------------------------------------------------------
  const stop = round('stop', t('ui.touch.stop'), () => actions.stop(), 'halt');
  show(stop, false);
  const walk = new LongWalk();
  let fighting = false;
  let far = false;
  const showStop = () => show(stop, fighting || far);

  const element = el(
    'div',
    {
      className: 'touch-grid',
      attrs: { role: 'group', 'aria-label': t('ui.touch.actions'), 'data-testid': 'touch-grid' },
    },
    attack.button,
    next.button,
    take.button,
    stop.button,
  );
  ctx.hud.element.append(element);

  // --- the state of the bar ---------------------------------------------------------------------------------
  let style = '';
  const giveUp = ctx.hud.combat.addView({
    render(state: Readonly<ActionBarState>) {
      const model = basicActionModel(state, 'attack');
      if (style !== model.style) {
        style = model.style;
        attack.face.replaceChildren(actionArt('attack', model.style, 'round__art'));
      }
      refusal = model.disabled ? model.statusKey : null;
      attack.button.classList.toggle('is-on', model.active);
      setAttr(attack.button, 'aria-disabled', String(model.disabled));
      const title = basicActionTooltip(t, model, null);
      if (attack.button.title !== title) attack.button.title = title;
      const left = model.disabled ? 0 : timerFraction(state.gcd);
      sweep.hidden = left === 0;
      if (left > 0) sweep.style.setProperty('--sweep', left.toFixed(3));
      element.classList.toggle('is-dead', state.dead);
      fighting = model.active;
      showStop();
    },
  });

  let looked = Number.NEGATIVE_INFINITY;
  return {
    frame(nowMs) {
      if (nowMs - looked < LOOK_MS) return;
      looked = nowMs;
      const from = me.dead ? null : me.pose();
      const radius = ctx.items?.loot.nearestRadiusM ?? 0;
      showGrab(from && grabKind(ctx.keys, () => drops.mine(from, radius)));
      far = walk.at(from, actions.destination());
      showStop();
    },
    dispose() {
      giveUp();
      letGo();
      hideLabels();
      element.remove();
    },
  };
};
