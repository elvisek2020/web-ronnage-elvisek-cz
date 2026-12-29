/**
 * „Zpětná vazba“ (ADR 0019, docs/modules/client-shell.md): where the player stands and what he sees, in numbers from which the
 * photo mode shows the same place again (`bugReportViewPath`). Never a picture: it would carry the chat, names and faces of others.
 */
import type { BugReportView } from '@ronnage/protocol';
import type { TokenMap } from '@ronnage/shared';
import { TIDE } from '../features/tide/public';
import type { HostWindows } from '../host/windows';
import { isTouchMode } from '../input/touch-mode';
import type { MobSnapshot, PlayerSnapshot } from '../net';
import type { WorldView } from '../render';
import type { ClientSettings } from '../settings';
import type { BugReportWorldContext } from '../ui/bug-report-dialog';

/** The part of the visited world a report is about. */
export interface ReportedWorld {
  readonly character: { readonly id: string };
  readonly zoneId: string | null;
  readonly selfId: number | null;
  readonly players: ReadonlyMap<number, PlayerSnapshot>;
  readonly mobs: ReadonlyMap<number, Pick<MobSnapshot, 'templateId'>>;
  readonly targetId: number | null;
  readonly host: { readonly windows: Pick<HostWindows, 'openIds'> };
  readonly services: Pick<TokenMap, 'find'>;
}

/** What is asked of the picture. */
export interface ReportedPicture {
  readonly rig: Pick<WorldView['rig'], 'currentYaw' | 'currentPitch' | 'currentDistance'>;
  readonly world: { readonly atmosphere: Pick<WorldView['world']['atmosphere'], 'state'> };
  heightAt(x: number, z: number): number;
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** Radians to 0–360 degrees. */
function degrees(radians: number): number {
  const turned = ((radians * 180) / Math.PI) % 360;
  return round(turned < 0 ? turned + 360 : turned, 1);
}

export function reportContextOf(
  { character, zoneId, selfId, players, mobs, targetId, host, services }: ReportedWorld,
  picture: ReportedPicture | null,
  settings: Pick<ClientSettings, 'graphics'> | null,
): BugReportWorldContext {
  const self = selfId === null ? undefined : players.get(selfId);
  let view: BugReportView | null = null;
  if (self && picture && settings) {
    const { rig } = picture;
    const { timeOfDay, weather } = picture.world.atmosphere.state();
    const tide = services.find(TIDE)?.now();
    const target = targetId === null ? undefined : mobs.get(targetId)?.templateId;
    view = {
      camera: {
        // The rig says where the camera stands, a heading where it looks.
        look: degrees(rig.currentYaw + Math.PI),
        tilt: degrees(rig.currentPitch),
        dist: round(rig.currentDistance, 2),
      },
      heading: degrees(self.heading),
      floorM: round(picture.heightAt(self.x, self.z), 2),
      time: round(timeOfDay, 4),
      weather,
      ...(tide ? { tide: { share: round(tide.share, 3), rising: tide.phase === 'rising' } } : {}),
      quality: settings.graphics.quality,
      touch: isTouchMode(),
      windows: host.windows.openIds(),
      ...(target ? { target } : {}),
    };
  }
  return {
    characterId: character.id,
    zoneId,
    position: self ? { x: self.x, z: self.z } : null,
    view,
  };
}
