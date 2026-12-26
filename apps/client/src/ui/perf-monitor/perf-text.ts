/**
 * M4.16 (docs/milestones/M4.16.md §7): the texts of „Monitor výkonu“: the rows of the panel and the plain
 * text of „Zkopírovat měření“, which also goes with a bug report. Pure. Never a name, an e-mail or an
 * address.
 */
import { BUG_REPORT_LIMITS } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../../i18n/translator';
import type { PerfPlace, PerfSnapshot, PerfTablet } from './contracts';

/** One line of the monitor: what it is and its values; the first value is the main one. */
export interface PerfLine {
  id: 'fps' | 'frame' | 'ping' | 'draw' | 'picture' | 'around' | 'tick' | 'server';
  label: string;
  values: string[];
  /** Which part is a problem: the first value or what follows it. Absent = everything is fine. */
  bad?: 'main' | 'more';
}

/** From here on a number is coloured: the player feels it. */
const BAD_WORST_FPS = 20;
const BAD_PING_MS = 150;
/** Share of the time a server tick has. */
const BAD_TICK_SHARE = 0.8;

/** Rounds away the differences nobody reads (−0 included). */
const whole = (value: number) => Math.round(value) || 0;

/** Share of one core the server process may take (M4.19). */
const BAD_CPU_PCT = 80;

/** Every line of the panel in its order; `tick` and `server` (M4.19) only for staff. */
export function perfLines(snapshot: PerfSnapshot, staff: boolean, t: Translate): PerfLine[] {
  const { frame, render, ping, server, around } = snapshot;
  const line = (
    id: PerfLine['id'],
    known: boolean,
    values: () => (readonly [key: string, params: MessageParams])[],
  ): PerfLine => ({
    id,
    label: t(`ui.monitor.${id}`),
    values: known ? values().map(([key, params]) => t(key, params)) : [t('ui.monitor.unknown')],
  });
  const lines = [
    line('fps', frame !== null, () => [
      ['ui.monitor.fps_value', { fps: whole(frame?.fps ?? 0) }],
      ['ui.monitor.worst', { fps: whole(frame?.worstFps ?? 0) }],
    ]),
    line('frame', frame !== null, () => [
      ['ui.monitor.frame_value', { ms: frame?.frameMs ?? 0 }],
      ['ui.monitor.script', { share: whole((frame?.scriptShare ?? 0) * 100) / 100 }],
    ]),
    line('ping', ping !== null, () => [
      ['ui.monitor.ping_value', { ms: whole(ping?.ms ?? 0) }],
      ['ui.monitor.jitter', { ms: whole(ping?.jitterMs ?? 0) }],
    ]),
    line('draw', render !== null, () => [
      ['ui.monitor.draw_value', { calls: render?.drawCalls ?? 0 }],
      ['ui.monitor.triangles', { count: whole((render?.triangles ?? 0) / 1000) }],
      ['ui.monitor.textures', { count: render?.textures ?? 0 }],
    ]),
    line('picture', render !== null, () => [
      ['ui.monitor.picture_value', { width: render?.width ?? 0, height: render?.height ?? 0 }],
      [`ui.settings.quality_${render?.quality ?? 'high'}`, {}],
      ...(render?.maxFps ? [['ui.saving.monitor', {}] as const] : []),
      ...(render?.easedFps ? [['ui.saving.eased', { fps: render.easedFps }] as const] : []),
    ]),
    line('around', around !== null, () => {
      const { bots = 0, ...rest } = around ?? {};
      return [
        ['ui.monitor.around_value', { ...rest }],
        ...(bots > 0 ? [['ui.monitor.server_bots', { count: bots }] as const] : []),
      ];
    }),
  ];
  if (staff) {
    lines.push(
      line('tick', server !== null, () => [
        ['ui.monitor.tick_value', { ms: server?.tickMs ?? 0 }],
        ['ui.monitor.tick_max', { ms: server?.tickMaxMs ?? 0, budget: server?.budgetMs ?? 0 }],
      ]),
      line('server', server?.cpuPct !== undefined, () => [
        [
          'ui.monitor.server_value',
          { cpu: whole(server?.cpuPct ?? 0), memory: whole(server?.rssMb ?? 0) },
        ],
        ['ui.monitor.server_bots', { count: server?.bots ?? 0 }],
      ]),
    );
  }
  const mark = (id: PerfLine['id'], bad: PerfLine['bad'] | false) => {
    const found = lines.find((entry) => entry.id === id);
    if (found && bad) found.bad = bad;
  };
  mark(
    'fps',
    frame !== null && !render?.easedFps && whole(frame.worstFps) < BAD_WORST_FPS && 'more',
  );
  mark('ping', ping !== null && whole(ping.ms) > BAD_PING_MS && 'main');
  if (server) {
    const limit = server.budgetMs * BAD_TICK_SHARE;
    mark('tick', server.tickMs >= limit ? 'main' : server.tickMaxMs >= limit && 'more');
    mark('server', (server.cpuPct ?? 0) >= BAD_CPU_PCT && 'main');
  }
  return lines;
}

/** M6.7: the line only fingers have. */
function tabletLine(tablet: PerfTablet, t: Translate): string {
  const { touchPoints, ownWindow, scale, picturesLost, backgroundS } = tablet;
  const values = [
    t('ui.touch.measured_points', { count: touchPoints }),
    t(ownWindow ? 'ui.touch.measured_icon' : 'ui.touch.measured_tab'),
    ...(scale === null ? [] : [t('ui.touch.measured_scale', { scale })]),
    t('ui.touch.measured_lost', { count: picturesLost }),
    t('ui.touch.measured_background', { seconds: backgroundS }),
  ];
  return `${t('ui.touch.measured')}: ${values.join(', ')}`;
}

/** Text of „Zkopírovat měření“, at most `BUG_REPORT_LIMITS.performanceMaxLength` characters. */
export function perfText(
  snapshot: PerfSnapshot,
  place: PerfPlace,
  staff: boolean,
  t: Translate,
): string {
  const at = place.position;
  const { width, height, pixelRatio } = place.viewport;
  const spot = [place.zone, at && `${at.x.toFixed(1)} / ${at.z.toFixed(1)}`]
    .filter((part) => part !== null)
    .join(', ');
  const lines = [
    `RonnAge ${place.version}, ${place.at}`,
    `${t('ui.monitor.place')}: ${spot || t('ui.monitor.unknown')}`,
    `${t('ui.monitor.browser')}: ${place.browser}`,
    `${t('ui.monitor.window')}: ${width} × ${height} @ ${Math.round(pixelRatio * 100) / 100}`,
    ...(place.tablet ? [tabletLine(place.tablet, t)] : []),
    ...perfLines(snapshot, staff, t).map(({ label, values }) => `${label}: ${values.join(', ')}`),
  ];
  // Code points: the server counts them.
  return [...lines.join('\n')].slice(0, BUG_REPORT_LIMITS.performanceMaxLength).join('');
}
