# @ronnage/mail-sink – vývojový SMTP sink (M4.1)

Malý SMTP přijímač pro lokální vývoj, E2E a boty ([ADR 0011](../../docs/adr/0011-email-verification.md)
§9, [M4.1.md](../../docs/milestones/M4.1.md) §10.1). Přijme každý e-mail (bez TLS a bez AUTH),
nejnovější zprávy drží v paměti a vydává je přes HTTP jako JSON. E2E (`pnpm e2e`) a bot runner
(`pnpm loadtest`) si z něj čtou ověřovací odkazy a účty potvrzují skutečným
`POST /api/auth/verify-email`; od P1 také odkazy pro obnovu hesla (scénář `reset`). **Jen pro vývoj, v produkci neexistuje** (služba je jen
v `docker-compose.override.yml`).

## Spuštění

```bash
docker compose up -d mailsink     # samostatně (pnpm dev a docker compose up ho spouští samy)
open http://127.0.0.1:8025        # přijaté e-maily (HTML přehled)
curl -s 'http://127.0.0.1:8025/messages?to=hrac@ronnage.test'
```

Kontejner `node:26-alpine` spouští přímo `src/sink.ts` (Node type stripping, soubor je
připojený jen pro čtení). Proto je `sink.ts` soběstačný: jen importy `node:`, žádné relativní
importy ani závislosti, jen „erasable“ TypeScript (žádné `enum`, parameter properties apod.).
Kontejner běží jako uživatel 1000, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, s limity
paměti a procesů. Porty jsou publikované jen na `127.0.0.1`.

| Proměnná                      | Výchozí   | Význam                                        |
| ----------------------------- | --------- | --------------------------------------------- |
| `MAIL_SINK_HOST`              | `0.0.0.0` | adresa obou listenerů                         |
| `MAIL_SINK_SMTP_PORT`         | `2525`    | SMTP                                          |
| `MAIL_SINK_HTTP_PORT`         | `8025`    | HTTP API                                      |
| `MAIL_SINK_MAX_MESSAGES`      | `500`     | kolik nejnovějších zpráv drží (starší zahodí) |
| `MAIL_SINK_MAX_MESSAGE_BYTES` | `1048576` | větší zpráva dostane `552`                    |

Na hostiteli je přemapuje `MAILSINK_DEV_HTTP_PORT` a `MAILSINK_DEV_SMTP_PORT` v kořenovém `.env`.

## HTTP API

| Požadavek                   | Odpověď                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /health`               | `200 {"status":"ok"}` (healthcheck kontejneru)                                                    |
| `GET /messages?to=<adresa>` | `200 {"messages": [...]}` od nejnovější, příjemce bez ohledu na velikost písmen; bez `to` všechny |
| `DELETE /messages`          | `204`, smaže všechny zprávy                                                                       |
| `GET /`                     | jednoduchý HTML přehled (vše escapované)                                                          |

Zpráva: `id` (rostoucí v rámci běhu sinku), `receivedAt`, `from` a `to` (obálka, `to` malými
písmeny), dekódovaný `subject` (RFC 2047), `text` a `html` (dekódované části base64 /
quoted-printable, UTF-8) a `contentType` hlavní části. Všechny odpovědi mají
`Cache-Control: no-store`.

SMTP: `220 mailsink ESMTP`, `EHLO` (8BITMIME, SMTPUTF8, SIZE), `HELO`, `MAIL FROM`, `RCPT TO`,
`DATA` (dot-unstuffing), `RSET`, `NOOP`, `QUIT`; `STARTTLS` a `AUTH` → `502`, neznámý příkaz →
`500`, špatné pořadí → `503`, nečinné spojení se po 60 s zavře. Log má jeden řádek na zprávu
(id, počet příjemců, předmět), nikdy tělo.

## Knihovna

`src/client.ts` (export balíčku): `fetchMessages(sinkUrl, to)`, `waitForMessage(sinkUrl, to,
{afterId, timeoutMs, pollMs})`, `extractVerificationToken(text)` (odkaz `/verify-email#token=…`)
a `extractPasswordResetToken(text)` (odkaz `/reset-password#token=…`, P1) pro E2E a boty. Testy:
`pnpm vitest run --project mail-sink`.
