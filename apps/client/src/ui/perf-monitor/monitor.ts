/**
 * M4.16 (docs/milestones/M4.16.md §7, docs/modules/client-hud.md): „Monitor výkonu“ of one world visit:
 * the panel at the bottom left and what feeds it. Off = no frame hook, no ping, no timer. On: a frame
 * costs a few writes into fixed arrays, the DOM changes once a second and only where a text differs.
 */
import './perf-monitor.css';
import type { ServerPerfMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { button, el } from '../dom';
import { icon } from '../icons';
import {
  PANEL_INTERVAL_MS,
  type PerfPlace,
  type PerfSnapshot,
  type RenderStats,
} from './contracts';
import { copyText } from './copy-text';
import { perfLines, perfText, type PerfLine } from './perf-text';
import { FrameRecorder, PingRecorder } from './recorder';

/** How often the round trip is measured (ms). */
const PING_INTERVAL_MS = 2000;
/** A server measurement older than this (ms) is not shown: they come every 2 s. */
const SERVER_STALE_MS = 6000;

/** What the monitor needs of the renderer (`WorldView`). */
export interface PerfView {
  /** `scriptMs` = time inside the frame callback; null = nobody measures. */
  setFrameMeter(meter: ((nowMs: number, scriptMs: number) => void) | null): void;
  renderStats(): RenderStats;
}

export interface PerfMonitorOptions {
  t: Translate;
  view: PerfView | null;
  quality: () => 'low' | 'medium' | 'high';
  /** One round trip to the server (ms); silent without a connection. */
  ping: (answer: (ms: number) => void) => void;
  around: () => PerfSnapshot['around'];
  /** The account is gm or admin (the server tick, M4.19 its process and bots). */
  staff: () => boolean;
  place: () => PerfPlace;
  notice: (i18nKey: string) => void;
  /** Tests. */
  copy?: (text: string) => Promise<boolean>;
  now?: () => number;
}

export interface PerfMonitor {
  readonly element: HTMLElement;
  setOn(on: boolean): void;
  serverPerf(message: ServerPerfMessage): void;
  /** A new room: the old responses say nothing about it. */
  roomChanged(): void;
  /** The measurement as text for a bug report, null while off. */
  text(): string | null;
  destroy(): void;
}

/** The rows of the plate. */
const ROWS: readonly (readonly PerfLine['id'][])[] = [
  ['fps', 'frame'],
  ['ping', 'picture'],
  ['draw'],
  ['around'],
  ['tick'],
  ['server'],
];

export function createPerfMonitor(options: PerfMonitorOptions): PerfMonitor {
  const { t, view } = options;
  const now = options.now ?? (() => performance.now());
  const frames = new FrameRecorder();
  const pings = new PingRecorder();
  let server: { message: ServerPerfMessage; atMs: number } | null = null;
  let timers: ReturnType<typeof setInterval>[] = [];

  const cells = new Map<PerfLine['id'], { main: HTMLElement; more: HTMLElement }>();
  const copyButton = button(t('ui.monitor.copy'), copy, 'perf__copy');
  // A mouse press never takes the focus: the next Space belongs to the game.
  copyButton.addEventListener('mousedown', (event) => event.preventDefault());
  const rows = ROWS.map((ids) =>
    el(
      'div',
      { className: 'perf__row' },
      ...ids.map((id) => {
        const main = el('b', { className: 'perf__main' });
        const more = el('span', { className: 'perf__more' });
        cells.set(id, { main, more });
        const label = el('span', { className: 'perf__label', text: t(`ui.monitor.${id}`) });
        return el('span', { className: `perf__cell perf__cell--${id}` }, label, main, more);
      }),
    ),
  );
  rows[3]?.append(copyButton);
  // Beside a dialogue or the shop only the first two rows stay (perf-monitor.css): the same as an icon.
  const copyIcon = el('button', {
    className: 'perf__copy perf__copy--icon',
    attrs: { type: 'button', 'aria-label': t('ui.monitor.copy'), title: t('ui.monitor.copy') },
  });
  copyIcon.append(icon('copy'));
  copyIcon.addEventListener('click', copy);
  copyIcon.addEventListener('mousedown', (event) => event.preventDefault());
  rows[1]?.append(copyIcon);
  const element = el(
    'section',
    {
      className: 'perf',
      attrs: { 'aria-label': t('ui.monitor.title'), 'data-testid': 'perf-monitor' },
    },
    ...rows,
  );
  element.hidden = true;

  const snapshot = (): PerfSnapshot => ({
    frame: frames.read(),
    render: view ? { ...view.renderStats(), quality: options.quality() } : null,
    ping: pings.read(),
    server: server && now() - server.atMs < SERVER_STALE_MS ? server.message : null,
    around: options.around(),
  });

  const write = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  function draw(): void {
    const staff = options.staff();
    if ((element.dataset.staff === 'on') !== staff) element.dataset.staff = staff ? 'on' : 'off';
    for (const { id, values, bad } of perfLines(snapshot(), staff, t)) {
      const cell = cells.get(id);
      if (!cell) continue;
      const [main = '', ...more] = values;
      write(cell.main, main);
      write(cell.more, more.join(' · '));
      cell.main.classList.toggle('perf__bad', bad === 'main');
      cell.more.classList.toggle('perf__bad', bad === 'more');
    }
  }

  const text = () => perfText(snapshot(), options.place(), options.staff(), t);

  function copy(): void {
    void (options.copy ?? copyText)(text()).then((ok) =>
      options.notice(ok ? 'ui.monitor.copied' : 'ui.monitor.copy_failed'),
    );
  }

  const measure = () => options.ping((ms) => pings.add(ms));

  function setOn(on: boolean): void {
    if (on === timers.length > 0) return;
    element.hidden = !on;
    if (!on) {
      for (const timer of timers) clearInterval(timer);
      timers = [];
      view?.setFrameMeter(null);
      return;
    }
    frames.reset();
    pings.reset();
    view?.setFrameMeter((nowMs, scriptMs) => frames.frame(nowMs, scriptMs));
    measure();
    draw();
    timers = [setInterval(draw, PANEL_INTERVAL_MS), setInterval(measure, PING_INTERVAL_MS)];
  }

  return {
    element,
    setOn,
    serverPerf(message) {
      server = { message, atMs: now() };
    },
    roomChanged() {
      pings.reset();
      server = null;
    },
    text: () => (timers.length > 0 ? text() : null),
    destroy: () => setOn(false),
  };
}
