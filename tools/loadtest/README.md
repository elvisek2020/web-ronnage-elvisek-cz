# @ronnage/loadtest

Zátěžový test serveru. **Zatím jen zástupný balíček**, skuteční boti přijdou v milníku **M6**.

## Plán (M6)

- 300 botů přes `@colyseus/loadtest`. Boti se připojí do room `zone` s aktuálním
  `PROTOCOL_VERSION` z `@ronnage/protocol`, chodí, útočí a píšou do chatu.
- Test běží 30 minut. Cíle podle PRD: tick p99 pod 30 ms, nulová chybovost a paměť serveru
  bez růstu. Výsledky se odečítají z Grafany (`--profile observability`).
- Load test pouštěj **z jiného stroje** než server. Při stovkách klientů bývá úzkým hrdlem
  dekódování patchů v procesu load testu, ne server.
- Cílová adresa je veřejný vstup (`https://<host>/ws`), stejně jako u prohlížeče.

Do té doby obsahuje `src/index.ts` jen konstantu s verzí protokolu, aby balíček prošel
typecheckem a hlídáním hranic.
