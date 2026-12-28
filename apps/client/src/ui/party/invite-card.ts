/**
 * D1 (docs/modules/client-party.md): „{name} zve do družiny.“ at the top of the screen, with two buttons for a finger. It never takes the focus and hears no
 * key, so nothing that is held answers for the player, and in its first moment it takes no press either: it may have come up under a finger.
 */
import type { Translate } from '../../i18n/translator';
import type { Invitation } from '../../party/party-store';
import { h, setKids, setVars } from '../ledger';
import { classEmblem } from '../lobby/class-emblem';
import { pressable } from '../touch/press';
import './party.css';

/** So long a new card takes no press (ms). */
export const CARD_GUARD_MS = 400;

export interface InviteCard {
  readonly element: HTMLElement;
  /** Null = no card, or it waits for the end of a fight. */
  show(invite: Invitation | null, now: number): void;
}

export function createInviteCard(options: {
  readonly t: Translate;
  readonly classColor: (classId: string) => string | undefined;
  readonly answer: (id: number, yes: boolean) => void;
}): InviteCard {
  const { t } = options;
  const element = h('div', 'party-card', {
    role: 'status',
    'aria-live': 'polite',
    'data-testid': 'party-card',
    'data-hud-solid': '',
  });
  element.hidden = true;
  let shown: number | null = null;
  let since = 0;
  const answer = (yes: boolean) => () => {
    if (shown !== null && performance.now() - since >= CARD_GUARD_MS) options.answer(shown, yes);
  };
  return {
    element,
    show(invite, now) {
      if ((invite?.id ?? null) === shown) return;
      shown = invite?.id ?? null;
      element.hidden = invite === null;
      if (!invite) return;
      since = now;
      const { classId, level, name, totalMs, untilMs } = invite;
      const yes = h('button', 'party-card__yes', { type: 'button', 'data-testid': 'party-yes' });
      yes.textContent = t('ui.party.accept');
      pressable(yes, answer(true));
      const no = h('button', 'party-card__no', { type: 'button', 'data-testid': 'party-no' });
      no.textContent = t('ui.party.decline');
      pressable(no, answer(false));
      const time = h('span', 'party-card__time', { 'aria-hidden': true }, h('i'));
      setVars(time, {
        '--left': `${Math.max(0, untilMs - now)}ms`,
        '--share': Math.min(1, Math.max(0, untilMs - now) / totalMs),
      });
      setKids(
        element,
        h(
          'div',
          'party-card__who',
          {},
          classEmblem(classId, options.classColor(classId)),
          h(
            'p',
            'party-card__text',
            {},
            t('ui.party.card', { name }),
            h('small', '', {}, t('ui.party.list_row', { class: t(`${classId}.name`), level })),
          ),
        ),
        h('div', 'party-card__answers', {}, yes, no),
        time,
      );
    },
  };
}
