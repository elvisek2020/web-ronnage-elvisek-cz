# Společník v klientovi (`apps/client`, D2)

> Část klienta, ne modul simulace. Pravidla, server a obsah: [companions.md](companions.md), rozhodnutí [ADR 0100](../adr/0100-a-companion-is-nobodys-enemy.md) a [ADR 0104](../adr/0104-one-helper-at-a-time.md), smlouvy [D2](../milestones/D2.md).
> Funkce se jmenuje **`sidekick`**: pod jménem `companions` by přitáhla `quests` a `people` před `skills`.

## Účel

Server říká, co Toník dělá a kde je. Klient ho nakreslí, dá mu rámeček s nabídkou a **rozhodne, co řekne a kdy**. Vidí ho jen jeho přítel, žádná zpráva nenese text a nic z toho se neposílá zpátky.
Dokud v obsahu spí (`bakedCompanionGuide()` je `null`) nebo postava nemá hotový jeho úkol (`own: null`), na stránce ani ve světě z něj nic není.

| Soubor                                                | Co dělá                                                                                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `features/sidekick/feature.ts`                        | zapojení: zprávy, rámeček, kdy smí mluvit, „Uhni!“, co se stalo příteli                                           |
| `companions/talk.ts`                                  | co a kdy řekne (čistá třída: čas, náhodu a okolí dostane)                                                         |
| `companions/companion-store.ts`                       | poslední `companion_state`, co na změnu odpoví (`answerTo`), kamínek v ruce                                       |
| `companions/surroundings.ts`, `companions/warning.ts` | oblasti a tvorové kolem; kdy zavolat „Uhni!“                                                                      |
| `render/companion/`                                   | vrstva 3D světa: postava, jmenovka se slovy, brašna s koníkem                                                     |
| `render/fx/pebble.ts`                                 | co letí z jeho ruky (`throwThing`): kamínek, buchta, bochník (`pebble` a `food` v `content/visuals/effects.yaml`) |
| `ui/companion/`, `ui/friends/friend-column.{ts,css}`  | rámeček a jeho místo, nabídka, slova vedle rámečku; levý sloupec s družinou na nízké stránce                      |
| `features/passing/public.ts`                          | `createHush` (kdy nikdo nežertuje) a `SMALL_TALK` (čí slova právě stojí), společné s hláškami lidí                |
| `content/companions/tonik.yaml`, `cs.tonik.yaml`      | 195 hlášek a jejich podmínky, texty rozhraní                                                                      |

## Postava

- Vlastní vrstva (`CompanionLayer`), ne `npcs` ani `mobs`: `PersonFigure` s `walks: true` v šatech `npc.look`, mezi zprávami `companion_body` se vyhlazuje jako každý (`InterpolationBuffer`).
- **Nemá objem na klikání.** Klik i prst jím projdou na zem, tvora nebo kořist. Není v `Tab`, mezi cíli ani v počtu „V okolí“. Na minimapě je malá tečka v barvě lidí (`NavHud.setCompanion`), jen uvnitř kruhu.
- Soubory postavy se žádají, až když je na cestě (`expect`), ne při vstupu do světa.
- **Nikdy nejsou dva:** `npc/presence.ts` (`followCompanion`) ho doma skryje, dokud je na cestě **i dokud dochází** svoje poslední kroky.
- Kdo zapíská vedle něj, vidí ho vstát z místa: postava nevyrůstá ze země (`HOME_M`) a jeho první slovo počká až sekundu, než ho jde přečíst nad hlavou.
- Kdo odchází se slovem na rtech, dořekne ho: postava 1,6 s stojí, pak jde domů, nejvýš tak dlouho, jak slova stojí. Bez slov zmizí hned.
- **Brašna** (`satchel.ts`): chleba a dvě lžíce. Po úkolu z `keepsake` (`quest.what_they_burn`) z ní kouká dřevěný koník s jedním uchem. Visí na kosti (`PersonFigure.carry`), na `low` chybí i s ní.
- Kamínek letí od něj k tvorovi 0,3 s. Účinek `companion.pebble` server nikomu neříká, proto u cíle není ikona.

## Buchta a bochník (K1)

Zpráva `companion_food {kind, amount}` přijde jen příteli. Toník se k němu otočí a hodí obloukem (0,45 s, podoby `bun_*` a `loaf_*`, částice `bread`), a je slyšet lehké švihnutí (`food_throw`, táž nahrávka jako rána vedle). Teprve když ho postava chytí, vyletí nad ní zelené `+N` (`ui.skills.float_heal`), odletí drobky a krátký záblesk; zdraví v pruhu stoupne hned, to říká server. Mluví u toho zřídka: ke každému druhu nejvýš jednou za `food.words_every_s` (10 min) a žádnou z těch vět dvakrát za večer, pak už jen hází.
Kamínek hned za bochníkem mu slova nevezme. **Dokud stojí „Uhni!“, neřekne k buchtě, bochníku, kamínku ani k souboji, na který jen kouká, nic** (`WORK` v `talk.ts`): hodí, číslo i zvuk zůstanou a věta se nespotřebuje.

**Kdy schválně nehází** (vlastní souboj, nájezd, řetěz), říká server (`watches`): řekne to větou (`on: watches`) a dokud boj trvá, stojí v rámečku „Jen kouká, nehází“ (`ui.companion.watches`), i když je umlčený.

## Rámeček

236 × 52 px jako rámeček přítele z družiny, **vpravo pod sledovanými úkoly** (`.hud__right`, `ui/companion/companion-place.ts`; tak si to přál majitel 28. 12. 2026). Seznam úkolů se kvůli němu zkrátí sám, vedle okna Postava
a knihy dovedností je rámeček široký jako minimapa (184 px). Vpravo má šaty seznamu úkolů (bronzová čára u kraje, pozadí do ztracena, stejné písmo), vlevo vypadá jako rámeček přítele. Nabídka i slova se od něj otevírají doleva a nabídka roste nahoru, pod ním jsou tlačítka pravého palce.

- **Nemá kam uhnout:** když jeho místo zakryje okno nebo je na něj sloupec u cestovního kamene moc krátký, stojí tam neviditelný (`is-covered`) a nabídka se zavře.
- **Na nízké stránce** (sloupec pod 190 px: Safari s kartami na iPadu mini a 11″) by pod ním nezbyl ani jeden úkol, proto tam stojí jako dřív v levém sloupci pod družinou (`placeFriendFrame`). Panel cestovního kamene sloupec
  na chvíli prodlouží, to ale stranu nemění.

| Kde                                     | Co udělá                                                               |
| --------------------------------------- | ---------------------------------------------------------------------- |
| ťuknutí nebo klik, když je doma či čeká | zapíská (`companion {do: whistle}`), ukazuje to zlaté tlačítko s notou |
| ťuknutí nebo klik jindy                 | nabídka                                                                |
| `⋯`, podržení prstu, pravé tlačítko     | nabídka: Počkej tady · Pojď · Běž domů · Chvíli mlč / Zase povídej     |

- Nabídka není okno: svět běží, zavře ji volba, ťuknutí jinam a `Esc` (`ESCAPE_ORDER.question`). Příkaz jde nejvýš jednou za 1,05 s, druhý počká.
- Druhý řádek říká náladu, u odmítnuté země její důvod (`ui.companion.stays.<refuses[].id>`, hlídá `content:check`): i kdo ho umlčel, ví, proč stojí opodál.
- Na znaku je hlava z malovaného portrétu (`npcPortraitUrl`), dokud se nestáhne, stojí tam znak role.
- Kamínek na jeho znaku: světlý = má ho, prázdný obrys = hledá další.
- **Slova vedle rámečku** (`.companion-said`) nahrazují bublinu, když ho nikdo nevidí: ještě nedorazil, je za HUD nebo mimo obraz. Přejdou tam i uprostřed věty (`isUnread`), když se s nimi jeho jmenovka mezi ostatní nevešla.
- iPad mini (rámeček vlevo): je s ním stavový panel jeden řádek (jméno a úroveň). Nad kartou prvních kroků má páčka 167 px, na 11″ 175 px, na 13″ plných 306 px. Dva kamarádi mimo hru, Toník pod nimi a k tomu karta prvních kroků jí nechají jen 96 px na mini a 141 na 11″, bez karty 194 na mini.
- **Poprvé svítí** (`is-new`): kdo ho právě získal úkolem, vidí rámeček zlatě pulzovat, dokud nezapíská. Při vstupu do hry ne.
- **S kamarádem z družiny ve hře** (`PARTY.hasCompany`) jeho rámeček zmizí: sedí doma a volat ho nejde. Nabídka se zavře hned, rámeček, až dozní jeho rozloučení (`show_s`). Kdo ze hry jen odešel, má rámeček dál, a Toníkův také; vrátí se bez záře nováčka.
- Levý sloupec, velikost rámečku a co kvůli nim ustoupí na nízké stránce, drží pro oba jen `ui/friends/friend-column.css` (`--fold-under`: s družinou pod 780 px, s Toníkem samotným pod 660 px).

## Co říká a kdy

**Odpověď** (`COMPANION_ANSWERS`: zapískání, čekání, odmítnutá země, kamínek, příchod pěšky…) přijde hned, i v boji. **Příležitost** (přítel si sedl, přinesl věc) jde první, až je na něm řada, a po 20 s
propadne. **Těsný boj, nová úroveň a návrat na nohy** na řadu nečekají: stačí klid a 20 s od jeho posledních slov, platí 45 s a nic menšího je nepřebije. Zbytek vybírá, co sedí nejlíp: tvor → místo → počasí → hodina → kdekoli; mezi stejnými náhoda.
**Nová hláška má vždy přednost před tou z minulého večera**, ať je o čemkoli.

| Pravidlo                                                                | Číslo (`balance.companions.talk`)                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| mezi dvěma hláškami aspoň, navíc až o polovinu déle, ať to není hodinky | `gap_s` 90 s, po první hodině večera `late_gap_s` 165 s |
| **tatáž hláška podruhé, i odpověď**                                     | až po `evening_s` 4 h                                   |
| odpověď na kamínek smí zaznít znovu dřív a pauzu nezačíná               | `pebble_again_s` 20 min                                 |
| slova k buchtě a k bochníku, každá zvlášť (pauzu nezačínají)            | `food.words_every_s` 10 min                             |
| tak dlouho prohlížeč ví, co už řekl                                     | `remember_days` 14                                      |
| slova stojí, „Uhni!“ 1,8 s                                              | `show_s` 5 s                                            |
| ticho po boji, rozhovoru, poplachu, okně                                | `calm_s` 6 s                                            |
| tvor stojí za slovo do, když s nikým nebojuje                           | `sight_m` 25 m                                          |

- Co už řekl, si pamatuje prohlížeč (`ronnage.companion.v1.<id postavy>`), večer tedy pokračuje i po obnovení stránky a druhý večer neopakuje první. Když mu na něco dojdou slova, mlčí.
- **Nezačne nic** v boji, po smrti, v rozhovoru a s velkým oknem, když někdo mluví nebo stojí slova kolemjdoucího, při invazi a řetězu, v kouři prohraného řetězu, ve vlastním souboji a když by jeho jmenovku nikdo nepřečetl. Kolemjdoucí zase mlčí, dokud stojí jeho slova.
- „Přišel jsem pěšky“ říká, až když doběhne (do 9 m, nejpozději za 8 s), ne ve chvíli, kdy se objeví. Kdo mezitím padl, slyší o tom, ne o cestě.
- **Úplné ticho** (i odpovědi): „Chvíli mlč“ v nabídce, vypínač „Toník si cestou povídá“ v Nastavení → Zvuk (tentýž stav, `interface.companionWords`, patří k účtu v části `view`, formát 4) nebo ztlumené „Hlasy“. Vypínač je vidět, jen když postava Toníka má.
- Že kořist přinesl on, říká server (`companion_brought`). Klient to nikdy neodhaduje: co leží blízko, sebere postava sama.

**„Uhni!“** (`warning.ts`) je jediné slovo, které zazní vždy. Podle ploch, které klient zná (`FIGHTS.marks.warningAt`): nepřátelská leží pod nohama `warn_after_ms` 0,7 s a postava se nehnula o víc než 0,4 m. Jednou za plochu, jen když jde s přítelem a je do
25 m, a nikdy zároveň se slovem nad lištou (`FIGHTS.word()`). Pauzu mezi hláškami nezačíná.

## Jak přidat hlášku

1. Řádek v `lines` souboru `content/companions/tonik.yaml` (`on` = kdy, `when` = pro koho), text `companion_line.tonik.<id>`, nejvýš 90 znaků, lépe do 75: tři krátké řádky.
2. Hlas: vlídný, suchý, bojí se a přizná to, má hlad, a co u ohně ztratil, se mu po kouskách vrací. Jde **za** hráčem a kdokoli od 2. úrovně ho může mít.
3. Nic neslibuje (boj, ochranu, pomoc), nikdo v ní neumírá, hráče neoslovuje rodem, Popeláře a Blanku nejmenuje bez `quest_done: quest.what_they_burn` a o moři nic bez `quest.last_row`. „Zpátky“ s velkým písmenem je kámen. S Tonkou nikdy v jedné větě.
4. `pnpm content:check`; pravidla hlídá i `tools/content-build/src/companions.test.ts`.

Hláška pro kterékoli místo (`on: any`) musí sedět ve dne i v noci, v dešti, ve městě, na mořském dně i ve chvíli, kdy postava jen stojí.

## Testy

`companions/*.test.ts` (čtyřhodinový večer bez opakování, pořadí, paměť, odpovědi, „Uhni!“), `render/companion/companion-layer.test.ts` (kde je, slova, odchod), `features/sidekick/feature.test.ts` (kdy mlčí, co jde první), záznam `client-companion`.
Obrázky: scény `companion…` v `tools/touch-check` ([touch-tools.md](../touch-tools.md)), celá cesta přes skutečný server E2E `companion`.
