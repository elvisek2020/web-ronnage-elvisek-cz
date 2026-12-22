/**
 * The bot registers a handler for every S→C message type (P1.2 `server_notice` included), so the
 * Colyseus SDK never warns "onMessage() not registered for type …" during a load test.
 */
import { describe, expect, it } from 'vitest';
import { Bot, BOT_SERVER_MESSAGES, type BotConfig } from './bot';

class FakeRoom {
  readonly types: string[] = [];
  readonly handlers = new Map<string, (message: unknown) => void>();
  readonly sent: Array<[string, unknown]> = [];
  onMessage(type: string, handler?: (message: unknown) => void): void {
    this.types.push(type);
    if (handler) this.handlers.set(type, handler);
  }
  onDrop(): void {}
  onLeave(): void {}
  send(type: string, message: unknown): void {
    this.sent.push([type, message]);
  }
}

function listening(config: Partial<BotConfig>): FakeRoom {
  const bot = new Bot({ label: 'bot-test', run: false, log: () => {}, ...config } as BotConfig);
  const room = new FakeRoom();
  (bot as unknown as { listen(room: FakeRoom): void }).listen(room);
  return room;
}

describe('Bot message handlers', () => {
  it('registers every server message type exactly once', () => {
    const config = {
      label: 'bot-test',
      run: false,
      loot: false,
      log: () => {},
    } as unknown as BotConfig;
    const bot = new Bot(config);
    const room = new FakeRoom();
    (bot as unknown as { listen(room: FakeRoom): void }).listen(room);
    expect([...room.types].sort()).toEqual(Object.keys(BOT_SERVER_MESSAGES).sort());
    expect(room.types).toContain('server_notice');
  });

  it('M4.10: a bot without auto loot switches it off after every self; others send nothing', () => {
    const manual = listening({ autoLoot: false });
    manual.handlers.get('self')?.({ entityId: 7 });
    manual.handlers.get('self')?.({ entityId: 8 });
    expect(manual.sent).toEqual([
      ['set_auto_loot', { on: false }],
      ['set_auto_loot', { on: false }],
    ]);
    const auto = listening({});
    auto.handlers.get('self')?.({ entityId: 7 });
    expect(auto.sent.filter(([type]) => type === 'set_auto_loot')).toEqual([]);
  });
});
