# Hostitel funkcí v klientovi

> Část klienta, ne modul simulace. Kód: `apps/client/src/host/`, `apps/client/src/features/` a `apps/client/src/ui/window-stage.ts`. Rozhodnutí:
> [ADR 0082](../adr/0082-feature-hosts.md), zadání a postup: [M4.20](../milestones/M4.20.md). Protějšek na serveru:
> [host.md](host.md), tam je i [postup pro celou funkci na obou stranách](host.md#celá-funkce-na-obou-stranách).

## Účel

Okna, rozhovor, úkoly a totemy se dřív znaly navzájem: každé okno zavíralo jmenovitě všechna ostatní a každé místo, které poslalo
záměr hráče, rušilo jmenovitě všechno rozdělané. Teď každá funkce řekne o sobě, co dělá (`ClientFeaturePart`), a hostitel to ostatním
vyřídí. **Žádnou funkci nezná jménem.**

| Soubor               | Co v něm je                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `host/intents.ts`    | tabulka vlastních záměrů (`INTENT_RULES`), `OwnIntents`: společné číslo `seq`, co nový záměr ukončí           |
| `host/parts.ts`      | co smí funkce o sobě říct (`ClientFeaturePart`, `WindowPart`, `EscapePart`), `oneWindow` pro obyčejné okno    |
| `host/windows.ts`    | `HostWindows`: jen jedno velké okno naráz a co otevřené okno udělá kolem sebe                                 |
| `host/world-host.ts` | `WorldHost`: jeden na návštěvu světa, předává háčky a zprávy, řadí kroky `Esc` a klávesu `F`                  |
| `host/context.ts`    | co funkce dostane (`WorldContext`), `defineClientFeature`, `startFeatures`                                    |
| `host/messages.ts`   | zprávy serveru pro funkce: vlastní (`on(kontrola, obsluha)`) a společné s jádrem (`HeardMessage`)             |
| `host/tokens.ts`     | služby, které dává jádro jedné funkci; `ServiceToken`, `TokenMap`, `resolveFeatures` jsou v `@ronnage/shared` |
| `host/signal.ts`     | `Signal`: odběry, které funkce nabízí jiným (chyba jednoho posluchače nezastaví ostatní)                      |
| `features/index.ts`  | seznam funkcí; jen on smí importovat `features/<id>/feature.ts`                                               |
| `ui/window-stage.ts` | provedení v HUD: ztmavení (`.rl-scrim`), místo pro chat a oznámení, posun obrazu                              |
| `ui/escape.ts`       | celé pořadí `Esc` jako čistá funkce, okna do ní vstupují jen jako kroky (`parts`)                             |

Funkce ve složkách (`features/<id>/`): `combat` (proč útok skončil sám), `events`, `fame`, `hazards`, `npc` (rozhovor a obchod), `travel`. `App.enterWorld` zatím sám skládá části
`quests`, `skills`, `character` a `map`: stejný tvar `ClientFeature`, jen bez vlastní složky. Co funkce kreslí ve 3D světě, je její
[vrstva](#vrstva-3d-světa) (`render/world-layer.ts`).

## Jak přidat funkci

1. `features/<id>/feature.ts` s `defineClientFeature({ id, after, create(ctx) { … return část; } })` a řádek v `features/index.ts`. `app.ts`
   ani `net/connection.ts` se neotevírají; když to bez nich nejde, chybí háček nebo token.

   ```ts
   export const chestFeature = defineClientFeature({
     id: 'chest',
     after: ['npc'],
     create(ctx) {
       const desk = createChestDesk({ t: ctx.t, slot: ctx.slot, bag: ctx.use(BAG).model });
       return {
         messages: { chest_open: on(toChestOpen, (message) => desk.open(message)) },
         picks: { owns: (id) => chestOf(id) !== null, interact: (id) => desk.walkTo(chestOf(id)) },
         selfReady: () => desk.close(),
         dispose: () => desk.destroy(),
       };
     },
   });
   ```

2. Co má vidět jiná funkce nebo `app.ts`, je v `features/<id>/public.ts`: tokeny a typy, nic jiného (`pnpm lint:boundaries`).
3. Projdi si otázky: co zmizí při `self`, v nové místnosti, po smrti a při odchodu? Který vlastní záměr hráče to ukončí? Patří tomu `F`?
4. Napiš scénu do záznamu klienta ([M4.20](../milestones/M4.20.md#the-trace-of-the-client)) a uprav pořadí v `features/index.test.ts`.

**Pořadí** určuje `after`, při shodě id, a platí pro všechny háčky: character → combat → events → npc → quests → fame → hazards → map → skills → travel.
`dispose` jde pozpátku. Kdo se nepodaří vytvořit, toho klient ohlásí a svět běží bez něj (v testu je to chyba); jeho tokeny pak nikdo nedodá, proto
se na ně jádro ptá přes `find`. Co taková funkce stihla vložit do HUD nebo do 3D světa, už nikdo neuklidí: vrstvu a prvky přidávej až za tím, co může selhat.

## Co funkce dostane (`WorldContext`)

- `me`: vlastní postava, jak ji řekl server (`id`, `level`, `dead`, `zoneId`, `fighting`, `unhurt`,
  `pose()` = kde je nakreslená). Mezi dvěma místnostmi je `id` null.
- `intents` (viz níž), `walk` (`to`, `halt`, `refused(seq)`, `standFirst()`, `grid()`), `send`, `api` (požadavek s tokenem účtu).
- `windows`, `keys` až když se něco děje, ne během `create`. `ready()` = klávesy a kliky patří světu.
- `hud`, `slot` (vrstva velkých oken), `nav`, `world` (null bez WebGL), `audio`, `settings`, `items`, `guide`, `t`, `notice`, `journal`, `keyText(akce)`.
- `provide`, `use`, `find`: služby podle tokenu. **Co potřebují dvě funkce, je člen kontextu, co jedna, je token.**
- `me.level` a `me.zoneId` zatím žádná funkce nečte, jsou v dohodnutém rozhraní pro další vydání.

| Token                                                                   | Dává          | K čemu                                                                                |
| ----------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| `BAG`                                                                   | jádro         | batoh, jeho požadavky a rozpočet změn, postava očima obchodníka                       |
| `PEOPLE`                                                                | jádro         | lidé ve 3D světě (`render/npc-world.ts`): kdo je na dosah, kdo mluví                  |
| `MAP`, `VEIL`, `STAFF_COMMANDS`, `DROPS`, `CLASS_COLORS`, `FIRST_STEPS` | jádro         | přepnutí mapy, závoj před skokem, příkazy správců, kořist kolem, barvy tříd, průvodce |
| `QUEST_GUIDE`, `QUESTS_IN_TALK`                                         | jádro (úkoly) | fronta oznámení a cíl úkolů pro cestování; stránky úkolů a potřebné věci pro rozhovor |
| `NPC_TALK`                                                              | npc           | kdo je do 14 m, začátek a konec rozhovoru (viz [client-npc.md](client-npc.md))        |
| `OPEN_SHOP`                                                             | npc           | odmítnutá změna batohu patří obchodu, `I` dá fokus do jeho batohu                     |
| `TRAVEL`                                                                | travel        | cesta z atlasu, řada objevů                                                           |
| `EVENTS`                                                                | events        | stav invaze pro panel správy                                                          |
| `BURNS`                                                                 | hazards       | boj ukázal popálení, okraj obrazovky se rozsvítí                                      |

## Zprávy serveru

- **Vlastní zpráva** je řádek v `messages`: `hazard_state: on(toHazardState, obsluha)`. Kontrola tvaru vrátí `null` = zpráva se zahodí. Každou zprávu
  čte nejvýš jedna funkce (jinak chyba při vstupu); jádro ji smí číst také a je první (`gm_result`: chat a panel správy, pak cestování).
- Předává je `ZoneConnection` (`routes`) jen z místnosti, která platí, a **se zpožděním `?lag=` jako všechny ostatní**.
- **Zprávu jádra** (`path`, `combat_events`, `died`, `inventory_delta`) funkce uslyší přes `hears`. Jádro ji přečte a zavolá `host.hear` na místě,
  kde na pořadí záleží: postava, ke které se jde, před první kresbou cesty, obchod až po batohu, čtení u totemu skončí před kresbou úderu.
- Že každou zprávu serveru někdo čte, hlídá `app-trace.test.ts`.

## Vlastní záměr

Cokoli hráč postavě nařídí, nahradí to, co dělala. Odesílá se **vždy** přes `intents.start(druh, odeslání)`: dostane číslo, a teprve
když zpráva opravdu odešla, číslo platí a zbytek skončí. Dvoukrokové `intents.approach` (`next`, `commit`) je pro toho, kdo odesílá sám
(sbírání, rozhovor). Co začal server nebo jiná zpráva, hlásí `began` (`cast`, `skill_walk`, `staff_jump`).

| Druh         | Zpráva                   | Klávesy pohybu | `seq`      | Útok  | Značka dlouhé cesty  | Cesta k člověku a věci | Čeká na `path` |
| ------------ | ------------------------ | -------------- | ---------- | ----- | -------------------- | ---------------------- | -------------- |
| `walk`       | `move_to`                | pustí          | ano        | končí | nová                 | končí                  | svět sám       |
| `stop`       | `stop`                   | pustí          | ano        | končí | zmizí                | končí                  | –              |
| `steer`      | `steer` (ne heartbeat)   | –              | ano        | končí | zmizí                | končí                  | –              |
| `attack`     | `attack`                 | už puštěné     | ano        | –     | dokud ji server drží | končí                  | ano            |
| `skill`      | `skill_use` na nepřítele | jen u sesílání | ano, tiché | –     | zůstává              | **pokračuje**          | –              |
| `skill_walk` | přišlo `skill_approach`  | odpočívají     | od serveru | končí | dokud ji server drží | končí                  | ano            |
| `approach`   | sbírání, `npc_interact`  | pustí          | ano        | –     | dokud ji server drží | končí                  | ano            |
| `travel`     | `waystone_travel`        | pustí          | ano        | končí | dokud ji server drží | končí                  | –              |
| `sit_down`   | `sit`                    | pustí          | –          | končí | zůstává              | končí                  | –              |
| `stand_up`   | `sit`                    | –              | –          | –     | zůstává              | končí                  | –              |
| `cast`       | přišlo `cast` s délkou   | –              | –          | –     | zmizí                | končí                  | –              |
| `staff_jump` | `gm_command travel`      | –              | –          | končí | dokud ji server drží | končí                  | –              |

- **Tiché číslo** (`quiet`): dovednost na dosah nikam nejde, proto o cestách dál rozhoduje záměr před ní, dokud server neřekne, že jde.
- Dovednost na sebe nebo na spojence není záměr a nikomu se nehlásí. Heartbeat a puštění kláves kvůli jinému záměru také ne (`take`).
- Mrtvá postava nezačne nic, jen klávesy jdou pustit vždy.
- Funkce se to dozví v `otherIntent(druh)`. Kdo čeká, až postava někam dojde, ptá se `endsWalk(druh)`; kdo má jiné pravidlo, má
  vlastní seznam (`ENDS_READING` síně slávy: útok, dovednost a cestování, chůze ne).

## Okna

`WindowPart` řekne, co okno dělá se svým okolím. Pravidla platí, jen když si o ně řekne:

| Pole                  | Co znamená                                                                                                | Kdo ho má dnes                 |
| --------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `group`               | `large` = nikdy dvě naráz, `none` = stojí samo                                                            | vše `large`, jen mapa `none`   |
| `isOpen()`, `close()` | `close` bez otázky; volá ho hostitel, když přichází jiné okno                                             | všechna                        |
| `rect()`              | kde okno je: obraz posune vlastní postavu vedle něj (`viewShiftFor`)                                      | Postava, síň slávy, rozhovor   |
| `left()`              | levý okraj v místních px: tam končí chat                                                                  | Postava, npc, Úkoly, síň slávy |
| `picture()`           | vlastní posun místo toho podle `rect` a bod, který zůstane ve světle                                      | rozhovor (oba, kdo mluví)      |
| `dims`                | svět za oknem ztmavne                                                                                     | npc, Úkoly, síň slávy          |
| `hidesPlates`         | vedle okna nejsou jména lidí a vrstev (`WorldView.setPlatesHidden`; rozhovor si je skrývá přes `setTalk`) | Úkoly, síň slávy               |
| `coversChat`          | `always` = z chatu zůstane řádek pro psaní, `when_narrow` = jen když okno začíná blíž než 252 px od kraje | npc, Úkoly; síň slávy          |
| `takesKey`            | `F` a mezerník nepatří věcem kolem postavy                                                                | npc, síň slávy                 |
| `hasFocus()`          | fokus je uvnitř: v jeho textovém poli `Esc` dál zavírá okno                                               | npc (počet kusů v obchodu)     |

- Okno, které se ukázalo, zavolá `windows.opened(id)`, okno, které zmizelo, `windows.closed(id)`. `opened` nejdřív zavře ostatní velká okna. Kdo
  potřebuje, aby zmizela dřív, než se samo ukáže (Postava, kniha dovedností), volá před tím `makeWay(id)`.
- Rozhovor a obchod jsou pro hostitele **jedno** okno (`npc`): při přechodu mezi nimi se jen znovu změří. Nový pohled uvnitř rozhovoru
  (záložky, truhla) proto nové okno nepotřebuje.
- `windows.arrange()` běží i pětkrát za sekundu (`App.syncLabelOccluders`), protože okno se může pohnout i samo.
- Co má v HUD zakrývat jmenovky světa, dostane atribut `data-hud-solid`; seznam v `ui/hud-occluders.ts` se už nerozšiřuje.
- Po odchodu ze světa (`windows.leave()`) se okna ještě zavřou, ale kolem sebe už nic nemění.

## `Esc`

Pořadí celé klávesy je v `ui/escape.ts`: překryv → herní nabídka → **kroky oken** → zrušit cíl → otevřít nabídku. Kroky se ptají podle `order`
(`ESCAPE_ORDER`: otázka 100, stránka nebo seznam uvnitř okna 200, okno 300), při shodě podle pořadí funkcí. Obyčejné okno má krok od `oneWindow`.

## Věci ve světě a klávesa `F`

- **Klik** (levý i pravý) na vlastní id výběru (záporné, nikdy nejde na server): `picks { owns, interact }`. Mají ho npc, úkoly a síň slávy; truhle stačí.
- **`F` a mezerník:** `keys` je seznam nabídek s pořadím `KEY_ORDER`: předmět úkolu na dosah 100 → člověk 200 → místo, kde se čte nebo
  otevírá 300 (totem) → předmět, který je jen vidět 400. První, kdo něco nabídne (`offer`), klávesu dostane, jinak se sbírá kořist. Vlastní kořist na
  dosah a otevřené okno (`takesKey`) hlídá každá nabídka sama (`WorldView.questKeyFree`, `PEOPLE.atHand`).
- `offer` se volá i každý snímek kvůli jmenovkám s klávesou, proto **jen kouká**. Kdo ukazuje klávesu u své věci, ptá se `ctx.keys.taken(pořadí)`
  (má ji někdo přede mnou?) a `ctx.keys.nextAt(pořadí)` (kde je nejbližší za mnou): totem tak ustoupí předmětu, který je blíž.

## Vrstva 3D světa

Věc, kterou funkce ve světě kreslí, je `WorldLayer` (`render/world-layer.ts`). Funkce ji přidá v `create` a vezme pryč v `dispose`; `render/world-view.ts`
se kvůli ní neotevírá a žádnou vrstvu nezná jménem. První jsou jmenovky totemů (`render/totem-plates.ts`).

```ts
const layer = world?.addLayer((ctx) => new Chests(ctx, rules)) ?? null; // ctx: scene, t, container, quality()
// …
dispose: () => layer && world?.removeLayer(layer),
```

| Háček                              | Kdy ho `WorldView` volá                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `update(frame)`                    | každý snímek po pohybu postav: `dtS`, `nowMs`, `heightAt`, `self` (null = vlastní postava tu není), `focus`, `keyText()` |
| `picks`                            | klik a kurzor: objemy (`candidates`), jmenovka pod bodem stránky (`plateAt`), `setHovered`                               |
| `collectPlates`, `setPlatesHidden` | jmenovky do společného rozmístění; rozhovor nebo okno je skryje. Klikat na věc jde dál                                   |
| `setScene(scéna, kolize)`          | mapa zóny nebo null; vrstva, která přijde později, ji dostane hned                                                       |
| `loadingNear(x, z, poloměr)`       | kolik kusů poblíž ještě nemá konečnou podobu: čeká na ně načítací obrazovka i závoj                                      |
| `applyQuality(kvalita)`            | změna kvality grafiky; první hodnotu má `ctx.quality()`                                                                  |
| `leave()`                          | místnost je pryč, návštěva může trvat: na stránce nic nezůstane                                                          |
| `dispose()`                        | konec, volá ho `removeLayer`                                                                                             |

- **Přednost kliku** (`picks.rank`): `object` jako předmět úkolu (`preferObjectHit`: tvor, člověk a vlastní kořist u věci vyhrají, mrtvola ne), `last` jen tam,
  kde nic ze hry není (`lastTakesClick`: před mrtvolou a před hráčem, který stojí za věcí). Vrstva říká, **kde** věc je, co klik udělá, říká `picks` funkce.
- **Id** jsou v jediné tabulce `render/pick-ids.ts` (`PICK_IDS`): záporná, každý druh má svůj rozsah a na server nikdy nejdou. Volné je −100 … −299 (truhly) a
  −903 … −999. Nová věc = řádek v tabulce, `golden-pick-ids.test.ts` hlídá, že se rozsahy nepotkají.
- `setHovered` dostane i id cizí věci; kdo ho nezná, prostě nic nerozsvítí.
- Dvě vrstvy se stejným `id` naráz jsou chyba. Zapomenuté `removeLayer` se proto ukáže při druhé návštěvě světa.
- **`update` nesmí vyhodit chybu:** jako u postav by se svět přestal kreslit. Háčky hostitele chráněné jsou, snímek 3D světa ne.
- Lidé a předměty úkolů mají stejné háčky, ale zatím vlastní pole ve `WorldView` (odejdou s úkoly, Q1). Sloupy totemů patří mapě, ne vrstvě.

## Ostatní háčky

| Háček                    | Kdy                                                                 | Kdo ho má dnes                                         |
| ------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------ |
| `otherIntent(druh)`      | odešel jiný vlastní záměr                                           | npc, úkoly, síň slávy, combat                          |
| `selfReady()`            | přišlo `self`: server neví o ničem, co bylo otevřené nebo rozdělané | npc, úkoly, síň slávy                                  |
| `roomChanged(připojeno)` | jiná místnost, nebo žádná                                           | npc, úkoly, síň slávy, combat, events, hazards, travel |
| `zoneChanged(zóna)`      | `welcome`                                                           | travel                                                 |
| `died()`                 | vlastní smrt, **jednou**, ať ji dřív řekne zpráva `died`, nebo stav | npc, úkoly, síň slávy, combat                          |
| `selfChanged(postava)`   | stav řekl něco o vlastní postavě, i když se nic nekreslí            | travel (`dead`)                                        |
| `levelChanged(úroveň)`   | jiná vlastní úroveň                                                 | npc, úkoly                                             |
| `frame(ms)`              | každý snímek ve světě, před pohybem vlastní postavy                 | npc, síň slávy, combat, hazards, travel                |
| `dispose()`              | odchod ze světa, pozpátku                                           | všechny ve složkách                                    |

- **Stav, na kterém záleží, nikdy neber z `frame`:** skrytá karta nic nekreslí a funkce by o něj přišla. `frame` je jen pro to, co je vidět.
- Chyba v jednom háčku ostatní nezastaví. Jde cestou každé nezachycené chyby (`reportLater`): do konzole a do hlášení chyb, v testu test shodí.
- Okno Postava a kniha dovedností jsou součást jádra: smrt a novou místnost jim říká `app.ts` přímo.
- Umírání a popáleniny zatím kreslí jádro (`App.showCombatEvents`), proto token `BURNS`. Zmizí s bojem jako funkcí.
- **Nový háček** vzniká, až ho potřebují dvě funkce, jedné stačí token.

## Co čeká na další funkce

Zmrazené rozhraní příštího vydání jmenuje i věci, které tu záměrně ještě nejsou, protože by je dnes nikdo nepoužil. Přidá je společný přípravný commit (R7),
ne jednotlivé funkce:

- `ctx.clock.worldMs()` a token `WORLD_CLOCK`: hodiny serveru pro chodící lidi;
- `NPC_TALK.talk(npcId, …)`, `registerView` a `showView`: truhla jako další pohled uvnitř okna rozhovoru. Pro hostitele zůstane jedno okno `npc`, stejně
  jako pevné záložky vlevo;
- rozsah id truhel v `PICK_IDS`.

Místo `UsePart` z návrhu jsou `picks` (klik) a `keys` (`F`), háček `hit` nahradilo `hears.combat_events`.

## Testy

- `host/intents.test.ts`: každý druh ukončí totéž co před přestavbou, čísla, mrtvá postava, neodeslaná zpráva.
- `host/world-host.test.ts`: pořadí háčků, zprávy, `F`, klik, služby, funkce, která nejde vytvořit. `features/index.test.ts`: pořadí funkcí hry.
- `host/windows.test.ts`, `ui/window-stage.test.ts`, `ui/escape.test.ts` (všechny stavy `Esc`).
- `render/world-layer.test.ts` (háčky vrstev), `render/world-view-layers.test.ts` (skutečný `WorldView` bez kreslení: kdy se vrstev ptá a pořadí kliků), `render/fame-totems.test.ts` (jmenovky totemů), `render/golden-pick-ids.test.ts`.
- `testing/app-trace.test.ts`: skutečný klient, i s funkcí navíc, která poslouchá rozhovor nebo má věc ve světě; totéž se skutečnými okny a klávesami ([M4.20, „The trace of the client“](../milestones/M4.20.md#the-trace-of-the-client)).
