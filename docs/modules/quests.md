# Modul `quests`

Kód: `packages/sim/src/modules/quests/`. Rozhodnutí: ADR 0051 (dostupnost se počítá, dokončení je
transakce), ADR 0027 (inventář a ledger). Specifikace: [M6.1](../milestones/M6.1.md) (nejdřív „Step 0
result“). Rozhovor, ve kterém se úkoly berou a odevzdávají, řeší modul [`npc`](npc.md), tabulky a pravidlo
„XP právě jednou“ server ([M6.1 §7](../milestones/M6.1.md)).

## Účel

Deník úkolů každé postavy: přijetí, postup, zahození, sesílání u předmětu ve světě a odevzdání jako **jedna**
změna inventáře. Běžící stav drží simulace, dokončení rozhoduje databáze. Neřeší značky nad hlavami ani mapu:
ty si počítá klient stejnými funkcemi z `packages/shared/src/quests.ts`. Modul nepoužívá náhodu.

Bez části obsahu `quests` nedělá nic a každý hráčský příkaz vrátí `unavailable`.

## Závislosti

- `dependsOn`: `party` (D1), `presence`, `spatial`, `vitals`, `progression`, `inventory`, `spawn`, `loot`, `discovery`,
  `travel`, `movement`, `combat`, `skills`, `rest`, `gm`, `npc`, `events` (R2.3). **`npc` ani `loot` modul `quests`
  neimportují:** podmínky rozhovorů dostává `npc` přes `registerDialogueFacts`, zabití chodí událostí
  `loot.kill_shares`.
- Obsah: `content.quests` (nepovinný, čte se z kontextu), `zones`, `items`, `balance.world`.
- Soubory: `commands.ts` (kontroly), `progress.ts` (počítání a kroky), `use.ts` (předměty ve světě),
  `turn-in.ts` (odevzdání a XP), `restore.ts` (uložené řádky → deník), `log.ts` (jediný zápis `QuestLog`).

## Veřejné rozhraní (`index.ts`)

| Export                                                     | Popis                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| `questLogOf(world, entity)`                                | Deník hráče; `undefined` bez obsahu úkolů.                                |
| `questWhoOf(world, entity)`                                | Vstup sdílených funkcí (`QuestWho`); `undefined`, dokud je deník zavřený. |
| `questDayOf(world)`                                        | Den zakázek zóny, `''` před prvním `quests.day_changed`.                  |
| `questUseStateOf`, `isUsingQuestObject`                    | Běžící sesílání u předmětu.                                               |
| `questKeyOf(questId, period)`                              | Klíč jednoho dokončení (`QuestLog.paid`, značky XP na serveru).           |
| `QuestLog`, `QuestUse`, `PendingTurnIn`                    | Komponenty; zapisuje je jen tento modul.                                  |
| `QUESTS_COMMANDS`, `QUESTS_ERRORS`, `QUESTS_SYSTEMS`, typy | Kontrakt (zmražený v kroku 0).                                            |

`QuestLog` se nikdy nemění na místě: každá změna je nový objekt. `unknown: true` = deník je zavřený, dokud
nepřijde úplný `quests.restore`; do té doby se nic nepočítá a nic nejde přijmout.

## Příkazy

Hráčské příkazy kontrolují v tomto pořadí a vrací první důvod, který selže:

| Příkaz           | Payload                     | Pořadí kontrol                                                                                                                                                                                                       |
| ---------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quests.accept`  | `{npcId, questId}`          | `invalid`, `unavailable`, `unknown_quest`, `dead`, `no_session`, `wrong_npc`, `already_active`, `already_done`, `level_too_low`, `level_too_high`, `wrong_class`, `requires`, `not_today`, `daily_limit`, `log_full` |
| `quests.turn_in` | `{npcId, questId, choice?}` | `invalid`, `unavailable`, `unknown_quest`, `dead`, `no_session`, `wrong_npc`, `not_active`, `not_ready`, `choice_required`, `choice_invalid`, `busy` (jiné odevzdání běží)                                           |
| `quests.abandon` | `{questId}`                 | `invalid`, `unavailable`, `not_active`, `busy` (právě se odevzdává)                                                                                                                                                  |
| `quests.use`     | `{objectId}`                | `invalid`, `unavailable`, `dead`, `sitting`, `in_combat`, `busy` (sesílání u předmětu, cestování nebo dovednost), `not_needed` (nikdo ho nechce, nebo jsou blízké body použité), `too_far`                           |

Důvěryhodné příkazy (`actor: null`, jinak `forbidden`):

- `quests.restore {entity, active, done, doneToday, unpaid, unknown?}` deník **nahradí**, zahodí id, která obsah
  nezná, omezí krok a počty na dnešní obsah a vyplatí `unpaid`. Běžící odevzdání a `paid` zůstanou.
- `quests.day_changed {day}` nastaví den zakázek. Přijaté zakázky zůstávají a patří ke svému dni.
- `quests.cancel_use {entity}` ukončí sesílání (převzetí, linger, údržba), bez něj nic.

Úkol s `teaches: <kámen>` naučí postavu při přijetí cestovní kámen, jako by u něj stála (`learnWaystone` z [discovery](discovery.md), 0 XP), a zůstane jí i po zahození úkolu.
Dnes ho má jen „Dopis do Kotvína“.

## Postup

| Cíl         | Zdroj                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kill`      | `loot.kill_shares`: postavy s podílem aspoň `credit_min_share` a ten, kdo dorazil, jejichž **současná** entita je do `credit_radius_m` od mrtvoly, živá i mrtvá. D1: má-li tolik posádka dohromady nebo dorazil někdo z ní, počítá se i každému jejímu členu s prsty (`party.withAHand`), i za škrábnutí. Jedno zabití posune všechny úkoly. Nepovinné `near` = bod v lovišti, které myslí text úkolu; čte ho jen nápověda klienta. |
| `talk`      | `npc.talked` a právě otevřený rozhovor s danou osobou (ne jen její truhla)                                                                                                                                                                                                                                                                                                                                                          |
| `visit`     | `quests.scan`: živá postava v obdélníku oblasti (všechny oblasti, ne jen první shoda)                                                                                                                                                                                                                                                                                                                                               |
| `waystone`  | `quests.scan`: postava kámen zná, i když ho našla dávno                                                                                                                                                                                                                                                                                                                                                                             |
| `use`       | doběhlé sesílání u předmětu; každý bod se počítá jednou                                                                                                                                                                                                                                                                                                                                                                             |
| `event`     | R2.3 `events.rewards_planned`: oprávněná postava, která je na konci nájezdu nebo kroku řetězu ve hře (`step`, `outcome`), [events.md](events.md#řetěz-r23)                                                                                                                                                                                                                                                                          |
| `encounter` | R2.4 vyhraný vlastní souboj (`content/encounters`); na nikoho se nečeká, smí ho mít i hlavní příběh. Mají ho `quest.last_ember` a zakázka `contract.kept_flame`                                                                                                                                                                                                                                                                     |
| `answer`    | R3 postava dala vlastní odpověď (`branches.changed`, [branches.md](branches.md)); platí i ta z dřívějška, půjčená ne. Má ho `quest.two_shadows`                                                                                                                                                                                                                                                                                     |
| `deliver`   | nikam se neukládá, čte se z batohu při odevzdání                                                                                                                                                                                                                                                                                                                                                                                    |

Kroky jdou po sobě, cíle uvnitř kroku v libovolném pořadí. Po přijetí, po každé změně kroku a po
`quests.restore` se nový krok hned vyhodnotí: známý kámen, místo, kde postava stojí, a otevřený rozhovor
se počítají ihned, takže se může zavřít i několik kroků najednou. Zabití ani použití se do dalšího kroku
nepřenášejí.

Zabití v super režimu (M4.15) se počítá do úkolů i do zakázek (do 23. 12. 2026 jen do úkolů).

**Věc kroku řetězu** (R2.3): `quests.use` zná i předměty, které patří běžící události (`isEventObject`, `eventObjectFor` z modulu `events`). Úkol ani otevřený deník
nepotřebují, délku a dosah mají vlastní, bod je po použití pryč pro všechny a kdo u něj pracoval také, je hotový s ním. Konec kroku sesílání zruší (`cancelled`).
Přijetí úkolu s cílem `event` zkrátí pauzu řetězu (`hastenChain`).

**Sesílání u předmětu** (`use_s`) nejdřív zastaví cestu, řízení a auto-útok a tiše zruší přibližování ke kořisti
nebo k osobě. Přeruší ho pohyb a stop (`moved`), útok, dovednost a cestování (`action`), zásah i minutý
a nepřátelský efekt (`attacked`), smrt (`died`), sednutí (`sat`), přesun správcem, server nebo zahození úkolu
(`cancelled`).

### Vzácný lov (M4.18, ADR 0071)

Kód `hunt.ts`. Lov = otevřený cíl `kill`, který splní jen vzácný mob se známou půdou (`rareHuntOf` v `@ronnage/content-schema`).
Každé započtené zabití obyčejného tvora na té půdě (`rareGroundsOf`: všechny spawny stejné oblasti) zvedne `QuestProgress.hunt[cíl]`.
Po `after` kusech zavolá `callRare` (mob s `rare.lair` přijde do svého kouta, `spawn.md` „Doupata“). Dokud vzácný mob žije nebo je na cestě (`isRareComing`), nic se nepřidává a **počet zůstává plný**, takže
restart mezi zavoláním a zabitím stojí jen jeden další kus. Teprve jeho smrt počet mění (`endHunts`): kdo má zásluhu a lov mu ještě neskončil,
začíná od nuly; kdo ho zavolal a zásluhu nemá, zůstane na polovině (jinak by mu kamarád bral jednoho za druhým), i když byl zrovna pryč
(`huntDebts`, jen v paměti); ostatním lovcům se nezmění nic. Když `callRare` odmítne (na půdě žije jiný silný tvor), zkusí to další kus.
Událost `quests.hunt_counted {entity, questId, mobId, called}` chodí při každé změně počtu, `isHuntComing` = `QuestEntry.coming` na drátě.
Půdy i lovy si `@ronnage/content-schema` pamatuje podle objektu obsahu: předávej `content.zones`, ne nový objekt.

`openHuntsOf({world, content}, entity)` = koho postava loví. Server (`rooms/rare-sightings.ts`) podle něj posílá `rare_sighting`: při
objevení, po `quest_log`, každých 5 s, když se mob posunul o 8 m, a `at: null`, když zmizel nebo lov skončil. Počet se
ukládá do `character_quest.progress` (`{"a": {"h": 7}}`).

## Odevzdání

1. Příkaz jen založí `PendingTurnIn` a vrátí `ok`.
2. `quests.process` čeká na jinou běžící změnu inventáře nejdéle `turn_in_wait_s`, pak `busy`. Běží před
   automatickým sbíráním, takže ho kořist na zemi nikdy nezdrží.
3. Znovu ověří, že postava žije a úkol je hotový (`dead`, `not_ready`). Zavřený rozhovor nevadí.
4. `planExchange` (modul `inventory`) odebere zboží a do uvolněného místa naplánuje odměnu. Nevejde se =
   `bag_full` s počtem chybějících míst, chybí zboží = `missing_items`; úkol zůstává hotový.
5. Jedna mutace s důvodem `quest_reward`, `sourceRef` = `quest:<id>[:<den>]` a `quest {questId, period, xp, sp}`.
   Od té chvíle čeká bez limitu, transakce vždy skončí.
6. `inventory.committed` úkol dokončí, **i když změnu simulace nepoužila** (`applied: false`): pravdu má DB.
   Když entita mezitím odešla, neudělá nic; řádek je nezaplacený a vyplatí ho příští `quests.restore`.
7. Selhání: `conflict` počká na `inventory.reloaded` a zkusí to jednou znovu, `already_claimed` zavře deník
   a vydá `quests.resync` (server načte řádky znovu). `db_error` = nikdo neví, jestli DB zapsala (odpověď se
   mohla ztratit): `failed` **a** `quests.resync`, server načte i batoh. Ostatní = `failed`.

**XP právě jednou:** `QuestLog.paid` drží klíče dokončení, jejichž XP už tato entita dostala. Brání dvojí výplatě,
když `quests.restore` přečte řádek dřív, než do simulace dorazí jeho commit, i v opačném pořadí. Server navíc
vynechá klíče zděděné z `RecentLeave`; oba filtry jsou potřeba. XP úkolu je pevné: bez násobku událostí a bez
srážky za rozdíl úrovní, na stropu propadne jako u zabití, ale dokončení se zaznamená.

## Události

| Událost (`SimEvents`)                    | Kdy                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `quests.accepted`, `quests.abandoned`    | Server vloží nebo smaže řádek.                                                               |
| `quests.progressed`                      | Cíl postoupil (nikdy `deliver`).                                                             |
| `quests.stage_changed`                   | Začal další krok.                                                                            |
| `quests.ready`                           | Poslední krok je hotový, jednou; ne u kroku s `deliver`.                                     |
| `quests.xp_granted`                      | XP je v úrovni postavy: po commitu i z `restore`. Nejvýš jednou na postavu, úkol a období.   |
| `quests.completed`                       | Hned po ní, s odměnou a s `next` (`followUpOf`). Z `restore` s `currency: 0` a bez předmětů. |
| `quests.turn_in_failed`                  | Přijaté odevzdání se nepovedlo.                                                              |
| `quests.use_started`, `quests.use_ended` | Sesílání u předmětu; před `done` už přišel `quests.progressed`.                              |
| `quests.resync`                          | DB ví víc než deník, nebo to po `db_error` není jisté; je zavřený do úplného `restore`.      |

## Systémy

| Systém           | Fáze          | Pořadí | Co dělá                                                                                                      |
| ---------------- | ------------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| `quests.process` | `update`      | 20.5   | Odevzdání, po `inventory.resume_deferred` (19) a `loot.approach` (20), před `loot.auto_pickup` (21).         |
| `quests.use`     | `update`      | 51     | Doběhlá sesílání, po `travel.channel` (50).                                                                  |
| `quests.scan`    | `post_update` | 21     | Místa a kameny, ve stejných ticích jako `discovery.scan` (20) a hned po něm; bez `balance.world` každý tick. |

## Data a balanc

- `content/quests/rules.yaml` (limity, vzdálenosti, časy, denní zakázky) a ostatní soubory složky; schéma
  `packages/content-schema/src/quests.ts`. Nový úkol, tabule nebo předmět je jen YAML.
- Pravidla odměn hlídá `tools/sim-runner/src/quest-economy.test.ts` nad skutečným obsahem: podíl XP z úkolů
  vnitrozemí na úroveň 10–75 %, spolu s úkoly pobřeží (M6.3) nejvýš 80 % (na 5. úrovni už je 77 %, tam žádné další XP
  nepřidávej) a celkem 30–45 %, XP jednoho úkolu proti `xp_to_next`, zlaťáky do 30 % a lektvary do
  20 % příjmu úrovně, zboží aspoň za 1,25násobek výkupu, výběr odměny nikdy horší než obchod.

- **Kapitola 7 (R2.2, `chapter_7.yaml`)** je pro nejvyšší úroveň: `min_level` 20, žádné XP, zlaťáky a lektvary v mezích úrovně 19. „Kterýkoli Popelář“ je `kill`
  se šesti šablonami (`maxKillMobs` 8), šátky (`item.sooty_scarf`) padají jen z nich. Čtyři věci jsou čtyři předměty po jednom bodu, protože jeden předmět má
  jeden model. Leží za dvojicemi tábora, takže každá stojí nejvýš jeden boj.
- **Konec kapitoly 7 (R2.4):** `quest.three_things` (tři věci po Eliášovi na místech kapitol 3 a 4) a `quest.last_ember` (vrchol Hlásky → vlastní souboj → ohniště, odevzdání u Ignáce).
  Poslední úkol otevírá portál `hlaska_up` a dává velký kus sady (`choice`, každému povolání jeden, tedy bez otázky). Kapitola celá drží 30 % příjmu úrovně 19 ve zlaťácích.
- **Výměna uhlíků (`keeper_set.yaml`, R2.4):** čtyři vedlejší úkoly s `deliver` tyrkysových uhlíků (6, 6, 7, 7), každý jednou a v libovolném pořadí, bez zlaťáků a XP. Uhlíky dávají jen
  dvě zakázky Ignácovy tabule (strážce 3, Cizí oheň 2): šest dní s oběma, devět jen se strážcem. Počítá to `quest-economy.test.ts`. Uhlík nikde neleží, proto k němu
  úkol vede na mapě k Ignácovi, který ho za zakázky dává (`contractGiverOf`), a říká to i cíl, nabídka a popis věci.
- **Levá ruka devátého hlasu (`ninth_voice.yaml`):** `quest.listening_hand` u Alžběty, od úrovně 19 po posledním úkolu kapitoly 6, i pro toho, kdo ji má dávno za sebou.
  Používá předměty kapitol 2, 3 a 6 (jeden předmět smí patřit víc úkolům) a tvory pustiny. Každému povolání dá jeden kus, o bod lepší než nejlepší jiný do levé ruky;
  drží to `quest-economy.test.ts`. Se strážcem na Hlásce to nic nedělá: 50 soubojů mága s oběma kusy vyhraje 98 a 98 % (uhýbá 0,8), 52 a 48 % (0,65), 4 a 2 % (0,4).
- **Kapitola 8, zkouška (R3.2, `chapter_8.yaml`):** jediný úkol `quest.two_shadows` pro obě povolání: Alžběta → Libuše a Ignác (v libovolném pořadí) → vrchol Hlásky → oba stíny u staré
  lampy (`encounter`, v libovolném pořadí) → vlastní odpověď (`answer`) → zpět k Alžbětě. Dává 600 zlaťáků a svíčku, žádné XP ani body dovedností. Bez vlastní odpovědi čeká;
  půjčená (zkouška, správce) se nepočítá. Cestu od nabídky po odměnu hraje `quest-two-shadows.test.ts`, slova hlídá `two-shadows.test.ts`.
- **Hrad Strážov (H1, `castle.yaml`):** čtyři vedlejší úkoly po sobě od úrovně 14 do 17, bez boje, výstroje a lektvarů, 8,2 až 8,5 % úrovně. Vlastní pásmo má `castle-economy.test.ts`
  (s vnitrozemím a pobřežím nejvýš 54 % XP z úkolů a žádná úroveň nad 80 %), celé je hraje `castle-walk.test.ts` oběma povoláními bez super režimu. `quest.fell_asleep` chce i `quest.broken_gate` a nemá `or_level`.
- **`beckons: true` (H1):** vedlejší úkol, jehož značka ve světě nezmizí ani tomu, kdo ho přerostl o víc než `trivial_levels` (`isTrivial`, počítá stejně simulace i klient). Mají ho jen čtyři úkoly hradu:
  bez něj by postava na úrovni 20 celý hrad minula. Nový si ho smí vzít jen s takovým důvodem.
- **`object.in_order: true` (H1):** směr ukazuje na první nepoužitý bod v napsaném pořadí, ne na nejbližší (`hintToward`). Použít je jde v libovolném. Je pro věci na podlahách v různé výšce, kde nejbližší bod leží za zdí a o patro výš.
- **Oblast na skále (H1, `areas[].way_in {x, z, from}`):** kdo stojí v obdélníku `from`, toho sledovaný úkol, kompas i mapy vedou nejdřív k tomuto bodu (`wayInto` v klientovi), ne vzdušnou čarou do útesu. Platí pro všechno, co v oblasti leží. Opačným směrem ho čte `metresFromStone` (`@ronnage/shared`): který cestovní kámen je k cíli nejblíž, i s cestou dolů ([client-travel.md](client-travel.md), [travel.md](travel.md)).
- **Předmět úkolu v zavřené zemi (R2.4):** bod smí být zavřený jen u modelu `fire_bowl` (ohniště je samo pevné), když se vedle něj do `use_radius_m` dá stát.
- **Tábor je na mapě jedno místo (R2.2):** dvojice téže skupiny (`pack_call.band`) do 20 m od sebe složí `questCatalogOf` do jednoho kruhu (`campsOf`). Samotná dvojice má
  metr a kompas by ukazoval na první z nich, i když postava bojuje u druhé nebo v jiném táboře.

## Co otevírá moře (P3)

- **`object.under_water`:** bod existuje a jde použít, jen dokud nad ním stojí příliv (`isUnderSea`, od `balance.tide.wade_from_m` vody). Jinak `quest_use` odpoví `not_needed`; je-li na dosah víc bodů, vezme se nejbližší otevřený. Když voda odejde pod rukama, kanál skončí `cancelled`.
- V klientovi se suché body schovají na jednom místě (`QuestLogStore.setSea`, `withTide`): ve světě, na mapách, v kompasu i v cíli. Když je suchý každý, který zbývá, řekne to sledovaný úkol jednou větou (`GoalView.opensWithFlood`, `ui.quests_tide.opens_with_flood`).
  Moře nikomu nic neposílá, proto se na něj `features/tide/quests.ts` dvakrát za vteřinu podívá (`lookAtSea`).
- **Zakázka s `use`** patří dni: její použité body žijí v jejím postupu, takže s další zakázkou jsou zase volné.
- **Lampy** (`zone.lamps`) nejsou úkol: `quest_use` je vezme bez deníku, viz [lamps.md](lamps.md). Kdo jen svítil, dostane poděkování, když tvor padne (`lamp-thanks.ts`, událost `quests.lamps_thanked`).
- **Provaz ve vlastním souboji** (HN, `isRope`, `ropeToPull`, `pullRope` z `encounters`) také ne: je tu jen pro toho, kdo zrovna bojuje, a jako jediná věc jde použít v boji. Obyčejná rána ho nepřeruší, krok a zásah plochou (`encounters.told slipped`) ano. Navíc odpovídá `slipped` a `still_down` a `use` smí nést `seq`: číslo, pod kterým pak pokračuje útok. Viz [encounters.md](encounters.md#kůže-ticho-provazy-hn-pv1).

## Testy

- `quests/quests.test.ts`: pořadí odmítnutí, každý druh cíle, kroky, podíl na zabití (9 %, 10 %, poslední
  rána, 61 m, mrtvý, nová entita téže postavy, super režim), zakázky a změna dne, každé přerušení sesílání,
  obnovení deníku, determinismus.
- `quests/turn-in.test.ts`: jedna transakce, plný batoh, dvě odevzdání v ticku, kořist na zemi, čekání,
  `conflict`, `already_claimed`, `applied: false`, commit po odchodu, `restore` před commitem i po něm,
  `planExchange`.
- Fixture `withTestQuests(content, zoneId, {mob})` z `@ronnage/sim/testing`, uvnitř simu `testing/quest-world.ts`.
- `tools/sim-runner`: `pnpm sim:run -- --scenario quests` (40 nových postav obou tříd dohraje 1. kapitolu, 8 začne
  naráz, každá čtvrtá ztratí spojení za každým odevzdáním; invarianty `quest_log_valid`, `quest_use_still`,
  `quest_turn_in_bounded`, `quest_paid_once`), `quest-walkthrough.test.ts` (obě třídy projdou v super režimu všechny
  úkoly kromě vzácných lovů), `foreman.test.ts` (Popelavý předák z `quest.black_watch` jeden na jednoho).
