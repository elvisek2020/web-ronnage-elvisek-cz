/**
 * M4.19 (docs/milestones/M4.19.md §6, D11): the sign of a bot of the server („Pocestný“): a small walker with
 * a staff, on the name plate and in the target frame. Calm and always there: everybody can tell.
 */
import type { Translate } from '../i18n/translator';
import './styles/bot-sign.css';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WALKER = 'M7.9 5.6 6.9 9.8 9.3 14.3M6.9 9.8 4.4 14.3M7.7 6.7 10.9 8.6M12.1 4.6V14.3';

export function botSign(t: Translate): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'bot-sign');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('ui.bots.sign_label'));
  const head = document.createElementNS(SVG_NS, 'circle');
  head.setAttribute('cx', '8.4');
  head.setAttribute('cy', '2.8');
  head.setAttribute('r', '1.7');
  const body = document.createElementNS(SVG_NS, 'path');
  body.setAttribute('d', WALKER);
  svg.append(head, body);
  return svg;
}
