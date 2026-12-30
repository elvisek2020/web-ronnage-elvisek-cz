# Život hradu Strážova v klientovi (`features/castle`, `render/castle-life`, H1)

> Jen obraz a slova klienta: serveru se nic neposílá a nikde se nic neukládá. Zdi, nábytek a háky, na kterých to visí, kreslí [client-castle.md](client-castle.md), úkoly a lidé jsou obsah
> ([quests.md](quests.md) „Hrad Strážov“). Milník: [H1.md](../milestones/H1.md).

## Účel

Hrad se probouzí s každým úkolem a **každý vidí ten svůj**. Podle úkolů se mění jen světla, stůl, ohně a prapory, nikdy zeď ani cesta, takže dva přátelé vedle sebe chodí po stejném hradu.
K tomu je v něm co najít bez seznamu a bez počítadla.

| Soubor                       | Co v něm je                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `features/castle/model.ts`   | čistá funkce `castleLookOf(deník)`: co z hradu udělaly hotové úkoly (`CASTLE_QUESTS`)                         |
| `features/castle/feature.ts` | klik, `F`, cesta k věci, zvuky, slova, hodiny zvonu, sedmý schod                                              |
| `render/castle-life/`        |                                                                                                               |
| `layer.ts`                   | vrstva 3D světa `castle-life`: skládá všechno níž                                                             |
| `armour.ts`, `garrison.ts`   | zbroje a Nikdo: tvar, postoj, kdy zdraví a kam koukají (čisté, test)                                          |
| `things.ts`                  | lucerna, prostřený stůl, prapory, zvon, rozkaz, střílny, podstavce: jedna síť, každá věc má číslo (`THING`)   |
| `fires.ts`                   | plameny krbu a čtyř bašt, jedno volání                                                                        |
| `sights.ts`                  | devět střílen: kde která je, plyne ze směru k jejímu kameni (čisté, test)                                     |
| `spots.ts`                   | na co jde sáhnout a odkud (čisté, test)                                                                       |
| `hiders.ts`                  | na kterém zdivu věc visí nebo stojí, aby zmizela s ním                                                        |
| `render/quest-models-castle` | předměty úkolů: lžíce na pírkách, dříví na oheň, kniha služby, svinutý prapor                                 |
| `ui/atlas/castle-paint.ts`   | půdorys hradu na minimapě a atlasu                                                                            |
| `cs.castle-life.yaml`        | slova nad věcmi, zbroje a mlčení (`castle-life-i18n-keys.ts`); rozkaz, zvon a střílny jsou v `cs.castle.yaml` |

## Co se mění

| Co                                    | Kdy                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| lucerna pod obloukem brány            | hotové „Svítí se tam“                                                               |
| prostřeno pro devět, v krbu síně hoří | hotové „Osm lžic“; do té doby je na stole devět talířů a jediná lžíce, před Nikým   |
| oheň na baště                         | během „Obchůzky“ hned, jak se zapálí, i ve dne; po ní hoří všechny čtyři každou noc |
| prapor první hlídky nad krbem         | jakmile ho postava pověsí (krok úkolu), ne až po odevzdání                          |
| devět praporů na stěnách síně         | za každou dohranou kapitolu jeden, hned při první návštěvě                          |

- Deník se čte přes `find(QUESTS_IN_TALK)`, až když je potřeba. **`quests` do `after` nepatří:** funkce s brzkým id by ho přesunula před ostatní, kteří slyší totéž.
- Zavřený deník nic neznamená, obraz zůstane. Co je pravda do 4 s po `self`, bylo tak už dřív: ohně nevzplanou a nic nezazní.

## Zbroje

- Osm jich stojí před palácem. Kdo přijde na nádvoří blíž než 4,2 m, toho nejbližší pozdraví pěstí na prsou a přilby se za ním do 10 m otáčejí (nejvýš o 66° na stranu, nikdy dozadu).
  Jednou za 45 s se některá zeptá „Kdo tam?“ a za chvíli si odpoví sama; proč, stojí v rozkazu u brány. Mlčí v boji, s oknem, v rozhovoru a přes jiný hlas.
- **Vidí jen toho, kdo je na nádvoří**, ne na hradbách nad nimi ani v místnosti za zdí. Nikdo vidí jen toho, kdo je s ním v síni.
- Nejsou to tvorové ani lidé: server o nich neví, nemají stav, nejdou zacílit a nebojuje se s nimi.
- **Proč nemají zbroj postav:** ta má 13 tisíc trojúhelníků a kostru, tady jich stojí devět. Tvar je proto psaný v kódu (asi 1 900 trojúhelníků), všechny stojící jsou jedno volání a pohyb umí shader:
  `aSalute` je cesta každého vrcholu do pozdravu, `aHelmet` říká, co se otáčí. Na `low` vypadají stejně.
- Nikdo je 1,45× větší než ostatní. Dvojnásobný by se nevešel na židli, která je stejně vysoká jako stůl.

## Nálezy

| Věc                  | Co udělá                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| zvon u vnější brány  | rozhoupe se, zazní a pokaždé odpoví někdo jiný (pět odpovědí dokola); v 6, 12, 18 a 24 hodin hry bije sám do 140 m |
| stálý rozkaz u brány | přečte se, zůstane i v Deníku                                                                                      |
| Nikdo                | neodpoví                                                                                                           |
| devět střílen        | postava se podívá ke kameni, řekne se jeho jméno; na desce je jeho runa                                            |
| sedmý schod do patra | je o prst vyšší (kreslí ho `castle-*`), zní na něm zakopnutí, vysvětlí se jednou za návštěvu světa                 |

- Dosah a cesta jsou `SpotVisit` jako u oblouku, klávesa `KEY_ORDER.place`, klik až po všem ostatním (`last`). Rozsahy id `PICK_IDS.castle` a `castlePlate`.
- Kulaté tlačítko pro palec říká vlastní slovo věci (`KeyOffer.says`): Zazvonit, Číst, Oslovit, Podívat se.
- **Střílna se nabízí jen na ochozu** (`isOnFloor`): vzdálenost se měří po mapě, výšku musí říct podlaha.
- Test `castle-life.test.ts` hlídá, že se ke každé věci dá stoupnout a že na ni nikdo nedosáhne z podlahy o víc než 2,5 m jinde.

## Osm lžic

Bod úkolu je místo, kde postava stojí, lžíce leží tam, kde to říkají slova (`SPOON_PLACES` v `quest-models-castle.ts`, pořadí bodů): na polštáři s lístkem, v seně s vejcem, ve žlabu pramene, na kraji záhonu zahrady v předhradí, na dvou zídkách, v kuchařce na stoličce a v hnízdě
s dalekohledem. Kdo mění slova, body nebo místa, mění všechno troje. Sledovaný úkol, kompas i mapy vedou v napsaném pořadí (`in_order`).

## Co ustoupí

Zdi hradu ustupují před kamerou ([client-castle.md](client-castle.md#co-ustoupí)). Co na nich visí nebo stojí, nesmí zůstat ve vzduchu: `hiders.ts` se ptá téhož pravidla nad hranolem svého zdiva a s vlastní pamětí (`CastleYield`), protože co ustoupilo, vrací se až za vteřinu. Prapor má jen
líc a zmizí celý, jakmile je kamera za jeho zdí. Nová věc na zdi = řádek v `onWalls`.

## Mapy

`castleBoxes(scene)` skládá hrad z půdorysu v `@ronnage/shared` (zahrada, nádvoří, zdi, ochoz, místnosti, schody, nábytek, věž). Atlas k němu přidá stín a inkoust, rychlý podklad minimapy ho jen vybarví. Obojí se maluje **až po objevení hradu**, jako
všechno na skrytých místech; do té doby atlas ukazuje holou skálu. Příkop v obdélnících není: je to voda krajiny a mapy ho malují jako každou jinou, pořád. Jméno stojí vedle kresby v každém přiblížení. Cestovní kámen nádvoří má na mapách vlastní značku jako každý jiný, z půdorysu se proto nekreslí. Dokud postava hrad nenajde, mlčí o něm atlas, minimapa i seznamy kamenů (`shownWaystones` v `atlas-model.ts`): značka a jméno by skryté místo prozradily. Správci ho na obou mapách vidí vždy. Test prochází hrad po půl metru: co je zavřené, je zeď nebo nábytek, co je otevřené, je podlaha.

## Zvuky

Nic nového se nestahuje. Zvon je tón mořské hlídky (`seaTone('bell')`), plech a zakopnutí jsou dva dnešní zvuky ran potichu a jinou rychlostí (`fileAt`), oheň bašty `flame_rise`, krb `burn`. **Vítr na hradbách a praskání krbu v repozitáři nejsou**, proto tu nejsou také.

## Cena

Měřeno ve skutečném klientovi (Chrome na Macu, 1180 × 820, všechno hotové), pohled z nádvoří na palác:

| Kvalita  | Volání celkem | z toho život hradu | Trojúhelníky celkem | z toho život hradu (se stínem) |
| -------- | ------------: | -----------------: | ------------------: | -----------------------------: |
| `low`    |            66 |                  6 |           257 tisíc |                       30 tisíc |
| `medium` |           123 |                  7 |           602 tisíc |                       43 tisíc |
| `high`   |           151 |                  7 |           679 tisíc |                       43 tisíc |

Kavky krouží jen na `medium` a `high`, ve dne a mimo déšť. Dál než 210 m od nádvoří se kreslí jen ohně a lucerna. iPad a baterii nikdo neměřil.
