/**
 * M6.2 photo mode boot (`?debug=photo`, docs/milestones/M6.2.md §11.10), imported by `main.ts`
 * instead of the game: no HUD, no API, no server connection. The stored graphics preset applies
 * unless the URL names one (`quality=`).
 */
// P1: errors of the photo mode are captured like in the game (console + bug-report ring).
import '../../diagnostics/capture';
import '../../ui/hud.css';
// Round 2: the atlas view mounts inside the game's fullscreen overlay frame (header, side panel
// with the labelled legend and the waystones) instead of overflowing the viewport.
import '../../ui/styles/shell.css';
import '../../ui/styles/nav.css';
import { LOCALE, t } from '../../i18n';
import { createSettingsStore, qualityProfile } from '../../settings';
import { applyQualityOverrides, parsePhotoParams } from './photo-params';
import { startPhotoMode } from './photo-mode';

function element(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

document.documentElement.lang = LOCALE;
document.title = t('app.title');
const params = parsePhotoParams(window.location.search);
if (params) {
  const settings = createSettingsStore({ storage: storage() });
  const hudRoot = element('hud');
  startPhotoMode({
    container: element('viewport'),
    hudRoot,
    params,
    quality: applyQualityOverrides(
      qualityProfile(params.quality ?? settings.get().graphics.quality),
      window.location.search,
    ),
    t,
  }).catch((error: unknown) => {
    // Visible to the capture script (no console in client code).
    document.documentElement.dataset.photoError = String(error);
    hudRoot.hidden = false;
    hudRoot.textContent = t('error.webgl_unavailable');
  });
}
