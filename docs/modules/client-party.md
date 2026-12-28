# Družina na obrazovce (D1)

> Část klienta, ne modul simulace. Rozhodnutí [ADR 0099](../adr/0099-a-bond-without-a-leader.md), kontrakty a kdo co vlastní [D1](../milestones/D1.md) (§4.2 zprávy, §4.7 klient), pravidla a server
> [party.md](party.md). Hostitel funkcí: [client-host.md](client-host.md).

**Stav:** hotové a vzhůru s obsahem. Když `bakedPartyRules()` vrací `null` (`balance.party.enabled: false`), funkce má jen čtenáře zpráv: žádné tlačítko, řádek nabídky ani klávesa v seznamu.
Kdo je vzhůru sám, vidí navíc jediný čtverec: vchod do okna.

## Soubory

| Soubor (`apps/client/src/`)            | Co dělá                                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `features/party/feature.ts`            | zapojení: zprávy, co se posílá, `Esc`, klávesa, mapy, řádky nabídky hráče; `public.ts` token `PARTY` (s kým se sejít, je-li někdo z družiny ve hře) |
| `party/party-store.ts`                 | co server řekl, s časy téhle stránky; kde kdo je mezi dvěma zprávami; čisté                                                                         |
| `party/frame-model.ts`                 | co říká rámeček, co nabídne jeho nabídka, která věta stojí vedle; čisté                                                                             |
| `party/own-body.ts`                    | úroveň vlastního těla ve srovnaném kroku pro ty, kdo nejsou funkce (barvy obtížnosti, okno Postava); stav modulu                                    |
| `party/memory.ts`                      | s kým postava šla (`ronnage.party.v1.<id>`, půl hodiny), pro návrat po restartu serveru                                                             |
| `party/seats.ts`                       | barva člena podle místa ve svazku, první písmeno jména                                                                                              |
| `ui/party/frames.ts`, `friend-menu.ts` | rámečky a věta vedle nich; nabídka rámečku; `own-hold.ts` podržení prstem, pravé tlačítko                                                           |
| `ui/party/invite-card.ts`              | karta pozvaného                                                                                                                                     |
| `ui/party/entry-button.ts`             | vchod do okna, obálka čekajícího pozvání                                                                                                            |
| `ui/party/party-window.ts`, `.css`     | okno Družina: kdo jde se mnou, kdo právě hraje                                                                                                      |
| `ui/party/party.css`                   | všechno ostatní v HUD                                                                                                                               |
| `ui/nav/friend-draw.ts`                | značka kamaráda na minimapě a atlasu; `ui/atlas/atlas-friends.ts` jména na atlasu                                                                   |
| `ui/chat/player-menu-rows.ts`          | řádky, které do nabídky hráče přidává někdo mimo chat, otázka před „Blokovat“ a šeptání zvenku                                                      |
| `chat/system-lines.ts`                 | řádky serveru (`system_msg`) pro funkci, jejíž řádky mají být vidět i se složeným chatem                                                            |
| `input/party-key.ts`                   | klávesa akce `party` (`P`), vlastní posluchač jen vzhůru                                                                                            |

## Vchod a okno

- **Vchod** je čtverec vedle tlačítka zvuku (`WorldHud.mountTopRow`), ne řádek pod stavovým panelem, jak ho měl návrh: tam by posunul kartu prvních kroků i chat každému, kdo hraje sám.
  Pod 900 px místní šířky by zasahoval do kompasu, proto stojí o řádek níž vedle stavového panelu (`--party-under`), s vypnutým panelem ustoupí slova „Herní nabídka“. U správců se počítá do `--row-short`.
- Zlatý = postava někoho má, obálka s pulzem = čeká pozvání.
- **Okno** je velké okno hostitele (`party`): svět za ním běží a neztmaví se, `F` patří světu. Otevře ho vchod a `P`, zavře `P`, `×`, `Esc`, jiné velké okno, nový `self` a jiná místnost.
  Shora dolů: čekající pozvání, členové s „Vyřadit“ (jen u toho, koho pozvala tahle postava) a „Odejít“ s otázkou, pak **Kdo právě hraje**. Klepnutí na celý řádek zve, jméno se nikdy nepíše.
  Seznam se ptá při otevření, tlačítkem a každých 15 s; plná družina ho nemá. Pozvaný řádek stojí, dokud nepřijde odpověď.
  Kdo už družinu má, toho pozvat nejde: stisk řekne, že může pozvat on, a má-li ji každý v seznamu, stojí to nad ním místo úvodních slov.
- Druhá cesta je **nabídka hráče** (podržená postava, „⋯“ u cíle, jméno v chatu): „Pozvat do družiny“ stojí první, i u hosta. U člena tam je místo toho „Pomoct v boji“, krok a „Sejít se“, když zrovna jdou.
  **„Blokovat“ se u člena nejdřív zeptá** (`setBlockQuestion`), protože tím postava z družiny odejde, a od řádků družiny ho dělí mezera.
- Klávesy v okně: `Tab` a ↑/↓ tlačítka, `Enter` a mezerník jen na tlačítku.

## Karta pozvaného

- Nahoře uprostřed, pod kompasem, nápisy událostí i rámečkem cíle; dvě tlačítka po 48 px a pruh, který ubývá. **Nikdy nebere fokus a neposlouchá žádnou klávesu**, a prvních 400 ms ani prst: mohla se objevit pod ním.
- **V boji** (`Me.fighting`) je z ní jen obálka ve vchodu a otevře se po poslední ráně. Ťuknutí na obálku ji otevře hned.
- S otevřeným oknem Družina karta není, pozvání je první v okně.

## Rámečky

236 × 52 px, jeden na každého, první v levém sloupci (`placeFriendFrame`, `ui/friends/friend-column.{ts,css}`; na nízké stránce pod nimi stojí Toník, když žádný člen není ve hře, jinde je vpravo pod úkoly, [client-companions.md](client-companions.md)). Barva levého okraje a jména je barva člena všude: na mapách, na kompasu i na jmenovce ve světě.

- Povolání, jméno, úroveň („20 → 4“ ve srovnaném kroku), zdraví, mana, **jedno znamení** na znaku povolání. `away`, `lost` (s vteřinami) a `fell` mají slova místo pruhů.
- **V dohledu platí stav zóny** (zdraví, pád, sezení), jinak `party_state`. Mimo dohled přibude šipka podle kamery a metry.
- Pod 30 % zdraví červený okraj, bez zvuku. Zlatý obrys = s tímhle členem jde postava srovnaným krokem.
- **Ťuknutí vybere** (`PlayerActions.select`); mimo dohled není koho, otevře se nabídka. **Podržení, pravé tlačítko a „⋯“ otevřou nabídku**, proto rámeček nemá `title`.
- **Nabídka** není překryv: vedle ní jde dál chodit a bít. Zavře ji volba, stisk jinde (který platí i tam), `Esc` (dřív než okna) a odchod člena. Co teď nejde, je ztlumené a po stisku řekne proč; rozhoduje server.
  Vteřiny „Sejít se“ přepisují jen text, nikdy prvek pod prstem.
- **„Pomoct v boji“** je první, dokud má kamarád v dohledu za cíl živého tvora: vybere ho a zaútočí na něj. Podíl má jen ten, kdo se do tvora pustí, a každý by jinak vzal toho nejbližšího; host nemá ani `/assist`. Ze stejného důvodu dává
  „Další cíl“ (`Tab`) tvory, na které jde kamarád v dohledu (`TabCandidate.hunted`), hned za ty, kteří útočí na postavu. Kdo právě řekl ano, čte to jako první zprávu (`ui.party.begun`).
- **„Sejít se“** se do `meet.near_m` od kamaráda nenabízí: ušlo by pár kroků a deset minut by odpočívalo.
- Pod 660 px výšky (iPad mini) je nabídka kratší, aby končila nad vlastním zdravím: bez vysvětlení kroku a s dvojicemi v jednom řádku.
- **Šest pokřiků** je přímo v nabídce: v dohledu bublina nad hlavou, jinak čtyři vteřiny na rámečku, vždy řádek v Deníku. „Sem!“ je minutu na mapách volajícího vidět všem ostatním jako kotouč s „!“. Zvuk ani hlas nemají.

### Věta vedle rámečků

Říká, proč srovnat krok (`stepNote`), jen do `step.range_m` a mimo srovnaný krok. Ptá se samotné odměny (`carriedFactor`), takže o ní nikdy nelže: slabší čte, že má méně zkušeností a **kdo** s tím co udělá, silnější má rovnou
tlačítko „Srovnat krok“ a co to s ním udělá. Křížek ji schová, dokud svazek trvá. S vybraným cílem není vidět.

### Místo na malém iPadu

Na 11″ (702 px) se dva rámečky, karta prvních kroků a páčka pod celý stavový panel nevejdou. Pod 780 px výšky ho proto s družinou tvoří **jeden řádek**, jméno a úroveň (`--friends-low`, `--friends-fold` ve `friend-column.css`; spojení, které
vypadlo, svůj řádek má dál). Změřeno na obrázku: páčce zbylo i s kartou prvních kroků 200 px, bez ní 240. Na počítači se neskládá nic, ustoupí chat.

## Srovnaný krok

Vlastní tělo má jinou úroveň, ale `Level` ne. `conLevel(úroveň)` z `party/own-body.ts` se ptají **jen barvy obtížnosti**: jmenovky tvorů (`render/mobs.ts`), rámeček cíle (`mobConBand`), minimapa, atlas. Dovednosti, úkoly, obchod
i lektvary berou dál `me.level`. Za úrovní ve stavovém panelu stojí „→ 4“ a okno Postava řekne, proč jsou čísla nižší (`ui.party.step_sheet`).

## Mapy

`NavHud.setFriends(zdroj)`: zdroj se ptá při každém překreslení, bez svazku je `null` a na mapách se nic nemění. Kotouč s prvním písmenem (barva to nikdy neříká sama), na okraji minimapy s hrotem, na atlasu se jménem,
na kompasu od 40 m s metry (po cíli úkolu a události; ustoupí dvakrát dřív než ostatní značky a ze dvou kamarádů u jednoho kraje je vidět i s metry ten bližší). V dohledu platí místo ze stavu a obyčejná tečka hráče zmizí; mezi zprávami kotouč klouže. Kdo je na vrcholu Hlásky, stojí u oblouku (`archBehindWhich`). Klik nic nedělá (ADR 0061).
Jmenovka člena ve světě v davu nikdy nezmizí (`PlayerFigures.setFriends`).

## Odpojení, restart

Po `self` stará podoba stojí 2 s; server do té doby svazek i kartu řekne znovu, jinak skončily. Když svazek skončil takhle a jména nejsou starší než `remember_s`, odejde jednou `party_again` a hráč o vteřinu později čte, na koho se čeká; odmítne-li ho server (`expired`), jména se zapomenou a hráč nečte nic.
`party_state {own: null}` a „Odejít“ jména zapomenou: kdo se rozešel, nikoho zpátky nevolá.

## Host

Host zve, je zván, volá i chodí jako každý. Nemá jen „Šeptat“. O tom, že je někdo host, klient nic neví a neříká.

## Testy a kontrola pohledem

`party/*.test.ts`, `input/party-key.test.ts`, `ui/nav/friend-marks.test.ts`; záznamy klienta `client-companion-party.txt` (s Toníkem), `client-party.txt` (rámečky, krok, setkání, restart), `client-party-window.txt` (okno, karta), `client-party-touch.txt` (podržení, nabídka hráče).
Obrázky: scény `party…` v `tools/touch-check` nad obsahem, kde je svazek vzhůru ([touch-tools.md](../touch-tools.md)).
