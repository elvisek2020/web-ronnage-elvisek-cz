# Obydlené mělčiny v klientovi (`apps/client`, P2 až P5)

> Krabi v tom, co moře ztratilo, Pan domácí, Bdělí, kajuta v písku, kámen Zpátky, lampy, řada světel a „Velká voda“. Rozhraní a zadání: [T2.md](../milestones/T2.md) §7.4. Pravidla lamp [lamps.md](lamps.md),
> souboje [encounters.md](encounters.md), události [events.md](events.md), moře [client-tide.md](client-tide.md).

## Účel

Vtip kraje se musí dát přečíst beze slova: malí krabi v kbelících, větší v převlékacích budkách a jeden s kajutou lodi, na které pořád svítí lampa. Druhá věc jsou světla: jedno, které v noci chodí, dvě, která rozsvítíš
kamarádovi, a devět, která zůstanou. Nikdo tu neumírá: poražený krab se vystěhuje.

## Soubory (`apps/client/src/`)

| Oblast          | Soubor                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data obsahu     | `shoals/shoal-guide-build.ts` (čte ho `vite.config.ts`) → `__SHOAL_GUIDE__` → `shoals/shoal-guide.ts`: lampy a tvorové, kteří chodí s vodou                 |
| Domy na krabech | `render/figures/roofs.ts` (tvary, jeden materiál), `tenant-figure.ts` (tělo, dům, lampa), `mob-tenant.ts` (co o tvorovi říká obsah), `flight.ts`            |
| Bdělí           | `render/figures/` (šála, lucerna, bidlo, pytel), útěk do mlhy místo kouře                                                                                   |
| Slova           | `voice/shouts.ts`, bublina ze jmenovky, `calls` s `cast` na začátku dovednosti                                                                              |
| Lampy           | `features/lamps/{feature,public}.ts` (`LAMPS`, `lampAt`), `render/lamps/`                                                                                   |
| Světla          | `features/lights/{feature,far-lamp,model}.ts`, `render/lights/{layer,moments}.ts`, svatozáře `render/halos.ts`                                              |
| Souboje         | `encounters/fight-kind.ts` (oheň, stín, kajuta, kámen podle `object.model`), `render/encounters/{cabin,word-water,pebbles}.ts`, `render/tide/word-rings.ts` |
| Krok události   | `render/event-fires` s lampami, slova kroků `stepWordsOf` v `ui/event-banner-model.ts`                                                                      |
| Moře pod nohama | `render/tide/surface.ts` (`isCovered`, `floatAt`), náklad člunu `render/tide/boats.ts`                                                                      |
| Co je vidět     | `features/seen/{feature,model}.ts`, slova `quest_seen.<předmět>.<n>`, pohledy `QUEST_MOMENTS` v `render/quest-world.ts`                                     |
| Vzduch          | řádky `lit`, `fog` a `word` v `render/atmosphere/air.ts`                                                                                                    |
| Barva věci      | `render/figures/colors.ts`, `wardrobe/{pieces,dress}.ts`, `ui/inventory/item-icons.ts` ([client-armour.md](client-armour.md))                               |
| Texty           | `content/i18n/cs.shoals-ui.yaml`, povinné klíče `tools/content-build/src/shoals-ui-i18n-keys.ts`                                                            |

## Tvorové s domem

- `RenderCatalog.tenants[templateId]` říká dům, slova a jak odchází. Kdo má víc domů, vybere si podle id entity, u všech hráčů stejně. Kruh na klikání zůstává krabův, jmenovka stojí nad střechou.
- Dům se kývá o chvilku za kroky. Pan domácí se skládá stejně jako malý krab.
- **Krab a jeho dům jsou jedna síť** (`render/figures/housed.ts`): dům visí na vlastní kosti kostry (`seat`), barvy má ve vrcholech a barva moba je z nich předem vydělená. Stojí to jedno volání a jeden stín. Při vystěhování dostane krab zpět svou síť a dům je zase zvlášť. Spojí se, až je model celý a dům se jednou nakreslil sám, aby byl jeho shader při vystěhování hotový. U Pana domácího je v síti i pověšená lampa a jeho dům se při zásahu nerozsvítí s ním (`GLOW_APART`): stěna velká jako chalupa by blikla přes celý obraz. Bez modelu je dům zvlášť a stín malého kraba vrhá jen on.
- **Na `low`** je tělo z devíti kvádrů spojené do dvou sítí, po jedné na materiál (`figures/joined-creature.ts`, `joinParts`); nohy se hýbou na svých kloubech jako dřív.
- `defeat: moves_out` je jen obraz: server řekne `dead` jako vždy. Dům sklouzne na písek, 2,6 s leží, pak se propadne; krab utíká 2,4 s a zahrabe se.
- Kdo je velký jako chalupa (`HUT_SCALE` 3), vynoří se z písku za 1,5 s a s odlivem do něj zase zajede. Soukromý Pan domácí vstává až `CABIN_RISES_MS` (1,7 s) před bojem, do té doby se jen třese jeho kajuta.
- **Lampa Pana domácího** je svatozář s nejmenší velikostí 2,5 px a skvrna na písku, žádné světlo three. Visí na každém jeho domě: kajuta má vlastní, na sudy, loďku i kočár si ji pověsí
  (`hung` v `ROOF_LOOKS`, `lanternGeometry`), jinak by „Lampa z kajuty“ svítila z ničeho. Nájemník s toutéž loďkou lampu nemá, rozhoduje `HUT_SCALE`.
- **Zdaleka je to odhad** (`far-lamp.ts`): server hlásí jen tvory poblízku, nad 80 m proto klient podle hodin moře kreslí lampu v místě jeho spawnu, dokud ho hráč neviděl poraženého. Totéž platí pro jeho značku na mapách:
  je tam jen s běžící zakázkou, a kdo dojde na 14 m a nikoho nevidí, tomu zmizí. Jistotu by dala jen zpráva serveru.

## Lampy

- Dvě lampy u Dvorku jsou věc `quest_use` (id skupiny). Kdo stojí mezi oběma, rozsvítí tu, které zbývá méně; čerstvou (nad polovinu času) klávesa nenabízí. V boji jen tu, u které postava stojí.
- Výška plamene = zbývající čas. Hoří-li obě, spojuje je slabá čára.
- K čemu jsou, řekne jedna věta každému do 45 m, když se některá rozsvítí (`ui.shoals.lamp.one`, `.both`, znovu nejdřív za 3 min). Jinak se to nikdo nedozví: kdo je rozsvěcí, na Pana domácího většinou nestačí a jeho dovednosti nečte.
- Tři lampy řetězu jsou `event-fires` obráceně (`lights`): tmavá čeká, rozsvícená je hotová.

## Řada světel

- Světlo visí tomu, kdo dokončil jeho úkol (`zone.tide.lights`), ostatní tam nemají ani sloup. Svatozář drží 12 px na každou vzdálenost, i na `low`.
- Nové světlo pověsí člun, který k němu z mola v Brodci dopluje za 20 s. Kdo je jinde, najde ho už viset.
- Když visí všech devět, jednou za večer něco odpoví z mlhy: krátce, dlouze, krátce (`answerAt`). Žádný text o tom nemluví.

## Co je vidět u předmětu úkolu

- Hned po použití bodu řekne klient jednou větou (oznámení a Deník), co tam postava viděla, četla nebo slyšela: `quest_seen.<předmět>.<kolikátý bod>` v `cs.shoals-ui.yaml`. Kámen řekne „Zpátky“, tyčky mají text,
  který pak opakuje Ambrož. Kde má každé místo vlastní slova (lžíce na hradě, H1), platí `quest_seen.<předmět>.at_<číslo bodu v obsahu>` a má přednost. Předmět bez slov mlčí jako dřív, první čtení deníku po `self` není novinka. Slova a úplnost hlídá `sea-story.test.ts`.
- **Světlo, které chodí** (`wantedWalk`): dokud ho úkol hledá (`brodec_lookout`), chodí po písku jižně od Brodce v každé fázi moře i ve dne, a každý ze tří kůlů na něj otočí pohled (`each` v `QUEST_MOMENTS`). Je to
  jen obraz. Pan domácí sám chodí jen za přílivu, bez toho by hráč třikrát „viděl“ prázdný písek. Kdo dojde blíž než 80 m, neuvidí nic.

## Kajuta a kámen

- Kajuta leží v písku jen tomu, koho k ní vede úkol. Po zaklepání se třese, zvedne se a je to jeho dům.
- Kámen je tvor sám: druhý model se nekreslí. Tři kruhy run jsou jeho zdraví (`ringsOfHealth`), spodní zhasíná poslední; jeho pruh se jmenuje „Hlas“. S fázemi stoupá moře kolem kruhu oblázků, jen v obraze.
- **„Pojď.“** (`dryCircleAt`): voda přijde za 3,6 s, stojí 5 s dva metry od nohou a 4 s se vrací. Vidí to jen vlastní postava. S omezeným pohybem se místo toho jen rozsvítí písek.
- **Kámen mluví** ([client-voice.md](client-voice.md#tvor-souboje-který-není-člověk)): „Zpátky.“ na začátku prvních dvou fází, „Zpátky!“ s každou potopou poslední a „Pojď.“ vteřinu poté, co ho to postava naučí. Moře po něm přijde dál potichu.
- Odmítnutí hledá nejdřív `error.encounter_<důvod>.<model>`, jinak obecné. Vlastní slova mají `crab_cabin` a `word_stone` (`cs.encounters.yaml`), pro smrt a běžící souboj platí obecná.

- Vlastní souboj končí svými slovy, „Nepřítel poražen“ se u něj neříká (`strikes`): zakrylo by, že v kajutě zbyl dopis. Rámeček cíle má u kamene „Mlčí“ (`goesHow` → `stills`), nikdy „Bez života“.

## Velká voda, varování a úrovně

- **Stopa v písku** (`render/event-fires/drag-track.ts`): dokud běží krok `hunt` s `until`, vede od místa předchozího `defend` k místu kroku stopa široká jako dveře. Leží pod hladinou, takže ji voda smyje sama.
- Zhaslá lucerna má na mapách vlastní značku (`dark_lamp`), plamen by říkal opak. Pruh mluví slovy řetězu a kroku, krok bez vlastních slov si nechá původní. Člun kroku `defend` dostane pytle a sudy: `TideLayer.loadBoat` vezme nejbližší loď, kterou zvedá příliv, v okolí místa kroku.
- `warningMoreMs` dozvuku posune jen začátek varování (řádek, světla řetězu, zvon), ne moře.
- Nová úroveň řekne jednou větou, že voda zdržuje méně, nebo už vůbec (`wadeWordOf`).
- Ústřice (`under_water`) se kreslí jen tehdy, když nad nimi stojí aspoň tolik vody, kolik chce server.

## Omezený pohyb a nízká kvalita

Na `low` mají domy méně stran, tělo je procedurální, lampy a svatozáře zůstávají. Kruh oblázků kolem kamene je na každé kvalitě stejný, říká, kde je bezpečno.

## Měření (režim fotografie, `medium`, 1366 × 1024, 26. 12. 2026)

Dvorek (`view=shoal_landlord&dist=26`), Pan domácí a osm nájemníků v záběru, čtyři oblečené postavy:

| Co je v záběru         | Trojúhelníky | Volání |
| ---------------------- | ------------ | ------ |
| nikdo                  | 664 279      | 182    |
| čtyři postavy          | 780 187      | 212    |
| Pan domácí a osm krabů | 714 569      | 201    |
| všichni                | 830 477      | 231    |

Tvorové tedy stojí **+50 000 trojúhelníků** (rozpočet 60 000) a **+19 volání, pořád nad rozpočtem 14**: Pan domácí 3 (síť, stín, svatozář), každý z osmi krabů 2 (síť a její stín). Dřív to bylo 29, pak 21. Na `low` stojí všichni 29 volání místo 92.
Pod 14 by to dostalo jen méně stínů (krabi, kteří ho nevrhají) nebo společné kreslení všech krabů. První je vidět, druhé by při každém příchodu, odchodu a vystěhování skládalo síť o 50 000 vrcholech znovu a každý krab by přišel o vlastní
bliknutí při zásahu; proto to zůstalo. Záběr se vším je o 30 000 trojúhelníků nad 800 000, z toho 116 000 jsou čtyři oblečené postavy. Na iPadu se neměřilo. Řádky s postavami jsou z 26. 12. mínus dvě volání, řádek s tvory je změřený znovu 27. 12.

## Kontrola pohledem

`?debug=photo&view=shoal_…` ([client-photo-mode.md](client-photo-mode.md#obydlené-mělčiny-p2-až-p5)).

## Testy

`shoals/shoal-guide.test.ts`, `features/lamps/lamps.test.ts`, `features/lights/lights.test.ts`, `features/seen/seen.test.ts`, `features/tide/picture.test.ts`, `render/encounters/shoal-fights.test.ts`, `render/figures/wardrobe/dye.test.ts`, `render/figures/tenant-figure.test.ts`,
`render/quest-objects.test.ts` a scéna záznamu `client-shoals` (nájemník se vystěhuje, dvě lampy, kajuta, kámen, značka Pana domácího, světlo).
