/**
 * „Poslat odkaz do počítače“ (docs/modules/client-phone.md „Uvítání“): the sheet of the system where there is one, else the clipboard, else the
 * address to read. It never says more than it knows: what became of the link in another app nobody tells the page.
 */
import type { Translate } from '../../../i18n/translator';
import { button, el } from '../../dom';

export interface LinkPage {
  readonly navigator: {
    share?(data: { title: string; url: string }): Promise<void>;
    readonly clipboard?: { writeText(text: string): Promise<void> };
  };
  readonly location: { readonly origin: string };
}

export type LinkResult = 'shared' | 'copied' | 'closed' | 'failed';

/** Where the game begins, whatever page, query or fragment (a token of an e-mail) is open now. */
export const gameAddress = ({ origin }: LinkPage['location'], base: string): string =>
  new URL(base, origin).href;

/** Has to be called from a tap. */
export async function sendLink(
  { navigator }: Pick<LinkPage, 'navigator'>,
  data: { title: string; url: string },
): Promise<LinkResult> {
  if (navigator.share) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      // The player closed the sheet: that is an answer, not a failure.
      if ((error as { name?: string } | null)?.name === 'AbortError') return 'closed';
    }
  }
  try {
    if (!navigator.clipboard) return 'failed';
    await navigator.clipboard.writeText(data.url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/** The button, and under it what came of it. */
export function createLinkSender(
  t: Translate,
  page: LinkPage = window,
  base: string = import.meta.env.BASE_URL,
): { readonly button: HTMLButtonElement; readonly answer: HTMLElement } {
  const url = gameAddress(page.location, base);
  const answer = el('p', {
    className: 'phone-link__answer',
    attrs: { role: 'status', 'data-testid': 'phone-link-answer' },
  });
  let busy = false;
  const send = button(
    t('ui.phone.send_link'),
    () => {
      // A second sheet over the first one is refused, and that would look like a failure.
      if (busy) return;
      busy = true;
      answer.textContent = '';
      void sendLink(page, { title: t('app.title'), url }).then((result) => {
        busy = false;
        answer.textContent =
          result === 'closed'
            ? ''
            : t(
                `ui.phone.link_${result}`,
                result === 'failed' ? { address: new URL(url).host } : undefined,
              );
      });
    },
    'button phone-link__button',
  );
  send.setAttribute('data-testid', 'phone-send-link');
  return { button: send, answer };
}
