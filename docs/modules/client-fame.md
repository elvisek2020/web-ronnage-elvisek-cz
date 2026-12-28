# Síň slávy (M4.19)

> Část klienta a jedna trasa HTTP API, ne modul simulace. Rozhodnutí: [ADR 0065](../adr/0065-hall-of-fame.md), zadání:
> [docs/milestones/M4.19.md](../milestones/M4.19.md) §7. Díly okna: [client-ledger.md](client-ledger.md).

Okno „Síň slávy“ ukazuje nejlepší živé postavy hráčů na třech záložkách: Zkušenost, Úkoly
(bez denních zakázek), Objevy. Vlastní postava je vidět vždy, i když je mimo prvních padesát.

Od verze 20261224.1400 se otevírá **u vyřezávaných totemů**, které stojí v každé osadě (přání majitele). Položka v herní
nabídce i s klíčem `ui.fame.menu_item` zmizela, klávesu okno nemá.

## Soubory

| Kde      | Soubor                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protokol | `packages/protocol/src/hall-of-fame.ts` (tvar odpovědi, `HALL_OF_FAME_LIMITS`: 50 řádků, 60 s)                                                                                                                                   |
| Server   | `src/fame/service.ts` (mezipaměť, pořadí), `src/http/hall-of-fame-routes.ts`, `src/persistence/hall-of-fame.ts`                                                                                                                  |
| Klient   | `fame/fame-model.ts` (čisté: řádky a věta pod seznamem), `ui/fame/fame-window.ts` (okno), `ui/fame/fame-hud.ts` (otevření, zavření, klávesy), `ui/fame/fame.css`                                                                 |
| Totem    | `fame/totems.ts` (seznam z mapy), `fame/totem-visit.ts` (klávesa, cesta, odchod; čisté), `render/fame-totems.ts` (kresba), `render/totem-plates.ts` (jmenovka, klik; vrstva `totems`), `ui/nav/totem-mark.ts` (značka na mapách) |
| Mapa     | rekvizita `fame_totem`, `tools/map-gen/src/totems.ts` ([maps.md](../maps.md#totemy-síně-slávy))                                                                                                                                  |
| Napojení | `features/fame/feature.ts` ([client-host.md](client-host.md)): klik, `F`, zásah, otevření u totemu; `ApiClient.hallOfFame`                                                                                                       |
| Texty    | `content/i18n/cs.fame.yaml`, povinné klíče `tools/content-build/src/fame-i18n-keys.ts`                                                                                                                                           |

## Server

- `GET /api/hall-of-fame?character=<uuid>`: Bearer (token bota = 401), ověřený e-mail (jinak 403 `email_not_verified` jako
  u postav: jména hráčů vidí jen ten, kdo smí hrát; host hraje bez e-mailu, proto čte také), 20 za minutu na účet, špatné id = 400.
- **Jeden dotaz nejvýš za 60 s** pro všechny; kdo přijde během něj, čeká na tentýž. Když selže, platí stará čísla
  (`ageS` roste) a databáze se zkusí znovu nejdřív za 10 s. Bez jediného úspěšného čtení je odpověď 500.
- Pořadí počítá server v paměti: zkušenost podle úrovně a XP, ostatní podle počtu. **Stejný výsledek = stejné místo**
  (1, 2, 2, 4); mezi stejnými stojí dřív ten s vyšší úrovní. Kdo nemá žádný úkol nebo objev, v té síni není.
- Chybí boti, zabanované účty a smazané postavy, správci hry ne. `own` dostane jen majitel postavy, host nikdy (pod seznamem čte, že se zapisují jen hráči s účtem); id účtu ani postavy
  z procesu nikdy neodejde.

## Okno

- Okno světa v `.hud__character-slot` jako rozhovor, obchod a Úkoly, **ne překryv**: svět běží, WASD, klik do světa, lišta i `F` patří hře.
  S oknem Postava, Úkoly, knihou dovedností, rozhovorem a obchodem se vylučuje. Server se ptá jednou za otevření, po chybě
  je tu „Zkusit znovu“.
- Rám a list jsou z `ui/ledger`. Okno stojí **vpravo vedle sloupce minimapy** jako okno Postava, aby na velké obrazovce zůstala vidět postava
  i totem (`viewShiftFor`); na 1280 × 720 prostředek zakryje jako obchod.
- **Zavření** podle pravidel rozhovoru ([npc.md](npc.md)): `Esc` (v pořadí hned za Úkoly) a křížek zpět do světa, zásah i minutý úder
  (oznámení „Čtení přerušil útok.“; ne v super režimu s nekonečným zdravím), vlastní útok a dovednost na nepřítele (hned při použití, ne až zásahem), cesta kamenem, smrt, nový `self` nebo místnost
  a odchod dál než `leaveRangeM` (6 m). Kdo jen popojde, čte dál. Lektvar, sezení, chat, léčení ani dobíhající tiky vlastní dřívější dovednosti okno nezavřou.
  Které údery končí čtení, říká čistá funkce `readingEnds` (`fame/totem-visit.ts`).
- **Klávesy okna:** `Tab`, ←/→ záložky, ↑/↓, `PageUp`, `PageDown`, `Home`, `End` seznam, `Enter` tlačítko s fokusem, mezerník jen na tlačítku. Fokus začíná na
  záložce, píšícímu do chatu ho okno nevezme a po zavření se vrátí stránce.
- Místa 1–3 mají věnec (`wreath` z `ui/quests/completion.ts`: zlatý, světlý, zelený). Vlastní řádek leží na zeleném plátně
  a při posouvání zůstává u kraje seznamu (`position: sticky`); mimo prvních padesát je pod seznamem.
- Věta pod seznamem říká vlastní místo, nebo proč ho postava nemá (nová postava, žádný úkol, žádný objev, zatím jediná).
- „Čísla se obnovují zhruba jednou za minutu“ stojí v okně vždy. `ageS` z odpovědi okno neukazuje: je to jen stáří dotazu, postava
  ve hře se ukládá také jednou za minutu.

## Totem

- **Kresba** (`render/fame-totems.ts`, bez souboru): dřevěný sloup 3,7 m na kamenné patě, tři patra s vavřínovými věnci v barvách okna (nahoře zlatý
  s I, světlý s II, zelený s III, **na všech čtyřech stranách**, k totemu se chodí odkudkoli), nahoře lipový list ze dvou zkřížených desek, u paty dvě svíčky. V noci na `medium`
  a `high` slabé teplé světlo, kaluž světla na zemi a dřevo, které odspodu teple prosvítá (`warm` u pater; silnější bodové světlo by kreslilo ve vzduchu halo). Do 55 m
  od kamery vyřezávaná podoba (asi 6 500 trojúhelníků, jedno kreslicí volání), dál a na `low` prostá (asi 1 300) se stejným obrysem, barvami i čísly míst.
  Není to městská rekvizita: `townBoxOf` by podle ní protáhl město přes celou zónu.
- **Jmenovka** „Síň slávy / Vyřezávaný totem“ do 40 m jako u lidí a kamenů, s `F Přečíst jména`, když by ho klávesa teď otevřela. Je to [vrstva 3D světa](client-host.md#vrstva-3d-světa), kterou
  přidává `features/fame`. Id `−300 − index` (`PICK_IDS.totem`) nikdy nejde na server. Při rozhovoru, obchodu, Úkolech a otevřené síni slávy je skrytá
  (`hidesPlates` okna, `WorldView.setPlatesHidden` pro lidi i vrstvy naráz) a v boji také, aby neležela přes postavu; na sloup jde kliknout pořád. Když ji zakryje HUD, uhne nejdál těsně vedle
  úzkého sloupu (`slide.widthM` 0,8 m) nebo pod jeho patu, nikdy k cizímu stánku ani přes vlastní postavu; bez místa zmizí, jen výzva s klávesou zůstává vždy.
  Pod spodní okraj okna, které sahá až pod patu sloupu, nejde nikdy (`freePlace`): bývá půl obrazovky daleko.
- **Klik** levý i pravý, na sloup nebo na jmenovku. Do 2,5 m (`talkRangeM`) se okno otevře hned, z dálky postava dojde na 1,5 m obyčejným `move_to`
  a okno se otevře po příchodu; jakýkoli jiný vlastní záměr cestu zapomene (`TotemVisit.cancelIntent` přes `otherIntent` hostitele). Server o tom neví: okno jen čte veřejný seznam,
  není co hlídat. Kdo dojde nebo stiskne `F` v běhu, zastaví se jako u rozhovoru.
- **Přednost:** klik bere totem jen tam, kde není živý tvor, člověk, kořist, předmět úkolu ani jejich jmenovka; před mrtvým tvorem a před hráčem, který stojí za
  ním, platí totem (vrstva s předností `last`, `lastTakesClick`). `F`: vlastní kořist → předmět úkolu na dosah → člověk → totem do 5 m, nebo předmět úkolu s viditelným popiskem, podle toho, co je blíž →
  ostatní kořist.
- **V boji** (dokud `run_state` drží zámek běhu, 4 s po posledním úderu) klávesa patří boji. Klik na totem i klávesa do 2,5 m od něj řeknou „V boji se jména číst nedají.“; leží-li do 12 m
  kořist, klávesa ji sbírá jako jindy (`TotemVisit.refusedInFight`).
- **Pohled:** postava se u otevřeného okna otočí k totemu, jakmile se zastaví (`WorldView.lookAt`, `SelfGaze`).
- **Mapy:** kotouč se třemi puntíky na sloupku na minimapě a od přiblížení 2× v prozkoumaných místech atlasu, bublina „Síň slávy / Vyřezávaný totem“, v legendě skupina Místa.

## Testy

`apps/server/test/hall-of-fame.test.ts` (pořadí, mezipaměť, selhání), `http-hall-of-fame.test.ts`, `hall-of-fame.db.test.ts`
(koho dotaz bere), `fame/fame-model.test.ts`, `ui/fame/fame-window.test.ts` (okno i klávesy), pravidla stylu `ui/ledger/ledger-css.test.ts`.
Totemy: `fame/totem-visit.test.ts` (klávesa, cesta, odchod, konec čtení), `render/self-gaze.test.ts`, `render/fame-totems.test.ts` (kresba proti kolizím skutečné mapy), `util/targeting.test.ts`,
`tools/map-gen/src/totems.test.ts` (místa, odstupy, beze změny ostatních buněk), E2E `fame` (dojde k totemu v Lipovci a přečte jména přes API; běží bez prohlížeče,
takže **samotné okno neotevírá**). Zavírání okna z `App` (smrt, cesta, nová místnost, jiná okna) hlídá jen ruční průchod hrou.
