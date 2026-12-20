# ADR 0002: Izolovaná simulace a kontrakt herního modulu

- **Stav:** přijato
- **Datum:** 2026-12-20

## Kontext

Hra bude růst po milnících (pohyb, boj, loot, inventář, obchod, později party, klany, PvP…).
Bez pevných hranic by se herní logika rozlezla do síťové vrstvy, DB a klienta a každý nový
systém by vyžadoval zásahy do existujících. Logiku také potřebujeme testovat deterministicky,
bez sítě a databáze.

## Rozhodnutí

1. **Veškerá herní logika žije v `packages/sim`**, čistém TypeScriptu bez I/O. Sim nesmí
   importovat colyseus, pg, drizzle, pino, three, `fs` ani žádné `node:*`. Z npm smí jen `zod`,
   z workspace jen `@ronnage/shared` a `@ronnage/content-schema`.
2. **Jádro (`packages/sim/src/core`)** je ECS-lite:
   - `World`: entity jsou čísla (přidělovaná vzestupně, nikdy znovu), komponenty jsou
     typované záznamy, dotazy vrací entity seřazené podle id.
   - `EventBus`: typované doménové události, synchronní doručení v pořadí přihlášení.
   - `Scheduler`: pevné pořadí systémů podle fáze → pořadí → modulu → id.
   - Injektovaný deterministický `Rng` (seed) a `Clock`, žádné `Math.random()` ani `Date.now()`.
     Vynucuje to ESLint (`no-restricted-globals` / `no-restricted-properties` pro
     `packages/sim/**` a čisté jádro sim-runneru): `Date`, `performance`, `crypto`, časovače
     a `Math.random` tam neprojdou `pnpm lint`. `Clock.nowMs` je vždy `tick * tickMs`
     (nesčítá se po ticích, takže 30/60 Hz nedriftuje).
   - `ModuleRegistry`: topologické řazení podle `dependsOn`, detekce cyklů, chybějících
     závislostí a duplicitních id. Remízy rozhoduje nejmenší id modulu (porovnání po kódových
     jednotkách), ne pořadí registrace – pořadí v `GAME_MODULES` tedy nemá vliv na pořadí
     systémů ani handlerů událostí. Kdo potřebuje běžet před jiným modulem, deklaruje
     `dependsOn`.
   - Dispatch příkazů: příkazy z fronty se zpracují ve FIFO pořadí na začátku ticku.
3. **Kontrakt modulu** (PRD §5) je `GameModule`:

   ```ts
   interface GameModule {
     id: string;
     dependsOn?: string[];
     contentSchemas?: Record<string, ZodType>;
     components?: ComponentDef[];
     commands?: CommandHandler[];
     systems?: SystemDef[];
     subscribe?: (bus: EventBus, ctx: SimContext) => void;
   }
   ```

   Modul je složka `packages/sim/src/modules/<id>/` (`index.ts`, `commands.ts`,
   `systems.ts`, `events.ts`, testy) a záznam v `modules/registry.ts`. Kopírovatelná
   šablona je `modules/_template` a v registru není.

4. **Moduly mezi sebou komunikují jen přes události a veřejné API v `index.ts`.** Import
   interního souboru jiného modulu je chyba.
5. **Server je tenký adaptér.** `ZoneRoom` validuje zprávy Zod schématy z `@ronnage/protocol`,
   převádí je na příkazy simulace a stav simulace promítá do Colyseus Schema. Persistence
   reaguje na události, sim do DB nikdy nesahá.
6. **Hranice hlídá dependency-cruiser** (`pnpm lint:boundaries`, krok CI):
   - sim bez I/O knihoven a bez Node built-inů,
   - jádro sim neimportuje moduly,
   - modul A importuje modul B jen přes `B/index.ts`,
   - `protocol`, `shared` a `content-schema` neimportují sim, apps ani tools,
   - klient neimportuje sim ani server,
   - nic neimportuje `apps/*`.

## Důsledky

- Nový herní systém = nová složka modulu, záznam v registru, schéma obsahu a testy, bez zásahu do jiných modulů.
- Sim lze spouštět headless (`tools/sim-runner`) a testovat se seedem.
- Adaptér a projekce do Schema jsou „nudný“ kód navíc. To je vědomá cena za oddělení.
- Změna existující události je změna kontraktu a vyžaduje novou verzi události.
