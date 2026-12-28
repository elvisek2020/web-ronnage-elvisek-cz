/**
 * D1 (docs/modules/client-party.md): the frames of the friends under the status box, one per member: class, level („20 → 4“ in step), name, health, mana,
 * one sign, and out of sight an arrow with metres. A tap selects him, „⋯“ and a finger that rests open his menu (`friend-menu.ts`). Thin DOM: what a frame
 * says is decided in `party/frame-model.ts`, and only a change is written.
 */
import type { PartySign } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import type { FrameView, StepNote } from '../../party/frame-model';
import { seatColor } from '../../party/seats';
import { icon, type IconName } from '../icons';
import { h, setKids, setText, setVars } from '../ledger';
import { classEmblem } from '../lobby/class-emblem';
import { touchIcon } from '../touch/icons';
import { pressable, setAttr } from '../touch/press';
import { bindOwnHold } from './own-hold';
import './party.css';

export interface PartyFramesOptions {
  readonly t: Translate;
  readonly classColor: (classId: string) => string | undefined;
  /** A tap on the frame. */
  readonly select: (member: number) => void;
  /** „⋯“, a finger that rests, the right button. */
  readonly menu: (member: number, viaPointer: boolean) => void;
  /** „Srovnat krok“ in the line beside the frames. */
  readonly step: (member: number) => void;
  /** × of that line. */
  readonly hideNote: (note: StepNote) => void;
}

export interface PartyFrames {
  readonly element: HTMLElement;
  render(views: readonly FrameView[], note: StepNote | null): void;
  /** The menu of this member is open (null = none): its button says so. */
  setMenu(member: number | null): void;
}

const SIGN_ICONS: Readonly<Record<PartySign, IconName>> = {
  away: 'door',
  lost: 'unlinked',
  fell: 'down',
  travels: 'compass',
  fights: 'sword',
  sits: 'sit',
};
/** These say more than bars that stand still. */
const IN_WORDS: ReadonlySet<PartySign> = new Set(['away', 'lost', 'fell']);

interface Row {
  readonly element: HTMLElement;
  readonly menu: HTMLButtonElement;
  render(view: FrameView): void;
}

export function createPartyFrames(options: PartyFramesOptions): PartyFrames {
  const { t } = options;
  const list = h('div', 'party-frames__list');
  const note = h('div', 'party-note', { 'data-testid': 'party-note', 'data-hud-solid': '' });
  const element = h(
    'div',
    'party-frames',
    { role: 'group', 'aria-label': t('ui.party.title'), 'data-testid': 'party-frames' },
    list,
    note,
  );
  note.hidden = true;
  const rows = new Map<number, Row>();
  let order = '';
  let noted = '';

  const createRow = ({ classId, member, seat }: FrameView): Row => {
    const sign = h('span', 'party-frame__sign');
    const name = h('b', 'party-frame__name');
    const level = h('span', 'party-frame__level');
    const hp = h('span', 'party-frame__hp', {}, h('i'));
    const mp = h('span', 'party-frame__mp', {}, h('i'));
    const words = h('span', 'party-frame__words');
    const arrow = h('span', 'party-frame__arrow');
    const metres = h('span', 'party-frame__metres');
    const way = h('span', 'party-frame__way', {}, arrow, metres);
    const body = h(
      'button',
      'party-frame__body',
      { type: 'button', 'data-testid': 'party-frame' },
      h('span', 'party-frame__class', {}, classEmblem(classId, options.classColor(classId)), sign),
      h('span', 'party-frame__head', {}, name, level),
      h('span', 'party-frame__state', {}, h('span', 'party-frame__bars', {}, hp, mp), words, way),
    );
    pressable(body, () => options.select(member));
    bindOwnHold(body, () => options.menu(member, true));
    const menu = h('button', 'party-frame__menu', {
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': false,
      'data-testid': 'party-frame-menu',
    });
    menu.append(touchIcon('more'));
    menu.addEventListener('mousedown', (event) => event.preventDefault());
    menu.addEventListener('click', (event) => {
      options.menu(member, event.detail > 0);
      if (event.detail > 0) menu.blur();
    });
    const frame = h('div', 'friend-frame party-frame', { 'data-hud-solid': '' }, body, menu);
    setVars(frame, { '--seat': seatColor(seat) });
    let shown = '';
    let signShown: PartySign | null = null;
    return {
      element: frame,
      menu,
      render(view) {
        const key = JSON.stringify(view);
        if (key === shown) return;
        shown = key;
        const said = view.sign && t(`ui.party.sign.${view.sign}`);
        setText(name, view.name);
        setText(
          level,
          view.body === null
            ? String(view.level)
            : t('ui.party.in_step', { level: view.level, body: view.body }),
        );
        setVars(hp, { '--share': view.hpPct / 100 });
        setVars(mp, { '--share': view.mpPct / 100 });
        if (signShown !== view.sign) {
          signShown = view.sign;
          setKids(sign, view.sign && icon(SIGN_ICONS[view.sign]));
          setAttr(frame, 'data-sign', view.sign);
        }
        const text = view.call
          ? t(`ui.party.call.${view.call}`)
          : view.sign && IN_WORDS.has(view.sign)
            ? [said, view.leftS !== null && t('ui.party.seconds', { seconds: view.leftS })]
                .filter(Boolean)
                .join(' ')
            : '';
        setText(words, text);
        frame.classList.toggle('is-called', view.call !== null);
        frame.classList.toggle('has-words', text !== '');
        frame.classList.toggle('is-low', view.low);
        frame.classList.toggle('is-gone', view.gone);
        frame.classList.toggle('is-in-step', view.inStep);
        way.hidden = view.way === null;
        if (view.way) {
          setVars(arrow, { '--turn': `${view.way.deg}deg` });
          setText(metres, t('ui.party.metres', { metres: view.way.metres }));
        }
        setAttr(
          body,
          'aria-label',
          [
            t('ui.party.frame', {
              name: view.name,
              class: t(`${view.classId}.name`),
              level: view.level,
              hp: view.hpPct,
            }),
            said,
          ]
            .filter(Boolean)
            .join(', '),
        );
        setAttr(menu, 'aria-label', `${t('ui.party.title')}: ${view.name}`);
      },
    };
  };

  const renderNote = (next: StepNote | null) => {
    const key = next ? JSON.stringify(next) : '';
    if (key === noted) return;
    noted = key;
    note.hidden = next === null;
    if (!next) return;
    const close = h(
      'button',
      'party-note__close',
      { type: 'button', 'aria-label': t('ui.common.close') },
      icon('close'),
    );
    pressable(close, () => options.hideNote(next));
    if (next.kind === 'carried') {
      setKids(note, h('p', 'party-note__text', {}, t('ui.party.carried')), close);
      return;
    }
    const step = h('button', 'party-note__step', { type: 'button' }, t('ui.party.step'));
    pressable(step, () => options.step(next.member));
    setKids(
      note,
      step,
      close,
      h('p', 'party-note__text', {}, t('ui.party.step_note', { level: next.level })),
    );
  };

  return {
    element,
    render(views, next) {
      const members = views.map(({ member }) => member);
      for (const [member, row] of rows) {
        if (members.includes(member)) continue;
        row.element.remove();
        rows.delete(member);
      }
      for (const view of views) {
        const row = rows.get(view.member) ?? createRow(view);
        rows.set(view.member, row);
        row.render(view);
      }
      if (order !== members.join()) {
        order = members.join();
        list.append(...views.map(({ member }) => rows.get(member)!.element));
      }
      renderNote(next);
    },
    setMenu(member) {
      for (const [id, { menu }] of rows) setAttr(menu, 'aria-expanded', String(id === member));
    },
  };
}
