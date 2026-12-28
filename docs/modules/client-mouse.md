# Ovládání myší a odpočinek v klientovi (`apps/client`, M4.8)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: co znamená kliknutí levým
> a pravým tlačítkem ve světě, vstupní bod interakcí (`interact`) pro rozhovory s NPC (M6)
> a sbírání kořisti (M5), sezení (klávesa `V`, tlačítko v HUD, příkaz `/sednout`) a sedící póza
> postavy. Specifikace: [docs/milestones/M4.8.md](../milestones/M4.8.md) §4 a §7, rozhodnutí
> [ADR 0025](../adr/0025-mouse-controls-resting.md), serverová strana sezení v [rest.md](rest.md)
> a [vitals.md](vitals.md), kontrakty v [docs/CONTRACTS.md](../CONTRACTS.md). M4.9 přidal pravidlo
> „nejdřív vstaň“ a štítek „Odpočíváš“ nad jmenovkou: [docs/milestones/M4.9.md](../milestones/M4.9.md)
> §5.2 a §5.3.

## Účel

Útok má být o kliknutí rychlejší a pravé tlačítko volné pro „mluvit, sebrat, prohlédnout“. Klient
dál jen posílá záměry: na tvora pošle stávající `attack`, sezení je zpráva `sit {sit}` a jestli
postava sedí, rozhoduje jen server (`sit_state`, `PlayerState.sitting`). Klient sezení nepředpovídá.

## Schéma myši (`input/click-intent.ts`)

Čistá pravidla (`leftClickIntent`, `rightClickIntent`), `input/pointer.ts` jen zjistí, co je pod
kurzorem (`pick`), nechá aplikaci entitu zařadit (`classify` → mob, jiný hráč, vlastní postava,
kořist, člověk, mrtvý) a výsledek provede.

| Vstup                                   | `instant` (výchozí)               | `second_click`                           |
| --------------------------------------- | --------------------------------- | ---------------------------------------- |
| levé tlačítko na zem                    | chůze (`move_to`, beze změny)     | totéž                                    |
| levé na živého tvora                    | `attack` (vybere ho i zaútočí)    | vybraný tvor → `attack`, jinak jen výběr |
| levé na mrtvého tvora                   | výběr                             | výběr                                    |
| levé na jiného hráče                    | výběr (PvP není)                  | výběr                                    |
| levé na vlastní postavu                 | nic (postava se kliknout nedá)    | nic                                      |
| levé na kořist na zemi (M5)             | `pickup` (sebrat, případně dojít) | totéž                                    |
| levé na cizí chráněnou kořist (M5)      | jako by tam nebyla (zem, tvor)    | totéž                                    |
| pravé bez tažení na kořist (M5)         | `interact` → sebrat               | totéž                                    |
| pravé bez tažení na popisek kořisti     | `interact` → sebrat, bez menu     | totéž                                    |
| levé i pravé na člověka (M6)            | `interact` → dojít a promluvit    | totéž                                    |
| pravé bez tažení na hráče nebo tvora    | `interact` (jen výběr)            | totéž                                    |
| pravé bez tažení na zem, tažení pravým  | nic / otáčení a náklon kamery     | totéž                                    |
| `1`, tlačítko útoku, `Tab`, `Esc`, WASD | beze změny                        | beze změny                               |

„Kliknutí“ = stávající pravidlo `isClick` (pohyb ukazatele pod 5 px). Levé tlačítko rozhoduje při
stisku (netáhne se), pravé při puštění. Útok kliknutím, sebrání kořisti levým i `interact` na
kořist nebo člověka zahodí klik na zem čekající v omezovači (jinak by postava od tvora nebo dropu odešla);
`interact` na tvora nebo hráče ho nechá (jen výběr, chůze pokračuje). Útok převezme řízení od kláves
jako každý útok.

**Prsty** (iPad a jiné dotykové obrazovky, `input/touch-gestures.ts`): ťuknutí = levé kliknutí, rozhoduje se až při
zvednutí prstu (do 24 px pohybu). Tažení dvěma prsty otáčí a naklání kameru, roztažení a sevření ji přiblíží a oddálí (`input/pinch.ts`,
[client-touch.md](client-touch.md#přiblížení)), tažení jedním nedělá nic (jen vlevo dole je z něj páčka, [ADR 0087](../adr/0087-touch-tap-hold-carry.md)). Zvednutí dvou prstů nikdy neklikne. Platí jen pro `pointerType` `touch`,
trackpad a pero se chovají jako myš. Plátno má `touch-action: none`, jinak by gesto vzal prohlížeč. Prst na liště,
v batohu, v truhle a v knize dovedností popisuje [client-hud.md](client-hud.md) „Přetahování“. Podržení prstu ve světě nic neoznačí ani neukáže lupu a dva
prsty na panelu stránku nezvětší, viz [client-shell.md](client-shell.md) „Prsty a prohlížeč“. Podržení, páčku a tlačítka pod palci popisuje [client-touch.md](client-touch.md).

**Popisky kořisti** (M5 × M4.8) leží ve vrstvě popisků nad plátnem, takže jejich cílem není plátno.
Levý stisk si popisek nechá (jeho `click` kořist sebere), pravý stisk nechá probublat: popisek nese
`data-loot-id` (`LOOT_LABEL_ID_ATTRIBUTE` v `util/targeting.ts`) a `pointer.ts` (`lootLabelIdOf`)
z pravého kliknutí na něj udělá `interact` na ten drop, z tažení pravým otáčení kamery a potlačí
kontextové menu prohlížeče (stejně jako na plátně).

**Prázdná místa HUD** (M4.13, `input/world-through.ts`): prvek s atributem `data-world-through`
(zatím jen seznam zpráv chatu) pouští myš do světa. Stisk přímo na něm (ne na jeho potomkovi) bere
`pointer.ts` jako stisk na plátně pod ním: levé kliknutí jde nebo útočí, tažení pravým otáčí kameru
(ukazatel dál drží plátno), nabídka prohlížeče se neotevře a kolečko mění přiblížení, i při drženém `Shift` (`zoom.ts`).
Vlastní akce prohlížeče (`mousedown`) se potlačí: dvojklik neoznačí text a seznam nedostane fokus,
textové pole ho naopak ztratí jako při kliknutí na plátno. Text na řádcích označit jde.
Prvek, jehož obsah se posouvá, prázdné místo nemá, takže myš i kolečko mu zůstávají. HUD neleží ve
`#viewport`, proto tyto události poslouchá okno. Testy `input/pointer-mouse.test.ts`, `input/zoom.test.ts`.

**Prst na chatu a na světě:** prázdnou plochou chatu ťuknutí projde do světa (`world-through.ts`). Safari ale `setPointerCapture` poslechne až při dalším
pohybu: prst, který se nepohnul, zvedne na chatu, ne na plátně, a plátno se to nedozví. Dřív pak hra počítala, že na skle pořád leží, a **žádné další
ťuknutí do světa už neplatilo až do obnovení stránky**. `pointer.ts` proto od prvního prstu na chatu poslouchá konec dotyku i na `window` a prst, který
je na skle sám (`isPrimary`), zapomene všechny předchozí. Hlídá `pointer-mouse.test.ts`.

**Cizí chráněná kořist** (M5 × M4.8): `WorldView.pick` nabízí jen dropy, které vlastní postava smí
sebrat (`isMine`: nechráněné nebo chráněné pro ni, `LootFigures.pickCandidates({mineOnly: true})`).
Klik na drop jiného hráče by skončil jen `loot_rejected not_owner` bez kroku, takže projde na zem
nebo tvora za ním (chůze na místo zabití, kde leží cizí kořist, funguje jako před M5). Vlastní drop
při plné tašce se kliknout dá: server odpoví `inventory_full` a hláška řekne proč.

**Bot serveru** (M4.19) nikdy nevezme klik, který patří něčemu jinému: `pick` se ho ptá až po tvorech, hráčích, lidech, kořisti
a předmětech úkolů, i když stojí blíž. Zasáhnout ho jde jen do 0,7 m od středu těla (`reachM`, bez zvětšení ostatních), takže klik
vedle něj jde na zem.

**Omezovač útoků** (`input/attack-intent.ts`, `AttackIntentSender`, hodiny k němu `TimedAttackSender`, oprava po revizi M4.8): útok
levým tlačítkem svádí k rychlému klikání, server ale pustí jen 5 `attack`/s a zbytek tiše zahodí
(`rate_limited` je nefatální), takže po rychlém přepnutí cíle mohl rámeček cíle ukazovat jiného
tvora, než do kterého postava sekala. Každý útok (klik, `1`, tlačítko) proto jde přes omezovač:
nejvýš `ATTACK_SENDS_PER_SECOND` (4/s), další kliky čekají v jednom slotu, kde vyhrává poslední
kliknutý cíl (přepnutí se nikdy neztratí, jen o chvíli zpozdí; odešle se, jen když je ten tvor
pořád vybraný). Klik na tvora, na kterého už server potvrdil auto-útok (`auto_attack`), nic
neposílá, pokud mezitím neodešel žádný vlastní pohybový záměr (`move_to`, `stop`, nový `steer`,
zrušení cíle `Esc`, sednutí); ty potvrzení zapomenou a čekající útok zahodí. Výběr cíle (`target`)
jde dál hned při kliku.

Když útok skončí sám (`auto_attack` s důvodem `target_lost`) a cíl je po 250 ms pořád živý a na dohled, server k němu
nenašel cestu: `features/combat` řekne `error.target_unreachable`, nejvýš jednou za 5 s. Mlčí po každém vlastním záměru, který útok ukončí,
po útoku na jiného tvora i po obyčejných koncích (smrt cíle, vlastní smrt, zmizelý cíl). Útok, který už je na cestě, počká 1 s:
začátek na jiném tvorovi větu zruší, druhý útok na téhož server nepotvrzuje.

## Boj začatý dovedností (`features/combat/opener.ts`)

Kdo začne boj dovedností na nepřítele, bojuje dál sám (připomínka majitele 28. 12. 2026): jakmile vlastní dovednost cíl zasáhne nebo mine a žádný auto-útok
neběží, klient pošle jedno `attack` na téhož tvora, jako kdyby hráč stiskl klávesu útoku. Kdo už útočil, nepotřebuje nic, útok po sesílání obnoví server.

- **Nikdo neběží naproti:** útok odejde, až je tvor nejvýš 4 m za dosahem (`STEP_M`, totéž co u dalšího útočníka). Runový mág, který začne z 18 m, počká, až tvor doběhne.
  Když to tvor vzdá nebo boj skončí dřív, neodejde nic.
- **Sesílání se nepřeruší:** během vlastního sesílání i sesílání na spojence se čeká, další dovednost na nepřítele začíná čekání znovu.
- **Klávesy pohybu:** kdo udeří za běhu a do 1,5 s (`KEYS_MS`) klávesy pustí, zůstane v boji. Kdo běží dál nebo ukročí až po ráně, útočit nezačne.
- Každý jiný vlastní záměr (cesta, `stop`, sednutí, kořist, cestování), `Esc`, jiný cíl, smrt a jiná místnost to zruší. Přepínač to nemá.

## Další útočník (`features/combat/next-target.ts`)

Padne-li vlastní cíl (ranou, dovedností, jedem nebo cizí ranou) a na postavu útočí někdo další, klient ho sám vybere, a když hráč
s předchozím cílem bojoval, pokračuje v útoku. Je to totéž, jako kdyby stiskl `Tab` a klávesu útoku: odejde nejvýš jedno `target` a jedno
`attack` (stejnou cestou přes `App.selectTarget` a `App.attack`, tedy i přes omezovač), rozhoduje dál server. Server po smrti cíle nikoho sám nevybírá.
Přepínač „Po zabití přejít na dalšího útočníka“ v Nastavení → Ovládání (`controls.nextAttacker`, výchozí zapnuto) jde s hráčem v účtu.

**Kdo:** jen živý tvor, jehož `MobState.targetId` je vlastní postava, v pořadí klávesy `Tab` (`attackerOrder`: útočníci v obraze podle vzdálenosti
a směru pohledu, mimo obraz jen když v obraze žádný není, do 40 m). Kdo na postavu neútočí, se nikdy nevybere, ani vzácný nebo silný. Tvorové, kteří padli
ve stejném ticku, se vynechají, i když je stav ještě hlásí živé.

| Co hráč dělal, když cíl padl                                               | Co se stane                        |
| -------------------------------------------------------------------------- | ---------------------------------- |
| útočil na něj, nebo na něj použil dovednost                                | výběr a útok, až je útočník blízko |
| totéž, ale drží klávesy pohybu                                             | jen výběr                          |
| po útoku uhnul klávesami a stojí, nebo měl cíl jen vybraný                 | jen výběr                          |
| právě sesílá na sebe nebo na spojence                                      | výběr hned, útok až po dokončení   |
| šel jinam kliknutím, zastavil, sedl si, cestuje, jde ke kořisti či člověku | nic, dokud znovu nezaútočí         |
| uhnul kliknutím z plochy na zemi a server útok sám obnovil (R2.1)          | totéž jako po útoku                |
| zrušil výběr (`Esc`) nebo má vybraného někoho jiného                       | nic                                |

- **Proč klávesy pohybu výběr neruší:** kdo před tvory ustupuje (hlavně runový mág), potřebuje pro další dovednost cíl. Útok by mu ale klávesy pustil
  a postavu zastavil, proto odejde jen `target`.
- **Postava k útočníkovi neběží.** Útok odejde, až je útočník nejvýš `STEP_M` (4 m) za dosahem postavy (`attackRange` ze zprávy `stats`), do té doby je jen
  vybraný. Běh naproti by ji odvedl z bezpečného místa (do žhavé země, mezi další tvory, runového mága z jeho odstupu) a tvora, který to cestou vzdá,
  by pronásledovala až domů. Útok čeká, jen dokud trvá týž boj, a neodejde na tvora, který mezitím útočí na někoho jiného.
- **Vybraný spoluhráč nebo bot**, který padne, výběr nemění: další útočník nahrazuje jen tvora.
- **`Esc`** ukončí boj i pro tohle pravidlo: kdo si pak téhož tvora jen znovu vybere, na dalšího sám nezaútočí.
- **Když v tu chvíli nikdo neútočí**, hlídá se ještě 5 s (`COMING_MS`). Dokud podle serveru trvá týž boj (`me.fighting` = zámek běhu, po poslední ráně 1,5 s),
  platí tabulka výš: přivolaný člen smečky a leknuté zvíře, které se vrací, patří k témuž boji. **Potom se útočník už jen vybere** a útok začne klávesou `E`:
  postava, která stojí po boji, nesmí začít další sama, a hráč, který odešel od počítače, nemá bojovat dál. Hlídání ukončí každý vlastní záměr, `Esc`, jiný cíl
  a po boji i klávesy pohybu.
- **Kořist na dosah** (`F` hned po zabití) boj neruší, vzdálenější ano, a co z toho nastalo, ví jen server: ukončí útok (`auto_attack` s důvodem `command`)
  a pošle `path`. Klient proto po stisku `F` nejvýš 1 s (`PICKUP_MS`) nikoho nevybírá ani nezačíná útok; přijde-li mezitím `path`, vzdá to.
- Vlastní smrt, jiná místnost a `self` všechno zapomenou.
- **Padne-li vybraný dřív, než samočinný útok dojde na server**, odmítnutí „Cíl už je poražený.“ se hráči neukáže (`TabCycle.missed`): o útok nežádal.
- **`Tab` ze zvyku:** stisk do 0,6 s po samočinném výběru vybraného nechá (`TabCycle.picked`), jinak by přeskočil na druhého útočníka.

Rozhodnutí je čistá funkce `nextStep`, průběh drží `NextTarget`. Výběr, útok a stav kláves dává jádro tokenem `AIM`. Testy: `next-target.test.ts` (tabulka případů),
`feature.test.ts`, `util/tab-target.test.ts`, záznam `client-next-attacker.txt`.

## Nastavení útoku kliknutím

Nastavení `controls.clickAttack` (nastavení v4, panel Nastavení → Ovládání → „Útok levým
tlačítkem“, `ui.mouse.click_attack*`) přepíná oba režimy. Text řádku „Útok kliknutím“ v seznamu
ovládání se řídí režimem (`fixedControlKeysKey` v `ui/controls-model.ts`,
`ui.mouse.attack_click_keys_instant|_second_click`), nový pevný řádek `interact`
(`ui.mouse.interact`, `ui.mouse.interact_keys`) je v sekci Boj.

**Prst (M6.7):** `pointer.ts` dává výběru třetí parametr `FINGER_REACH_PX` (22 px, polovina místa na ťuknutí), myš žádný, a podržení prstu na věci ve světě
hlásí přes `WorldInputTarget.held`. Pravidla obojího jsou v [client-touch.md](client-touch.md#prsty-ve-světě-podržení-a-druhý-prst).

## Vstupní bod interakcí (`App.interact(entityId)`)

Pravé kliknutí bez tažení na entitu volá `App.interact`: s postavou NPC začne rozhovor (M6,
`npc_interact`, [client-npc.md](client-npc.md); levé kliknutí na ni dělá totéž), kořist sebere
(`pickupAt`, server v obou případech případně nejdřív dojde), jinou entitu jen vybere (`selectTarget`,
nikdy neútočí). Kořist je v `classify` druh
`loot` a `WorldView.pick` zahrnuje dropy, které vlastní postava smí sebrat (přednost před
mrtvolou, `preferLootHit`; předmět úkolu M6.1 k tomu rozhoduje `preferObjectHit`), levý klik na ně dává záměr `pickup`
(`docs/modules/client-inventory.md`). Lidé mají druh `npc` a id výběru `-1000 − index`
(tabulka `render/pick-ids.ts`), které nikdy nejde na server; totem síně slávy má `-300 − index` a otevře okno ([client-fame.md](client-fame.md)).

## Sezení

- **Spuštění:** klávesa `sit` z registru (výchozí `V`, přemapovatelná, sekce Pohyb), tlačítko
  „Sednout si“ / „Vstát“ vedle tlačítka útoku a příkaz chatu `/sednout` (alias `/sit`, přepne)
  a `/vstat` (jen vstát), řádek nápovědy `ui.rest.chat_help`.
- **`App.requestSit(desired)`** (`toggleSit` = opak posledního `sit_state`): jen živá postava ve
  světě se spojením; stisky do 500 ms od posledního odeslání se zahodí (`SitPressGate`, server
  dovolí 2/s). Před sednutím klient uvolní řízení klávesami (`releaseKeys`, druh záměru `sit_down`), aby heartbeat
  nedržel mrtvý záměr. Po odeslání `sit {sit: false}` nastaví `standPending` (do příštího
  `sit_state`).
- **Sezení v ohlášeném útoku (R2.1):** kdo sedí v ploše, která zasáhne nebo pálí hráče (`FIGHTS.inDanger`, nakreslený tvar), vstane tímtéž kliknutím, klávesou, ťuknutím i
  páčkou, kterou odchází: `sit {sit: false}` a chůze odejdou spolu (`App.getUp`). Všude jinde platí další odrážka.
- **Nejdřív vstaň (M4.9, §5.3):** vsedě postava nechodí, hráč musí nejdřív vstát (`V`, tlačítko,
  `/vstat`). Rozhoduje server (sim `rest` drží pohyb přes `movement` `MoveHold`); klient jen
  neposílá zbytečné záměry. „Sedí kvůli pohybu“ = `seatedForMovement(sitState, standPending)`:
  poslední `sit_state` říká sedí a od té doby neodešlo vstání (příkazy mají na serveru pořadí,
  takže klik hned po `V` je platná dvojice vstát → jdi a nesmí se zablokovat). Pak klik na zem
  (ani v super režimu do atlasu) nepošle `move_to` a neukáže značku, řízení klávesami je vypnuté
  (`SteerController.update({enabled: false})`: žádný `steer`, žádná predikce, žádné cukání).
  Útok (klik na tvora, slot 1) a sebrání kořisti (`F`, klik na kořist i popisek, pravé
  tlačítko) klient posílá dál, dosah zná jen server: útok na tvora v dosahu a dovednost postavu
  zvednou jako dřív, sebrání v dosahu ji nechá sedět. Odmítnutí s `i18nKey ===
'error.sit_stand_first'` (`move_rejected` `immobile`, `combat_rejected` a `loot_rejected`
  `out_of_range`) ukáže nápovědu místo surového textu (`move_rejected` navíc smaže značku cíle).
  Nápověda = `standFirstNotice(klávesa sit | null)` → `ui.rest.stand_first {key}` („Nejdřív vstaň
  (V).“), bez přiřazené klávesy serverový `error.sit_stand_first`. Brána `StandFirstHintGate`
  (`ui/rest-model.ts`, čistá): nejvýš jednou za `STAND_FIRST_HINT_GAP_MS` 1500 ms; klávesy WASD
  ji spustí jednou za stisk (znovu až po puštění všech směrových kláves) a klávesy držené už
  při sednutí se nepočítají. Útok nebo zásah postavu zvedne dál (`sit_state reason attacked`),
  držené klávesy pak hned řídí.
- **Zprávy** (`net/rest-messages.ts`, `ZoneConnection.onSitState` / `onSitRejected`):
  `sit_state {sitting, regenFactor, reason?}` se kontroluje jako `run_state` (navíc pole zahozena,
  `regenFactor` 1–10, neznámý důvod zahozen); `sit_rejected` bere text vždy z
  `SIT_REJECT_REASONS` (neznámý důvod = `invalid`). Odmítnutí se ukáže jako hláška
  (`error.sit_dead`, `error.sit_in_combat`), zvednutí útokem (`reason: 'attacked'`) jako
  `ui.rest.stood_up_attacked`. Nová místnost (převzetí, obnovení spojení) stav vynuluje a čeká na
  první `sit_state`.
- **HUD** (`ui/combat-hud.ts`, čistý model `ui/rest-model.ts`): tlačítko podle `sit_state`
  (`ui.rest.sit` / `ui.rest.stand`, `aria-pressed`, titulek `ui.rest.button_hint {key}` s první
  klávesou akce `sit`), vypnuté mrtvé postavě a před prvním `sit_state`. M4.9: pilulka
  „Odpočíváš (regenerace ×3)“ (`ui.rest.indicator`) i spodní řádek nápovědy ovládání
  (`ui.steer.hint`) zmizely; sedící postava má místo toho stavový řádek nad jménem na jmenovce
  (`sittingLabelKey`: vlastní „Odpočíváš“, ostatní „Odpočívá“, `render/players.ts`,
  `ui/styles/rest.css`, viz [client-shell.md](client-shell.md) „Rozmístění jmenovek“).
  `sit_state.regenFactor` klient dál přijímá, ale neukazuje.

## Sedící póza (`render/figures/sit-pose.ts`)

Dodané animační sady nemají klip sezení na zemi (ADR 0025 §12), póza je z natočení kostí a platí pro vlastní i cizí postavy
a boty podle `PlayerSnapshot.sitting` (`PlayerFigures.upsert` → `CharacterFigure.setSitting`).

- **Jak kdo sedí** říká `rules.sitting` v `content/visuals/characters.yaml` (`classes`): strážce má zkřížené nohy, štít opřený o levé
  koleno a zbraň přes pravé, mág sedí na patách a hůl má přes kolena. Róba přes zkřížené nohy trčela do stran jako stůl, přes paty
  padá jako látka. Třída, která v `classes` není, sedí se zkříženýma nohama.
- **`stretched`** (nohy natažené dopředu, M4.8) zůstává pro toho, kdo sedí na něčem, co se hýbe: `setSitting(true, 'stretched')`. Ruce
  jí nechává běžící klip.
- **Obsah popisuje směry, ne úhly:** kam míří stehno, lýtko a chodidlo (x doleva od postavy, y nahoru, z dopředu), výška kyčlí nad zemí
  a u rukou místo zápěstí vůči kolenu, směr lokte, prstů a dlaně; `held` = kam míří dlouhá osa věci v ruce, zápěstí se podle ní natočí.
  Jedna čísla proto sedí na obě těla. Koleno a loket jsou panty: natočení kolem osy kosti plyne ze směrů obou dílů.
- `SitPoseApplier` si pamatuje klidovou pózu kostí (vzniká před prvním krokem mixéru) a pózu spočítá jednou, když si postava poprvé sedne
  (`solveSeat`; ruce řeší trojúhelník rameno, loket, zápěstí). Pak každý snímek po mixéru vede kosti od klipu k póze podle váhy. Kost, kterou
  mixér od minula nepřepsal, dostane nejdřív zpět svou pózu, nic se nesčítá.
- **Cesta dolů a nahoru** (`down_s`, `up_s`, měkký začátek i konec): kořen postavy klesá přesně tak, aby na zemi stálo to nejnižší
  (chodidla, kolena, nakonec sed). Nohy se skládají pod tělem a nic se nezaboří. Smrt vyhrává: mrtvá postava se zvedne a hraje klip smrti.
- **Vsedě zbývá jen dech** (`breath_deg`, `breath_s`), stejný pro každou třídu, a hlava se dál trochu rozhlíží podle klipu. Lidé nedýchají ve stejný okamžik.
- **Svah:** sed se nakloní podle země pod sebou (`slopeUnder`, nejvýš `slope_max_deg`), záda si 80 % náklonu berou zpět. Klesá se podél kolmice k zemi,
  jinak by se postava otočila kolem bodu hluboko pod sebou a na svahu 22° sjela o 35 cm ze svého kruhu.
- **Procedurální postava** (`low`, záloha při načítání): trup se zkrátí; se zkříženýma nohama dostane nohy (jedna síť navíc, jen vsedě), vkleče se rozšíří jako sukně. Touž
  cestou na `low` pokleká poražený strážce z Hlásky (`person-mob-figure.ts`), vždy s pózou `kneeling`.
- Jmenovka a výška pro výběr klesnou o `drop_m` pózy; že je to opravdu výška hlavy, hlídá test pro obě těla.
- Testy `sit-pose.test.ts` nad skutečnými modely: ruce na kolenou, nic pod zemí (všech 9 rodin oblečení, obě třídy i těla), cesta bez
  skoku, svah, dech. Pohledem: `?debug=photo&figure=sit` (i `crowd=`).

## Soubory

| Soubor                                                                                                | Obsah                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `input/click-intent.ts`                                                                               | čistá pravidla kliknutí (`leftClickIntent`, `rightClickIntent`, typy `ClickedEntity`, `ClickIntent`)       |
| `input/pointer.ts`                                                                                    | `WorldInputTarget.classify/targetId/clickAttackMode/interact/toggleSit`, provedení záměru, `lootLabelIdOf` |
| `render/loot.ts`, `render/world-view.ts`, `util/targeting.ts`                                         | M5: `pickCandidates({mineOnly})`, `pick` jen s vlastními dropy, `data-loot-id` na popisku kořisti          |
| `input/keymap.ts`                                                                                     | akce `sit` (výchozí `V`), pevný řádek `interact`                                                           |
| `net/rest-messages.ts`, `net/connection.ts`                                                           | `toSitState`, `toSitRejected`, `onSitState`, `onSitRejected`                                               |
| `ui/rest-model.ts`, `ui/combat-hud.ts`, `ui/hud.css`                                                  | model tlačítka a indikátoru, `SitPressGate`, tlačítko a pilulka v HUD                                      |
| `ui/controls-model.ts`, `ui/settings/*`                                                               | text řádku útoku kliknutím podle režimu, volba „Útok levým tlačítkem“                                      |
| `chat/slash-commands.ts`, `chat/chat-controller.ts`                                                   | `/sednout`, `/sit`, `/vstat` (`ChatIntent {kind: 'sit'}`), řádek nápovědy                                  |
| `render/figures/sit-pose.ts`, `character-figure.ts`, `render/character-model.ts`, `render/players.ts` | sedící póza                                                                                                |
| `app.ts`, `main.ts`                                                                                   | `interact`, `classifyEntity`, `targetId`, `toggleSit`, `requestSit`, zapojení zpráv a HUD                  |

## Texty (i18n)

Bloky `ui.mouse` a `ui.rest` v `content/i18n/cs.yaml` (povinné klíče
`tools/content-build/src/rest-i18n-keys.ts`), chyby `error.sit_dead`, `error.sit_in_combat`
(povinné přes `SIT_REJECT_REASONS`). Upravené texty: `ui.controls.select_keys`, `attack_keys`,
`ui.keybind.fixed_action.attack_click_keys`, kroky průvodce `target` a `attack` (`{sit}`; M4.9:
krok útoku připomíná, že se vstává stejnou klávesou). M4.9: `ui.rest.label_self` „Odpočíváš“,
`ui.rest.label_other` „Odpočívá“, `ui.rest.stand_first` „Nejdřív vstaň ({key}).“,
`error.sit_stand_first` „Nejdřív vstaň.“; zrušené `ui.rest.indicator` a `ui.steer.hint`.
Bez rodově zabarvených tvarů.

## Testy

`input/click-intent.test.ts` (každý řádek tabulky v obou režimech, pravé kliknutí vs. tažení),
`input/pointer-mouse.test.ts` (zapojení v `bindWorldInput` s falešným plátnem: levé na zem jde,
levé na tvora útočí, `second_click`, hráč a mrtvý tvor jen výběr, pravé = `interact`, tažení
pravým = kamera, klávesa `V`; M5: levé na kořist = `pickup`, pravé na kořist i na její popisek =
`interact` bez kontextového menu, tažení pravým z popisku = kamera, `interact` na kořist zahodí
čekající klik na zem, na tvora ne), `render/loot.test.ts` (výběr jen vlastních a nechráněných dropů,
`data-loot-id` na popisku, levý stisk zastaví, pravý probublá, klik na popisek sebere),
`net/rest-messages.test.ts` a `net/connection.test.ts` (tvar `sit_state`, `sit_rejected`, odeslání
`sit`), `ui/rest-model.test.ts` (popisek, vypnutí, hláška, `SitPressGate`; M4.9
`sittingLabelKey`, `standFirstNotice`, `seatedForMovement`, `StandFirstHintGate`),
`ui/controls-model.test.ts` (řádek útoku podle režimu, `interact`, `sit` s `V`),
`settings/settings-store.test.ts` (migrace v3 → v4 i s konfliktem), `chat/slash-commands.test.ts`
a `chat/chat-controller.test.ts` (`/sednout`, `/vstat`), `render/figures/sit-pose.test.ts`
(prolínání, kosti skutečné kostry `body_sturdy.glb`, žádné sčítání, obě nohy stejně při
nesouměrném postoji `idle`), `character-figure.test.ts`
a `character-model.test.ts` (váha, smrt, procedurální póza), `ui/tutorial/tutorial-panel.test.ts`
(parametry kroku útoku).

## Omezení

- `interact` kořist sebere (M5), jinou entitu zatím jen vybere; dialogy s NPC přijdou v M6.
- Póza je procedurální (žádný klip sezení na zemi); nohy se mohou na svahu mírně zanořit do terénu
  (výšky terénu jsou kosmetické).
- Sezení se neukládá: po přihlášení postava stojí.
- M4.9: klient nezná dosah útoku ani sebrání, proto je vsedě posílá a nápovědu ukáže až po
  odmítnutí serveru (jedna zpráva tam a zpět).
