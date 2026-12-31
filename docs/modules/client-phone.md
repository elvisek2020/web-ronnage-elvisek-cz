# Telefon (`apps/client/src/ui/touch/phone`)

> Hotová podoba pro vydání: svět, okna, uvítání, lobby, klávesnice i návrat po zamčení ([ADR 0105](../adr/0105-a-phone-has-its-own-layout.md)). Jak sedí v ruce, řekne až skutečný telefon.

## Účel

Hra na telefonu, vždy naležato. Přednost má výhled do světa: střed stránky je volný, co se čte, stojí v jedné řadě nahoře, co se mačká, leží
v dolních rozích. Tablet ani počítač o tom nevědí.

## Kdy platí

`input/phone-mode.ts` rozhodne jednou při startu: zařízení do ruky (`isTablet`) a kratší strana **obrazovky** pod 600 bodů. Ne okna, jinak by se malé okno iPadu tvářilo
jako telefon. V CSS je to `html.is-phone`, v kódu `isPhoneMode()`, pro zkoušky `?phone=1|0`. Telefon je vždy i v dotykovém režimu
([client-touch.md](client-touch.md)), ten tu platí celý.

Každé pravidlo stylu začíná `html.is-phone` nebo patří prvku, který jinde nevzniká; hlídá `touch-css.test.ts`. Styly se načítají jako poslední.

## Co je kde

Každý díl obrazovky světa má řádek v `parts.ts` (`PHONE_PARTS`). Záznam klienta (`app-trace.test.ts`) projde všechny scény a **odmítne díl, který místo nemá**; přesné rozměry deseti
stránek naležato (od 956 × 440 po 812 × 265 a 640 × 280) počítá z listů stylů `parts.test.ts`: nejméně 44 bodů, mezi kruhy 12, v řadě nahoře se nic nedotkne a vlastní postava zůstane volná.

| Místo            | Co                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| vlevo nahoře     | tlačítko nabídky (`drawer.ts`), úroveň, zdraví a mana, pod nimi sledovaný úkol se šipkou, vedle vlastní účinky                |
| uprostřed nahoře | cíl: jméno, úroveň, zdraví, sesílání; pod ním řada: výpadek spojení, události, „Uhni!“, krátká oznámení, u kamene „Cestovat“  |
| vpravo nahoře    | chat (zavřený, s počtem nepřečtených) a mapka, ťuknutí ji otevře; pod tlačítkem chatu, co dělá moře                           |
| vlevo            | pod úkolem přátelé a Toník (dva pod sebou, třetí vedle), první kroky, pozvání do družiny                                      |
| vlevo dole       | páčka                                                                                                                         |
| vpravo dole      | Útok 76 bodů, tři dovednosti 58, vnější oblouk 50 až 52: vzít nebo promluvit, další cíl, jedna dovednost navíc a oba lektvary |
| vedle nich       | „Celá lišta“: všech deset míst obou stránek, zůstane otevřená do dalšího ťuknutí, vedle ní „Sednout“ a „Zastavit“             |
| dole uprostřed   | vlastní sesílání, cesta kamenem, vpravo před tlačítkem lišty získané věci                                                     |

**Malé stránky** mají tři výjimky: pod 312 bodů výšky (malý iPhone s řadou karet) je mapka 72 bodů, lektvar many stojí vlevo od „dalšího cíle“, moře má jeden řádek vedle léčivého lektvaru a krátké slovo v boji nahradí řádek události;
pod 680 bodů šířky (malý Android) jsou užší vlastní ukazatele a rámečky přátel; pod 830 stojí „⋯“ hráče pod křížkem cíle, ne vlevo od rámečku.

**V boji nic nezakryje postavu, její cíl ani plochu na zemi:** událost je jen řádek, „Uhni!“ stojí nahoře (a co by překáželo, zatím zmizí), vlastní jmenovka se neukazuje a cizí, která by ležela
přes postavu, také ne (`nameplate-declutter.ts`).

- **Vnější oblouk** (`outer-arc.ts`, výběr `outer-places.ts`): podržení ukáže tutéž kartu jako u tří vnitřních a volba zůstane v zařízení (`ronnage.phone_arc.v1.<postava>`). Dovednost navíc je
  jinak ta, která léčí, nebo první na nepřítele. Co jen zesílí vlastní rány, hra sama nikdy nenabídne, hráč si to tam dát smí. Karta je naležato: vlevo co dovednost dělá, vpravo všechny ostatní bez posouvání.
- **Zásuvka** tlačítka okna nevyrábí znovu, přestěhuje `.hud-menu` a `.hud__toprow`. Co do té řady přidá jiná funkce, je tu samo. Tečka na tlačítku = plný batoh nebo úkol k odevzdání, červená = spojení.
- **Výpadek spojení** ukáže řádek nahoře po celou dobu, kdy stav není `connected` (i `connecting` a `disconnected`). Je to stavový řádek z panelu, který jinak telefon skrývá.
- Velikost rozhraní z účtu tu neplatí (vždy 1) a nepřepisuje se. Totéž platí pro zavřený chat.
- **Kamera** (`input/phone-camera.ts`) stojí tím blíž, čím je stránka nižší (0,035 m na bod, 11,5 m při 330), takže postava je všude stejně velká, asi 50 bodů. Roztažení dvěma prsty platí dál, klávesnice nic nemění.
- **Jmenovky** jsou jednořádkové: u tvora úroveň vedle jména, u člověka kresba role. Koho osloví kulaté tlačítko, má jmenovku zlatou, slovo „Promluvit“ tu není.
- **Mapka** má 84 bodů (na nejnižší stránce 72) a kreslí z lidí jen ty, kterých se týká běžící úkol, žádné obchodníky ani totemy. Celé město je v mapě.
- **U cestovního kamene** je jediné tlačítko „Cestovat“, které otevře mapu s kameny.
- **Chat:** všech šest karet je vidět, nepřečtené je tečka, nabídku hráče otevře ťuknutí kamkoli na jeho řádek. Smrt chat i klávesnici zavře.
- **Páčka** začíná 24 bodů od kraje a 20 od spodku, i na telefonu bez bezpečných okrajů: kraj patří gestu „zpět“. Poprvé je celá její plocha obtažená. Běh má páčka sama, když se vychýlí víc.
- **Okno je vždy list přes celou stránku** (`phone-windows.css`), vlastní zdraví zůstává jako tenká čára na horním okraji.
- **„Na lištu“** otevře obrázek celé lišty (`place-picker.ts`): ťuknutí na místo tam věc položí, „Uvolnit místo“ ho vyprázdní. Tažení z knihy ani batohu tu není,
  lišta leží pod oknem.

## Okna

Okno ve světě i panel nad ním je list přes celou stránku (`phone-windows.css`): nahoře jedna řada s názvem a křížkem 44 bodů, pod ní obsah, který posouvá jeden prst. Malé zůstávají jen otázky a výběr místa na liště.

- **Přes otevřené okno** nic ze světa neleží, události a názvy míst počkají. Krátká slova stojí v hlavičce vedle křížku (v obchodu místo věty obchodníka), splněný úkol také. Pozvání do družiny vidět zůstává, má svůj čas.
- **Úkoly:** odměna stojí vpravo vedle názvu a cílů, je vidět bez posouvání. Obrázek mapy tu není, cestu říká řádek a „Ukázat na mapě“.
- **Obchod a truhla:** pole na počet má 44 bodů, na úzkém telefonu ustoupí „1×“. Hledání, „Srovnat“ a zlaťáky truhly jsou jedna řada dole.
- **Postava:** popis věci leží jen přes čísla (`phoneTooltipWidthOver`), místa výbavy vedle nich zůstanou volná.
- **Nastavení** nenabízí stavový panel ani kompas (`interfaceToggles`). Tabulky kláves a natáčení kamery za klávesami se ukážou až po první stisknuté klávese (`html.has-keys`).
- **Stará lampa:** tlačítka odpovědi jsou pořád vidět, posouvají se slova nad nimi.
- **Správa hry** je použitelná, ne hezká: záložky i druhy předmětů jsou řady, které se posouvají do strany.
- Na výšku stojí dvě tlačítka panelu pod obsahem, vedle názvu se nevejdou.

### Mapa

`map-drawer.ts` a `phone-map.css`: malba sahá ke všem krajům stránky, tlačítka leží na ní. Kameny, sledované úkoly a sbalená legenda jsou v zásuvce „Kameny a úkoly“, u cestovního kamene se mapa otevře rovnou s ní.
Celá zóna je tu poloviční proti tabletu, proto se mapa otevírá v měřítku (1,5 bodu na metr), ne na trojnásobku, a jde přiblížit dvakrát víc. Dva prsty ji přiblíží i posunou (`pinchView`), jen na telefonu.

## Uvítání

Mezi „Hrát“ a „Jak chceš hrát?“ telefon jednou řekne, že se RonnAge nejlíp hraje na počítači nebo iPadu (`welcome.ts`, obrazovka `phone_welcome`): obrázek sdíleného odkazu
(`share.jpg`), „Hrát tady na telefonu“, „Poslat odkaz do počítače“ a „Hlavní nabídka“. Rozhoduje jen `isPhoneMode()`, tablet ani počítač ji neuvidí nikdy (`welcome.test.ts`).

- Přečtená je až stiskem „Hrát tady na telefonu“ (`ronnage.phone_welcome.v1`, jen v zařízení). Kdo je přihlášený, jde rovnou do hry. Totéž i s tlačítkem je znovu v „O hře“.
- Odkaz (`send-link.ts`) je vždy začátek hry, nikdy adresa otevřené stránky: v té může být token z e-mailu. Jde přes `navigator.share`, jinak do schránky, a když nejde nic, ukáže adresu
  k opsání. Zavřené sdílení není chyba, a že odkaz někam došel, hra netvrdí.

## Před světem

- **Úvodní nabídka** naležato pod 340 bodů výšky řadí tlačítka pod hlavním po dvou, aby se vešla i s poznámkou o ikoně. Vpravo zůstává pruh pro „Novinky“ a verzi hry, a co se přesto nevejde, jde posunout.
- **Naležato** (`phone-lobby.css`): postava vlevo, volby vpravo, jméno a hlavní tlačítko vždy na očích. „Povolání“ a „Vzhled“ jsou dvě záložky (`create-tabs.ts`).
- **Na výšku** platí úzká stránka tabletu, jen logo ustoupí dvěma kulatým tlačítkům a řádek s účtem verzi hry.
- **Ikona na ploše** má na iPhonu vlastní slova (`installHint` = `iphone`) a na úvodní obrazovce se ozve až po první hře (`played.ts`, `ronnage.played.v1`). Kroky jsou ověřené v Safari simulátoru:
  naležato Sdílet a dole „Přidat na plochu“, na výšku je ještě za „Zobrazit další“.

## Klávesnice a texty

- **Naležato zbude nad klávesnicí jen 92 bodů, s řadou karet 42** (iPhone 18 Pro Max, Safari v simulátoru: klávesnice s lištou a návrhy slov 288, bez návrhů 244; na výšku 345). Klávesnice se
  tu pozná od 30 % výšky stránky (tablet má pevných 200 bodů) a stránka se kvůli ní neposouvá.
- **Nejmenší změřená stránka je 844 × 280** (iPhone 17e, Safari s řadou karet v simulátoru; telefon s obrazovkou 812 × 375 bude mít asi 265). Okna na ní fungují, ale textová klávesnice ji zakryje celou a pole není vidět,
  s tím stránka nic neudělá. Číselná nechá 45 bodů. Hra proto po takové klávesnici (zbylo méně než 30 bodů) řekne, co pomůže (`blind-note.ts`): před světem otočit telefon na výšku nebo zavřít karty, ve světě zavřít karty.
  Jednou tady a jednou tam, na 12 s nebo do křížku.
- `phone-keyboard.css` proto nechá jen pole, do kterého se píše, a co se k němu vejde: od 108 bodů i záložky formuláře a hlášku, pod nimi (`html.kb-one-row`) jednu řadu polí s popisky a tlačítkem,
  pod 64 (`html.kb-field-only`) řadu bez popisků, ty má pole v sobě. V chatu zbývají celé řádky, jeden až tři, nebo žádný.
- **Odeslání formuláře klávesnici zavře** (`endWriting`), jinak by nebylo vidět, co je špatně. Jméno postavy nemá návrhy slov (`autocorrect="off"`), vzaly by polovinu místa.
- Písmo polí má 16 bodů, jinak by Safari stránku zvětšilo, a `text-size-adjust: 100%`, jinak by naležato zvětšilo dlouhé řádky.
- `phone.<klíč>` má přednost před `touch.<klíč>` a před `<klíč>`. Texty jsou v `cs.phone.yaml` a `cs.phone-bar.yaml`; test `phone-words.test.ts` hlídá, že žádný neposílá na
  místo, které telefon nemá, a že první krok je jedna věta o nejvýš 70 znacích.

## Na výšku

Ve světě se hraje naležato, na telefonu i na **tabletu** (rozhodnutí majitele, 30. 12. 2026). Na výšku stránku zakryje „Otoč telefon naležato“, na tabletu „Otoč tablet naležato“
(`turn-sign.ts`), hra pod ním běží dál. Rozhoduje natočení zařízení, ne tvar okna: polovina iPadu ležícího naležato výzvu nemá. Počítač s dotykovou obrazovkou také ne.

Kde to prohlížeč dovolí (Android), otočí se telefon sám po vstupu do světa a tablet tlačítkem „Otočit“. Safari na iPhonu ani iPadu to neumí. Obrazovky před světem jdou i na výšku.
Kdo jednou odpověděl, že to neumí (`NotSupportedError`), tlačítko „Otočit“ už nemá.

**Celá obrazovka** (`full-page.ts`): Android ji pro svět zabere sám. Když skončí (tažení od kraje, hovor), dole uprostřed stojí 12 s „Zpět na celou obrazovku“, na pozadí se čas nepočítá.
Potom zbývá přepínač v Nastavení.

## Návrat po zamčení

Telefon se zamyká a volá pořád a mrtvé spojení často nikdo neohlásí. `ZoneConnection.pageSeen` se proto po návratu zeptá (jen `handheld`, tablet a počítač se nemění):

| Co je                                         | Co udělá                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| spojení do 2,5 s odpoví                       | nic                                                                     |
| neodpoví                                      | vezme ho za ztracené, stav je hned „obnovuji“ a SDK hledá své místo     |
| hledá ho SDK, pryč do 20 s                    | nechá ho, na telefonu to zkouší nejdéle po 1 s (jinde po 5 s)           |
| pryč déle než 20 s, místo na serveru už není  | hned nový vstup s `resume: true`                                        |
| server při něm odpoví 4006 do 12 s po návratu | zkusí to znovu: server si ještě nevšiml konce vlastního starého spojení |
| 4006 i potom, nebo kdykoli ve hře             | konec jako jinde, postavu nikomu nevezme                                |

**Zastaralá stránka:** hlášení má na telefonu tlačítko „Načíst novou verzi“, ikona na ploše jiné obnovení nemá. Tablet a počítač mají dosavadní text.

## Jak to zkoušet

`tools/touch-check` (`phone.mjs`: obrazovka, prohlížeč i okraje telefonu, scény `phone-…`, prsty přes `--fingers`, seznamy a pole pod klávesnicí přes `--sheets`) zná stránky `phone-tabs`, `phone`, `phone-home`, `phone-small`, `phone-android`, skutečné Safari `tools/ipad-sim` zařízení `phone` a `phone-small`.
Naležato zbývá v Safari jen 326 až 376 bodů výšky a po stranách 47 až 62 bodů, které patří telefonu. Na výšku `tools/ipad-sim` na telefonu ťuká o spodní lištu Safari (98 bodů) níž, než má.

**Data** (Chrome, 31. 12. 2026, střední kvalita, postava v Lipovci, prázdná paměť prohlížeče): od otevření stránky po svět 21 MB souborů hry a zvuků, z toho 8,2 MB zvuky a hudba a 3,2 MB tvorové.
Na mobilních datech je to hodně, nic se s tím zatím nedělá. Ostrost, zahřívání a baterii ukáže až skutečný telefon.
