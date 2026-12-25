/** A line between a pool and PostgreSQL that can stand still, or lose the answer to one statement. */
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

export interface SlowLine {
  /** The database behind the line. */
  readonly url: string;
  /** From now on nothing goes through, in no direction; the sockets stay open. */
  freeze(): void;
  thaw(): void;
  /**
   * The next message that contains `text` still reaches the server, its answer does not come back: once
   * PostgreSQL has answered, the connection of the client is cut. Settles then.
   */
  loseAnswerTo(text: string): Promise<void>;
  close(): Promise<void>;
}

export async function createSlowLine(databaseUrl: string): Promise<SlowLine> {
  const target = new URL(databaseUrl);
  const pairs = new Set<readonly [Socket, Socket]>();
  let frozen = false;
  let wanted: { text: string; done: () => void } | null = null;

  const server = createServer((client) => {
    const database = connect(Number(target.port || 5432), target.hostname);
    const pair = [client, database] as const;
    let losing: (() => void) | null = null;
    pairs.add(pair);
    for (const socket of pair) {
      socket.on('error', () => {});
      socket.on('close', () => {
        pairs.delete(pair);
        for (const other of pair) other.destroy();
      });
      if (frozen) socket.pause();
    }
    client.on('data', (chunk) => {
      if (wanted && chunk.includes(wanted.text)) {
        losing = wanted.done;
        wanted = null;
      }
      database.write(chunk);
    });
    database.on('data', (chunk) => {
      if (!losing) {
        client.write(chunk);
        return;
      }
      losing();
      client.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const own = new URL(databaseUrl);
  own.hostname = '127.0.0.1';
  own.port = String((server.address() as AddressInfo).port);

  const each = (act: (socket: Socket) => void) => {
    for (const pair of pairs) for (const socket of pair) act(socket);
  };
  return {
    url: own.toString(),
    freeze() {
      frozen = true;
      each((socket) => socket.pause());
    },
    thaw() {
      frozen = false;
      each((socket) => socket.resume());
    },
    loseAnswerTo: (text) =>
      new Promise((resolve) => {
        wanted = { text, done: resolve };
      }),
    async close() {
      each((socket) => socket.destroy());
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
