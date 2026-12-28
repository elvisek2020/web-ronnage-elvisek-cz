# Lidé, kteří chodí (`walkers`)

Kód: `packages/shared/src/walks.ts` (kde kdo je), `packages/sim/src/modules/npc/{walkers,walk-system}.ts` (kdo koho zdržel),
`apps/server/src/features/walkers/` (zprávy a hodiny), `tools/content-build/src/{walkers,maps/walk-routes}.ts` (trasy),
`apps/client/src/npc/{walkers,server-clock}.ts` a `features/walkers/` (kde ho hráč vidí).
Rozhodnutí: [ADR 0085](../adr/0085-people-of-the-road-and-the-watch.md), kontrakty: [M6.5 §3.3 a §3.10](../milestones/M6.5.md). Rozhovory: [npc.md](npc.md).

## Účel

Formanka, posel nebo hlídka chodí po cestách podle jízdního řádu, dá se s nimi mluvit a obchodovat kdekoli a nikdo je nemusí honit.

**Kdo chodí, není entita.** Zůstává řádkem `zone.npcs` a jeho místo je čistá funkce času světa a trasy, kterou spočítal content-build
(`bundle.walks`). Server i klient se ptají téže funkce, žádná zpráva s polohou neexistuje. Kdo přijde pozdě nebo probudí uspanou kartu, zeptá se jednou
a vidí pravdu.

Server si o každém pamatuje jen `delayMs` (o kolik jde pozdě) a `heldAtMs` (od kdy ho někdo drží), k tomu dva časy trpělivosti. Nic se neukládá: po
restartu je každý tam, kde má podle jízdního řádu být.

## Kdo chodí

Jízdní řád je v hodinách herního dne (1 hodina = 120 s), žádná délka pobytu pod 30 s. `content/zones/greenhollow.yaml`, konec `npcs`.

| Kdo                                             | Zastávky (metry)                                                                                  | m/s | Odchází (hodin)                                | Na cestě |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- | --- | ---------------------------------------------- | -------- |
| formanka Květa, oslice Fíka (`shop.kveta_bags`) | Lipovec 84, 123 – Smolná huť 476, 130,5 (397)                                                     | 1,5 | 6 · 8:30 · 11 · 13:30 · 16 · 18:30             | 55 % dne |
| posel Bohouš (`quest.letter_without_address`)   | Lipovec 66, 141 – Návrší 197, 321 (279) – Rákosná 395,5, 406,5 (231)                              | 1,7 | 5 · 7 · 9 · 11 · 13 · 15 · 17 · 19             | 42 %     |
| nosič Vilém                                     | Kotvín 500, 1308 – Solničky 181, 1249 (327)                                                       | 1,5 | 7 · 10 · 13 · 16                               | 30 %     |
| sběračka Tonka                                  | Zářečí 667, 1309 – Podmajáčí 788, 1354 (145)                                                      | 1,6 | 6 · 8 · 10 · 12 · 14 · 16                      | 19 %     |
| voják Slávek, za ním Tomeš                      | Sedlo 791, 405 – Tábor u Hlásky 819, 742 (358)                                                    | 1,6 | každé tři hodiny, i v noci                     | 62 %     |
| hlídač Lampert (`quest.the_round`, H1)          | nádvoří Strážova 946, 540 – SV bašta 986,5, 500 (182) – JV bašta 986,5, 557,5 (58) – nádvoří (73) | 1,4 | 0 · 3 · 6 · 11 · 16 · 20:30, pokaždé celé kolo | 47 %     |

Od sedmi do sedmi jsou na cestě vždy aspoň dva, v noci chodí jen hlídka a Lampert. Květa a Bohouš spí v Lipovci. Lampářka Apolena (krok P6) zatím není.

Pozdrav má každý čtyři: `first`, `road` (na cestě, i po konci příběhu), `after` a `again`. Všechny čtyři jsou namluvené
(`VOICE_GREETINGS`, [client-voice.md](client-voice.md)), `road` podle stejných pravidel jako ostatní. Tomeš, který jen doprovází, mlčí.

**Lampert (H1)** jde po hradbách hradu: schody a ochoz mu vede `via`. Schody široké metr a půl leží mezi body metrové sítě, ve které se cesta hledá, proto mezi dvěma napsanými body, mezi kterými nic
nestojí v cestě, `findWalk` povede rovnou čáru, když po síti nic nenajde. Na věž nechodí: poslední schod je průchod široký metr a chodec potřebuje 1,2 m. Neprochází žádnou místností
a na západních baštách se nezastavuje, vidí na ně útoční tvorové (hlídá `castle.test.ts`). Hlas zatím nemá.

### Jak přidat člověka, který chodí

1. člověk, rozhovor a texty jako u ostatních ([bible 5.1](../world/greenhollow-world.md)), v rozhovoru řádek `{ when: { at_stop: road }, node: road }`. Bez sukně, zástěry,
   hole, kopí a kulis (`kit`), nesmí mít truhlu, tabuli zakázek ani hlavní úkol,
2. v `zone.npcs` `route`: rychlost 1,4 až 1,7 m/s, zastávky (první = `x`, `z`, `face`), odchody, případně `companion`; `route.<jméno>` je „mezi A a B“. Zastávka stojí
   8 m od každého, kdo stojí, a od jiných zastávek (`town-people.test.ts`). Se zvířetem veď poslední kus cesty přes `via` ze strany, jinak stojí mezi ním a hráčem,
3. první zastávka jižně od z 1024 patří i do `SOUTH_NPC_POINTS` (`tools/map-gen/src/south-town.ts`), pak `pnpm map:generate`,
4. `pnpm content:build` spočítá cestu a hlídá zbytek, jízdní řád vypíše v hlášce. Potřebuje i portrét (`m6.test.ts`) a namluvené pozdravy (`m65.test.ts`), obojí podle [docs/assets.md](../assets.md).

## Kde je

| Dotaz (`@ronnage/sim`)     | Co vrátí                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `placeOf(world, zone, id)` | řádek `zone.npcs` s místem v tomto ticku. **Každé měření vzdálenosti k člověku jde sem** |
| `npcAt(zone, id)`          | řádek obsahu; u toho, kdo chodí, jeho první zastávka                                     |
| `walkerPoseOf(world, id)`  | celá póza (`stop`, `moving`, natočení), `undefined` u stojících                          |
| `walkersOf(world)`         | `{npcId, delayMs, heldAtMs}` všech, pro server                                           |
| `worldMsOf(sim)`           | čas světa v tomto ticku                                                                  |

Podmínka rozhovoru `at_stop: <zastávka> | road` čte totéž (`facts.ts`). Od R2.3 člověka u zastávky zdrží i ohlášený nebo běžící krok řetězu událostí.

## Kdo ho zastaví

Systém `npc.walk` (fáze `update`, pořadí **24**, hned za `npc.leash`). Čísla jsou v `balance.npc.walk`.

1. **Přijatý klik zastaví chodce v tomtéž ticku**, i ze 40 m: drží ho každý `NpcSession` i `NpcApproach` s jeho id. Cesta hráče proto vede přesně tam,
   kde chodec stojí. Po posledním z nich jde dál z téhož místa a o tu dobu později. Podržení trvá aspoň `hold_min_s` (1 s).
2. **Na zastávce rozhovor nic nezdržuje**, dokud chodec nemá odejít. Podržení začne o tick dřív, než by vyrazil: v okamžiku odchodu je póza už „na cestě“.
3. **Nejdéle `hold_max_s` (3 min) v kuse.** Pak všem skončí rozhovor důvodem `walked_on`, kdo byl teprve na cestě k němu, dostane `npc_rejected walking_on`, a
   `hold_pause_s` (1 min) ho na cestě nikdo nezastaví. Totéž platí, když jde pozdě o `late_max_s` (10 min) a víc. Na zastávce mluví vždy.
4. **Zpoždění se dohání** kratším pobytem na zastávce, nejméně `min_stay_s`. Když jeho i místo, kde by měl být, nikdo z hráčů nemá do `reset_range_m`
   (150 m; boti se nepočítají), je hned načas.
5. **Nájezd:** dokud je invaze ohlášená nebo běží, nikdo nevyrazí ze zastávky do `raid_range_m` (60 m) od bráněné oblasti nebo místa, kde se útočníci
   objevují. Kdo je na cestě, jde dál. Čekání na konec nájezdu se do tří minut nepočítá. Modul poslouchá `events.phase_changed` podle jména, na modulu `events` nezávisí.

Obchod, úkoly ani truhly o tom nevědí: `tradeStateOf` se ptá na dnešní místo a chodec stojí, dokud je okno otevřené. Nákup nebo odevzdání, které při
`walked_on` čeká na databázi, doběhne právě jednou.

## Hodiny

Čas simulace jsou ticky a Colyseus po zádrhelu nedohání, simulace tedy za skutečným časem zůstává. Proto má modul vlastní čas světa:

- `npc.world_clock {epochMs}` (jen server, `actor` null) při vzniku místnosti a pak každých 60 s, po zádrhelu nad 0,5 s (`CLOCK_LATE_MS`) hned. **První** čas a chyba nad `clock_jump_s` (2 s) platí hned, menší
  se vyrovná plynule, nejvýš `clock_slew_ms` (50 ms) za tick. Čas světa tak nikdy nejde pozpátku, jen skokem.
- Skok přesune všechny tam, kde mají být. Kdo s někým mluví nebo čeká na konec nájezdu, **zůstane stát a je o skok později**. Dřív než podle řádu nikdy nejde:
  po skoku zpátky se posune jako ostatní.
- Bez příkazu je čas světa časem simulace, testy a `pnpm sim:run` jsou proto opakovatelné.

## Zprávy

| Zpráva             | Komu a kdy                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| S→C `walkers`      | po každém `self` vlastníkovi; **všem**, když se hodiny posunuly aspoň o 250 ms. Platí vždy celá, i se starším `worldMs`                |
| S→C `walker_state` | celé zóně: zastaven, jde dál, dohnal zpoždění. Nejvýš jednou za vteřinu na chodce, platí poslední stav; starší `worldMs` klient zahodí |

Zpráva o podržení může kvůli té vteřině přijít až o vteřinu později, než začalo; `heldAtMs` říká, kde přesně chodec stojí. Server bez `bundle.walks` nedělá nic:
žádné zprávy, žádný příkaz.

## V klientovi

`WalkerStore` (`npc/walkers.ts`) drží stav ze zpráv a na dotaz `placeOf(id)` vrátí místo, natočení, jestli jde (`moving`) a kam (`to`). **Všichni se ptají jeho**, nikdo
sám nepočítá: postava, jmenovka, klik, `F`, minimapa, atlas, cíl a slova úkolu, monitor výkonu.

| Kdo                                        | Odkud místo má                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| postavy (`render/npcs.ts`)                 | `PEOPLE.setWalkers(store)`; `Person.home`, řádek průvodce tam místo vůbec nemá, aby na něj nikdo nesáhl     |
| minimapa a atlas (`ui/nav`)                | `ctx.nav.setWalkers(store)`; minimapa při každém kreslení, otevřený atlas dvakrát za vteřinu (`setPeople`)  |
| úkoly (`quest-target.ts`, `quest-text.ts`) | token `WALKERS`; nápověda na člověka, který chodí, nese `npc` a katalog ji po načtení oživí (`withWalkers`) |
| klik správce do atlasu, monitor výkonu     | token `WALKERS` přes `peopleNow`                                                                            |

- **Nic neskočí před očima.** Každý chodec má vlastní zobrazený čas, který běží za tím pravým po téže cestě (`easedTime`). Podržení ohlášené o vteřinu později = těch
  pár kroků se vrátí (nad 0,4 s se otočí, jinak ustoupí), propuštění a srovnání hodin = o čtvrtinu rychlejší nebo pomalejší chůze. Skočí jen přes 4 s rozdílu
  (skok hodin, „je hned načas“) a po vteřině, kdy se nikdo neptal (skrytá karta).
- **Hodiny** (`npc/server-clock.ts`): zprávy chodí různě pozdě, platí ta nejrychlejší. Pozdější čas je jen zpoždění sítě, dřívější oprava; malá oprava se vyrovná čtvrtinou
  rychlosti, nad 2 s hned. `walkers` začíná znovu (server si mohl hodiny posunout). Totéž čte obloha.
  Když někdo přenastaví hodiny počítače, pozná se to proti `performance.now()` (`check`) a čas světa jde dál, jako by se nic nestalo.
- **Druhý prohlížeč vidí totéž.** Rozdíl je polovina odezvy: vyzkoušeno na skutečné místnosti s pingem 40 a 220 ms a hodinami o dvě hodiny vedle, nejvýš 0,3 m za
  chůze a nula, když stojí.
- **Kdo jde za ním** (`companion`, `render/walk-companion.ts`): druhý člověk nebo osel. Jde jako na provaze: stojí, dokud se provaz nenapne, pak se otočí a jde. Na konci
  cesty ho proto chodec obejde a nikdo nikým neprojde. Je to jen obrázek, bez jmenovky a kliku, a do počtu postav se nepočítá.
- **Dva, kteří se potkají** (Květa a Bohouš v bráně Lipovce, když jde jeden pozdě), se obejdou vpravo, i s oslicí (`othersOnTheRoad`).
- Vyhýbání hráči na cestě, krok nohou a lucerna v noci: [client-render-world.md](client-render-world.md#lidé-m6).

## Boti a nástroje

Boti serveru ani zátěžový test za chodci nechodí a neberou úkoly, které je potřebují (`apps/bots/src/walkers.ts`): zdržovali by je hráčům. Zastávky zůstávají
v `clickable`, bot na nich nestojí. Scénář `shop` simulace je nemá mezi obchody, `quest-player.ts` a invariant `session_in_range` se ptají `placeOf`.

## Testy

- `npc/walkers.test.ts`: podržení v tomtéž ticku, víc lidí najednou, tři minuty, minuta bez zastavení, příliš pozdě, zastávky, dohánění, obchod a odevzdání
  při `walked_on`, hodiny (první čas, skok, plynulé vyrovnání), nájezd a náhodný provoz (nikdy mimo cestu, nikdy skokem před očima).
- `zone-trace-walkers.test.ts`: co slyší klienti místnosti (dva hráči, výpadek a návrat, převzetí, údržba, zpožděné ticky).
- Klient: `npc/walkers.test.ts` (místo, pozdní podržení, dohánění, dva prohlížeče, osel), `npc/server-clock.test.ts`, `render/npcs.test.ts` a `npc-space.test.ts` (postava, obcházení),
  `figures/stride.test.ts` a `npc-figures.test.ts` (krok podle metrů), `quests/quest-target.test.ts` (cíl jde s ním), scéna `client-walkers.txt` ([záznam klienta](client-host.md#testy)).
- Obsah: `m65.test.ts` (celý den po desetinách vteřiny: volná zem, žádný skok, pobyty, kdo je kdy na cestě), `quest-walkthrough.test.ts` (Dopis bez adresy oběma povoláními).
- E2E `shop` krok 8c (`tools/e2e/src/shop-walkers.ts`): Květa, ať je kdekoli, bochník z brašen, rozhovor na cestě zastaví chodce i pro druhého klienta. Kde kdo je, si nástroj
  počítá sám z jízdního řádu a zpráv, na hodinu nikdy nečeká.
- Zkušební chodkyně: `withTestWalker(content, zoneId, rules?)` z `@ronnage/sim/testing` (po `withTestPeople`).
