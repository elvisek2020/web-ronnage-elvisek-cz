# Lipovské pomezí – bible světa (M6.2, pobřeží M6.3 a M6.4)

Závazný popis světa pro milník M6.2 „Větší svět“. Určuje regiony, souřadnice, úrovně, cesty, řeky,
osady, cestovní kameny, tvory, atmosféru a technické mantinely. Konkrétní čísla (staty, šance,
časy) jsou v `content/**/*.yaml`, tady jen cílové hodnoty a pravidla. Inženýrská specifikace je
v `docs/milestones/M6.2.md` (anglicky), rozhodnutí v ADR 0038+.

Všechny názvy jsou vlastní (ADR 0004). Žádný název, místo ani tvor nevychází z Lineage II.

---

## 1. Jak tato bible vznikla: hodnocení tří konceptů

Pro M6.2 vznikly tři nezávislé koncepty: **průzkum** („Lipovské pomezí“), **postup úrovní**
(„Ronnské pomezí“) a **vizuální dojem**. Všechny tři došly ke stejnému základu: jedna souvislá zóna
1024 × 1024 m, stará úžlabina beze změny souřadnic v SZ rohu, výškové pole jen na klientovi,
cestovní kameny, okénkové A\* a uspávání mobů. Liší se rozvržením, rozsahem a mírou rizika.

Hodnocení 1–5, u rizika platí 5 = nejnižší riziko:

| Kritérium                     | Průzkum | Postup úrovní | Vizuální dojem |
| ----------------------------- | :-----: | :-----------: | :------------: |
| Průzkum (objevy, výhledy)     |    5    |       3       |       4        |
| Postup (úrovně, tempo, cesty) |    4    |       5       |       3        |
| Vizuální wow                  |    4    |       3       |       5        |
| Proveditelnost za den         |    4    |       4       |       2        |
| Riziko (sloučení, chyby)      |    4    |       4       |       2        |
| **Součet**                    | **21**  |    **19**     |     **16**     |

- **Průzkum** (vítěz, páteř): má nejucelenější kontrakty (formát 11, modul objevů, migrace,
  protokol). Navíc nabízí husté lesy kreslené klientem bez dat na strom, výškové pole 4 m se
  stropem sklonu, vyhlídky a skrytá místa jako obsah a vodopád za městem, který rámuje výchozí
  kamera. Slabiny: bez hřbetů skočí úroveň mezi pasekami a hvozdem a chybí respawn mimo Lipovec.
- **Postup úrovní** (roubováno): pásma úrovní oddělená hřbety s pojmenovanými průsmyky, oživení
  v nejbližší osadě, tabulka cestovních časů, statový žebříček pro YAML, pořadí škrtů a upozornění,
  že dovednosti končí na úrovni 8. Teleport přes systémový příkaz bez úprav modulu `gm` je dobrý
  nápad pro sloučení s M4.10. Slabiny: chybně uvádí `mem_limit` serveru 512 MB (je 1 GB),
  počítá s NPC obchodníky, kteří přijdou až s M6, a jeho mapa je vizuálně plošší.
- **Vizuální dojem** (roubováno): průchod do úžlabiny po hlavní cestě od křižovatky, horský
  prstenec za okrajem světa z deterministického šumu bez dat, sdílený deterministický rozptyl
  stromů pro server i klienta, kráter jako vrcholný orientační bod, landmarky viditelné na 1,2 km,
  seznam záběrů na posouzení a duha u vodopádu. Slabiny: výšková mřížka 2 m s útesy rovnými
  kolizi mění kolizi staré úžlabiny (náhorní plošina města 16 m) a nastavení v6 se srazí s M4.9.
  Je také nejvíc práce (Workery, pečení horizontu, GTAO).

**Výsledek:** páteří je koncept průzkumu (regiony, souřadnice, objevy, výšky 4 m, lesní houštiny).
Z postupu přebírá hřbety a průsmyky, oživení v osadách, tempo a pořadí škrtů. Z vizuálu přebírá
východní průchod po hlavní cestě, horský prstenec, sdílený rozptyl, kráter, landmarky na dálku
a záběry pro posouzení.

---

## 2. Rozhodnutí o souřadnicích: stará úžlabina zůstává na místě

**Úžlabina zůstává na x 0–256, z 0–256 (posun 0). Pozice postav v DB se nemigrují.**

- Počátek je SZ roh, x roste na východ, z na jih (beze změny). Svět je 1024 × 1024 m, mřížka
  0,5 m (2048 × 2048 buněk). Kvantizace 16 bitů na 0–1024 m už celý svět pokrývá, takže
  **protokol se kvůli velikosti nemění**.
- Zachované souřadnice:
  - `character.x/z` v produkci
  - `layout.ts`, spawn (60,140) a invaze v `events.yaml` (spawn 104,138, cíl 60,140)
  - E2E trasy (`m2`, `nav`, `steer`, `rest`, `loot`), testovací fixtury a ukazatele S1–S4
  - historie teplotní mapy (buňky 8 m)
  - testy M4.9 a M4.10, které vznikají paralelně proti dnešním souřadnicím
- Id zóny zůstává `zone.greenhollow` (DB `zone_id`, klíče mlhy, metriky). Zobrazovaný název
  `zone.greenhollow.name` se mění na **Lipovské pomezí**. Stará úžlabina dostane souhrnnou
  oblast `valley` „Zelená úžlabina“ (0–256²), zařazenou za její dnešní podoblasti (první shoda
  vyhrává).
- **map-gen kreslí úžlabinu do okna 0–256 se starými konstantami a vlastním proudem náhody.**
  Rozptyl je bajtově shodný. Nové regiony mají vlastní proud (seed + 1). Uvnitř okna se smí
  změnit jen:
  1. otevření 1m okraje v průsmycích (V: z 112–152, z 56–72, J: x 96–152)
  2. prodloužení cest k průsmykům (křižovatka (150,136) → (256,136), mýtina (190,60) → (256,64),
     od brány (100,140) po západním břehu potoka → (108,256))
  3. cestovní kámen na tržišti (70,128) a nové ukazatele na rozcestích

  Úpravy cest jen ubírají rozptyl, buňky se tím jen uvolňují. Kdyby se nějaká uložená pozice
  přece jen ocitla v neprůchozí buňce, vrátí ji stávající pojistka `presence` na spawn.

- **Mlha mapy** (`ronnage.mapfog.v1.*`, uložená jako `{c, r, b}`): buňky 8 m zůstávají, starý záznam
  32 × 32 se po řádcích zkopíruje do 128 × 128 (stará buňka (c,r) = nová (c,r)), klíč se nemění.
  Špendlík zůstává platný, protože hranice zóny se jen rozšíří.
- Zamítnutá alternativa (posun do středu o (384,384)): radiální růst by stál migraci DB, přepis
  fixtur, událostí, tutoriálu a teplotní mapy a hrozil by tichými chybami při sloučení s M4.9
  a M4.10.
- Důsledek: úroveň roste se vzdáleností od Lipovce. Nejtěžší kraj leží v JV rohu, asi 1,3 km
  vzdušnou čarou. Cestovní kameny a oživení v osadách tu vzdálenost zkracují.

---

## 3. Přehled světa (64 × 64 znaků, 1 znak = 16 m)

Mapa je schematická. Přesné obrysy kreslí `tools/map-gen` a content-build hlídá průchodnost.
Generátor této mapy je v podkladech M6.2 (judge/worldmap.py), stará úžlabina je zakreslena
zjednodušeně.

```
       x=0             x=256           x=512           x=768          x=1024
    0  .......Vkkkkkkkk^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
   16  .......~kkkkkkkk^..............fff.^ffffFFFFFfffffFFFFFFFFFFFFF^
   32  .......~kkkkkkkk^..fff.........fff.^ffffFFFFFfffffFFFFFFFFFFFFF^
   48  ...mmmm~kkk=====...fff.........fff.^ffffFFFFFfffffFFFFFFFFFFFFF^
   64  ...mmmm~kkkkkkkk===fff.............^ffffFFFFFfffffFFFFFFFFFFFFF^
   80  ...mmmm~kkkkkkkk^.====.............^ffffFFFFFff*ffFFFFFFFFFFFFF^
   96  .TTTTT.~kkkkkkkk^....====..........^ffffFFFFFfffffFFFFFFFFFFFFF^
  112  .TTTTT.~.................====t......ffffffffffffffFFFFFFFFFFFFF^
  128  .TTTWT=b=====================W=======ffffffffffffffffffffffffff^
  144  .TTTTT=~ssssssss^...?...............=====ffffffffffffffFFFFFFFF^
  160  .TTTTT=~ssssssss^..................^fffff==WfffffffffffFFFFFFFF^
  176  ......=~ssssssss^..................^ffffffff=ffffffffffFFFFFFFF^
  192  ......=~s#ssssss^..ff...ffff.......^fFFFFfff==fffffffffFFFFFFFF^
  208  ......=~ssssssss^..ff...ffff.......^fFFFFffff=fffffffffFFFFFFFF^
  224  ......=~ssssssss^..ff...ffff.......^fFFFFfffff=ffffffffFFFFFFFF^
  240  ......=~........^..ff...ffff.......^fFFF?fffff==fffffffFFFFFFFF^
  256  ^^^^^^=~.^^^^^^^^..................^fFFFFffffff=fffffffFFFFFFFF^
  272  ^,,,,,,~~,,,,,,,,,,................^........fff==ffffffFFFFFFFF^
  288  ^,,,,,,=b==,,,,,v,,................^........ffff=ffffffffffffff^
  304  ^,,,,,,,~,==W=,,,,,.........................rrrr==rrrrrrvrrrrrr^
  320  ^,,,,,,,~~,====,,,,.........................rrrrr=rrrrrrrrrrrrr^
  336  ^,,,,,,,,,b~,,===,,.........................rrrrr=rrrrr^^^^^^^?^
  352  ^,,,,,,,,,=~~,,,==,.........................rrrrr=rrrrr^^^^^^^^^
  368  ^,,,,,,,,,=,~~,,,===.........========.......rrrrr=rrrrr^^^^^^^^^
  384  ^,,,,,,,,,=,,~~~,,,=====.====~~~~~~~====....rrrrr=rrrrr^^^^^^^^^
  400  ^,,,,,,,,,=,,,,,~~~....=t=.~~~~~~~~~~~..======rrr=rrrrr^^^^^^^^^
  416  ^,,,,,,,,,=,,,,,,,~~~...=W~~~~~~~~~~~~~.....r====t=rrrr^^^^^^^^^
  432  ^,,,,,,,,,=,,,,,,,,..~~~.=~~~~~~~~~~~~~.....rrrrr=Wrrrr^^^^^^^^^
  448  ^""""""""==""""""""""..~~~~~~~~~~*~~~~~~~~~.rrrrr=rrrrrrrrrrrrr^
  464  ^""""""""="""""""""""....=~~~~~~~~~~~~~...~~~~~~~b~~~~~~~~~~Vrr^
  480  ^""""""""="""""""""""....=~~~~~~~~~~~~~.....rrrrr=rrrrrrrrrrrrr^
  496  ^""""""""=""""""""""".....=~~~~~~~~~~~......rrrrr=rrrrrr^^^^^^^^
  512  ^""""""""=""""""""""".....=~~~~~~~~~~.......rrrrr=rrrrrr^^^^^^^^
  528  ^""""""""=""""""""""".....~b..~~~~~.........rrrrr=rrrrrr^^^^^^^^
  544  ^""""""""="""""""""""...~~~=................rrrrr==rrrrr^^^^^^^^
  560  ^"""""*""="""""""""""..~~..==...............^^^^^r==rrrr^^^^^^^^
  576  ^""""""""=""""""""""".~~....=...............^^^^^rr==rrrrrrrrrr^
  592  ^""""""""W""""""""""~~.......t..............^^*^^rrr==rrrrrrrrr^
  608  ^""""""""=""""""""~~~........=..............^^^^^rrr==rrrrrrrrr^
  624  ^"""""""=""""""""~~""oooooooo=oooooooooo....^^^^^rrr=rrrrrrrrrr^
  640  ^"""""""=""""""~~""""oooooooo=ooooooooooaaaaaaaaaaaa=aaaaaaaaaa^
  656  ^"""""""=""""~~~"""""oooooooo=ooooooooooaaaaaaaaaaaa=aaaaaaaaaa^
  672  ^"""""""=""~~~"""""""oooooooo=ooooooooooaaaaaaaaaaaa=aaaaaaaaaa^
  688  ^""""""=="~~"""""""""oooooooo=ooooooooooaaaaaaaaaaaa=aaaaaaaaaa^
  704  ^""""""=~~"""""""""""oooooooo=ooooooooooaaaaaaaaaaaa=aaaaaaaaaa^
  720  ^"""""~b~""""""""""""ooooooooo*oooooooooaaaaaaaaaaaa=aaaaaaaaaa^
  736  ^"""~~~="""""""""""""ooooooooo=oooooooooaaaaaaaaaaataaaaaaaaaaa^
  752  ^ff~~f==fffffffffffffoooooooooW=ooooooooaaaaaaa====W=aaaaaaaaaa^
  768  ~~~fff=ffffffffffffffooooooooooo====ooooaaa=====aaaa=aaaaaaaaaa^
  784  ~fffff=ffffffffffffffooooooooooooooo========aaaaaaaa==aaaaaaaaa^
  800  ^fffff=ffffffffffffffooooooooooooooooooo=aaaaaaaaaaaa=aaaaaaaaa^
  816  ^fffff=ffffffffffffffoooooooooooooooooooaaaaaaaaaaaaa==aaaaaaaa^
  832  ^FFFF==FFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaaa==aaaaaaa^
  848  ^FFFF=FFFFFffffffffffoooooooooooooo*ooooaaaaaaaaaaaaaa^==^^aaaa^
  864  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaa^@@@@^^aaa^
  880  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaa^@@@@@^aaa^
  896  ^F?FFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaa^@@@@@^aaa^
  912  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaa^@@@@^^aaa^
  928  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaa^^@@^^aaaa^
  944  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaaa^^^^aaaaa^
  960  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaaaaaaaaaaaa^
  976  ^FFFFFFFFFFffffffffffoooooooooooooo?ooooaaaaaaaaaaaaaaaaaaaaaaa^
  992  ^FFFFFFFFFFffffffffffoooooooooooooooooooaaaaaaaaaaaaaaaaaaaaaaa^
 1008  ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
```

Legenda:

| Znak | Význam                                                           |
| ---- | ---------------------------------------------------------------- |
| `.`  | louka, paseka, břeh                                              |
| `k`  | Kotlina                                                          |
| `m`  | Medová louka                                                     |
| `s`  | Skalnatý svah                                                    |
| `f`  | průchozí les                                                     |
| `F`  | neprůchozí houština (stromy kreslí klient)                       |
| `,`  | vřesoviště                                                       |
| `"`  | blata                                                            |
| `r`  | náhorní plošina                                                  |
| `o`  | mohylové údolí                                                   |
| `a`  | popelavá pustina                                                 |
| `^`  | hřbet nebo masiv (neprůchozí; mezery v hřbetu jsou průsmyky)     |
| `~`  | voda                                                             |
| `b`  | most, brod nebo lávka                                            |
| `=`  | cesta                                                            |
| `T`  | Lipovec                                                          |
| `t`  | osada nebo stanoviště                                            |
| `W`  | cestovní kámen                                                   |
| `*`  | orientační bod                                                   |
| `#`  | zřícenina nebo pevnost                                           |
| `V`  | vodopád (Lipový vodopád leží za severním okrajem, jen na pozadí) |
| `v`  | vyhlídka                                                         |
| `?`  | skryté místo                                                     |
| `@`  | dno Popelného kotle                                              |

Okolo celého čtverce kreslí klient **horský prstenec** (−384 až 1408 m) z deterministického šumu.
Prstenec je neprůchozí, nemá žádná data a server o něm neví. Za Lipovcem na severu a západě se
zvedají zasněžené štíty, na jihu je mlžná nížina. Okraj světa tak nikdy nevypadá jako zeď.

---

## 4. Regiony

Postup úrovní: úžlabina (1–6) → paseky nebo návrší (5–8) → jezero nebo blata (8–11) → hvozd nebo
olšiny (10–14) → skály nebo mohyly (12–16) → pustina (16–20). Pásma oddělují hřbety s průsmyky
a řeky s mosty. Do pásma o 5 úrovní výš se tak nedá zabloudit omylem. Banner oblasti ukazuje
rozsah úrovní v barvě pásma obtížnosti (`conBand`).

Na jih od těchto devíti krajů leží pobřeží se třemi dalšími: Slaniska, Kotvínské luhy a Vraní útesy
([kapitola 17](#17-pobřeží-m63-a-m64)). Mezi nimi a starým světem není hradba, ale Hraniční vrchy: jednotlivé
kopce, mezi kterými se dá projít.

| #   | Region (id oblasti)            | Obdélník x0–x1 × z0–z1 (m) | Úr.   | Krajina                                                          |
| --- | ------------------------------ | -------------------------- | ----- | ---------------------------------------------------------------- |
| 0   | Zelená úžlabina (`valley`)     | 0–256 × 0–256              | 1–6   | dnešní údolí beze změny, podoblasti zůstávají                    |
| 1   | Jelení paseky (`glades`)       | 272–560 × 0–272            | 5–8   | zvlněné březové a dubové paseky 0–6 m, remízky                   |
| 2   | Vřesové návrší (`heath`)       | 0–300 × 272–450            | 5–8   | fialové vřesoviště, pahorky do 10 m, Lipovka                     |
| 3   | Lesklé jezero (`lake`)         | 300–700 × 272–620          | 8–11  | jezero 220 × 160 m (střed 520,460), pláže, rákosí, mola          |
| 4   | Mlžná blata (`marsh`)          | 0–340 × 450–760            | 8–11  | tůně, bahno, povalové chodníky, přízemní mlha                    |
| 5   | Šerý hvozd (`dusk_forest`)     | 576–1024 × 0–300           | 10–14 | obří jedle, pokroucené stromy, houštiny, houby, světelné paprsky |
| 6   | Černé olšiny (`alder_wood`)    | 0–340 × 760–1024           | 11–14 | temný olšový les, hustý západní okraj                            |
| 7   | Hřbetní skály (`highland`)     | 700–1024 × 300–640         | 12–16 | náhorní plošina, masivy 60–140 m se sněhem, soutěska Bystřiny    |
| 8   | Údolí mohyl (`barrow_vale`)    | 340–640 × 620–1024         | 13–16 | travnaté mohyly 2–4 m, menhiry, zřícený oblouk                   |
| 9   | Popelavá pustina (`ash_waste`) | 640–1024 × 640–1024        | 16–20 | rozpraskaná popelavá pláň, mrtvé stromy, žhavé pukliny           |

Orientační body a skrytá místa mají vlastní menší oblasti (`landmark`), které jsou v YAML vždy
před regionem, který je obklopuje. Pro region 9 to jsou Černá Hláska (700–780 × 560–640, úr.
17–19) a Popelný kotel (střed 900,900, poloměr 60 m, úr. 20).

### 4.0 Zelená úžlabina (1–6)

- **Beze změny:** Lipovec, Medová louka, Kotlina, brod, most, Rozpadlá věž, Skalnatý svah
  a Západní pastviny. Tvorové z lovišť zůstávají stejní (13 šablon, asi 29 živých mobů).
- **Živá krajina (M4.13):** kolem Lipovce, podél cest a u potoka se pase dalších 78 mírumilovných
  zvířat úrovní 1–4: Potoční skokan, Zatoulané sele, Lipová srnka, Mezní liška a Lipový srnec,
  k nim polní ušáci a mechoví brouci. Sama nikdy neútočí. První kroky za bránou tak nevedou
  prázdnou loukou a nová postava má co lovit u každé hradby. Agresivní mobové jsou od městečka
  dál než 40 m.
- **Nové na pozadí:**
  - **Lipový vodopád** (120, −20) padá ze severní stěny za okrajem světa. Potok z něj vytéká
    přes celou úžlabinu. Je vidět z tržiště a je to první wow záběr, protože výchozí kamera se
    dívá k SZ.
  - Za Lipovcem stojí horský prstenec se sněhem.
- **Odchody z úžlabiny:**
  - **Lipová brána:** hlavní východní průsmyk na Staré kupecké cestě (x 256, z 112–152).
  - **Lesní průsek:** úzká stezka z mýtiny Kotliny (x 256, z 56–72).
  - **Potoční soutěska:** jižní průsmyk podél potoka (z 256, x 96–152). Potok tu přepadá malou
    kaskádou.

### 4.1 Jelení paseky (5–8)

- **Krajina:** slunné paseky, břízy, duby, kapradí, roztroušené balvany, pyl ve vzduchu.
- **Místa:**
  - Stanoviště **Smolná huť** (470,120): dřevařský tábor s plotem, ohništěm, stany a hranicemi
    dřeva.
  - ? **Kamenný stůl** (330,150): dolmen na jih od kupecké cesty, pěšina k němu vede mezi dvěma kameny (M4.18).
- **Tvorové:**
  - Lesní laň (deer, pasivní, 5)
  - Ryšavá liška (fox, agresivní, utíká při nízkém zdraví, 6)
  - Paseční kanec (boar, 7)
  - vzácný **Bělohlavý jelen** (stag, 8)
- **Atmosféra:** teplé zlaté světlo, lehký opar, pyl. Počasí převážně jasno, občas oblačno.
  Zvuk: ptáci a vítr v korunách.
- **Na východním konci:** vrchy se skalní stěnou k pasekám (x 550–590) a mezi nimi průsmyk **Smolná brána**
  (z 120–160), za kterým začíná hvozd. Průsmyk má ukazatel s rozsahem úrovní.

### 4.2 Vřesové návrší (5–8)

- **Krajina:** fialový vřes, žlutá tráva, kamenné zídky, vítr.
- **Místa:**
  - Cestovní kámen **Návrší** (200,312).
  - v **Vyhlídka nad úžlabinou** (270,300): pahorek nad jihovýchodním koutem úžlabiny, odkud je
    vidět zpět na Rozpadlou věž a vodopád. Vyjde se na něj i přímo z úžlabiny.
- **Tvorové:**
  - Vřesový norník (critter, pasivní, 5)
  - Vřesová zmije (snake, 6)
  - Vřesovištní sršeň (wasp, 7)
  - vzácná **Sršní královna** (wasp ×1,8, 9)
- **Atmosféra:** fialově teplé tónování, vlnící se tráva. Častější vítr, občas přeháňka.

### 4.3 Lesklé jezero a osada Rákosná (8–11)

- **Krajina:**
  - Jezero s hladinou −2 m a pískové pláže. Na západním břehu rákosí a mola.
  - Do jezera ústí Lipovka (západ) a Bystřina (východ), na JZ z něj vytéká Mlžná.
- **Místa:**
  - **Osada Rákosná** (370–410 × 380–420): druhé centrum s domy z vesnické sady, moly, sítěmi
    a lucernami. Je tu cestovní kámen a bod oživení.
  - ★ **Ostrůvek se sochou jelena** (540,456): socha `statue_stag` na ostrůvku. Vede k němu skrytá
    **Kamenná lávka**, brod z kamenů od SV výběžku břehu (ford). Vstup i konec označují dva vztyčené kameny s červenou stuhou, ploché kameny leží těsně nad hladinou (M4.17).
  - Stanoviště **Rákosná jih** (470,592) u mostu přes Mlžnou.
- **Tvorové:**
  - Rákosní ropucha (frog, pasivní dokud ji nikdo nezasáhne, 8)
  - Pobřežní krunýřník (beetle, 10)
  - Bahenní kanec (boar, 10)
  - Vodní užovka (snake, 11, jed)
  - vzácná **Paní rákosí** (snake ×1,6, 11)
- **Atmosféra:**
  - Ranní mlha nad hladinou a odlesky slunce.
  - Při západu slunce je to hlavní záběr světa.
  - Večer svítí lucerny osady.

### 4.4 Mlžná blata (8–11)

- **Krajina:** tůně (neprůchozí voda), bahno, povalové chodníky (boardwalk), mrtvé stromy,
  přízemní mlha.
- **Místa:**
  - Cestovní kámen **Blata** (150,600).
  - ★ **Utopená kaple** (110,560): gotické oblouky zříceniny stojí ve vodě.
- **Tvorové:**
  - Blatní kuňka (frog, 8)
  - Rašelinná užovka (snake_angry, 9)
  - Rákosní pavouk (spider, 10, síť = root)
  - vzácná **Stará blatnice** (frog ×2,2, 11)
- **Atmosféra:** zelenošedá mlha, světlušky v noci, kuňkání. Častá mlha, déšť.

### 4.5 Šerý hvozd (10–14)

- **Krajina:** obří jedle a pokroucené stromy, od M4.17 bez neprůchozích houštin (dřív F), na zemi jsou
  houby a kapradí, světlo dopadá v paprscích.
- **Místa:**
  - Cestovní kámen **Hvozd** (700,170).
  - ★ **Obří jedle** (760,80): strom vysoký 55 m, vidět až z Lipovce.
  - ? **Poustevníkova sluj** (640,240).
- **Tvorové:**
  - Šerovlk (wolf tmavý, svolává smečku, 11)
  - Hvozdní tkadlena (spider, 12)
  - Mechový jelen (stag, agresivní, 13)
  - vzácný **Prastarý bělorožec** (stag světlý ×1,5, 14)
- **Atmosféra:** chladné modrozelené tónování, padající listí, paprsky světla. Mlha je častá
  ráno. Zvuk: datel, praskání větví.

### 4.6 Černé olšiny (11–14)

- **Krajina:** temné olše na podmáčené půdě, kořeny. Hustý je jen západní okraj (x do 66), i tím se dá projít
  (M4.17); jinde stojí stromy tak daleko od sebe, že je mezi nimi vidět a dá se bojovat.
- **Místa:**
  - Na olšiny se jde přes **Olšový brod** (120,730) přes Mlžnou.
  - Stezka vede k ? **Liščímu doupěti** (40,900).
  - **Tábor v olšinách** (72,812, M4.17): u Olšové stezky, dva stany, vůz a oheň. Cestovní kámen **Olšiny** (76,812),
    bod oživení a **Kramářka Salomena**. Patří na pobřeží k solným pánvím; než někdo odklidí sesuv na solné cestě,
    prodává tady.
- **Tvorové:**
  - Olšový vlk (wolf, 12)
  - Kořenová snovačka (spider, 13)
  - Mlžná liška (fox světlá, 13)
  - vzácný **Jednooký šedohřbet** (wolf ×1,4, 14)
- **Atmosféra:** tma i ve dne, nízký kontrast, mlha v prohlubních, sovy.

### 4.7 Hřbetní skály (12–16)

- **Krajina:** náhorní plošina se žulovými balvany. Masivy 60–140 m jsou neprůchozí a mají sněhové
  čepice. Plošinou vede soutěska Bystřiny s kaskádami.
- **Místa:**
  - **Stanoviště Sedlo** (790,416): kamenná strážnice z hradní sady, cestovní kámen a bod oživení.
  - ★ **Bílá stužka** (tůň 982,470 pod útesem): vodopád z východního masivu, pramen Bystřiny. Má mlžnou tříšť
    a duhu, když je slunce za kamerou.
  - v **Vyhlídka na Hřebeni** (813,375).
  - ? **Orlí římsa** (1000,350): římsa na úbočí masivu. Vedou k ní dvě cesty: kotlinou kolosa a od M4.17 loukou
    severně od masivu (890,318) → (990,338).
  - **Kamenný most** (790,470) přes Bystřinu na Staré kupecké cestě.
  - ★ **Hrad Strážov** (954,529, H1): nad Pobořenou branou, kde do té doby stála zasněžená skála. Projde se celý a nikdo v něm neútočí, od první úrovně (kapitola 18).
- **Tvorové:**
  - Skalní tur (bull, pasivní dokud ho nikdo nezasáhne, 13)
  - Žulový krunýř (beetle, 14)
  - Hřebenový vlk (wolf šedý ×1,2, 15)
  - minibos **Kamenohřbetý kolos** (beetle ×3, 16, jeden kus, dlouhý respawn)
- **Atmosféra:** ostré světlo, dlouhé stíny při západu slunce, sněhové poletování u masivů, vítr.

### 4.8 Údolí mohyl (13–16)

- **Krajina:** travnaté mohyly, menhiry, tiché údolí s nízkou mlhou.
- **Místa:**
  - Cestovní kámen **Mohyly** (480,760).
  - ★ **Kamenný kruh** (480,720): sloupy ze sady zřícenin. Je postavený tak, aby jím při západu
    slunce procházely paprsky.
  - ★ **Velký oblouk** (560,860): zřícený oblouk ve 4násobném měřítku, viditelný z daleka.
  - ? **Zapomenutá mohyla** (560,980).
- **Tvorové:**
  - Mohylová zmije (snake, 14)
  - Šedá sršeň (wasp, 15)
  - Mohylová liška (fox bledá, 15)
  - vzácný **Strážce oblouku** (beetle ×2,6, 16, u Velkého oblouku)
- **Atmosféra:** stříbřité světlo, mlha při zemi za soumraku, ticho a vítr.

### 4.9 Popelavá pustina (16–20)

- **Krajina:** rozpraskaná popelavá pláň, ohořelé a mrtvé stromy, žhavé pukliny (ember,
  neprůchozí, svítí), padající popel.
- **Místa:**
  - **Tábor u Hlásky** (830,740): palisádový tábor, cestovní kámen a bod oživení.
  - ★ **Černá Hláska** (746,600): zřícená strážní věž na 40m útesu. Žhavý maják na ní je v noci
    vidět až z Lipovce.
  - ★ **Vrchol Hlásky** (R2.4, `hlaska_top`): plošina, na kterou vede jen oblouk u Ignáce. Uprostřed staré ohniště strážců, kolem dlažba, na severu věž, na západě
    lavička nad jezerem, na jihu oblouk zpět. Je z ní vidět Popelný kotel, Velký oblouk i maják na pobřeží: nejhezčí výhled ve hře, a zůstává otevřený i po příběhu.
  - **Pobořená brána** (850,600) na cestě.
  - ★ **Popelný kotel** (900,900): spící sopka s vylomenou stranou, stěna neprůchozí, žhavé dno s rampou **Kotelní průrva**. Černý čedič, staré lávové
    proudy, žíly, které pomalu dýchají, a sloup kouře podle větru, vidět z celé pustiny i z Hlásky. V zadní stěně leží lávové srdce, kam nikdo nedojde. Dřímá, nevybuchuje. Po celém dně i přes
    žhavé pukliny se chodí (M4.17), zavřená je jen skalní stěna.
    Dno je vyhrazené jako aréna světového bosse M8.1. Září a je vidět z velké dálky.
- **Tvorové:**
  - Žhavý pes (wolf žhavý ×1,1, 17)
  - Struskový kanec (boar, 18)
  - Popelavý lezoun (spider, 18)
  - elitní Popelavý předák (wolf ×1,4, 19, u Hlásky)
  - vzácný bos **Popelavý vládce** (wolf ×1,8, 20, v Kotli, šance na spawn místo předáka)
  - **Popeláři** (R2.2, lidé, 17–19): Přikládač, Kouřnice, Štítník, Žárnice, Zvoník a jediný Popelmistr. Stojí ve dvojicích ve třech
    táborech: **Ležení pod Hláskou** (672, 656), **Jižní ohniště** (660, 983) a **Východní ohniště** (948, 1004). Kdo jsou, říká kapitola 10.1.
  - **Cizí oheň** (R2.3): řetěz událostí od úrovně 15, západně od cesty u (801, 659), na okraji Ležení a u západní brány tábora (kapitola 10.2)
- **Atmosféra:** rudohnědé tónování, popel a jiskry, oranžový opar, v noci záře puklin.
  Občas popelová bouře.

---

## 5. Osady a body oživení

| Osada            | Poloha            | Druh oblasti | Oživení | Obsah (lidé v kapitole 5.1)                             |
| ---------------- | ----------------- | ------------ | ------- | ------------------------------------------------------- |
| Městečko Lipovec | 24–96×100–172     | town         | ano     | beze změny + cestovní kámen na tržišti (70,128)         |
| Osada Rákosná    | 370–410×380–420   | town         | ano     | domy z vesnické sady, mola, sítě, lucerny, studna       |
| Sedlo            | 776–808×400–432   | town         | ano     | kamenná strážnice (hradní sada), ohniště, bedny, prapor |
| Tábor u Hlásky   | 814–846×724–756   | town         | ano     | palisáda, stany, ohniště, vozy se zásobami (R2.3)       |
| Tábor v olšinách | 60–84×800–824     | town         | ano     | stany, vůz, oheň, sudy a pytle (M4.17)                  |
| Kotvín, Zářečí   | kapitola 17.3     | town         | ano     | přístavní město (M6.3)                                  |
| Osada Solničky   | 150–190×1226–1266 | town         | ano     | pět domů solařů, náměstíčko, kámen (M6.4)               |
| Osada Podmajáčí  | 764–804×1340–1380 | town         | ano     | pět rybářských domů na první terase útesů, kámen (M6.4) |
| Smolná huť       | 456–484×106–134   | town         | ne      | plot, ohniště, stany, hranice dřeva                     |
| Rákosná jih      | 456–484×578–606   | town         | ne      | ohniště, stany, bedny                                   |

- **Oživení po smrti** (přebráno z konceptu postupu): `respawn` vrací postavu do nejbližšího bodu
  oživení, jehož cestovní kámen postava už objevila. Lipovec je známý vždy. Body jsou v zóně
  jako `respawn_points: [{id, area, point, waystone}]`.
  - Smrt tím nejde zneužít jako cestovní kámen do neobjevených míst.
  - Na smrt na úrovni 18 nenavazuje dvouminutový běh z Lipovce.
  - Invaze (`events.yaml`) se nemění.
- Všechny osady jsou oblasti `town`, takže v nich nikdo neútočí. Agresivní moby mají mob areas
  aspoň 40 m od osad a 25 m od cestovních kamenů.
- Lidé (M6) stojí na volných místech osad a u kamenů, mapa se kvůli nim nemění. Co od hráče potřebují,
  popisuje kapitola 10.1.

### 5.1 Lidé (M6, M6.1)

Dvacet lidí z M6 na deseti místech: v každé osadě a u každého cestovního kamene aspoň jeden. Přesné
souřadnice jsou v `content/zones/greenhollow.yaml` (`npcs`), podoba v `content/npcs`, promluvy
v `content/dialogues` a `cs.yaml` (`npc_text.*`). Rozhodnutí popisuje ADR 0049.

| Místo       | Úrovně | Kdo                                                                                                                              |
| ----------- | ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Lipovec     | 1–6    | kovář Radim (zbraně), platnéřka Božena (zbroj), bylinkářka Vesna (lektvary), hospodská Hedvika (jídlo), strážkyně kamene Alžběta |
| Smolná huť  | 5–8    | dřevorubec Jarmil (kramář)                                                                                                       |
| Návrší      | 5–8    | pasačka Zdena (kramářka)                                                                                                         |
| Rákosná     | 8–11   | harpunář Tadeáš (zbraně), síťařka Johana (zbroj), kuchařka Dorota (lektvary a jídlo)                                             |
| Blata       | 8–11   | bahnářka Otylie (kramářka)                                                                                                       |
| Rákosná jih | 10–13  | zvěd Vít (kramář)                                                                                                                |
| Hvozd       | 10–14  | hajný Bořek (kramář)                                                                                                             |
| Sedlo       | 12–16  | zbrojmistr Havel (zbraně), platnéř Ctibor (zbroj), felčarka Radka (lektvary)                                                     |
| Mohyly      | 13–16  | kronikář Zdislav (kronika a zboží)                                                                                               |
| U Hlásky    | 16–20  | velitelka Drahomíra (velí táboru), zbrojířka Jitka (zbraně a zbroj), zásobovač Oldřich (lektvary)                                |

- **M6.1 přidalo čtyři lidi bez obchodu**, kteří zadávají úkoly:
  - **rychtář Matěj** (Lipovec, u studny na tržišti): ustaraný a laskavý. Rok zavírá bránu před něčím, čemu nerozumí.
    Začíná u něj i končí hlavní příběh.
  - **strážný Hynek** (Lipovec, východní brána): suchý humor a bolavé nohy.
  - **včelařka Miluna** (Medová louka, mimo hradby): tichá, mluví pomalu a poslouchá včely.
  - **hejtman Rostislav** (Sedlo): voják, který má hradbu plnou děr a radši hlásí než naříká.
- Po hlavním příběhu Matěj, Hynek, Miluna, Rostislav, Vesna, Alžběta, Zdena, Otylie, Johana, Zdislav a Drahomíra
  zdraví jinak (uzel `after`, podmínka `quest_done: quest.ninth_voice`).
- **M6.5 přidalo stráže** (role `guard`, bez obchodu a bez úkolů). Každá zná cestu a má jeden vlastní vtip:
  - **strážná Bára** (Lipovec, před branou): přísná a stručná, hlídá trávu a most a Hynkovi nevěří ani klid,
  - **voják Přibík** a **voják Jaroš** (Sedlo, severní cesta): Přibík hlídá „nic“ a bere to vážně, Jaroš počítá prapor za pátého muže,
  - **voják Hanuš** a **vojačka Běla** (tábor U Hlásky, západ): Hanuš má vždycky zrovna hlídku, Běla dupe na jiskry.
    Stráže **nebojují a nikoho nechrání**, žádný text to nesmí slibovat.
- **M6.5 přidalo i lidi, kteří chodí** (jízdní řád a pravidla: [walkers.md](../modules/walkers.md)). Na cestě mají jinou větu (`road`) než na zastávce:
  - **formanka Květa** a oslice **Fíka** (Lipovec – Smolná huť): suchá, o Fíce mluví jako o starší společnici. Vůz prodala, protože ho Fíka odmítala tahat.
    Prodává z brašen kdekoli, i na cestě,
  - **posel Bohouš** (Lipovec – Návrší – Rákosná): rychlý, o půl věty napřed. Poštu všem nosí a sám žádnou nedostal, až přišel **Dopis bez adresy** (kapitola 10.1),
  - **voják Slávek** a za ním mlčenlivý **Tomeš** (Sedlo – Tábor u Hlásky, ve dne v noci): počítá kroky a pokaždé se splete. Nikoho nevodí ani nechrání a sám to řekne,
  - Vilém a Tonka z pobřeží jsou v kapitole 17.6.
- **R2.2 přidalo dva lidi kapitoly 7** (bez obchodu):
  - **poustevník Ignác** (u oblouku pod Černou Hláskou, (703, 604)): poslední Eliášův pomocník, který s ostatními neodešel k ohni. Málo slov,
    sucho a stud. Má spálené prsty a vtipkuje o nich. Kdo ještě nerozsvítil Hlásku, toho si drží od těla (`stranger`),
  - **uprchlice Blanka** (tábor U Hlásky, u jihovýchodního stanu): byla u Popelářů tři zimy. Mluví rychle, jako by ji někdo mohl zastavit, a počítá dny. Drahomíře to
    přizná, až když hlídka najde otisky bot (`man_at_the_stone`): do té doby velitelka o lidech pod Hláskou neví, i když Blanka stojí v jejím táboře.
- **D2 přidalo Toníka** (`npc.runaway_tonik`, před Hedvičinou hospodou, bez obchodu): kluk, kterému patří dřevěný koník s uraženým uchem z kapitoly 7. Jednu zimu byl u ohně, dal mu i toho koníka a téže noci utekl, špatným
  směrem, do Lipovce. Je protějšek Blanky, která „omylem vybrala správný směr“. Jde s tím, kdo je sám ([client-companions.md](../modules/client-companions.md)).
  - **Hlas:** vlídný a suchý. Bojí se a přizná to, má hlad, mluví o polévce, botách a o tom, co se mu po kouscích vrací (slova, vůně, koláč od babičky). Nosí dvě lžíce, jedna není jeho. Nikdy si nestěžuje na lidi od ohně.
  - **Nebije** („Už jsem toho rozbil a spálil dost.“), ale když přítele něco kouše, hodí mu buchtu, a když je zle, bochník „na horší časy“ (K1). Do jeho vlastních soubojů a při nájezdu nehází nic a drží palce. Nic neslibuje a do táborů, na Hlásku a do Kotle nejde. Před kapitolou 7 říká jen, že byl „u ohně“; slovo Popeláři a jméno Blanka mu do té doby nepatří. Proč moře odchází, neví nikdy.
  - **Říká jen to, co je vidět:** cestou nesedí a chleba mu kouká z brašny. Koníka po kapitole 7 našel na lavici, když nesl nádobí; kdo ho tam dal, nechce vědět. První pozdrav neslibuje, že jde hned: nejdřív je úkol.
  - S Tonkou nestojí v jedné větě, jména se pletou. Strýc měl osla, který rozuměl lidem; Fíka to není.
- **Kde kdo stojí (M6.5):** u svého domu nebo věci, ne všichni na tržišti. V Lipovci má kovář Radim dům na jihozápadě, Božena, Vesna
  a Hedvika řadu domů na severu, Matěj je u studny a Alžběta u kamene. Stánky obsluhují dva lidé beze jména. V Rákosné vaří Dorota u ohniště,
  v táboře má Oldřich jižní stan.
- **M6.3 přidalo třináct lidí v Kotvíně a okolí, M6.4 čtyři ve Slaniskách a na Vraních útesech**, jsou v kapitole 17.6.
- M6.4: Vít vypráví o svém kameni, Oldřich o Popelném průsmyku a o Zoře z Podmajáčí.
- Alžběta a Drahomíra neprodávají, zato radí: jak fungují kameny, kam se vydat a co čeká v pustině.
- Promluvy drží příběh kapitoly 10: Stavitelé, znovu rozsvícená síť, zvon Utopené kaple, mohyla beze
  jména, popelaví předáci v Černé Hlásce.
- Lidé o sobě mluví ve svém rodě, hráče oslovují neutrálně. Jména patří jen tomuto světu (ADR 0004).

- **H1 přidalo dva lidi hradu Strážov** (kapitola 18): **klíčnici Kunhutu** (kuchyně, všechno počítá na talíře) a **hlídače Lamperta**, který obchází hradby
  a třicet let nikde neusnul. Rostislav, Přibík, Drahomíra a Ignác mají řádek navíc, vždy jen pro toho, kdo tam byl. Portrét ani hlas zatím nemají.

**Jak přidat člověka:**

1. `content/npcs/<jméno>.yaml` (role, podoba, rozhovor, případně obchod),
2. `content/dialogues/<jméno>.yaml`: uzly `first` a `again` a odpovědi, všechny se stejnými řádky
   (`&hub` / `*hub`), obchod první, konec bez podmínky,
3. místo v zóně `npcs: { npc, x, z, face }`,
4. texty `npc.<jméno>.name`, `.role` a `npc_text.<jméno>.*` (promluva nejvýš 240 znaků),
5. obchodník ještě `content/shops/<jméno>.yaml` a `shop.<jméno>.name` (čí a co, nejvýš 28 znaků),
6. kdo chodí, má místo jednoho místa trasu: návod je ve [walkers.md](../modules/walkers.md#jak-přidat-člověka-který-chodí).

Zbytek ohlídá `pnpm content:check` (volné místo, odstupy, pokrytí osad, graf rozhovoru, sortiment).

---

## 6. Cestovní kameny

Kameny patří ke staré runové síti, viz kapitola 10. Objevený kámen září tyrkysově a z dálky
(až asi 400 m) ho značí jemný světelný sloup. Objevení je samo o sobě zážitek: roztočí se runový
prstenec, zvedne se sloup světla, pustí se zvon a záře (bloom na vysoké kvalitě).

| id        | Název (`waystone.<id>.name`) | Poloha  | Region   | Poznámka         |
| --------- | ---------------------------- | ------- | -------- | ---------------- |
| `lipovec` | Lipovec                      | 70,128  | úžlabina | známý od začátku |
| `paseky`  | Smolná huť                   | 470,140 | paseky   |                  |
| `navrsi`  | Návrší                       | 200,312 | návrší   |                  |
| `rakosna` | Rákosná                      | 400,416 | jezero   | bod oživení      |
| `blata`   | Blata                        | 150,600 | blata    |                  |
| `hvozd`   | Hvozd                        | 700,170 | hvozd    |                  |
| `sedlo`   | Sedlo                        | 800,440 | skály    | bod oživení      |
| `mohyly`  | Mohyly                       | 480,760 | mohyly   |                  |
| `hlaska`  | U Hlásky                     | 830,762 | pustina  | bod oživení      |

Od M4.17 stojí v každém kraji aspoň jeden kámen: `olsiny` („Olšiny“, 76,812, bod oživení). Do hlídky devíti nepatří,
je to kámen mořské hlídky. Salomena ho vezla na voze jako závaží, v olšinách sjel do bláta, postavil se a rozsvítil.

Zvěd Vít zůstával jediný bez kamene, proto má od M6.4 vlastní: `rakosna_south` („Rákosná jih“, 463,600, bez bodu
oživení). Vyplavila ho Mlžná, hlídka ho vytáhla na břeh a večer se rozsvítil. Ani on nepatří do písně o devíti.

Pobřežní kámen `kotvin` (508,1299) je v [kapitole 17](#17-pobřeží-m63-a-m64); známý je od začátku jako Lipovec. Další tři
pobřežní kameny (M6.4) je potřeba najít: `solnicky` (180,1236), `podmajaci` (796,1350) a `utesy` (912,1242, „Vraní útesy“, bez
bodu oživení). Mělčiny přidaly `brodec` a `cekarna`.

Osmnáctý kámen `strazov` („Nádvoří hradu“, 964,539, bez bodu oživení) stojí od 29. 12. 2026 na nádvoří hradu mezi studnou a věží, na stupních jako ten kotvínský. Přál si ho majitel. Najde ho, kdo tam dojde;
stojí v Hřbetních skalách jako Sedlo, takže na atlasu odkryje tentýž kraj. Do písně o devíti nepatří a devět střílen na něj nemíří. Kdo ho tam dal, zatím žádný text neříká.

**Pravidla** (čísla v `balance.world`, změny jen v YAML):

- **Objevení:** živá postava do `waystone_discover_radius_m` (8 m). Kontroluje se každých 5 ticků.
  Objev se uloží do DB a nikdy se neztratí.
- **Cesta** (`waystone_travel {to}`): postava musí být
  - živá, mimo boj a nesedět (souladné s pravidlem M4.9 „nejdřív vstaň“)
  - do `waystone_use_radius_m` (5 m) od objeveného kamene
  - mít cíl objevený, jiný než výchozí kámen, a mimo `waystone_cooldown_s` (60 s)
- **Průběh:** sesílání `waystone_channel_s` 4 s. Přeruší ho vlastní pohyb (klik i WASD), útok,
  dovednost, zásah nebo smrt. Pak následuje teleport na volnou buňku v kruhu 2–4 m kolem cílového
  kamene.
- **Cena:** zdarma. `waystone_fee_gold` 0 je háček do budoucna (pak přes ledger).
- **Kameny musí sedět na mapě:** každý kámen má na mapě prop `waystone`. Content-build kontroluje,
  že prop je do 1 m od souřadnice z YAML, okolí v kruhu 4 m je průchozí a kámen je dosažitelný ze
  spawnu.

**Cestovní časy ze spawnu po cestách** (běh 9 m/s, chůze 5 m/s):

| Cíl           | Vzdálenost | Běh  | Chůze |
| ------------- | ---------- | ---- | ----- |
| Lipová brána  | 200 m      | 0:22 | 0:40  |
| Návrší        | 330 m      | 0:37 | 1:06  |
| Smolná huť    | 430 m      | 0:48 | 1:26  |
| Rákosná       | 560 m      | 1:02 | 1:52  |
| Blata         | 640 m      | 1:11 | 2:08  |
| Hvozd         | 680 m      | 1:16 | 2:16  |
| Sedlo         | 980 m      | 1:49 | 3:16  |
| Mohyly        | 950 m      | 1:46 | 3:10  |
| U Hlásky      | 1 300 m    | 2:24 | 4:20  |
| Popelný kotel | 1 420 m    | 2:38 | 4:44  |

---

## 7. Cesty, řeky, hřbety a průsmyky

**Cesty** (hlína 4 m, do 40 m od osad dlažba `cobble`, na každém rozcestí ukazatel `signpost`
s klíčem `sign.<id>`):

| Cesta                   | Trasa                                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stará kupecká cesta** | brána Lipovce (96,136) → most → křižovatka (150,136) → Lipová brána (256,136) → Smolná huť (470,130) → Smolná brána (568,140) → Hvozd (700,170) → serpentiny (760,260) → Sedlo (800,430) → Kamenný most (790,470) → Pobořená brána (850,600) → Tábor u Hlásky (830,750) |
| **Lesní průsek**        | mýtina Kotliny (190,60) → (256,64) → Smolná huť                                                                                                                                                                                                                         |
| **Lipovská stezka**     | od brány po západním břehu potoka (100,140) → Potoční soutěska (108,256) → Vřesový můstek (130,292) → Návrší (200,312) → Rákosná (395,405)                                                                                                                              |
| **Pobřežní cesta**      | Rákosná → severní břeh (520,368) → (640,400) → Sedlo                                                                                                                                                                                                                    |
| **Blatní hať**          | Návrší → Lipovský most (170,350) → povalový chodník → Blata (150,600)                                                                                                                                                                                                   |
| **Olšová stezka**       | Blata → Olšový brod (120,730) → Liščí doupě                                                                                                                                                                                                                             |
| **Mohylová cesta**      | Rákosná → Rákosný most (440,535) → Rákosná jih → Kamenný kruh (480,720) → Mohyly (480,760) → (640,800) → Tábor u Hlásky                                                                                                                                                 |
| **Kotelní stezka**      | Tábor u Hlásky → (870,840) → Kotelní průrva → dno Popelného kotle                                                                                                                                                                                                       |

**Řeky** (voda je vždy neprůchozí, přechody jsou jen `bridge`, `ford` a `boardwalk`):

| Řeka     | Šířka  | Tok                                                                                                                |
| -------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| Lipovka  | 4–8 m  | Lipový vodopád → úžlabina (dnešní potok) → Potoční soutěska → (140,320) → (220,385) → (330,430) → jezero (412,462) |
| Bystřina | 6–10 m | Bílá stužka (982,470) → soutěska na západ → jezero (628,460), kaskády                                              |
| Mlžná    | 6–12 m | výtok z jezera (452,522) → (340,600) → (200,680) → (60,762) → západní okraj (0,790)                                |

**Vrchy a průsmyky** (přebráno z konceptu postupu, šířka průsmyku aspoň 16 m; od ADR 0094 stojí místo tří rovných hřbetů jednotlivé vrchy se stěnou
k nižší úrovni a volnou zemí mezi nimi):

| Vrchy           | Poloha                           | Průsmyky                                                                                                                     |
| --------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Východ úžlabiny | x 256–285, z 0–250               | Lipová brána (z 112–152, hlavní), Lesní průsek (z 56–72)                                                                     |
| Jih úžlabiny    | z 256–285, x 0–215               | Potoční soutěska (x 96–152)                                                                                                  |
| Před hvozdem    | x 550–590, z 0–295               | Smolná brána (z 120–160)                                                                                                     |
| Masivy Hřebene  | 880–1008 × 330–450               | žádný, Orlí římsa je římsa po úbočí. Na skále v 900–1008 × 490–604 stojí od H1 hrad Strážov (kapitola 18)                    |
| Útes Hlásky     | 700–780 × 560–640                | pěšky žádný; cesta vede kolem. Oblouk na západní patě (707, 600) od R2.2 spí a s úkolem Poslední uhlík (R2.4) vede na vrchol |
| Okraj Kotle     | prstenec 40–60 m kolem (900,900) | Kotelní průrva od SZ                                                                                                         |

Content-build kontroluje dosažitelnost: ze spawnu musí jít dojít do každé oblasti, ke každému
cestovnímu kameni, bodu oživení a mob area.

---

## 8. Objevy: skrytá místa a vyhlídky

- Oblast může nést `discover: {xp}`. Platí to pro skrytá místa (?): Kamenný stůl, Poustevníkova
  sluj, Liščí doupě, Ostrůvek se sochou jelena, Orlí římsa, Zapomenutá mohyla a na pobřeží Vrak Bludice
  a Vraní kruh (M6.4). Při prvním vstupu
  dostane postava jednorázově XP (přes `progression.grantXp`), toast „Objev“ a záznam do Deníku.
  XP roste s úrovní regionu, čísla jsou jen v YAML.
- Oblast může nést `vista: {yaw_deg, tilt_deg, distance_m}`. Platí to pro Vyhlídku nad úžlabinou
  a Vyhlídku na Hřebeni, od H1 i pro hrad Strážov: vyhlídka na severní hradbě ukazuje Bílou stužku, kamera se dívá podél hradby, ne přes palác. Kamera stojí `distance_m` **za** postavou, proto musí být za ní volno: Vyhlídka na Hřebeni se kvůli
  tomu v M6.4 přesunula na (813, 375) nad Sedlo a ukazuje jezero, Sedlo a Černou Hlásku. Při prvním vstupu klient na 6 s oddálí kameru, prodlouží mlhu a ukáže
  název (jen klient). Pak se kamera vrátí.
- Objevy kamenů i míst se ukládají spolu v tabulce `character_discovery`.

---

## 9. Tvorové, kořist a výbava

### 9.1 Modely

- **Stávající modely:** wolf, boar, spider, beetle, critter.
- **Nové GLB:** recepty `tools/asset-pipeline` jen ze stažených CC0 balíčků, skupina `region` se
  načítá líně podle blízkosti.

| Model   | Zdroj                                      | Priorita |
| ------- | ------------------------------------------ | -------- |
| `snake` | Easy Enemies (FBX), i varianta snake_angry | 1        |
| `frog`  | Easy Enemies (FBX)                         | 1        |
| `wasp`  | Easy Enemies (FBX)                         | 1        |
| `stag`  | Ultimate Animated Animals (glTF)           | 1        |
| `deer`  | Ultimate Animated Animals                  | 2        |
| `fox`   | Ultimate Animated Animals                  | 2        |
| `bull`  | Ultimate Animated Animals                  | 2        |

Když nestačí čas, `deer`, `fox` a `bull` začnou jako zabarvené varianty modelů stag, wolf a boar.
Každý nový model má procedurální náhradu (pravidlo assetů).

### 9.2 Seznam tvorů (cílové úrovně a počty)

| Region  | Běžní tvorové (model, úroveň)                                                                              | Vzácný / bos (šance)                           | Živých |
| ------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------ |
| paseky  | Lesní laň (deer 5, pasivní), Ryšavá liška (fox 6), Paseční kanec (boar 7)                                  | Bělohlavý jelen (stag 8, 6 %)                  | 30     |
| návrší  | Vřesový norník (critter 5, pasivní), Vřesová zmije (snake 6), Vřesovištní sršeň (wasp 7)                   | Sršní královna (wasp 9, 6 %)                   | 28     |
| jezero  | Rákosní ropucha (frog 8), Pobřežní krunýřník (beetle 10), Bahenní kanec (boar 10), Vodní užovka (snake 11) | Paní rákosí (snake 11, 6 %)                    | 32     |
| blata   | Blatní kuňka (frog 8), Rašelinná užovka (snake 9), Rákosní pavouk (spider 10)                              | Stará blatnice (frog 11, 6 %)                  | 32     |
| hvozd   | Šerovlk (wolf 11), Hvozdní tkadlena (spider 12), Mechový jelen (stag 13)                                   | Prastarý bělorožec (stag 14, 5 %)              | 40     |
| olšiny  | Olšový vlk (wolf 12), Kořenová snovačka (spider 13), Mlžná liška (fox 13)                                  | Jednooký šedohřbet (wolf 14, 5 %)              | 28     |
| skály   | Skalní tur (bull 13), Žulový krunýř (beetle 14), Hřebenový vlk (wolf 15)                                   | Kamenohřbetý kolos (beetle 16, minibos, 1 kus) | 34     |
| mohyly  | Mohylová zmije (snake 14), Šedá sršeň (wasp 15), Mohylová liška (fox 15)                                   | Strážce oblouku (beetle 16, 5 %)               | 32     |
| pustina | Žhavý pes (wolf 17), Struskový kanec (boar 18), Popelavý lezoun (spider 18), Popelavý předák (wolf 19)     | Popelavý vládce (wolf 20, 12 %, Kotel)         | 40     |

- **Celkem** asi 27 nových běžných šablon a 9 vzácných nebo bosů. Živých mobů bude asi 296 nových
  plus 29 stávajících, tedy kolem 325 (dnes 29, je to víc než 10×).
- **M4.13 (živá krajina):** 565 živých mobů. Prázdná místa mezi lovišti doplnila hlavně
  mírumilovná zvěř, tabulka výše popisuje loviště z M6.2:

  | Region   | Přibylo (celkem)                                                                                                      | Živých celkem |
  | -------- | --------------------------------------------------------------------------------------------------------------------- | ------------- |
  | úžlabina | Potoční skokan 10, Zatoulané sele 12, Lipová srnka 18, Mezní liška 10, Lipový srnec 9, Polní ušák 13, Mechový brouk 6 | 107           |
  | paseky   | Lesní laň 15, Ryšavá liška 2                                                                                          | 47            |
  | návrší   | Vřesový norník 18                                                                                                     | 46            |
  | jezero   | Pobřežní laň (deer 9, nová) 12, Rákosní ropucha 15, Bahenní kanec 2                                                   | 61            |
  | blata    | Mlžný skokan (frog 9, nový) 19                                                                                        | 51            |
  | hvozd    | Šerá laň (deer 11, nová) 7, Šerovlk 2                                                                                 | 49            |
  | olšiny   | Olšový hlodavec (critter 12, nový) 6, Mlžná liška 4                                                                   | 38            |
  | skály    | Skalní tur 22                                                                                                         | 56            |
  | mohyly   | Mohylový norník (critter 14, nový) 13                                                                                 | 45            |
  | pustina  | Škvárový brouk (beetle 17, nový) 21, Žhavý pes 4                                                                      | 65            |

- **M6.1:** 569 živých mobů. Kvůli úkolům první kapitoly přibyl trnohřbetý kanec (celkem 4), lesní snovačka (5)
  a dva skalní chrousti (7). Vlci zůstali čtyři, víc jich dělalo z Kotliny past.
- **M6.3:** 623 živých mobů, 54 nových na pobřeží (kapitola 17.8).
- **M6.4:** 264 živých mobů ve Slaniskách a na Vraních útesech (kapitola 17.9) a 24 na Hraničních vrších nad luhy, strop zóny je 1 490.

- **R2.3:** čtyři **nosiči ohně** jen pro řetěz „Cizí oheň“, mimo počty zóny, bez kořisti a se čtyřmi desetinami XP svých dvojníků z táborů: Nosič ohně,
  Podpalačka a Ochránce ohně (16), Popelmistr na útěku (17). Jména mají vlastní, aby je zakázky do táborů nepletly. Najednou jich je nejvýš 12.
- **Dovednosti mobů** jen ze stávajících druhů efektů:
  - jed = `dot`
  - síť = `root`
  - svolání smečky = `pack_call`
  - útěk = `flee`
  - pancíř = `buff pdef`
- **Mob areas** rozmísťuje map-gen uvnitř regionů (asi 35 obdélníků), mimo cesty a osady.

### 9.3 Statový žebříček

Je to vodítko pro YAML, ne nový vzorec. Je kalibrovaný na dnešní moby úrovní 1–6:

- `hp ≈ 32 · L^1.25` (vzácný ×2,2, minibos ×6)
- `patk ≈ 5 + 3,2 · L`
- `pdef ≈ 3 + 2,4 · L`
- `xp ≈ 18 · L^1.45`
- `sp ≈ xp / 12`

Tempo se ověří přes `sim:run`: na úrovni 10 asi 50 zabití na úroveň, na úrovni 19 asi 90.

### 9.4 Kořist a výbava

- **Tři sady z lovu**, každá má od M6 kus do všech sedmi míst výbavy pro obě povolání (zbraň podle
  `attack_anim`, v levé ruce štít nebo runa, hlava, hruď, nohy, rukavice a boty; některé kusy nosí
  obě povolání). Šance skupin v drop tabulkách se tím nezměnily:
  - req 8 „pasecká“
  - req 12 „hřebenová“
  - req 16 „popelavá“
- **Řemeslné sady z obchodů (M6):** cechovní (req 6), jezerní (10), horská (14) a hlásecká (18, jen
  u Jitky). Leží vždy mezi sadami z lovu: obchod je jistý krok, nález zůstává radostí. Popelavá sada
  na úrovni 18 útočí stejně silně jako hlásecká, ale rychleji. Mág nosí v levé ruce vždy
  **runu** (jiné slovo pro ni nepoužívej).
- **Peníze (M6):** suroviny se vykupují za plnou cenu, výbava za pětinu, lektvary za čtvrtinu. Zbraň
  z obchodu stojí asi polovinu a celá sada dva až tři a půl výdělku jedné úrovně (ADR 0050, hlídá
  `economy.test.ts` v `tools/sim-runner`). Kramáři v malých osadách přirážejí 15 %.
- **Materiály:** jeden regionální materiál na region, vykoupí je každý obchodník.
- **Lektvary:** silnější léčivý odvar a tonikum, req 8. M6 přidal velkou dvojici (req 14, padá od
  tvorů úrovně 14) a na začátek levný chléb a čaj.
- **Drop tabulky:** každý nový tvor má vlastní a vzácní tvorové dávají vyšší šanci na výbavu.

**Mezera, která zůstává:** dovednosti tříd končí na úrovni 8, mezi úrovněmi 9 a 20 nepřijde nic
nového. Navazující návrh je po jedné dovednosti na třídu na úrovních 11, 14 a 17 (mimo M6.2).

---

## 10. Příběh světa

Navazuje na „O hře“: nad Rozpadlou věží se znovu rozsvítily staré runy.

- **Stavitelé kamenů:** dávno zapomenutí lidé, kteří kdysi propojili kraj runovou sítí. Cestovní
  kameny, Kamenný kruh, Velký oblouk i Černá Hláska jsou jejich dílo.
- **Probuzení kamenů:** když se runy probudily, začaly se probouzet i kameny. Kdo se kamene dotkne,
  znovu ho zažehne. Proto je objevování mechanikou i příběhem.
- **Původ Popelavého nájezdu:** Popelavý nájezd na Lipovec (M5.1) přichází z Popelavé pustiny.
  Černou Hlásku, kdysi strážní věž na kraji sítě, obsadily popelavé šelmy a v Popelném kotli
  doutná to, co je probudilo. Tady začne světový bos M8.1.
- **Rákosná:** rybáři z Rákosné o kamenech vědí nejvíc a ostrůvek se sochou jelena považují
  za posvátný.
- **Devět kamenů zůstává devět (M6.3):** „Devět kamenů vnitrozemské hlídky zná každá píseň. Pobřežní
  kameny patří mořské hlídce, kterou drží vzhůru maják Vraní oko. Píseň o devíti o nich mlčí, protože
  na moře vnitrozemí zapomnělo.“

### 10.1 Hlavní příběh a úkoly (M6.1)

Obsah je v `content/quests/*.yaml`, texty v `content/i18n/cs.quests.yaml`, pravidla v ADR 0051
a `docs/milestones/M6.1.md`. Tady je to, co musí platit i pro každý další text.

**Co se doopravdy stalo:**

- Stavitelé po sobě nechali **hlídku**: devět cestovních kamenů, které na sebe volají, když se něco děje. Runy se
  nerozsvítily, aby lákaly šelmy. Volají o pomoc a na věži stojí jediné slovo: „Slyš.“
- Světlo **Černé Hlásky** drželo ve spánku oheň v Popelném kotli. Poslední strážce na ni zůstal sám, zestárl a asi před
  třiceti lety odešel do Šerého hvozdu. Od té doby mlčí i zvon Utopené kaple. Hlídku nezradil.
- Bez světla se oheň začal budit. Šelmy před ním utíkají a jejich útěk jsou **nájezdy na Lipovec**. V Hlásce mezitím hoří
  cizí oheň popelavých předáků.
- Hráč volání zaslechne, projde kameny, najde strážcův deník a runový klíč, naladí ho v Kamenném kruhu, zažehne maják
  a uloží oheň ke spánku. Maják od té doby svítí **tyrkysově**, jako kameny.
- **Kdo tam přikládal (kapitola 7):** poslední strážce se jmenoval **Eliáš**. Žár mu nosili pomocníci z pustiny, kterým se říkalo přikládači. Hlídal ale sám (deník z kapitoly 4 platí). Odešel a s nikým se
  nerozloučil. Zůstali u jediného teplého místa kolem, u puklin Kotle, a zjistili, že oheň s věcí vezme i kus toho, co bolí. **„Co shoří, to nebolí.“** Říkají si
  **Popeláři**, pálí své žaly a poslední dobou i cizí, nevyžádaně: dopisy, hračky, jména na deskách. Nejsou krutí, myslí si, že pomáhají.
- **Strážce, který zůstal (R2.4):** pod světlem, které hráč zažehl, zbyl ve starém ohništi jeden uhlík. Třicet let mu lidé nosili, co je bolí, a on se naučil jediný tvar: toho, kdo
  všem chyběl, Eliáše, jak přikládá. Není to Eliáš ani padouch, je to to, co zůstane, když se nikdo nerozloučí. **Neporazí se, usmíří se:** poklekne, dostane Eliášův hrnek, řemen
  od zvonu a list vytržený z deníku a potichu zhasne. Každý má svého, nikdo jiný ho nevidí. Některé večery se uhlík rozpomene a přikládá zas (denní zakázka).
- **Vytržený list** (řekne ho karta na konci kapitoly): „Odcházím, protože už neunesu dříví. Nezlobte se. Světlo si vezme, kdo přijde.“ Kresba lišky na poslední stránce deníku
  (kapitola 4) platí dál, tenhle list v něm chyběl a ležel u truhly.
- **Výstroj posledního strážce** schovává třicet let Ignác. Velký kus dá za konec kapitoly, zbytek mění za tyrkysové uhlíky a pouští je do jezera. Nikdy ji nikdo neprodává.
- **Nikdo v žádném textu neumírá.** Poražený Popelář zahodí šátek a uteče do kouře. Šátky nosí, aby necítili, co hoří; kdo o něj přijde, tomu se všechno vrátí naráz.
- **Oheň jen spí.** To jsou otevřené dveře pro světového bosse (M8.1). Žádný text nesmí tvrdit, že je mrtvý.
- Příběh zná devět kamenů vnitrozemské hlídky: Lipovec, Smolná huť, Návrší, Rákosná, Blata, Hvozd, Sedlo, Mohyly
  a U Hlásky. Další kameny (pobřeží M6.3 a M6.4, Olšiny, Rákosná jih) patří jiné hlídce.

**Kapitoly:**

| #   | Kapitola              | Kraj           | Úrovně | O čem je                                                       |
| --- | --------------------- | -------------- | ------ | -------------------------------------------------------------- |
| 1   | Runy nad věží         | úžlabina       | 1–4    | proč se vlci stěhují k městu a co je napsané na věži           |
| 2   | Devět kamenů          | paseky, návrší | 5–7    | druhý kámen, Kamenný stůl a píseň, které chybí konec           |
| 3   | Hlas nad vodou        | jezero, blata  | 8–10   | rybáři vědí o hlídce, jelen ukáže směr, zvon odpoví            |
| 4   | Strážce, který odešel | hvozd, olšiny  | 11–12  | deník ve sluji a runový klíč v Liščím doupěti                  |
| 5   | Kruh a oblouk         | skály, mohyly  | 13–15  | klíč se naladí a oblouk ukáže, co se děje v Kotli              |
| 6   | Devátý hlas           | pustina        | 16–19  | maják svítí, oheň usíná, zpráva se vrací domů do Lipovce       |
| 7   | Kdo přikládal         | pustina        | 20     | stopy bot, muž u oblouku, co Popeláři pálí a kdo zůstal nahoře |
| 8   | Až se setmí           | celý svět      | 20     | dva stíny, otázka kamenů a dvě odpovědi (10.3)                 |
| 9   | Kam chodí moře        | mělčiny        | 20–23  | kdo posílá moře pryč a které slovo mu chybí (17.11)            |

Kapitola 7 má pět úkolů: Stopy v popelu, Muž u kamene, Co se tam pálí (R2.2), Tři věci po Eliášovi a Poslední uhlík (R2.4). Dává zlaťáky, lektvary a velký kus výstroje,
**žádné XP** (je pro poslední úroveň a úkoly už jsou na hranici svého podílu). Po ní zůstávají čtyři malé výměny uhlíků u Ignáce.

| Kdo       | Co říká po kapitole 7                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------ |
| Ignác     | Slyším, jak to nahoře zhaslo. Potichu.                                                                 |
| Blanka    | Dneska mi došlo, jak se jmenovala naše kočka. (Osmdesátý den, jmenovala se Vrána.)                     |
| Drahomíra | Ta deska se jmény zase visí. Četla jsem ji nahlas.                                                     |
| Hynek     | Prý nebyli zlí, jen smutní. To je skoro horší.                                                         |
| Alžběta   | Devátý kámen přestal kašlat.                                                                           |
| Toník     | Co shoří, to nebolí? Zkoušel jsem to. Bolí to dál, jen nevíš co. (Z brašny mu od té doby kouká koník.) |
| Běla      | V noci je tma. Normální, obyčejná tma. Paráda.                                                         |
| Oldřich   | Dneska nic nehoří. Nevím, co si počít.                                                                 |

Jejich tábory zůstávají: víra neskončí jedním večerem.

K 24 hlavním úkolům kapitol 1–6 patří 41 vedlejších a šest míst s denními zakázkami: Matěj (Lipovec), Jarmil (Smolná huť), Johana (Rákosná),
Rostislav (Sedlo), Drahomíra (U Hlásky) a od R2.3 Ignác (pod Hláskou, vždy tytéž dvě). Hlavní příběh nikdy nečeká na vzácného tvora, skupinu ani jiného hráče.

**Jak mluví zadavatelé** (jeden člověk = jeden hlas):

- Radim a Božena mluví o práci rukou a o tom, co se jim rozpadlo. Vesna je věcná a hřejivá.
- Jarmil vypráví u ohně, vtipkuje o smůle. Zdena nikam nespěchá, zpívá si a má bolavá kolena.
- Johana mluví krátce a rozhodně, k jelenovi s úctou. Tadeáš má průšvihy a směje se jim.
- Vít všechno poslouchá. Otylie je drsně laskavá a mluví s věcmi, které nikdo jiný nevidí.
- Bořek šetří slovy a lituje zvířat. Zdislav je roztržitý učenec, zapisuje úplně všechno.
- Bohouš mluví rychleji, než chodí, a dojme se jen jednou.
- Ignác říká dvě krátké věty a mezi nimi je díra. Blanka mluví o tom, co se jí vrátilo, i když to není hezké.
- Havel a Ctibor jsou vojáci od řemesla. Drahomíra velí, nechválí nahlas a záleží jí na lidech. Oldřich počítá vozy.

**Ruka, která poslouchá** (vedlejší, od úrovně 19 po kapitole 6, `ninth_voice.yaml`, `cs.ninth-voice.yaml`): palcát a hůl z posledního úkolu kapitoly 6 za kameny
mluví, levá ruka má poslouchat. Alžběta schovává po Stavitelích zvonek obrácený dnem vzhůru (**Runa devátého hlasu**) a půlku zvonu (**Štít devátého hlasu**). Ožijí ozvěnou míst,
kde hlas zazněl: Kamenný stůl, zvon Utopené kaple a nakonec maják. Každé povolání dostane svůj kus, nikdo ho neprodává a nic ho neztrácí.

**Dopis bez adresy** (vedlejší, od úrovně 6, `cs.people.yaml`) je jediný úkol od člověka, který chodí: Bohouš nosí třetí týden dopis, na kterém je jen nakreslená
„ovce“. Zdena pozná Johanin uzel na provázku a Johana přizná, že na obálce je Bohouš v běhu a dopis je jeho. Kdo úkol splnil, může se Bohouše zeptat na další poštu.

**Pravidla textů:**

- Nabídka má asi pět krátkých vět a jeden vtip nebo jeden obraz. Žádná čísla o mechanice, ta patří do nápovědy
  (`progress`): kam jít, světovou stranou a podle čeho místo poznat.
- Hráče oslovuj „ty“ a bez rodu, tedy žádný minulý čas o hráči. Mluvčí svůj rod má.
- Světové strany a místa ověř na mapě: tvor, předmět i cíl musí být tam, kde to text tvrdí.
- Pevná slova: Strážce, Runový mág, runa (nikdy „ohnisko“), ta sršeň, kámen „hřeje“ nebo „volá“. Od kapitoly 8 „lampa“ (jen ta stará na Hlásce) a „druhý stín“.
- Jména jen vlastní (ADR 0004).

**Jak přidat úkol:**

1. záznam do některého souboru `content/quests/*.yaml` nebo do nového (kraj nebo sezóna = další soubor bez kódu),
2. předmět ve světě do `objects` (model z `QUEST_OBJECT_MODELS`, 1–8 bodů na průchozí zemi),
3. texty `quest.<id>.{name, summary, offer, progress, complete}`, u `visit`, `use` a zabití víc než dvou druhů i
   `obj.<písmeno>`, u `talk` ideálně `say.<písmeno>`; vlastní soubor `content/i18n/cs.<kraj>.yaml` smí mít každý kraj,
4. odměna podle `docs/milestones/M6.1.md` §12, `pnpm content:check` a testy v `tools/sim-runner`.

`content:check` ohlídá odkazy, cykly, dosažitelnost bodů a oblastí, že výběr odměn nechá něco oběma povoláním, délky textů i to,
že dva hlavní úkoly po sobě nejsou stejné. Texty bez úkolu jen vypíše jako varování.

---

### 10.2 Cizí oheň: co dělají Popeláři, když se nikdo nedívá (R2.3)

Řetěz událostí `event.foreign_fire` (`content/events.yaml`, texty `content/i18n/cs.foreign-fire.yaml`, čísla [R2 §20.2](../milestones/R2.md)). Začne, když je v pustině někdo
od úrovně 15, a dá se zahrát sám.

| Stav            | Co slyší celá zóna                                                                   | Kdo o tom mluví                                                                     |
| --------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Kouř nad cestou | Nad cestou ze Sedla do Tábora u Hlásky stoupá kouř. Někdo tam nosí oheň.             | Běla: „Tohle nejsou jiskry od nás.“                                                 |
| Po stopě        | Popelmistr prchá podél útesu Hlásky k Ležení pod ní.                                 | Hanuš: „Běžel tudy. Zrovna jsem měl hlídku.“ a kudy za ním, aby cestu nezkazili psi |
| Hořící sklad    | Popeláři jdou na Tábor u Hlásky! Míří k západní bráně, za ní stojí vozy se zásobami. | Oldřich: „Moje vozy! Tedy, naše vozy.“, Drahomíra volá k bráně                      |
| Tichá noc       | V pustině je ticho. Dnes nikdo nepřikládá.                                           | Drahomíra: „Vyspat se. To je rozkaz.“, Blanka se ticha trochu bojí                  |
| Dusno           | Kolem Tábora u Hlásky se drží kouř při zemi. Popeláři jsou všude kolem cest.         | Blanka: „Dneska je jich víc. Mně by poznali. Zůstanu tady.“                         |

- **Kupecká cesta je ta u Lipovce.** Silnici k táboru proto texty říkají „cesta ze Sedla do Tábora u Hlásky“.
- Drahomíra v řetězu **neví, kdo ti lidé jsou**: zjistí to až v kapitole 7 (úroveň 20), řetěz je od úrovně 15. Slovo „Popeláři“ říká vypravěč, Blanka a Ignác.
- Prohra nic nebere: žádný obchod nezavře ani nezdraží. V „Dusnu“ stojí po dvojici vedle cest, nikdy na nich, a Blanka radí držet se na cestě.
- **Tyrkysový uhlík** dávají jen Ignácovy zakázky: „Cizí oheň“ dva, „Ještě jedno poleno“ (strážce na Hlásce, R2.4) tři. Ignác je po kapitole 7 mění za výstroj posledního strážce.
  Musí to říct každé místo, kam se hráč podívá: popis věci, shrnutí obou zakázek, nabídka, cíl i nápověda výměn a Ignácova odpověď. Kdo změní počty, změní i texty (hlídá `quests.test.ts`).
- Řádky řetězu nemají nahrávku. Kdo je v rozhovoru poprvé, slyší vždy nejdřív jméno toho člověka.

### 10.3 Dva stíny: kdo zůstane a kdo jde (R3)

Kapitola 8, jediný úkol „Dva stíny“ (`content/quests/chapter_8.yaml`, texty `content/i18n/cs.two-shadows.yaml`, stavba a čísla [R3](../milestones/R3.md)).

- **Od té doby, co svítí Hláska, má v noci všechno dva stíny.** Řekli to už Květa („Fíka má v noci dva stíny. Zatím se snášejí.“) a Přibík („hlídám vlastní stín“). Jeden stín dělá měsíc, druhý
  světlo Hlásky.
- **Druhý stín hráče se přestal otáčet s ním.** Není to nepřítel ani cizí bytost: je to ta polovina odpovědi, kterou hráč ještě neřekl. Proto se s ním nebojuje na život a na smrt. Když souboj skončí,
  řekne svou větu, lehne si a od té chvíle patří hráči.
- **Kameny se ptají: „Až se setmí, co uděláš?“** Zná dvě odpovědi a obě jsou dobré: „Zůstanu u světla.“ a „Vyjdu do tmy.“ Žádný text neříká, která je lepší, a žádný neříká „změna povolání“:
  Strážce je dál strážce, jen řekl, co udělá.

| Odpověď           | Kdo tak žil               | Co to stálo                                                                                                 |
| ----------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Zůstanu u světla. | **Eliáš**, řekne to Ignác | zůstal roky a nikoho si k sobě nepustil, až už to dříví sám neunesl. Kdo zůstane, ať si k ohni někoho pustí |
| Vyjdu do tmy.     | **Libuše**                | zamkla a klíč nechala v zámku. Záda jí nikdo nekryje a polévka je věčně studená. Šla by znovu               |

- **Kdo zůstane, za tím se dobře spí. Kdo jde, potká tmu dřív, než dojde k ostatním.** Obojí je pro druhé, z toho vycházejí i větve: Hradba a Lucerna kryjí lidi kolem, Břit a Blesk jdou napřed.
- **Stará lampa** stojí na vrcholu Hlásky vedle lavičky, ze které se strážci dívali na jezero. Jen u ní vrhá stín světlo, které hráč sám zažehl. Lampa se neptá, ptají se kameny; u lampy se odpovídá.
- **Odpověď není navždy.** Kdo si to rozmyslí, rozsvítí v lampě svíčku a odpoví znovu. Alžběta dá první, další prodává Oldřich.
- **Mluví stín, který chybí.** Kdo zkouší zůstat, potká stín, který odchází („A kdo půjde?“), a naopak („A kdo zůstane?“). Na konci si práci rozdělí: „Dobře. Tak já půjdu napřed.“ a „Dobře. Tak já počkám u světla.“

| Kdo       | Zůstanu u světla.                                                           | Vyjdu do tmy.                                      |
| --------- | --------------------------------------------------------------------------- | -------------------------------------------------- |
| Hynek     | Za tebou se stojí klidně. (A nikdo si nevšiml, že má volno.)                | Potkáme se uprostřed. Vezmi chleba.                |
| Vesna     | U tvého světla se dobře vaří. Konečně vidí, co do toho hází.                | Až tě v té tmě něco kousne, všimni si, co to bylo. |
| Drahomíra | Když jsi v táboře, spí i ti, co mají hlídku. To není pochvala, ale hlášení. | Příště si vezmi čaj. To je rozkaz.                 |
| Ignác     | Přisedni. Eliáš by neřekl ani slovo, ale posunul by se.                     | Já tu nechám svítit, ať víš, kudy zpátky.          |

Květa říká všem, kdo úkol dokončili: „Fíčin druhý stín pořád stojí u jeslí. Tvůj aspoň něco dělá.“ Nic z toho není namluvené.

## 11. Atmosféra a vykreslování (seznam wow podle dopadu)

Vše je jen na klientovi a každá položka má přepínač kvality. Nízká kvalita nesmí mít méně fps
než dnes.

1. **Skutečný reliéf**
   - Výškové pole 4 m se kreslí jako terén po dlaždicích 64 m s LOD a lemy, k tomu skály podle
     sklonu a sníh podle výšky.
   - Prstenec hor za okrajem světa.
   - Jedno `groundY(x,z)` určuje výšku entit, rekvizit, značek, popisků a cíle kamery.
   - Kliknutí se trefuje do terénu, kamera drží aspoň 1,5 m nad zemí.
2. **Průhledy**
   - Exponenciální výšková mlha se vzdušnou perspektivou (barva oblohy, záře ke slunci).
   - Konec mlhy: vysoká 700 m, střední 420 m, nízká 220 m.
   - **Landmarky** zůstávají čitelné až do 1,2 km díky vlastnímu LOD a stropu mlhy: Obří jedle,
     Černá Hláska s majákem, oba vodopády, socha na ostrůvku, Velký oblouk, záře Kotle a sloupy
     kamenů.
3. **Denní cyklus**
   - Délka 48 min (`content/visuals/atmosphere.yaml`, `day_length_s` 2880), počítá se z času
     světa, takže všichni vidí totéž.
   - Klíčové snímky: úsvit, den, zlatá hodinka, soumrak, měsíční noc. Noc má dolní mez expozice,
     aby nebyla tmavá.
   - Kopule oblohy se sluncem, měsícem, mraky z fbm a hvězdami.
4. **Stíny mraků** posouvané po terénu: levné a velký efekt.
5. **Voda**
   - Jezero: odlesk oblohy podle úhlu (fresnel), sluneční třpyt, barva podle hloubky, pěna
     u břehu.
   - Řeky: tok ve směru čáry řeky.
   - Vodopády: posouvaná síť, tříšť a mlha, duha u Bílé stužky.
6. **Nálada regionů**
   - Mlha, hemisférické světlo a expozice se mezi regiony plynule míchají (40 m):
     - blata zelenošedá
     - hvozd modrozelený
     - návrší fialově teplé
     - pustina rudohnědá
   - Částice:
     - světlušky (louky a blata v noci)
     - pyl
     - listí a paprsky v hvozdu
     - mlha v blatech
     - popel a jiskry v pustině
     - sněžení u masivů
7. **Počasí**
   - Deterministické z `hash(seed, 15min slot, region)`, s váhami podle regionu (jasno, oblačno,
     déšť, mlha, popelová bouře) a prolínáním 60 s.
   - Déšť nejvýš ve 20 % slotů, kapky kolem kamery a kroužky na vodě.
8. **Vítr** ve stromech a trávě (vertex shader na instancích).
9. **Postprocessing** (jen doplňky three r187, žádný nový balíček):

   | Kvalita | Efekty                                                                           |
   | ------- | -------------------------------------------------------------------------------- |
   | nízká   | žádné                                                                            |
   | střední | FXAA, barevná LUT generovaná v kódu, vinětace                                    |
   | vysoká  | SMAA, bloom v poloviční velikosti (kameny, pukliny, slunce, ohně), LUT, vinětace |

   GTAO a CSM jsou jen volitelné rozšíření.

10. **Noční světla:** okna a lucerny. Fond 8 skutečných světel se přesouvá k nejbližším zdrojům,
    takže shadery se nepřekompilují.
11. **Okamžiky objevu:** oddálení na vyhlídkách, probuzení kamene, banner oblasti s rozsahem
    úrovní.
12. **Atlas světa**
    - Mapa se při načtení jednou namaluje do plátna 1024²: akvarelová paleta podle povrchu,
      stínování reliéfu, šrafura lesa a vody, cesty a názvy regionů v Cinzelu.
    - Ukazuje cestovní kameny (objevené září), landmarky, stávající mlhu 8 m a špendlík.
    - Minimapa ořezává stejný atlas.
    - Klik na objevený kámen, když postava stojí u kamene, spustí cestu.

**Záběry pro posouzení wow** (`shots/`):

1. Lipovec za zlaté hodinky s vodopádem
2. Bílá stužka s duhou
3. západ slunce nad Lesklým jezerem s ostrůvkem
4. ranní mlha ve Šerém hvozdu s Obří jedlí
5. Utopená kaple v mlze
6. Kamenný kruh při západu
7. Černá Hláska v noci s majákem
8. Popelný kotel v noci
9. probuzení cestovního kamene
10. atlas světa

**Nastavení klienta se nemění:** atmosféra jde podle předvolby kvality, protože verze 6 patří M4.9.
Přepínač „vždy den“ je kandidát na krok `migrateV6World` až po sloučení. Pro vývoj existuje
`?time=<0–1>` jen pod Vite dev nebo `?debug=render`.

---

## 12. Data a formáty

- **CONTENT_FORMAT_VERSION 11:**
  - Zóna `size` 1024, `waystones`, `respawn_points`.
  - Oblast smí mít nepovinné `discover` a `vista`.
  - Nové `balance.world` (poloměry, sesílání, cooldown, cena, uspávání mobů).
  - Nepovinné `content/visuals/atmosphere.yaml` (cyklus, regiony, počasí) a
    `content/visuals/scatter.yaml` (předvolby rozptylu).
- **Povrchy** se přidávají na konec `GROUND_TYPES`:

  | Povrch      | Průchozí                 | Textura                              |
  | ----------- | ------------------------ | ------------------------------------ |
  | `sand`      | ano                      | tónovaná hlína                       |
  | `mud`       | ano                      | tmavá hlína                          |
  | `heath`     | ano                      | fialová tráva                        |
  | `boardwalk` | ano, nad vodou jako most | wood_trim                            |
  | `ash`       | ano                      | šedý kámen                           |
  | `ember`     | ano (od M4.17), svítí    | tmavý kámen + procedurální praskliny |
  | `snow`      | ne, štíty                | bílý kámen                           |

  Textury jsou jen tónované stávající akvarelové, žádné nové soubory.

- **Rekvizity** se přidávají na konec `PROP_MODELS`:
  - `waystone`, `tree_giant`, `tree_dead`, `tree_twisted`, `tree_birch`, `reeds`
  - `ruin_arch`, `ruin_wall`, `ruin_column`, `statue_stag`, `standing_stone`
  - `dock`, `fortress_tower`, `fortress_wall`, `palisade`, `campfire`, `tent`, `waterfall`

  Kolize jsou v map-gen a v `docs/maps.md`.

- **Rozptyl stromů:**
  - Pro nové regiony je jedna čistá deterministická funkce `packages/shared/src/scatter.ts`:
    celočíselný hash, seed na buňku 32 m.
  - map-gen podle ní označí kmeny v kolizní mřížce, klient podle ní kreslí stromy. Na strom se
    neukládají žádná data.
  - Houštiny (`F`) jsou neprůchozí buňky `forest` s hustou předvolbou.
  - Stará úžlabina si nechává své rekvizity v tmj.
  - Cíl: tmj do asi 1,5 MB, CI kontrola shody zůstává.
- **Výšky:**
  - map-gen zapisuje `content/maps/greenhollow.height.png`: 16bit šedotónový obrázek 257 × 257
    s krokem 4 m, hodnota = (výška + 100 m) · 100 (rozsah −100 až 555 m). Kóduje ho vlastní PNG
    enkodér map-gen a CI ho kontroluje stejně jako tmj.
  - content-build ho dá do `ContentBundle.maps[].height`, server výšky ignoruje.
  - Průchozí buňky mají sklon nejvýš 15 % na 4 m. Strmější buňky jsou automaticky `rock` (útes),
    takže 2D pohyb nikdy nevypadá špatně.
  - Okno staré úžlabiny zůstává na y ≈ 0 s kosmetickým zvlněním. Drama nesou neprůchozí masivy
    a prstenec.
- **Sim:**
  - Nové moduly `discovery` (objevy kamenů a míst, `discovery.found`, důvěryhodné
    `discovery.restore`) a `travel` (sesílání, cooldown, teleport, volba bodu oživení), komunikace
    jen přes EventBus a veřejné API.
  - Teleport jde přes nové aditivní veřejné API `movement.teleport()`. Modul `gm` se nemění, kvůli
    sloučení s adminem M4.10.
- **Protokol:**
  - Nový soubor `packages/protocol/src/travel.ts`, zprávy na konci seznamů. Je to aditivní změna,
    **PROTOCOL_VERSION se nemění** (v10 patří M4.10).
  - C→S `waystone_travel {to, seq?}` (1/s).
  - S→C:
    - `discoveries {waystones, landmarks}` (po `self`)
    - `discovery_found {kind, id, xp}`
    - `travel_state {to | null, castMs?, reason?}`
    - `travel_rejected {reason, i18nKey}`
  - Důvody odmítnutí: `invalid`, `unknown`, `not_discovered`, `not_at_waystone`, `same`,
    `in_combat`, `dead`, `sitting`, `cooldown`, `busy`.
- **DB:**
  - Migrace `0012_m6_2_discovery`: tabulka `character_discovery (character_id FK cascade, kind
waystone|landmark, ref_id, discovered_at, PK(character_id, kind, ref_id))`. Hlavní agent ji při
    sloučení přečísluje.
  - Zápis `INSERT … ON CONFLICT DO NOTHING`, repozitáře pro pg i paměť jako u lišty.
  - Načtení v `onAuth`. Při selhání zná postava jen Lipovec, nikdy to není chyba vstupu.
- **i18n:** nové bloky těsně před `ui.credits`:
  - `area.greenhollow.*` (nové oblasti), `waystone.*`, `sign.*`
  - nové `mob.*` a `item.*`
  - `ui.travel|discovery|atlas`, `error.travel_*`

  Texty jsou genderově neutrální, hlídá to content:check.

---

## 13. Výkonová strategie

**Server** (cíl: 325 mobů, od M4.13 565 (strop 600), a 300 hráčů, tick p99 pod 30 ms):

- **Okénkové A\*** (povinné):
  - Pomocná paměť hledání na celou mřížku by měla 20 B na buňku, tedy asi 84 MB při 2048².
  - Cesta do 200 m nikdy neopustí čtverec 200 m kolem startu, takže okno 801 × 801 buněk (asi
    13 MB) s lokálním indexem dává stejné výsledky.
  - Rozpočty hledání (ADR 0008) se nemění.
- **Uspávání mobů** (povinné, deterministické, bez tahu z Rng):
  - Jednou za průchod AI se sestaví množina obsazených buněk AOI 32 m.
  - Nečinný mob bez hráče do 2 buněk (asi 64 m) přeskočí rozhodnutí a naplánuje se o 2 s později.
  - Moby v boji, při návratu, útěku a pochodu invaze myslí vždy. Časovače respawnu běží dál.
  - Metrika počtu spících mobů, invariant `sim:run` „spící mob nemá cíl ani cestu“.
- **Beze změny:** AOI zůstává 3 × 3 buňky po 32 m (protokol ani loadtest se nemění). Navigační
  a kolizní mřížka mají po 4 MB a jsou v pořádku vůči `mem_limit` 1 GB.
- **Měření:**
  - `sim:run -- --scenario world`: asi 300 botů po všech regionech, invarianty objevů a cest.
  - Loadtest s boty rozptýlenými po mapě.
  - Doba běhu map-gen a velikost tmj v CI.

**Klient:**

- **Rozpočty:**

  | Kvalita | Kreslicí volání | Trojúhelníky |
  | ------- | --------------- | ------------ |
  | vysoká  | ≤ 450           | ≤ 1,5 M      |
  | střední | ≤ 250           | ≤ 0,8 M      |
  | nízká   | ≤ 150           | ≤ 0,4 M      |

  Počítadlo je v `?debug=render`.

- **Terén:** dlaždice 64 m, geometrie se staví líně a uvolňuje daleko od kamery (stavba
  do 350/220/140 m podle kvality).
- **Rekvizity:** `InstancedMesh` na (model, sektor 128 m), kreslí se jen sektory ve výhledu
  a dohledu. Dál následují `_far` varianty, pak „skořápky“ korun lesa po dlaždicích 128 m.
- **Data scény** (povrchy, rekvizity, výšky) jsou v dynamicky importovaném binárním virtuálním
  modulu, takže lobby za ně neplatí.
- **Assety:** první vstup zůstává do 5 MB (rezerva je asi 0,8 MB, takže nic nového do `world`).
  Nové assety jdou do líné skupiny `region`, která se načítá při přiblížení na 400 m. Než se
  načtou, kreslí se procedurální náhrada. Odhad je +6 až 9 MB, celkem hluboko pod 40 MB.
- **AOI:** okno 96 m oproti dlouhým výhledům. Entity se vynořují s náběhem 0,4 s a přízemní mlha
  skrývá okraj. Větší AOI je odložené.

---

## 14. Odchylka od roadmapy

- Roadmapa pro M6.2 uvádí krok 1 „zvětšit úžlabinu v rámci kvantizace 0–1024 m“ a krok 2 „více
  zón s přechodem“. **M6.2 dodává krok 1 v plném rozsahu jako jednu souvislou otevřenou zónu**
  (přání uživatele: opravdu otevřený svět).
- Více zón s přechody (transfer ticket, `filterBy(['zoneId'])`, mlha na serveru, svitek návratu) se
  přesouvá do navrhovaného **M6.3**.
- Akceptační kritérium M6.2 proto zní: postava dojde z Lipovce do Rákosné, objeví kámen,
  přenese se zpět a po novém přihlášení objev zůstává. Nesmí přitom dojít k duplikaci ani ztrátě
  stavu (E2E `world`).
- M6.2 šlo podle pokynu uživatele před M6 a M6.1. Lidé přišli s M6 (kapitola 5.1), úkoly s M6.1 (kapitola 10.1).

---

## 15. Rizika a pořadí škrtů

**Rizika:**

1. **Sloučení s M4.9 a M4.10:**
   - Háky `groundY` v hráčích, mobech a kořisti mají být jednořádkové. Paprsky kořisti z M4.10
     je při sloučení potřebují.
   - Žádné nastavení v6, protokol jen aditivně, migraci přečísluje hlavní agent.
   - HUD, lišty, knihy, lobby, vykreslení kořisti ani admin UI se neupravují.
2. **Výšky na 2D serveru:** strop sklonu, automatické útesy a trefování do terénu. Testy, které
   předpokládají kliknutí na y = 0, je potřeba upravit.
3. **map-gen při 16× ploše:** determinismus, čas běhu a velikost tmj. Pomáhá sdílený rozptyl
   a houštiny bez rekvizit.
4. **Paměť a tick serveru:** okénkové A\* a uspávání jsou povinné, měřit před i po.
5. **Slabé GPU:** přísné přepínače kvality, nízká kvalita je dnešní renderer plus levná mlha
   a cyklus.
6. **Otevření okraje v průsmycích:** testy čekající `out_of_bounds` u 256 m. Ověřit grepem
   a E2E `nav`/`steer`.
7. **Kvalita a vyvážení obsahu za jeden den:** opřít se o tónování a měřítko několika modelů,
   tempo XP ověřit `sim:run`.
8. **Čitelnost noci a otravné počasí:** dolní mez expozice, déšť nejvýš ve 20 % slotů.
9. **Řeky a jezero zvýší počty `detour`/`unreachable`:** mosty na každé cestě a kontroly
   dosažitelnosti.
10. **Licence:** jen archivy stažené s CC0 důkazem v `assets/vendor/_evidence`. Quaternius od té
    doby změnil licenci na webu.

**Pořadí škrtů, když čas nestačí:**

1. sada výbavy req 16 a vzácní tvorové vzdálených regionů
2. částice počasí (denní cyklus zůstává)
3. skořápky korun a LOD landmarků nad 700 m
4. oddálení na vyhlídkách
5. nové modely `deer`, `fox`, `bull`, které zůstanou jako varianty

**Nikdy neškrtat:**

- okénkové A\* a uspávání mobů
- mapu 1024 m s regiony, cestami, řekami a průsmyky
- terén z výškového pole s trefováním kliknutí
- cestovní kameny s objevy
- atlas světa
- denní cyklus a novou mlhu

---

## 16. Odloženo (mimo M6.2)

- více zón a přechody (M10/M11; M6.3 místo toho zvětšila zónu na jih, ADR 0052)
- svitek návratu
- mlha mapy na serveru
- světový bos v Popelném kotli (M8.1)
- dovednosti tříd nad úroveň 8
- přepínač „vždy den“ (nastavení v6 po sloučení)
- kaskádové stíny (CSM) a GTAO
- větší AOI
- noví procedurální tvorové (golem, bludička)

---

## 17. Pobřeží (M6.3 a M6.4)

Svět roste na jih na **1024 × 1536 m**, pořád v jedné zóně (ADR 0052). M6.3 otevřelo Kotvín s luhy, M6.4 zbytek pobřeží
po celé šířce a místo jižního lemu Hraniční vrchy (ADR 0080). Souřadnice a pravidla stavby mapy: `docs/maps.md`, kapitola
„Pobřeží M6.3“; inženýrské specifikace `docs/milestones/M6.3.md` a `M6.4.md`. Lidé, obchody, úkoly a zvěř jsou
v kapitolách 17.6–17.9, texty v `content/i18n/cs.coast.yaml` (luhy a město), `cs.west.yaml` (Slaniska) a `cs.east.yaml`
(Vraní útesy).

### 17.1 Kraje

| id            | Název          | x × z (m)            | Úrovně | Krajina                                                               |
| ------------- | -------------- | -------------------- | ------ | --------------------------------------------------------------------- |
| `salt_flats`  | Slaniska       | 0–326 × 1024–1536    | 14–16  | mokřiny s odlivem, solné pánve, rákos, vrak na pláži                  |
| `harbor_vale` | Kotvínské luhy | 326–750 × 1024–1536  | 12–14  | obilná pole, sady, remízky, větrný mlýn, řeka Stříbrnice, mořský břeh |
| `crow_cliffs` | Vraní útesy    | 750–1024 × 1024–1536 | 17–20  | větrná plošina nad mořem, borovice, čedič, vztyčené kameny            |

Obdélníky platí pro názvy oblastí, biomy se na hranicích prolínají. Do Slanisk i na útesy se dá přejít i loukou, bez brány
a bez varování: úroveň říkají jen ukazatele, název oblasti a barvy jmen. Proto u cest nikdy nežije nic, co útočí samo.

**Slaniska.** Moře tu každý rok ustoupí o kus dál, od chvíle, kdy se probudily kameny. Solaři ze Solniček mu nechávají pánve
napuštěné a čekají, až voda vyschne. Barvy: písek, bílá krusta soli, šedé bahno, rákos.

- **Slaná brána** (133,1024): cesta od tábora v olšinách, odtud je první pohled na slaniska.
- **Solné pánve** (52–143 × 1257–1324): 24 mělkých pánví, chodí se po hrázích mezi nimi.
- ? **Vrak Bludice** (221,1447): loď, která před třiceti lety zmizela v mlze. Odliv ji vrátil. Objev 1 800 XP.

**Vraní útesy.** Náhorní plošina, kterou bez přestání žene vítr. Blýská se tu z čistého nebe, a kam blesk uhodí, tam stojí
Bouřný tur.

- **Popelný průsmyk** (831,1024): od tábora U Hlásky dolů z popela do větru.
- **Kámen na útesech** (912,1242): u něj prodává poutnice Libuše.
- ? **Vraní kruh** (947,1399): sedm čedičových sloupů kolem ničeho. Havrani na nich sedí, doprostřed nikdy nevletí. Objev
  2 600 XP. K čemu kruh sloužil, nikdo neví a bible to schválně neříká.
- **Mys Bouřného tura** (968,1472): spálená tráva a stromy rozštípnuté bleskem, volný kruh o poloměru 18 m.

### 17.2 Příchod

Hlavní cesta vede od Mohyl **Kupeckou soutěskou** (x 486–514 v místě starého okraje). Klesá
rovnoměrně k moři a za ústím soutěsky se poprvé otevře výhled na pole, hradby, věž radnice a maják
(`vista_harbor`). Kdo nechce jít pěšky, použije cestovní kámen: `kotvin` zná každý od začátku.

Objevy v luzích nedávají XP (město je otevřené od 1. úrovně), jen název místa nebo výhled:
`merchant_gap`, `vista_harbor`, `silver_falls`, `windmill`, `raven_beacon`. XP dávají jen dvě skrytá místa krajů vedle nich,
stejně velké jako podobná místa ve vnitrozemí.

### 17.3 Kotvín

Opevněné přístavní město pro 85 domů kolem **Kotevního náměstí**, které vyrostlo okolo obří kotvy, již
nikdo nikdy nezvedl. Žije ze soli, ryb a lodí, které nepřivážejí zprávy z ničeho za mlhou.

- **Brány:** Horní (sever, soutěska), Solná (západ), Říční (východ, most do Zářečí). K moři je město
  otevřené: Nábřeží se třemi moly, jeřáb, sítě, čluny a plachetnice na kotvách.
- **Náměstí:** radnice s věží, hostinec U Zlaté kotvy, kovárna, zbrojnice, alchymistka, deset stánků,
  cestovní kámen a bod oživení. Od kamene je ke každému obchodu kolem něj nejvýš 45 m chůze. Od M6.5 tu stojí jen starosta, kovář
  a hostinský, ostatní obchodníci jsou v ulicích, které na náměstí vedou.
- **Svatyně Světlé kotvy** se zahradou lamp rozsvěcí světlo za každého, kdo se nevrátil z moře.
- **Zahrady u Valů:** park pod severovýchodní hradbou. Dvorky mezi domy mají stromy, záhony a kůlny.
- **Zářečí:** osm přízemních domů se zahradami a sadem za kamenným mostem přes Stříbrnici.
- **Za hradbami:** statek u solné cesty, větrný mlýn na kopci, stromořadí a pole podél cest.

### 17.4 Vraní oko

Strážní věž stavitelů kamenů jako Černá Hláska. Hláska padla, Vraní oko zůstalo rozsvícené a poslední
dobou se jeho světlo samo obrací k severu. Stojí na skále nad mořem jihovýchodně od města, vede k němu
cesta ze Zářečí. Lidé z pobřeží říkají **maják** jen Vranímu oku a Hlásce vždycky Hláska. Příběh M6.1 mluví
o majáku i na Hlásce, tam je to světlo na jejím vrcholu. Obojí najednou v jednom textu být nesmí.

### 17.5 Oživení na jihu

Rozhoduje nejbližší bod oživení se známým kamenem. Kámen `kotvin` zná každý, takže kdo padne v jižní
části starého světa (zhruba od z 750) a nezná Rákosnou, Sedlo ani Hlásku, probudí se nově v Kotvíně,
ne v Lipovci. Je to záměr a patří do poznámek k vydání.

Od M6.4 se ve Slaniskách a na Vraních útesech probudí v Solničkách nebo v Podmajáčí ten, kdo jejich kámen zná, ostatní dál
v Kotvíně. Kameny Vraní útesy a Rákosná jih bod oživení nemají.

### 17.6 Lidé a jejich hlasy

Dvacet tři lidí, každý s vlastní otázkou a jedním hlasem. Doma se dívají na jihovýchod, tedy do
výchozí kamery. Kdo přidá řádek textu, ať ho nejdřív přečte nahlas tímhle hlasem:

| Kdo                       | Kde                       | Co dělá                              | Jak mluví                                                                  |
| ------------------------- | ------------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| Starosta Ctirad           | před radnicí              | vede město, úkol                     | důstojně, a pak se sám shodí; kotvu zkoušel zvednout dvakrát, proto ta hůl |
| Kovář Kryštof             | kovárna, západ náměstí    | zbraně                               | krátké věty, suché vtipy o řemesle                                         |
| Platnéřka Markéta         | ulice k přístavu          | zbroj a štíty                        | přesně a přísně, nepřítel číslo jedna je rez                               |
| Alchymistka Stela         | za rohem svého domu       | lektvary                             | věcně s kapkou jedu, kapitánům nevěří                                      |
| Hostinský Matouš          | U Zlaté kotvy             | jídlo, pití a drby                   | hlučně, vesele, a všechno rovnou prozradí                                  |
| Obchodnice Nela           | ulice k Horní bráně       | boty, rukavice, nohavice             | rychle a prakticky, vidí lidi podle bot                                    |
| Kapitánka Vendula         | strážnice u Horní brány   | velí stráži, úkol                    | hlášení, stručně, bez velkých slov; o svých lidech s láskou                |
| Kněžka Judita             | svatyně Světlé kotvy      | lucerny za ztracené, úkol            | tiše a klidně, nikdy nestraší                                              |
| Správce přístavu Vavřinec | přístavní správa, nábřeží | tabule denních zakázek               | úředně; loď, racek, všechno je řádek v knize                               |
| Rybář Alois               | stánky na nábřeží         | uzené ryby                           | vychloubačně, sám se směje první                                           |
| Lodník Ondra              | konec prostředního mola   | spravuje plachtu, úkol               | mladě a zasněně, má loď, která nepluje                                     |
| Sedlák Vojta              | Zářečí                    | zelí a jablka, úkol                  | rozvážně, zelí je nejlepší soused                                          |
| Majáčník Prokop           | pod majákem Vraní oko     | světlo, které se dívá na sever, úkol | pomalu, s dědem v každé druhé větě                                         |
| Solařka Blažena           | Solničky                  | vůz se zbožím                        | suše a s nadhledem, sůl se nezkazí, nálada ano; sestra Salomena z olšin    |
| Stařešina Ambrož          | Solničky                  | úkol                                 | čeká a má na to čas; moudrost odmítá, jen je nejstarší                     |
| Rybářka Zora              | Podmajáčí                 | bedna se zbožím, úkol                | stručně a otužile, vítr nebere na vědomí                                   |
| Poutnice Libuše           | u kamene na útesech       | ranec se zbožím                      | zvídavě a klidně, zlehčuje sama sebe                                       |
| Strážný Šimon             | před Horní branou         | stráž, ukáže, kde co je              | mluví rád a hodně, vítá každého stejnou větou                              |
| Strážná Dobromila         | před Horní branou         | stráž, pošle za zakázkami            | rychle a suše, Šimona opravuje                                             |
| Strážný Kvido             | před Solnou branou        | stráž                                | klidně, nejradši hlídal sesuv, protože nespěchal                           |
| Strážná Milada            | u mostu před Říční branou | stráž                                | vesele a skromně, „víc toho hlídat neumím“                                 |
| Nosič Vilém               | Kotvín – Solničky, chodí  | nosí sůl                             | naříká s potěšením, rovina je nejhorší, protože není na co nadávat         |
| Sběračka Tonka            | Zářečí – Podmajáčí, chodí | sbírá, co moře vyhodí                | mladě a nadšeně, nálezům dává jména (kbelík je Hubert)                     |

Vojta, Prokop, Ambrož a Zora zdraví po svém úkolu jinak (uzel `after`). Alžběta v Lipovci má čtvrtou otázku: který kámen je
slyšet nejdál. Do 28. 12. 2026 znal kámen v Kotvíně každý od začátku, teď ho postava najde, nebo ji ho naučí Matějův dopis.

**Obchody:** Kryštof, Markéta a Nela mají dohromady celé cechovní, jezerní a horské sady o desetinu dráž než
Rákosná a Sedlo. Hláseckou sadu dál prodává jen Jitka a Kryštof to sám řekne. Stela má všech šest lektvarů a Matouš
chleba a čaj za běžnou cenu, Alois **uzenou rybu** (120 životů, od 10. úrovně, na zlaťák léčí hůř než silný
odvar).

**Kdo si všiml, že se moře vrací (P1, jen do konce kapitoly 9, potom 17.11):** Alois má na obzoru osmdesát hrbů a přísahá, že je to mořský had, „jen se nějak nehýbe“. Ambrož ví, že voda chodí až k Bludici, jenže k jeho prahu se zatím nedostala, takže jeho
pozdrav platí dál. Lidé z mělčin jsou v 17.10.

### 17.7 Úkoly a zakázky

| Úkol                | Úroveň | Od koho                  | Co                                                                          |
| ------------------- | ------ | ------------------------ | --------------------------------------------------------------------------- |
| Dopis do Kotvína    | 4      | Matěj (Lipovec) → Ctirad | cestovat kamenem do Kotvína; tak se hráč o městě dozví                      |
| Světla pro ztracené | 6      | Judita                   | zažehnout 4 ze 6 luceren na nábřeží a na západním molu                      |
| Kůže na plachty     | 12     | Ondra                    | 8 luhových kůží                                                             |
| Vosy v sadu         | 13     | Vojta                    | 8 sadových vos                                                              |
| Stráž u hradeb      | 14     | Vendula                  | 8 luhových kanců                                                            |
| Dvě světla          | 19     | Prokop                   | dojít k Černé Hlásce a podívat se do čočky majáku; až po úkolu Černá Hláska |

„Dvě světla“ se otevřou, teprve když Hláska zase svítí (`quest.black_watch`). Předtím v ní hoří cizí oheň předáků
a ten nikoho nezdraví.

M6.4 přidalo čtyři úkoly a čtyři zakázky (`content/quests/coast_west.yaml`, `coast_east.yaml`):

| Úkol                 | Úroveň | Od koho  | Co                                                                                  |
| -------------------- | ------ | -------- | ----------------------------------------------------------------------------------- |
| Kotva se pohnula     | 14     | Ctirad   | probudit kámen v Solničkách a prohlédnout 3 ze 4 značek mezi pánvemi; ukazuje cestu |
| Co odnesla Bludice   | 15     | Vavřinec | najít vrak a přečíst lodní deník                                                    |
| Sůl nad zlato        | 16     | Ambrož   | 10 solných krystalů                                                                 |
| Bouře na útesech (3) | 19     | Zora     | Bouřný tur, pro skupinu; výběr z popelavé výbavy                                    |

Co z toho plyne pro příběh: kotva na náměstí se otočila k Slaniskům, moře neutíká, ale jde za něčím, a Bludice vezla „světlo na
sever a kámen zpátky“. Světlo byla nejspíš čočka pro Hlásku. Co je ten kámen a co volá moře, řekne kapitola 9 (17.11).

Tabule `kotvin` u Vavřince nabízí denně tři z devíti zakázek: Norníci v obilí, Kůže pro loděnici, Ticho v sadech, Býci bez
pána, Kanci u hradeb, Sršně z přílivu, Rejdiště v soli, Smečka ve větru, Čedič na molo.

### 17.8 Zvěř luhů

54 kusů, kromě kanců v západních polích a vzácného býka všechno mírumilovné, takže i nováček dojde ke každému
z třinácti lidí bez boje.

| Tvor          | Model, úroveň         | Kde                                  | Kusů |
| ------------- | --------------------- | ------------------------------------ | ---- |
| Luhová laň    | deer 12               | louky pod Hraničním hřbetem, u města | 15   |
| Obilný norník | critter 12            | všude po polích                      | 13   |
| Sadová vosa   | wasp 13               | sady po obou březích Stříbrnice      | 10   |
| Potulný býk   | bull 13               | tamtéž                               | 9    |
| Luhový kanec  | boar 14, útočí sám    | pole jihozápadně od Solné brány      | 7    |
| Zlatorohý býk | bull 15, vzácný (6 %) | místo býka ve východním sadu         | –    |

Surovina kraje je **luhová kůže** (26 zlaťáků) ze všech kromě vos, ty mají žihadlo jako sršně z návrší. Výbava padá
z hřebenové sady jako všude na úrovních 12–15.

### 17.9 Zvěř Slanisk a Vraních útesů (M6.4)

264 kusů v jedenácti lovištích a třiceti skupinách po šesti. Každý kraj má dva mírumilovné tvory: těch je nejvíc a žijí u cest.
Co útočí samo, žije aspoň 19 m od cesty, 28 m od osad a 25 m od lidí. Hustotu a rozestupy hlídá `coast-regions.test.ts`,
souboje `coast-fights.test.ts` v `tools/sim-runner`.

| Tvor              | Model, úroveň                  | Kde a jak                                                                                           |
| ----------------- | ------------------------------ | --------------------------------------------------------------------------------------------------- |
| Solný krab        | beetle 14                      | všude, i u cest                                                                                     |
| Solný skokan      | frog 15                        | u tůní a cest                                                                                       |
| Slanisková zmije  | snake 15, útočí sama           | teplý písek a duny, jed                                                                             |
| Přílivová sršeň   | wasp 15, útočí sama            | bahno na západě, svolá roj do 8 m                                                                   |
| Solnický kanec    | boar 16, útočí sám             | hráze a pastviny                                                                                    |
| Solná bachyně     | boar 17, vzácná (6 %)          | místo kance v lovišti `salt_flats_4`                                                                |
| Útesový kozorožec | stag 17                        | svahy a okolí cest                                                                                  |
| Útesový hraboš    | critter 18                     | nory u cest a na loukách                                                                            |
| Větrný vlk        | wolf 18, útočí sám             | smečka, volá do 12 m                                                                                |
| Vraková snovačka  | spider 19, útočí sama          | mezi kameny, síť                                                                                    |
| Čedičový krunýř   | beetle 19, útočí sám           | pod kopci, pomalý a tvrdý                                                                           |
| Bouřný jelen      | stag 20, útočí sám             | jih plošiny, nejsilnější běžný tvor                                                                 |
| Paní vraků        | spider 20, vzácná (5 %)        | místo snovačky v lovišti `crow_cliffs_5`                                                            |
| Bouřný tur        | bull 20, bos, zpátky za 10 min | mys: sám ho nikdo neporazí, trojice úrovně 19 ano. Tlustá kůže (ocel klouže), na runy je citlivější |

Suroviny: **solný krystal** (31 zlaťáků) ze Slanisk a **čedičový úlomek** (40) z útesů. Výbava padá do úrovně 16 hřebenová, od
17 popelavá, žádná nová sada nepřibyla. Obchody: Blažena, Zora a Libuše mají silné lektvary a horské boty s rukavicemi
o 15 % dráž, Libuše i velké lektvary.

### 17.10 Odlivové mělčiny (P1 až P5)

Na jih od Slanisk leží dno moře. Z písku u vraku Bludice vylézá **řetěz s články velkými jako vůz** a vede půl kilometru ven, k tůni Nádech a ke kameni za ní. Moře se sem **zase vrací**: každých pětadvacet minut
přijde (ve hře dvakrát za den), z písku udělá ostrovy, postojí a odejde. Než přijde, běží po řetězu světlo od kamene k zemi a v Brodci se rozhoupe zvon. Pravda pro všechny je jedna věta: „Mělčina zdržuje, stružka nese.“ Nikdo se neutopí a nikdo o nic
nepřijde. **Kdo nehrál kapitolu 9, nesmí nikde slyšet, proč moře odchází**, kdo za tím je a co je to za kámen (hlídá `tools/content-build/src/sea-story.test.ts`).

| Místo           | Co to je                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------- |
| První článek    | vedle Bludice, u rozcestníku „Brodec, podél řetězu“                                       |
| **Brodec**      | kopeček se šesti domy, zvonem, molem, kamenem a policí; člunem tři vteřiny od Kotvína     |
| Dvorek          | rovná suchá duna jižně od Brodce, s přílivem na ni chodí Pan domácí; stojí u ní dvě lampy |
| Nádech          | kulatá tůň, kde moře čeká, a za ní kámen Zpátky                                           |
| Konec světa     | poslední duna s druhým kamenem a lavicí, z ní je vidět domů                               |
| Lodní louka     | dva trupy a čluny na písku, bydlí v nich krysy a myslí si, že jsou posádka                |
| Dlouhá kosa     | nejvyšší duna na západě, sedí na ní Bdělí                                                 |
| Východní lavice | výhled na útesy a na moře, na kterém nic není; vede k ní hřbet s posledními čtyřmi světly |

| Kdo                   | Kde                                    | Co dělá                       | Jak mluví                                                               |
| --------------------- | -------------------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| Čeněk, hlídač přílivu | Brodec, pod zvonem                     | počítá vodu, truhly, tabule   | v minutách, nikdy v metrech; na vodu je spoleh, na něj ne               |
| Háta, převoznice      | Brodec, u paty mola                    | člun, bedna, tabule s perlami | cestu měří písničkami, perlami platí za sloky                           |
| Kašpar, počítá vlny   | u kamene za Nádechem, pak vedle Aloise | do kapitoly 9 nic, jen počítá | dvě věty; doma tři. O tom, co zmeškal, mluví tak, jako by to bylo včera |

Portréty mají od 28. 12. 2026, namluvené pozdravy od 29. 12. 2026 (majitel je týž den schválil).

**Kde je Háta a kde zvonek:** na západním molu Kotvína nikdo nestojí, visí tam jen zvonek; kdo zazvoní, pro toho člun přijede. Háta stojí v Brodci. Texty se toho drží.

**Hubertova sbírka.** Tonka jednou nechala na polici v Brodci kbelík Huberta, ať vidí moře. Od té doby tu voda každý den něco zapomene, pro každého jednu věc. Šestnáct jich je a drží se vtipů, které už svět
zná: druhá půlka Tončiny židle, ta druhá bota, dřevěná noha Ondrova dědečka, Hubertovo víko. Nová věc má jméno do 40 znaků a jednu až tři věty do 180, nikdy nic neslibuje a nikdy nevysvětluje moře.
Celou židli chce Tonka odnést na Konec světa: „Chybí tam něco pro toho, kdo zatím čeká.“ Rozhovor neví, co už na polici leží, její řádek proto musí platit před nálezem i po něm.

**Kdo tu žije (úrovně 21–23).** Vtip kraje je bydlení: krabi bydlí v tom, co moře ztratilo.

| Kdo                   | Co o něm texty říkají                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nájemníčci, nájemníci | malý bydlí v kbelíku, větší v plážové kabině; když vyrostou, shánějí větší. „Úplně jako v Kotvíně, jen se u toho míň křičí.“                                        |
| **Pan domácí**        | největší z nich, na zádech kajuta z Bludice i s lampou, chce nájem. Vyhnaný si do rána najde jiný dům: „Dobře, dobře. Nájem se ruší.“                               |
| Hubertův bratranec    | nájemníček v červeném kbelíku s bílým H                                                                                                                             |
| ropuchy, hadi, býci   | sbor, který přehluší zvon; had, který není provaz; býk, který si drbe hřbet o měřicí tyče                                                                           |
| **Bdělí**             | nejtvrdší jádro Popelářů, žádná nová sekta. Nepálí nic, jen odmítají usnout: kdo neusne, tomu včerejšek neuteče. Jsou unavení, ne zlí. „Tak já si na chvíli lehnu.“ |

### 17.11 Kam chodí moře (kapitola 9)

Sedm úkolů (`content/quests/chapter_9.yaml`), vedlejší úkoly, tabule a světla (`shoals.yaml`), texty `content/i18n/cs.sea-story.yaml`, co lidé říkají při tom a potom `cs.tide.yaml`. Stavba a čísla: [T2](../milestones/T2.md).

**Noc Bludice** (co se doopravdy stalo, musí to platit i pro každý další text):

- V deníku stojí „Vezeme světlo na sever a kámen zpátky.“ Vavřinec to přečetl špatně, v čistopisu je velké písmeno: **Zpátky je jméno kamene.**
- Před třiceti lety už **Eliáš** neunesl dříví. Neřekl to nikomu, ale napsal to mořské hlídce: „Pošlete světlo, do kterého se nemusí přikládat.“ O pomoc tedy řekl, jen ne těm vedle sebe.
- Bludice vezla čočku a s ní kámen, který pošle domů, co se rozlije: moře i oheň. V mlze se plavčíkovi **Kašparovi**, dvanáct let, zastesklo a řekl vedle kamene nahlas: „Zpátky.“ Kámen poslechl a poslal domů moře. Loď si sedla na písek a kámen propadl
  jejím dnem, pár kroků od konce řetězu.
- Posádka sedla do dvou člunů a v každém si mysleli, že je kluk v tom druhém. Prázdnou loď vzala další voda k pláži Slanisk a tam se v ní Kašpar vzbudil sám. Proto leží vrak a kámen půl kilometru od sebe.
- Kašpar to slovo opakuje každé ráno, protože chce zpátky **ten večer**, kdy ho máma volá z mola. Od té doby, co se probudily kameny, ho jeden z nich slyší, a moře ustupuje. **Moře neutíká, ono poslouchá.**
- Druhé slovo je mámino: **„Pojď.“** Zná ho Alois, Kašparův bratr, který na molo chodí volat dál.
- **Potom moře stojí.** Přichází a odchází, ale nic si už neodnáší. Kraj zůstává, jaký je, mění se jen to, co lidé říkají. Osm lidí z Bludice pořád chybí, řádek je zase otevřený.

Co postava u předmětu sama vidí, čte nebo slyší, stojí v `quest_seen.*` (`cs.shoals-ui.yaml`) a zadavatel to potom jen potvrdí: světlo přešlapuje bokem, kámen říká „Zpátky“, na třetí tyčce je „Kam jdeš?“. Pan domácí si lampu z Bludice bere do každého domu.

„Zpátky“ s velkým písmenem je kámen, s malým obyčejné slovo. **Dva Kašpaři o sobě nikdy nemluví:** v kraji je jen jeden, stojí u kamene, pak spí a není nikde, a po posledním úkolu stojí vedle Aloise. Tíhu úkolů 5 až 7 nesou Alois a Vavřinec, kdo přidá
další vážnou větu, ať k ní dá jednu jejich.

| #   | Úkol                | Od koho → komu   | Co se člověk dozví                                                                 |
| --- | ------------------- | ---------------- | ---------------------------------------------------------------------------------- |
| 1   | Světlo, které chodí | Vavřinec → Čeněk | po mělčinách v noci něco svítí a voda si pokaždé odnese o kousek víc, než přinesla |
| 2   | Kde se to kříží     | Čeněk            | řetěz patří ke kotvě v Kotvíně a všechno ukazuje na kámen u Nádechu                |
| 3   | Objednávka          | Čeněk → Ignác    | to světlo je Pan domácí a v jeho kajutě leží Eliášův dopis                         |
| 4   | Jedno slovo         | Vavřinec         | kámen se jmenuje Zpátky a poslední jméno posádky je Aloisův bratr                  |
| 5   | Kdo nespí           | Blanka → Čeněk   | kdo moře posílá pryč a že chtěl něco jiného                                        |
| 6   | Druhé slovo         | Alois            | „Bylo to slyšet až na molo. Pojď! A ono šlo.“                                      |
| 7   | Poslední řádek      | Alois → Vavřinec | „Kašpar, plavčík. Návrat: dnes.“                                                   |

| Kdo      | Co říká, když moře stojí                                                                          |
| -------- | ------------------------------------------------------------------------------------------------- |
| Kašpar   | Spal jsem do oběda. A na otázku, jestli ještě počítá: „Dojdu tak k sedmé.“                        |
| Alois    | Bratr je na ukázku, ryba na prodej. Mořský had byl řetěz, jen na řetěz by se nikdo podívat nešel. |
| Vavřinec | Jeden návrat, racků sedm a moře, to píše zvlášť.                                                  |
| Čeněk    | Přinesla přesně tolik, kolik si odnesla. Neví, co bude dělat odpoledne.                           |
| Háta     | Kašpar jí cestou domů zpíval druhý hlas, falešně a o půl sloky napřed.                            |
| Ambrož   | Moře stojí. Já taky. Nejlepší ráno za tři roky.                                                   |
| Ctirad   | Zkusil kotvu zvednout z radosti. Teď má hole dvě.                                                 |
| Blažena  | Jednomu klukovi se stýskalo. Sestře se omluvila, měsíc si počká.                                  |
| Judita   | Kašparova lucerna nehoří a stojí mezi ostatními, aby věděly, že to jde.                           |
| Matouš   | Kapitáni vyprávěli o noci v mlze. On řekl: „Třicet let.“                                          |
| Tonka    | Moře teď nosí věci po dvou.                                                                       |
| Ondra    | Moře stojí a mlha taky. Jedno z toho je pokrok.                                                   |

- **Dřív, než je konec:** starosta ví po druhém úkolu, proč kotvu neuzvedl, Vavřinec má po třetím sloupec „Ostatní“ s jedním krabem, Ignác spí s dopisem pod polštářem (jen dokud kapitola běží, pak se vrátí jeho namluvený pozdrav), Alois po čtvrtém volá z mola
  hlasitěji a po šestém šeptá. Kašpar po pátém zjistí, že jeho bratr prodává ryby, a splete se v počítání. Blanka po pátém ví, kam došli dva Bdělí.
- Kdo má za Aloisem, Vavřincem, Ambrožem, Ctiradem, Ondrou, Juditou a Blaženou namluvený pozdrav, ten po kapitole mlčí: nový text nahrávku nemá.

**Vedlejší úkoly** se otevřou po prvním úkolu a jde je vzít i na konci, žádný proto netvrdí, že moře pořád utíká: Alois (vrše, v jedné je hrnek od čaje, který Bdělí nosí Kašparovi), Ambrož (tři tyčky, na poslední se ptal moře „Kam jdeš?“), Blažena (hráz a jedna
krevetka), Tonka (kočár Bedřich a rukavička do páru), Vendula (člun a býk s alibi), Judita (olej od někoho, kdo si myslel, že s ním bude svítit doma).

**Perly** dává jen Hátina tabule, nejvýš sedm denně: Dvorek pana domácího tři, Velká voda dvě, Perlorodky pod vodou dvě. Platí tu totéž co o tyrkysových uhlících: musí to říct popis věci, shrnutí, nápověda i cíl každého úkolu a Hátina odpověď, i s čísly. Kupují se za ně
dvě věci mořské hlídky, která „je hned zpátky“ od časů Hátiny babičky, a světla.

**Velká voda** (`event.high_water`, `cs.high-water.yaml`). Začne pár minut po začátku odlivu a mluví o ní jen Čeněk a Háta, protože nikdo jiný v Brodci nebydlí:

| Stav            | Co se děje                                    | Čeněk                                      | Háta                                 |
| --------------- | --------------------------------------------- | ------------------------------------------ | ------------------------------------ |
| Lucerny         | tři lucerny zhasly, rozsvítí je každý         | „To vítr neumí.“                           | jednou přistála Čeňkovi na střeše    |
| Člun na mělčině | ubránit ho, dokud ho nezvedne voda            | „Netlač ho, váží jako moje svědomí.“       | je to její druhý člun                |
| Stopa v písku   | Bdělí odtáhli náklad, stopa vydrží do přílivu | „Já bych běžel taky, ale kdo by tu měřil…“ | mouku by oželela, ponožky ne         |
| Klidná voda     | lucerny svítí, řetěz varuje o minutu dřív     | neví, co s minutou navíc                   | zpívá samé pomalé                    |
| Mlha            | Bdělí stojí vedle cest                        | podle sluchu mu vychází čtvrtek            | zpívá nahlas, aby člun věděl, kde je |

### 17.12 Devět světel: písnička o devíti slokách

Háta zná písničku, ve které má každá sloka jedno jméno. Myslela si, že si ta jména máma vymyslela, než jí Vavřinec přečetl posádku Bludice. Za devět perel, za každou sloku jednu, pověsí nad moře lucernu, vždycky o kus dál. Každý vidí jen tu svou řadu.

| Sloka | Kdo                        | Co o něm písnička ví                                   | Kde visí                                    |
| ----- | -------------------------- | ------------------------------------------------------ | ------------------------------------------- |
| 1     | **Vojslav**, kapitán       | do člunu lezl poslední, protože napřed počítal ostatní | u řetězu, na půl cesty od vraku             |
| 2     | **Radana**, kormidelnice   | držela kormidlo i na suchu, zatáčí doleva              | u řetězu                                    |
| 3     | **Cyril**, kuchař          | jediná polévka, každý den jinak                        | u řetězu                                    |
| 4     | **Oskar**, veslo vlevo     | vždycky o chvilku dřív                                 | u řetězu                                    |
| 5     | **Benedikt**, veslo vpravo | vždycky o chvilku později; spolu jeli rovně            | u Brodce, od téhle chvíle má Fíka tři stíny |
| 6     | **Jolana**, plachtařka     | plachty i ponožky se stejnou záplatou                  | na větrném hřbetu na východ                 |
| 7     | **Emil**, počítal sudy     | jeden mu chyběl, třicet sedm                           | tamtéž                                      |
| 8     | **Mína**, lodní kočka      | neztratila se, jen čeká, až si toho všimnete           | tamtéž; čeká, až se vrátí Kašpar            |
| 9     | **Kašpar**, plavčík        | pověsil si ji sám, aby ostatní trefili                 | na konci hřbetu, po posledním úkolu         |

Když svítí všech devět, odpoví večer něco z mlhy. Žádný text neříká co, jen Háta poradí dívat se **za** lucerny a Ondrovi „tam něco mrklo“. Kdo z posádky kde je, se neříká. Ve svatyni hoří lucerna za toho, kdo chybí, na moři pro toho, kdo má vidět cestu domů.

**Jak přidat světlo** (nebo jiný řetěz výměn u Háty): 1. řádek na konec `zone.tide.lights` (místo, úkol), 2. úkol `deliver` v `shoals.yaml` s `requires` na předchozí, 3. texty `light.<id>.name` a `quest.light_for_<id>.*` s číslem sloky, řemeslem, větou o tom, kde bude viset, a s vlastním
koncem, 4. `pnpm content:check` a `sea-story.test.ts`.

---

## 18. Hrad Strážov (H1)

Nad Pobořenou branou stojí hrad. Ta brána byla ve hře vždycky a nikdo nikdy neřekl, k čemu patřila. Projde se celý, od první úrovně a bez jediného boje; úkoly začínají na úrovni 14.
Stavba a čísla: [H1](../milestones/H1.md), texty `content/i18n/cs.castle.yaml`, úkoly `content/quests/castle.yaml`, slova hlídá `tools/content-build/src/castle.test.ts`.

**Co se doopravdy stalo** (musí to platit i pro každý další text):

- Hrad postavili **hlídači**, ne Stavitelé. Pozná se to podle schodů. Devět kamenů, devět rodů, devět židlí u jednoho stolu.
- Za devět pokolení jich nikdy nebylo dost. Prázdná místa na hradbách zaplnily **zbroje**, zdálky to vypadalo jako posádka. Do čela stolu, aby ta židle nezela, posadili tu největší.
  Děti se ptaly, kdo to je. „**Nikdo**,“ řekli jim.
- Devětkrát nabídli tomu na Hlásce střídání, devětkrát jim poslal zpátky prázdný hrnec a ani slovo. Sám zůstal, protože chtěl. Kapitola 4 („zůstal na ni sám“) proto platí dál.
- Před třiceti lety světlo na Hlásce **zhaslo** (nezčervenalo, cizí oheň přišel až potom) a poslední hlídači tam běželi. U dolní brány si na chvilku sedli. Probudili se pozdě, všem bylo hanba
  a každý šel jinam. Tak tedy **první hlídka padla u Pobořené brány: únavou.** Prapor tam nechal ležet Lampert.
- Kunhuta zůstala u polévky. Prostírá pořád pro devět.
- Na nádvoří stojí cestovní kámen ([kapitola 6](#6-cestovní-kameny)). **Není desátý z devíti:** rody, židle, lžíce i střílny zůstávají u devíti kamenů vnitrozemské hlídky.
- **Sedlo** hrad celou tu dobu hlásí jako prázdný a kouř z komína hlásí zvlášť. Rostislav to říká sám, jinak by se někdo ptal.

| Kdo                           | Kde                                             | Jak mluví                                                                                              |
| ----------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Kunhuta**, klíčnice         | kuchyně                                         | přes sedmdesát, přísná na boty, všechno počítá na talíře. Směje se, jen když to vidí Nikdo             |
| **Lampert**, hlídač           | nádvoří a východní bašty, mezi nimi po hradbách | bylo mu šestnáct a usnul první. Hlásí klid, zívá, když stojí, a počítá ovečky (skončil u čísla 11 402) |
| **Nikdo**, zbroj v čele stolu | velká síň (jen obraz klienta)                   | nemluví. Všichni o něm mluví jako o člověku, a proto má vždycky velké písmeno                          |
| krkavec                       | hnízdo na věži                                  | sbírá lesklé věci. Má i dalekohled Sedla s vyrytým R, o který Rostislav přišel dávno (Oči na hřebeni)  |

| #   | Úkol            | Od úrovně | Kdo zadává         | Co se dělá                                                                | Co se na hradě změní (jen tomu, kdo ho dokončil) |
| --- | --------------- | --------: | ------------------ | ------------------------------------------------------------------------- | ------------------------------------------------ |
| 1   | Svítí se tam    |        14 | Rostislav, Kunhuta | dojít na hrad                                                             | lucerna u brány                                  |
| 2   | Osm lžic        |        15 | Kunhuta            | osm lžic na osmi místech, tedy prohlídka celého hradu                     | prostřený stůl a oheň v krbu                     |
| 3   | Obchůzka        |        16 | Lampert            | zapálit ohně na čtyřech baštách                                           | hoří každou noc                                  |
| 4   | Nedořečená věta |        17 | Kunhuta            | poslední stránka knihy služby, Lampert, Drahomíra, pověsit prapor nad krb | prapor nad krbem                                 |

- Jdou po sobě a na nikoho nečekají: žádný tvor, druhý hráč, událost ani hodina. Čtvrtý chce navíc **Prapor od brány**, jinak není co pověsit, a žádná úroveň ho neotevře.
- Všechny čtyři jako jediné úkoly hry **lákají** (`beckons`): jejich značka nezmizí ani tomu, kdo je dávno přerostl.
- **Někdo vždycky řekne, kudy dál:** kdo přijde na hrad sám od úrovně 14, toho Kunhuta pošle za Rostislavem, po lžících za Lampertem a bez praporu od brány za Drahomírou.
- Co postava u lžíce viděla, patří místu, ne pořadí (`quest_seen.castle_spoon.at_<bod>`). Ohně se počítají (`quest_seen.bastion_fire.<kolikátý>`), protože poslední větu má ozvěna.
- **Rostislav** po prvním úkolu přizná, že psal „hrad prázdný“ a „kouř z komína“ pod sebe, a po druhém nechá krkavci dalekohled: „Když už hlídá, ať vidí.“ **Přibík** říká, jak klepal,
  dokud první úkol běží. **Drahomíru** prapor budil; teď spí jako ta první hlídka. **Ignáce** se jde po kapitole 7 zeptat, jestli by střídání přijal.

**Pravidla textů hradu:**

- „Nikdo“ s velkým N je zbroj, s malým obyčejné slovo. Na začátku věty se to nepozná a tak to má být.
- Hlídači jsou **hlídači**. „Strážce“ je povolání hráče. Jméno toho na Hlásce zazní až po kapitole 7.
- Nikdo neumřel, nikdo není padouch a žádná nová hlídka nevzniká. O usnulých se nežertuje na jejich účet: komu je do smíchu, ten to říká sám.
- **Co na hradě ještě není, o tom žádný text nemluví** ani náznakem: hlídá to `castle.test.ts`.
- Že někdo usnul, se dřív než v knize služby nikde neříká, **ani názvem úkolu** (proto „Nedořečená věta“). Lampert smí zívat.
- **Deváté pokolení** hlídačů, které leží v mohylách u Zdislava, jsou rodiče a prarodiče těch posledních. Kunhuta, Lampert a čtyři další jsou to, co z něj zbylo; desáté pokolení už nikdo nepočítal.
