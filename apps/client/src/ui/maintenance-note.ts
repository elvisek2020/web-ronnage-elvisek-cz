/**
 * P1.2 one-line maintenance note of the title screen and the character list (docs/milestones/
 * P1.2.md §9.3): "Plánovaná údržba serveru začne dnes v 22:30." (with the date when not today) / "Probíhá údržba serveru…" from
 * `GET /api/meta .maintenance`. The app owns the element (it refreshes meta in the background
 * after the screen is shown) and the screens only place it.
 */
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import {
  MAINTENANCE_UI_KEYS,
  maintenanceNoteOf,
  type MaintenanceSnapshot,
} from './maintenance-model';

export interface MaintenanceNote {
  readonly element: HTMLElement;
  set(snapshot: MaintenanceSnapshot | null): void;
}

export function createMaintenanceNote(
  t: Translate,
  className: string,
  now: () => number = Date.now,
): MaintenanceNote {
  const element = el('p', {
    className: `maintenance-note ${className}`,
    attrs: { role: 'status' },
  });
  element.hidden = true;
  return {
    element,
    set(snapshot) {
      const note = maintenanceNoteOf(snapshot, now());
      element.hidden = note === null;
      element.textContent = note ? t(note.key, note.params) : '';
      element.dataset.closed = String(note?.key === MAINTENANCE_UI_KEYS.titleClosed);
    },
  };
}
