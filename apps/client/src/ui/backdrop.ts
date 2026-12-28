/**
 * Full-bleed backdrop behind the shell screens and the logo slot (M4.4 §3.1). The key art and the
 * logo are optional files (`ui/art.ts`); each is probed once per page load with an `Image`. A
 * missing file (404, or the SPA fallback answering with index.html, which does not decode) keeps
 * the CSS fallback: a night gradient with a warm glow, a ridge silhouette and a vignette for the
 * art, a text word mark for the logo.
 */
import type { Translate } from '../i18n/translator';
import { artUrl, type ArtSlot } from './art';
import { el } from './dom';
import type { BackdropSlot } from './screen-presentation';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One probe per slot and page load: resolves true when the file exists and decodes. */
const probes = new Map<ArtSlot, Promise<boolean>>();
/** Settled probe results, so a known image is used without waiting a frame. */
const known = new Map<ArtSlot, boolean>();

function defaultBaseUrl(): string {
  return import.meta.env.BASE_URL;
}

export function probeArt(slot: ArtSlot, baseUrl = defaultBaseUrl()): Promise<boolean> {
  let probe = probes.get(slot);
  if (!probe) {
    probe = new Promise<boolean>((resolve) => {
      const image = new Image();
      image.decoding = 'async';
      // An SVG without width/height may report naturalWidth 0; a decoded load is enough there.
      image.addEventListener('load', () => resolve(slot === 'logo' || image.naturalWidth > 0));
      image.addEventListener('error', () => resolve(false));
      image.src = artUrl(baseUrl, slot);
    }).then((found) => {
      known.set(slot, found);
      return found;
    });
    probes.set(slot, probe);
  }
  return probe;
}

export interface Backdrop {
  readonly element: HTMLElement;
  /** Switches the art slot; null hides the backdrop (the world shows through). */
  set(slot: BackdropSlot | null): void;
}

/** Distant ridges for the fallback (three layers, darker towards the viewer). */
function ridges(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'backdrop__ridges');
  svg.setAttribute('viewBox', '0 0 1600 400');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const layers = [
    'M0 250 L120 200 L230 232 L360 160 L470 214 L600 150 L720 205 L860 120 L990 196 L1110 150 L1250 210 L1380 140 L1500 190 L1600 165 L1600 400 L0 400 Z',
    'M0 300 L140 250 L260 286 L400 228 L540 280 L680 236 L800 272 L950 214 L1080 268 L1220 230 L1360 276 L1480 240 L1600 262 L1600 400 L0 400 Z',
    'M0 350 L180 316 L330 342 L480 306 L640 340 L800 318 L960 346 L1120 310 L1280 338 L1440 314 L1600 330 L1600 400 L0 400 Z',
  ];
  layers.forEach((d, index) => {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', `backdrop__ridge backdrop__ridge--${index + 1}`);
    svg.append(path);
  });
  return svg;
}

export function createBackdrop(baseUrl = defaultBaseUrl()): Backdrop {
  // The runes of the lobby's painted platform, in the colour of the class that stands on them (lobby.css).
  const runes = el('div', { className: 'backdrop__runes' });
  const art = el('div', { className: 'backdrop__art' }, runes);
  const element = el(
    'div',
    { className: 'backdrop', attrs: { 'aria-hidden': 'true' } },
    el('div', { className: 'backdrop__glow' }),
    ridges(),
    art,
    el('div', { className: 'backdrop__shade' }),
  );
  element.hidden = true;
  let current: BackdropSlot | null = null;

  const showArt = (slot: BackdropSlot, found: boolean) => {
    if (current !== slot) return;
    element.classList.toggle('backdrop--art', found);
    art.style.backgroundImage = found ? `url("${artUrl(baseUrl, slot)}")` : '';
    runes.style.maskImage =
      found && slot === 'lobby' ? `url("${artUrl(baseUrl, 'lobbyRunes')}")` : '';
    runes.hidden = !found || slot !== 'lobby';
  };

  return {
    element,
    set(slot) {
      if (slot === current) return;
      current = slot;
      element.hidden = slot === null;
      element.classList.remove('backdrop--title', 'backdrop--lobby', 'backdrop--art');
      art.style.backgroundImage = '';
      if (slot === null) return;
      element.classList.add(`backdrop--${slot}`);
      const result = known.get(slot);
      // A picture that is there already does not have to come up out of the dark.
      element.classList.toggle('backdrop--ready', result === true);
      if (result !== undefined) showArt(slot, result);
      else void probeArt(slot, baseUrl).then((found) => showArt(slot, found));
    },
  };
}

export type LogoSize = 'large' | 'small';

/**
 * The logo slot: the SVG word mark when `art/logo-wordmark.svg` exists, else the text word mark
 * (`ui.title.wordmark`); the large variant adds the tagline. The text shows first and is swapped
 * for the image once the probe succeeds (no broken-image flash).
 */
export function createLogo(t: Translate, size: LogoSize, baseUrl = defaultBaseUrl()): HTMLElement {
  const wordmark = t('ui.title.wordmark');
  const text = el('span', { className: 'logo__text', text: wordmark });
  const element = el('div', { className: `logo logo--${size}` }, text);
  if (size === 'large') {
    element.append(el('span', { className: 'logo__tagline', text: t('ui.title.tagline') }));
  }
  const useImage = () => {
    const image = el('img', {
      className: 'logo__image',
      attrs: { src: artUrl(baseUrl, 'logo'), alt: wordmark, decoding: 'async' },
    });
    // A file that disappears after the probe falls back to the text again.
    image.addEventListener('error', () => {
      image.replaceWith(text);
      element.classList.remove('logo--image');
    });
    text.replaceWith(image);
    element.classList.add('logo--image');
  };
  const result = known.get('logo');
  if (result === true) useImage();
  else if (result === undefined) {
    void probeArt('logo', baseUrl).then((found) => {
      if (found && element.contains(text)) useImage();
    });
  }
  return element;
}
