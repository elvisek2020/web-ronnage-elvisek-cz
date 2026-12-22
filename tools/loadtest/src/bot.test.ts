/**
 * The bot registers a handler for every S→C message type (P1.2 `server_notice` included), so the
 * Colyseus SDK never warns "onMessage() not registered for type …" during a load test.
 */
import { describe, expect, it } from 'vitest';
import { Bot, BOT_SERVER_MESSAGES, type BotConfig } from './bot';

class FakeRoom {
  readonly types: string[] = [];
  onMessage(type: string): void {
    this.types.push(type);
  }
  onDrop(): void {}
  onLeave(): void {}
  send(): void {}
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
});
