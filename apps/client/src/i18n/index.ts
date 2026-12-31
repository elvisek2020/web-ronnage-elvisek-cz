import { isPhoneMode } from '../input/phone-mode';
import { isTouchMode } from '../input/touch-mode';
import { createTranslator } from './translator';

export { createTranslator, type MessageParams, type Translate } from './translator';

/** The only locale in the MVP (PRD: Czech UI). */
export const LOCALE = 'cs';

/** App-wide translator over the catalog baked in at build time from the content bundle; fingers and a phone have texts of their own. */
export const t = createTranslator(LOCALE, __I18N_CATALOG_CS__, isTouchMode, isPhoneMode);

/** Every key of the catalog („Novinky“ list the releases they find in it). */
export const i18nKeys = (): string[] => Object.keys(__I18N_CATALOG_CS__);
