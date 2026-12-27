// Between the Mac, the driver in the simulator (/command) and the pages in Safari (/script): both ask for work and
// answer to /answer. Only on 127.0.0.1 (docs/touch-tools.md), and only below a path made up at every start: any page
// open in a browser of this Mac can reach the port. In the path, because the page asks without a preflight.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { sleep } from '../touch-check/lab/lab.mjs';

/** A request without work is answered empty after this long and comes again. */
const WAIT_MS = 10_000;

export async function startHub(port) {
  const secret = `/${randomBytes(32).toString('hex')}`;
  const lines = [];
  const answers = new Map();
  const commands = [];
  /** page id -> { mark, atMs, response } of the pages that wait. */
  const pages = new Map();
  let driver = null;
  let last = 0;

  const ask = (send, ms, what) =>
    new Promise((done, failed) => {
      const id = String(++last);
      const timer = setTimeout(() => {
        answers.delete(id);
        failed(new Error(`no answer: ${what}`));
      }, ms);
      answers.set(id, (text) => {
        clearTimeout(timer);
        done(text);
      });
      send(id);
    });
  const empty = (response) => {
    response.statusCode = 204;
    response.end();
  };
  const feedDriver = () => {
    if (!driver || commands.length === 0) return;
    const response = driver;
    driver = null;
    response.end(commands.shift());
  };

  const server = http.createServer(async (request, response) => {
    if (!request.url.startsWith(`${secret}/`)) {
      // Before a byte of the body is read; the connection goes with it.
      response.writeHead(403, { connection: 'close' }).end();
      return;
    }
    const url = new URL(request.url.slice(secret.length), 'http://hub');
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('cache-control', 'no-store');
    let body = '';
    for await (const chunk of request) body += chunk;
    if (url.pathname === '/log') {
      lines.push(body);
      response.end();
    } else if (url.pathname === '/probe.js') {
      response.setHeader('content-type', 'text/javascript');
      response.end(readFileSync(new URL('probe.js', import.meta.url)));
    } else if (url.pathname === '/answer') {
      const id = url.searchParams.get('id');
      answers.get(id)?.(body);
      answers.delete(id);
      response.end();
    } else if (url.pathname === '/command') {
      if (driver) empty(driver);
      driver = response;
      setTimeout(() => {
        if (driver !== response) return;
        driver = null;
        empty(response);
      }, WAIT_MS);
      feedDriver();
    } else if (url.pathname === '/script') {
      const id = url.searchParams.get('page');
      const page = { mark: url.searchParams.get('mark') ?? '', atMs: Date.now(), response };
      pages.set(id, page);
      setTimeout(() => {
        if (pages.get(id) !== page) return;
        pages.delete(id);
        empty(response);
      }, WAIT_MS);
      response.on('close', () => {
        if (pages.get(id) === page) pages.delete(id);
      });
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  server.requestTimeout = 0;
  await new Promise((up, failed) => server.once('error', failed).listen(port, '127.0.0.1', up));

  return {
    url: `http://127.0.0.1:${port}${secret}`,
    /** Everything the pages said from `from` on, without the name of the page. */
    log: (from = 0) => lines.slice(from).map((line) => line.slice(line.indexOf(' ') + 1)),
    get length() {
      return lines.length;
    },
    /** A command for the driver; its answer as text. */
    command: (command, ms = 60_000) =>
      ask(
        (id) => {
          commands.push(JSON.stringify({ ...command, id }));
          feedDriver();
        },
        ms,
        JSON.stringify(command).slice(0, 200),
      ),
    /** Runs a function body in the page whose address has `mark`. Two tabs with one address would both answer. */
    async script(mark, body, ms = 30_000) {
      for (const started = Date.now(); ; await sleep(80)) {
        const found = [...pages].find(([, page]) => page.mark.includes(mark));
        if (found) {
          const [id, { response }] = found;
          pages.delete(id);
          const text = await ask(
            (question) => {
              response.setHeader('content-type', 'application/json');
              response.end(JSON.stringify({ id: question, body }));
            },
            ms,
            body.slice(0, 200),
          );
          const answer = JSON.parse(text);
          if (answer.error) throw new Error(answer.error);
          return answer.value;
        }
        if (Date.now() - started > ms) throw new Error(`no page ${mark}`);
      }
    },
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}
