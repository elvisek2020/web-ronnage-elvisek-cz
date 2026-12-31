# Ovládání prsty (`apps/client`, M6.7)

> Část klienta, ne modul simulace. Zadání, dráhy a kdo vlastní který soubor: [M6.7](../milestones/M6.7.md). Nástroje, které prsty
> zkoušejí: [touch-tools.md](../touch-tools.md). Co dělá Safari samo od sebe a ikona na ploše: [client-shell.md](client-shell.md#prsty-a-prohlížeč).

## Účel

Hra jde na iPadu hrát bez klávesnice a myši. **Jedno pravidlo pro všechno: ťuknutí věc udělá, podržení (0,4 s) o ní řekne, podržení
s tažením ji nese.** Dva tažené prsty otáčejí kamerou, roztažením a sevřením ji přiblíží a oddálí; jeden tažený prst ve světě nedělá nic, jen vlevo dole je z něj páčka na chůzi.

**Stav:** hotové, všechny dráhy A až G. Proč je to takhle: [ADR 0087](../adr/0087-touch-tap-hold-carry.md).

## Dotykový režim (`input/touch-mode.ts`)

Jeden stav pro celého klienta. Bez něj se na počítači nezmění ani bod obrazu, ani řádek záznamu.

| Kdy                                                                   | Co platí                            |
| --------------------------------------------------------------------- | ----------------------------------- |
| tablet a telefon (`isTablet`), i s klávesnicí, trackpadem nebo tužkou | zapnuto od začátku                  |
| víc než jeden dotykový bod a žádná myš ani trackpad                   | zapnuto od začátku                  |
| notebook s dotykovou obrazovkou a myší                                | zapne ho první dotyk prstu          |
| bez dotykové obrazovky                                                | nikdy, a ani se nic neposlouchá     |
| `?touch=1`, `?touch=0`                                                | rozhodne adresa (zkoušky a obrázky) |

- iPad s trackpadem nebo tužkou čekal do 28. 12. 2026 na první dotyk a úvodní stránka při něm poskočila (větší tlačítka, spodní okraj výš).
- Zapnutý zůstane do zavření stránky. Rozložení, které skáče podle toho, co hráč právě drží, vadí víc než pár velkých tlačítek vedle myši.
- V kódu `isTouchMode()`; co se má spustit jen pro prsty, jde přes `whenTouch(…)`: hned, nebo až režim přijde. V CSS **vždy**
  `html.is-touch`, nikdy třída na okně (hlídá `ui/touch/touch-css.test.ts`).
- `html.has-keys` přibude, když hráč na tabletu stiskne klávesu, kterou hra zná: pak se zase ukážou znaky kláves. Psaní do pole se nepočítá.
- `isTablet` (`desktop/client-system.ts`) říká, čím zařízení je. Podle něj se zapíná dotykový režim od začátku, volí první kvalita, a na iPadu (`isPad`) chybí přepínač „Celá obrazovka“
  (v Safari ji ukončí tažení dolů i klávesnice, v ikoně neexistuje).

## Soubory

| Soubor                                                       | Co dělá                                                                                        | Stav   |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------ |
| `input/touch-mode.ts`                                        | režim: rozhodnutí, první prst, klávesy                                                         | hotovo |
| `input/player-actions.ts`                                    | co smí hráč nařídit tlačítkem; stejné metody `App` jako klávesy (token `PLAYER_ACTIONS`)       | hotovo |
| `ui/touch/index.ts`                                          | `startTouch`: co poslouchá prsty mimo svět, jednou za stránku                                  | hotovo |
| `ui/touch/touch.css`                                         | společné rozměry všech oken a obrazovek, `--tap`; poslední styl stránky                        | hotovo |
| `ui/touch/page.css`                                          | okraje a tlačítka okna jako tokeny; místo pro okraje na obrazovkách před světem                | hotovo |
| `ui/touch/keyboard.ts`, `keyboard.css`                       | softwarová klávesnice: její výška, co se před ní posune, stránka zůstane stát                  | hotovo |
| `input/touch-gestures.ts`                                    | co prst ve světě znamená: ťuknutí, podržení, kamera; čistý, čas dostává                        | hotovo |
| `input/pinch.ts`                                             | roztažení a sevření prstů: vzdálenost kamery, čisté                                            | hotovo |
| `input/touch-stick.ts`                                       | páčka: úhel, chůze nebo běh, kdo ji drží; čistá, jedna na stránku (`worldStick`)               | hotovo |
| `ui/touch/stick.ts`, `stick.css`                             | páčka: kde smí začít, jak vypadá, kdy se pustí sama                                            | hotovo |
| `ui/touch/second-finger.ts`                                  | tlačítko pod druhým prstem                                                                     | hotovo |
| `ui/touch/hold.ts`, `held.ts`                                | podržení na prvku HUD a na věci ve světě                                                       | hotovo |
| `ui/touch/bubble.ts`, `bubble.css`                           | bublina se slovy nad prstem, jedna pro HUD i svět                                              | hotovo |
| `ui/touch/window-buttons.ts`                                 | místo pro tři tlačítka malého okna iPadOS (`html.in-window`)                                   | hotovo |
| `ui/touch/lost-picture.ts`, `.css`, `render/lost-context.ts` | závoj, když prohlížeč vezme obraz světa (`WorldView.picture.onPictureLost`), a počítadlo ztrát | hotovo |
| `ui/touch/install-note.ts`, `.css`                           | řádek „Přidat na plochu“ na úvodní obrazovce                                                   | hotovo |
| `ui/touch/action-grid.ts`, `.css`                            | kulatá tlačítka pod pravým palcem: Útok, Další cíl, Vzít                                       | hotovo |
| `ui/touch/skill-buttons.ts`, `.css`                          | tři dovednosti pod pravým palcem, i první tlačítko vlastní odpovědi (R3)                       | hotovo |
| `ui/touch/skill-card.ts`, `.css`, `slide-hold.ts`            | karta podržené dovednosti a podržení, ze kterého prst sjede dál                                | hotovo |
| `skills/thumb-places.ts`, `thumb-store.ts`                   | která dovednost na kterém místě leží (čisté) a volba hráče u postavy                           | hotovo |
| `ui/touch/stance-row.ts`, `.css`                             | Sednout, Běh a Stát pod levým palcem, místo štítku běhu                                        | hotovo |
| `ui/touch/target-buttons.ts`, `.css`                         | × a „⋯“ vedle rámečku cíle; dělá je `ui/combat-hud.ts`                                         | hotovo |
| `ui/touch/{press,icons}.ts`                                  | stisk, který je vidět vedle prstu; čárové ikony těchto tlačítek                                | hotovo |
| `ui/hotbar-pages.ts`, `ui/styles/hotbar-pages.css`           | přepínač stránek lišty `1 \| 2` (R2.1), pro prst místo 44 px                                   | hotovo |
| `ui/touch/wake-lock.ts`                                      | obrazovka nezhasne, dokud někdo hraje                                                          | hotovo |
| `ui/touch/slow-offer.ts`, `.css`                             | nabídka nižší kvality, když je obraz pomalý i nejmenší                                         | hotovo |
| `ui/settings/finger-guide.css`                               | karta „Prsty“ nahoře v Nastavení → Ovládání (dělá ji `controls-section.ts`)                    | hotovo |
| `render/dynamic-resolution.ts`                               | velikost obrazu podle plynulosti; pravidla pro prsty jsou níž („Rychlost“)                     | hotovo |
| `ui/perf-monitor/background.ts`                              | nejdelší pobyt stránky na pozadí, do „Zkopírovat měření“                                       | hotovo |
| `features/touch/feature.ts`                                  | připojí poslední čtyři k hostiteli ([client-host.md](client-host.md)), jen v dotykovém režimu  | hotovo |

## Prsty ve světě, podržení a druhý prst

Podržení je všude stejné: `HOLD_MS` (0,4 s) bez pohybu o `HOLD_TRAVEL_PX` (10 px), obojí v `ui/drag/contracts.ts`.

| Pod prstem            | Ťuknutí (jako levé tlačítko) | Podržení                                             |
| --------------------- | ---------------------------- | ---------------------------------------------------- |
| živý tvor             | útok, nebo výběr             | jen výběr                                            |
| hráč                  | výběr                        | výběr a nabídka z chatu (šeptat, blokovat, nahlásit) |
| kořist, člověk, věc   | sebrat, promluvit, použít    | bublina se jménem, puštění nic neudělá               |
| zem, mrtvý tvor       | jít tam, výběr               | nic; **puštění platí jako ťuknutí** (pomalé ťuknutí) |
| prvek HUD s `title`   | jeho kliknutí                | bublina s tímtéž textem, puštění nic neudělá         |
| prvek HUD bez `title` | jeho kliknutí                | nic; puštění platí jako ťuknutí                      |

- **Rámeček společníka** (D2) má podržení vlastní: po 0,4 s otevře nabídku a puštění není ťuknutí (`bindOwnHold`, `ui/party/own-hold.ts`, tentýž soubor jako v D1). Nemá proto `title`.
- **Pravidlo podržení ve světě** je `holdRule` (`input/touch-gestures.ts`), jména říká `WorldView.nameOf`. Vrstva 3D světa k tomu má
  nepovinné `picks.nameOf` (`render/world-layer.ts`, dnes truhly a totemy); bez něj se u její věci bublina neukáže.
- **Co prst trefí** (`WorldView.pick` s `reachPx` 22, čistě `touchHit` v `util/targeting.ts`): nejdřív přesný paprsek se všemi pravidly myši.
  Z víc živých tvorů pod prstem vyhraje ten, jehož střed je na obrazovce nejblíž, ne ten, co je nejblíž ke kameře. Když paprsek netrefí nic,
  platí nejbližší věc do 22 px; mrtvý tvor a totem až po všem ostatním, bot serveru jen přesně a jako poslední. Myš velikost neposílá a jde původní cestou.
- **Druhý prst.** Safari udělá `click` jen z doteku, který byl celou dobu sám. `second-finger.ts` proto tlačítko pod prstem, který se s jiným překryl,
  stiskne samo (`button.click()`, nejvýš 24 px) a případné kliknutí prohlížeče do 500 ms spolkne. Na době nezáleží: tlačítko se slovy po 0,4 s
  řekne bublinu a `hold.ts` kliknutí spolkne, tlačítko beze slov („Další cíl“, „Stát“) bere i pomalé ťuknutí, stejně jako bez palce na páčce. Kliknutí tu
  přijde **dřív** než `pointerup` tlačítka: kdo má vlastní podržení, musí poznat, že prst ještě leží („Vzít“). Poslouchá na rodiči `.hud`,
  aby viděl i prsty ve světě. Kdo je na skle, řekne `touchstart` (`touches`): prst, který posouvá seznam, přišel o ukazatel (`pointercancel`),
  ale kliknutí ostatním v Safari bere dál. Dotyk, který skončil v tomtéž okamžiku, kdy začal (stejný `timeStamp` a stránka o obojím slyšela do 30 ms), není ničí
  prst a nic nestiskne: simulátor takový posílá před každým druhým prstem a přepínač stránek lišty by se obrátil dvakrát. Prst ve světě, který mezitím jen ležel, už není ťuknutí ani podržení (`TouchGestures.otherFinger`),
  jinak by postava došla k palci a přerušila sesílání.
- **Tlačítko s vlastním podržením** nesmí mít `title`: `hold.ts` by přes něj ukázal bublinu a spolkl kliknutí. Vlastní tooltip hry (`role="tooltip"`
  uvnitř tlačítka) se čte také. Kdo po podržení nechce kliknutí, zavolá `swallowClick` (`ui/drag/late-click.ts`).
- **Zapomenutý prst** (`pointer.ts`): `isPrimary` platí, jen když na skle nikdo další není, jinak rozhodne `touches`. Palec na páčce tak
  nepřijde o směr, ani kdyby prohlížeč označil za první prst druhé ruky.
- **Tažení** (`ui/drag`) ukončí druhý prst a u prstu i okno, které mezitím ztmavilo svět (`.rl-scrim.is-on`): puštění nad ním nesmí nic odebrat z lišty.
- **Ťuknutí do světa bere fokus textovému poli** (`blur()` v `input/pointer.ts`, nikde jinde), a tím schová klávesnici. Tažení dvěma prsty ne; jen chat otevřený na
  jedno psaní ze sbaleného řádku se zavře každým dotykem světa, stejně jako u myši (`pressLeavesPanel`).
- Časy se berou z `timeStamp` událostí, ne z hodin: když stránka stála a časovač podržení přišel před zvednutím prstu, pořád je to ťuknutí. A naopak: prst, který ležel dost dlouho, podržel i tehdy, když se stránka
  o jeho konci dozví dřív než od vlastního časovače (kulaté dovednosti, `slide-hold.ts`).

### Přiblížení

Roztažení prstů kameru přiblíží, sevření oddálí (přání majitele z 27. 12. 2026), dvěma prsty stejně jako třemi. Vzdálenost se mění poměrem: dvakrát dál od sebe = poloviční
vzdálenost, v mezích, které má kolečko (10 až 60 m, `CameraRig.zoomBy`). Po celou dobu se kamera dál otáčí a naklání za středem prstů. Počítá to `Pinch` (`input/pinch.ts`).

- **Otáčení nepřibližuje omylem:** prsty se musí rozejít nebo sejít aspoň o `PINCH_START_PX` (24 px) a zároveň aspoň o polovinu cesty, kterou ujde jejich střed.
  Kdo jen otáčí, může prsty rozjíždět skoro o polovinu dráhy, a po každých `PINCH_TURN_PX` (48 px) se měří znovu, takže po dlouhém otáčení jde přiblížit hned, bez zvednutí prstů.
- **Bez skoku:** přibližovat se začne od místa, kde prsty práh překročily. Prst, který přibude nebo zmizí, obraz nepohne a začíná se od začátku.
- **Prohlížeč hlásí prsty jednoho snímku po sobě,** takže mezi dvěma událostmi to při pouhém otáčení vypadá, že se rozešly o celý krok. Platí proto jen to, na čem se shodne poslední událost
  každého prstu. Totéž platí při přibližování i pro střed: na konci náklonu by se jinak pohled třesením odplazil.
- Páčky, ťuknutí ani tlačítek se to netýká. Dokud levá ruka drží páčku, jeden prst druhé ruky jen otáčí a dva přibližují. Zvětšení stránky zůstává vypnuté ([client-shell.md](client-shell.md#prsty-a-prohlížeč));
  `gesturestart` a `gesturechange` se neposlouchají nikde.
- Mapa světa tohle gesto nemá, zvětšuje se tlačítky.

## Páčka

Prst, který ve světě dosedne vlevo dole a pohne se o `HOLD_TRAVEL_PX` (10 px), je páčka; její střed je tam, kde dosedl. Kdo se nepohne, ťuká nebo
drží jako kdekoli jinde, takže na tvora v té ploše jde pořád ťuknout. Na holé zemi smí palec před pohybem ležet, jak dlouho chce. Když podržení
něco řeklo nebo vybralo, páčka už z prstu nebude.

- **Kudy jde rozkaz:** `WorldInput.moveAxes()` vrací místo kláves osy páčky a dál je všechno jako u WASD ([client-steer.md](client-steer.md)): `SteerController`,
  `steer` s heartbeatem, `null` na konci, predikce. Držená klávesa má přednost. Hlídá to test: stejný úhel jako WASD ze čtyř stran kamery.
- **Dvě rychlosti,** protože je má server: do 55 % poloměru (76 px při velikosti rozhraní 1) chůze, dál běh; zpátky do chůze až pod 45 %, střed 14 % stojí.
  `MoveAxes.run` platí jen během držení, tlačítko běhu ukazuje pořád volbu hráče (`App.showRun`) a po puštění platí zase ona.
  Když pohyb převezme server (cesta k dovednosti, znehybnění), řekne mu ji klient sám (`App.restKeys` → `set_run`): poslední, co od páčky slyšel, mohla být chůze.
- **Směr** se počítá od kamery, jak stojí právě teď, a kamera se za postavou sama netočí: točí ji druhá ruka. Kruh má 256 směrů, chvění prstu tedy není
  nový záměr.
- **Co přebije páčku** (ťuknutí na tvora, Útok, sesílání), platí, dokud ji palec nepustí, nevrátí do středu nebo neotočí o 30° (`STICK_TURN`),
  a taky jen dokud rozkaz trvá: 0,6 s po jeho konci (mrtvý tvor, sebraná kořist, dokončené kouzlo) páčka, na kterou palec pořád tlačí, platí zase sama
  (`isObeying`, `STICK_REST_MS`). Cestu kamenem palec takhle nepřeruší nikdy.
  U kláves je to změna držených kláves, jenže palec se chvěje pořád.
- **Druhá ruka:** ťuknutí na tvora, kořist, člověka a věc jako vždy, na zem nic, tlačítka přes `second-finger.ts`. Jeden tažený prst jinde ve světě otáčí
  kamerou a točí dál, i když palec mezitím páčku pustí a zase chytí.
- **Dva prsty najednou, jeden v ploše:** dokud se nepohnou, je každý sám za sebe (`TouchGestures`, `Thumb`). Pohne-li se jen palec, je to páčka, a druhý
  prst smí ťuknout; pohnou-li se oba, je to kamera. Palec proto vedle jiného prstu čeká o jeden pohyb déle.
- **Pustí se** zvednutím, `pointercancel`, ztrátou okna nebo skrytím stránky (`pointer.ts`), smrtí, změnou nebo ztrátou spojení, vším modálním a oknem,
  které ztmaví svět (`stick.ts`, žádné okno se nejmenuje). Pojistka: `touchend` posledního prstu, kdyby Safari zvednutí neohlásilo. Prst, který
  zůstal ležet, musí dosednout znovu. Vsedě platí totéž co u kláves: „Nejdřív vstaň“,
  jen v útoku ohlášeném na zemi páčka i ťuknutí postavu samy zvednou ([R2 §6.1](../milestones/R2.md)).
- **V tichu jelena (PV1)** ji klient pustí sám o jednu cestu na server dřív, než začne poslouchat (`features/trials`): kruh zmizí, palec může zůstat ležet a ticho neporuší. Znovu platí, až dosedne znovu
  ([client-encounters.md](client-encounters.md#zkoušky-hn-pv1)).
- **Plocha** (`.stick-area`) je díl levého sloupce hned nad řádkem chatu: 313 × 313 px na stránce 13″ iPadu, na menší méně, nejméně 200 na šířku a 160 na výšku
  (s průvodcem prvními kroky 96, jeho text má přednost).
  Průvodce prvními kroky stojí ve sloupci nad ní. Pod otevřeným chatem a za oknem, které ztmaví svět, není.
- Čárkovaný obrys je vidět, dokud hráč páčku na tomto zařízení jednou nepoužije (`ronnage.stick.v1`, `DEVICE_STORAGE`).
- **Vzhled:** kroužek z tmavého skla, uprostřed průhledný, se světlou linkou mezi dvěma tmavými (vidět na soli i v noci) a zlatý knoflík. Při běhu
  se rozsvítí okraj ve směru cesty, protože knoflík je pod palcem.

## Kde co přidat

- **Tlačítko ve světě:** díl v `ui/touch`, typ `TouchPart` (`part.ts`): dostane `WorldContext`, vrátí háčky. Vzniká jen v dotykovém režimu, klidně
  uprostřed návštěvy, ale při vstupu do světa vzniká dřív než spojení: `ctx.me`, `ctx.keys` ani `ctx.windows` při vzniku dílu
  nečti (vyhodí chybu a celá funkce se nepřipojí), jen v háčku nebo při prvním vykreslení z `addView`.
  Co si má zařízení pamatovat, jde přes `ctx.use(DEVICE_STORAGE)`. Rozkaz jde přes `ctx.use(PLAYER_ACTIONS)`, stav lišty (útok běží, cíl, sedí, mrtvá) přes
  `ctx.hud.combat.addView(view)`: `render` přijde hned a po každé změně, stejný objekt jako liště. Vlastní kořist na dosah řekne
  `ctx.use(DROPS).mine(místo, poloměr)`, poloměr klávesy `F` je `ctx.items.loot.nearestRadiusM`.
- **Pravidlo pro všechna okna:** `touch.css`. **Pro jedno okno:** jeho styl, pod `html.is-touch`. Výška i šířka místa na ťuknutí je `var(--tap)`:
  44 px na obrazovce při každé velikosti rozhraní.
- **Rozložení:** tokeny, ne čísla (tabulka níž). Dotykové hodnoty patří na `html.is-touch .screen--world`.
- **Text:** viz níž.

## Okna

Nic, na co se ťuká, nemá na 13″ ani 11″ méně než 44 × 44 px (`--tap`). Počítá se **místo**, ne kresba: × okna Postava má 34 px a kolem sebe neviditelný okraj
(`::before`, `::after`). Kdo přidá tlačítko, dá mu `.button` nebo `.rl-btn` a má hotovo; vlastní druh prvku dostane pravidlo do svého stylu.

- **Tooltip věci patří tomu, co hráč vybral,** ne tomu, nad čím je prst (`character-window.ts`, `TooltipHost.showOver`). Leží přes sloupec okna: u lektvarů a surovin přes
  postavu, u výbavy přes vlastnosti, protože postava si ji právě zkouší a má být vidět. Ťuknutí na tooltip ho schová, další ťuknutí na věc ho vrátí; jiná vybraná věc má zase svůj.
  Vybraná věc rozhoduje i o ▲▼ u vlastností. Myši zůstává najetí.
- **Okno Postava** má od místnosti široké 1150 px velikost jako na 13″: místo 47 px (na 11″ 46, s kartami 44), okno 971 × 405, i přes stavový panel, ale nikdy pod kulatá tlačítka. Nad oknem zbývá
  aspoň 96 px pro postavu. V menší místnosti (na výšku, mini, velké rozhraní) platí dosavadní velikost, jen místo nemá méně než 36 px.
- **Batoh vyšší než jeho okno** (`is-long`) má pravidlo truhly: nahoru a dolů posouvá, do strany zvedá (`BagView.scrolls`, `SlotHooks.finger`). Se 40 místy se neposouvá nikdy.
- **V Nastavení reaguje jen samotný přepínač, nikdy text vedle něj** (rozhodnutí majitele). U prstů to platí i pro karty kvality: jen kruh, ne celá karta.
- **Obchod:** soupis k prodeji má u prstů každou věc na dvou řádcích (jméno a cena, pod nimi počet) a na 11″ si vezme místo od zboží. Zaškrtávátko v rohu věci je bez
  otevřeného soupisu skryté, druhé ťuknutí do rohu by ho jinak otevřelo omylem; v soupisu přidává a vyřazuje celé místo.
- **Kupní list** v místnosti nižší než 520 px (11″ a mini) nemá nadpis a měšec, cenu i zůstatek má na jednom řádku; jinak by nad velkou lištou nezbylo místo na to, co věc umí.
- **Kniha dovedností:** hlavička s × zůstává nahoře, i když se kniha posune. Leží nad kulatými tlačítky, která by jí při velkém rozhraní × zakryla.
- **Nová postava:** barvy mají místa vedle sebe bez mezer, na 11″ stojí dvojice tlačítek vedle svého názvu a zbytek se posouvá.
- **`:hover`** po ťuknutí v Safari zůstane viset. Vypnuté je jen to, co by pak klamalo: řádky rozhovoru, obchodu a úkolů, položky nabídek, popisek koše
  a zaškrtávátko, rámeček a cena u věci, kterou hráč právě vyřadil ze soupisu k prodeji.
- Texty: `touch.<klíč>` v části „Windows (C)“ souboru `cs.touch.yaml`. U × oken se místo „(Esc)“ neříká nic.

## Tokeny rozložení

Výchozí hodnota je vždy to, co platí na počítači.

| Token                                          | Kde vzniká        | Výchozí                  | Kdo ho čte                                                                  |
| ---------------------------------------------- | ----------------- | ------------------------ | --------------------------------------------------------------------------- |
| `--row-tail`                                   | `gauges.css`      | `--menu-block`           | kam až vpravo od lišty sahá řada životů a many; prstům jen přes přepínač    |
| `--left-lift`                                  | `hud-layout.css`  | složení + monitor        | o kolik stojí levý sloupec nad `--left-floor`; otevřený chat výš            |
| `--channel-air`                                | `action-grid.css` | 200 px                   | kde vpravo končí pruh cestování: u kamene vedle kulatých tlačítek           |
| `--left-floor`                                 | `gauges.css`      | 50 px                    | spodek chatu a „Monitoru výkonu“, `--chat-h`, `--cluster-lift`              |
| `--cluster-floor`                              | `gauges.css`      | 40 px                    | spodek lišty a vše, co se nad ní zastaví (okna, pravý sloupec, cestování)   |
| `--topright-floor`                             | nikde (0)         | 0 px                     | nejnižší spodek pravého sloupce, když pod ním něco stojí                    |
| `--hud-width`, `--hud-height`                  | `gauges.css`      | okno ÷ velikost rozhraní | rozložení světa; bez okrajů, které si nechává tablet                        |
| `--safe-t`, `--safe-r`, `--safe-b`, `--safe-l` | `touch/page.css`  | 0 px                     | `.screen--world` se o ně zmenší; proužek zkušeností leží až u kraje stránky |
| `--whole-page`                                 | `touch/page.css`  | 0                        | `inset` vrstev přes celou stránku (červený okraj, ztmavení, závoj, údržba)  |
| `--kb`                                         | `touch/page.css`  | 0 px                     | `keyboard.css`: výška klávesnice ve skutečných px                           |
| `--window-buttons`                             | `touch/page.css`  | 0 px                     | o kolik se posune řada s „Herní nabídkou“                                   |

- `--left-floor` a `--cluster-floor` se počítají od okraje **stránky**: `--safe-b` se v nich odečítá. Lišta je 26 px nad ním, vždy aspoň 6 px nad okrajem, který si nechává
  tablet; proč právě tolik, říká [„Spodní kraj“](#spodní-kraj).
- `--hud-height` se prstům počítá z `100dvh`: `100vh` v Safari počítá i to, co kryjí jeho lišty a karty (na 11″ 75 px), a kniha dovedností pak sahala přes řadu životů.
- Nová vrstva přes celou stránku v `.screen--world` má `inset: var(--whole-page, 0)`, ne `0`.
- Okraje platí jen pro svět. Úvod, přihlášení a lobby mají pozadí až do kraje a odsazují se samy.

## Stránka: klávesnice, okraje, okno, ztracený obraz

Všechno změřené ve skutečné hře v Safari 27.3 v simulátoru iPadu 13″ a 11″.

**Klávesnice.** Safari ji položí přes stránku a pak celou stránku vystrčí nahoru, až je pole vidět; hra přitom zmizí. `bindKeyboard` proto při
každém `resize` a `scroll` z `visualViewport` a při změně fokusu spočítá `--kb` = `clientHeight − visualViewport.height`, přidá
`html.has-keyboard` a stránku vrátí na místo. `innerHeight` měřítko není, s vystrčenou stránkou se zmenší. Plátno se nepřepočítává.

- Pod 200 px to klávesnice není: malá lišta systému má 69 px a po schování klávesnice může Safari hlásit až 185 px.
- Bez pole, do kterého se píše, klávesnice nepřijde: po otočení iPadu 13″ na výšku hlásí Safari dál výšku stránky na šířku (o 344 px méně) a obraz světa se kvůli tomu zvedal.
- **Chat** se posune nad klávesnici (`html.in-chat`), zmenší se na tři řádky (průvodce prvními kroky na šířku a úkol připnutý k chatu se zatím schovají) a obraz světa se zvedne o půlku klávesnice
  (`keyboardLift`, čte ho `ui/window-stage.ts`), takže je vlastní postava vidět. Lišta a tlačítka zůstanou pod klávesnicí.
- **Okna s polem** (`.hud__overlays`, `.screen--center`) končí nad klávesnicí a posouvají se uvnitř; pole se k ruce posune samo, i když se
  přechází z pole do pole. Přihlášení schová logo, takže se nad klávesnici iPadu 11″ (274 px) vejde e-mail, heslo i tlačítko.
- **Pole jinde** (jméno nové postavy, počet kusů v obchodě): když by zůstalo pod klávesnicí, posune se stránka jen o tolik, aby bylo vidět i s řádkem pod
  ním. Na listu obchodu a truhly (`.deal-paper`) jsou vidět i tlačítka pod polem (`.deal-actions`), jinak po napsání částky nebylo na co ťuknout.
  Nové okno s polem proto nemusí dělat nic.
- Klávesa, která klávesnici schová, ukončí i psaní do chatu: v poli, které fokus má, už další ťuknutí klávesnici nevyvolá. Chat otevřený na jedno
  psaní se tím zase složí, jinak by zůstal ležet přes plochu páčky.
- Přepnout kanál chatu jde uprostřed věty: tlačítko poli fokus nevezme (`preventDefault` na `mousedown`), klávesnice zůstane.
- **Ťuknutí na tlačítko vedle pole** (Vytvořit postavu, „−“ u počtu, záložka chatu) vezme poli fokus **dřív**, než z něj vznikne kliknutí, obojí v jedné
  úloze. Co se mezi tím pohne, o kliknutí přijde. Proto se po změně fokusu nic neposouvá hned, ale až v další úloze (`setTimeout`; i v
  `input/browser-gestures.ts`), a polohu při psaní nikdy neurčuje `:focus-within`.
- Zvětšené stránky (systém, trackpad) si modul nevšímá.

**Okraje.** `viewport-fit=cover` a `--safe-*` z `env(safe-area-inset-*)`, dělené velikostí rozhraní, jen v dotykovém režimu. V Safari i v ikoně je dole 20 px, v malém
okně 10 px, jinde nula. Úvod, přihlášení a lobby mají obrázek až do kraje a odsazují jen to, co leží dole. Nikdy nedávej
`apple-mobile-web-app-status-bar-style: black-translucent`: stránka pak dole nechá prázdný pruh.

**Malé okno.** Ikona na ploše jde na iPadu zmenšit na okno. Jeho tři tlačítka leží v levém horním rohu **přes stránku** a žádný okraj o nich neví.
`bindWindowButtons` (jen `navigator.standalone`) porovná `outerWidth` a `outerHeight` se `screen`, který na iPadu vždy říká rozměry na výšku, a `html.in-window`
nastaví `--window-buttons` 72 px: ustoupí řada s „Herní nabídkou“ a nadpis lobby. Ikona přes celou obrazovku má na 13″ `outer` 1376 × 1032, tedy přesně `screen`.

**Ikona na ploše.** `installHint` vrací `'ipad'` jen v Safari a mimo ikonu (iPhone `'iphone'`, [client-phone.md](client-phone.md)). Text je v Nastavení a na úvodní obrazovce, tam s ×, po kterém se už
neukáže (`ronnage.install.v1`, jen v zařízení). Přihlášení v ikoně: [client-shell.md](client-shell.md#ikona-na-ploše).

**Ztracený obraz.** Tablet, kterému dojde paměť, vezme stránce WebGL. `watchContext` (`render/lost-context.ts`) to spočítá a řekne; přes celou stránku se položí
„Obnovuji obraz…“ a po 5 s i „Načíst znovu“ (čas na pozadí se nepočítá). Svět mezitím běží dál, jen se nekreslí. Závoj zmizí po prvním znovu nakresleném snímku, a v lobby nebo
pod načítací obrazovkou hned: tam se nekreslí a nic nechybí. Co je
namalované jen v paměti grafiky, se po návratu maluje znovu: dnes obrázky vzdálených stromů (`render/world/tree-impostors.ts`). **Nová věc, která se jednou
upeče na GPU, potřebuje totéž.**

**Obrazovka nezhasne** (`wakeLock`): ptá se při vstupu do světa, po 10 minutách bez doteku a klávesy ji nechá zhasnout, další dotek nebo návrat na stránku se zeptá znovu.
Odmítnutí (slabá baterie) nic neznamená.

## Texty

`content/i18n/cs.touch.yaml`. `touch.<klíč>` je tentýž text pro někoho bez myši a kláves; překladač (`i18n/translator.ts`) ho v dotykovém režimu
vezme místo `<klíč>`, volající o tom neví. `content:check` hlídá, že původní text existuje a že dotykový nechce parametr, který původní nemá
(méně jich mít smí). Slova jen pro prsty jsou `ui.touch.*` a patří do `tools/content-build/src/touch-i18n-keys.ts`. Místo „Klikni“ se píše „Ťukni“,
všude, nebo nikde. Text, který už stojí na obrazovce, když režim přijde, se nepřekreslí: na iPadu přijde dřív než první text.

**Kdy text potřebuje svou podobu:** jmenuje klávesu, myš, kliknutí nebo `Esc`, nebo posílá na místo, které pod prsty není (útok „vlevo od lišty“). Text
s parametrem `{key}` ji potřebuje také, klávesa se v ní prostě vynechá. Beze změny zůstává, co mluví o klávesnici právem: tabulka kláves, celá obrazovka na počítači,
klávesy pod obchodem (ukážou se, až když hráč nějakou stiskne) a e-maily, ty píše server.

- **První kroky** (`touch.ui.tutorial.step.<id>.text`): všech sedm má text pro prsty, krok nepřibyl žádný a plní se stejnými událostmi. Dvě nastavení hráče
  (`click_attack`, `always_run`) v nich platí dál. Klávesy z `content/tutorial.yaml` smí text vynechat, protože `checkTutorial` čte původní.
- **„Prsty“** je karta úplně nahoře v Nastavení → Ovládání (`FINGER_GESTURES` v `ui/controls-model.ts`, slova `ui.touch.keys_<id>` a `ui.touch.keys_<id>_text`), jen v dotykovém
  režimu a jen ke čtení. Nové gesto = id a dva texty. Roztažení prstů tam stojí proto, že mapa se jím nezvětšuje, jen kamera.
- **Tabulka kláves** pod ní zůstává kvůli klávesnici u tabletu. Pevné řádky myši v ní říkají, co dělá prst; čekání na klávesu zruší druhé ťuknutí (klávesnice iPadu nemusí mít `Esc`).
- **Novinky:** nová zpráva se píše tak, aby platila pro oba. Kde to nejde, dostane řádek `touch.news.v….l…`.

## Tlačítka pod palci

```
 pravý palec                         levý palec
          (3)
     (2)      (Další cíl)
 (1)
        (Vzít)   ((Útok))            [Sednout] [Běh] [Stát]
```

- **Rozkaz a stav:** všechna volají `PLAYER_ACTIONS`, tedy totéž co klávesy. Stav lišty (útok běží, cíl, společné přebíjení, smrt) mají
  z `CombatHud.addView`, běh z `WorldHud.watchRun`. Žádné z nich nemá vlastní model.
- **Útok** nese malovanou ikonu zbraně třídy. Bez cíle je ztlumený a ťuknutí řekne proč (stejná slova jako u tlačítka na počítači). Když útok
  běží, má žhavý prstenec s obíhajícím světlem; modrý oblouk je to, co zbývá ze **společného přebíjení** (`gcd`). Rytmus vlastních úderů klient
  nezná, proto ho tlačítko neukazuje.
- **Vzít** říká, co by teď udělala klávesa `F`: `grabKind` se ptá `ctx.keys.taken` v pořadí `KEY_ORDER` (Použít, Promluvit, Číst, Použít) a nakonec
  `DROPS.mine`. Podržené ukáže na 3 s jména vší kořisti a nic nesebere. Protože má vlastní podržení, nemá `title`.
- Věc na místě (`KEY_ORDER.place`) smí mít vlastní slovo a obrázek (`KeyOffer.says`, H1): zbroj se neoslovuje slovem Číst.
- **Stát** (od 29. 12. 2026 pod levým palcem, na konci řady, takže se nic nepohne) je vidět při útoku a na cestě delší než 20 m, a pak už až do cíle (`LongWalk`): tlačítko, které zmizí
  pod palcem, pustí ťuknutí na zem. Kde by třetí tlačítko sahalo přes lištu (11″ a mini na šířku, `--stop-beside`), zakryje na tu dobu Sednout: v boji si nikdo nesedá.
  Ze stejného důvodu obě mizející tlačítka berou prst ještě 0,35 s poté, co je oko nevidí.
- **Stisk** (`pressable`): třída `is-down` hned s `pointerdown`, nejméně 140 ms. `:active` na to nestačí: u rychlého ťuknutí by stisk nebyl vidět. Po prstu, který
  ležel přes dvě vteřiny, Safari `click` nepošle (změřeno v simulátoru). Prst, o kterém Safari nikdy neřekne, že se zvedl, pustí další první prst.
- **Co zmizelo, nic nezakrývá:** „Vzít“ a kulaté dovednosti mají `data-hud-solid`, jen když jsou vidět, jinak by pod prázdným místem mizela jména ze světa
  a „Další cíl“ by tvora pod ním přeskočil.
- **Rohy patří iPadOS.** Ve čtverci 48 × 48 px v levém i pravém dolním rohu vezme systém stránce každý dotyk, který se pohne o 4 px (`pointercancel`,
  jeho tažení z rohu, změřeno v simulátoru): ťuknutí se ztratí. Řada pod levým palcem proto začíná 52 px od kraje (`stance-row.css`), jen nad složenou
  lištou (na výšku) u kraje. Do těch rohů nepatří nic na ťuknutí.
- Mřížka zmizí za oknem, které ztmaví svět (`.rl-scrim.is-on`), a po smrti. Obojí dělá CSS, žádné okno se nejmenuje. Mezi kruhy patří ťuknutí světu.
- „⋯“ je jen u hráče, ne u bota: ten nemluví ani neposlouchá.

- **`click` v Safari má `pointerType` „mouse“ i po ťuknutí prstem** (změřeno v simulátoru). Kdo chce poznat prst, zeptá se `pointerdown`.
- **Druhá stránka lišty (R2.1):** `Shift` tu není, otáčí ji přepínač `1 | 2` na pravém konci lišty. Je to jedno tlačítko široké 46 až 52 px a vysoké jako lišta, vlastní rámeček 4 px od ní: ruka, která
  přijde zprava, zakryje tlačítka oken, žádnou pozici. Stránka zůstane do dalšího ťuknutí. Není v mřížce pod palcem, protože tu zakrývá okno Postava a kniha dovedností, a právě odtud se věci na druhou stránku nosí (podržet je 0,4 s
  nad přepínačem). Podržený přepínač řekne, co je zač. Pravidla: [client-hud.md](client-hud.md#dvě-stránky-r21).

### Tři dovednosti pod palcem

Lišta leží daleko od obou palců. Tři dovednosti mají proto druhou cestu k témuž místu lišty (`ui/touch/skill-buttons.ts`), od 1. úrovně. Lišta se kvůli nim nemění.

- **Kde stojí** (od středu Útoku, × `--thumb`): 184 vlevo a 46 nahoru, 137 a 132, 55 a 192. Mezi kruhy aspoň 20, od Útoku aspoň 98: Úder blesku majiteli vadil, když byl blíž (dřív 83),
  proto blíž k Útoku nic nepatří. Na výšku s velkým rozhraním a u panelu cestovního kamene první místo ustoupí před koncem chatu, nejblíž na 178 × `--thumb` (`--p1-right`).
- **Kolik jich je:** třetí stojí ve sloupci minimapy a je tam, jen když nad ním zbude aspoň 120 px pro sledované úkoly (`--grid-third`): 13″ a 11″ přes celou obrazovku ano, 11″ v Safari s kartami
  a mini ne. Sledované úkoly končí 8 px nad nejvyšším kruhem, žádný je nezakryje. Se sedmi úkoly a Toníkem jsou na 13″ v Safari vidět dva, zbytek se posouvá (Toník stojí pod nimi na přání majitele). Kde mřížka stojí vedle minimapy (`--grid-beside`, malý iPad s velkým rozhraním), nejsou žádné.
- **Co na nich leží**, říká třída (`thumb` v `content/classes/*.yaml`: tři místa, na každém dovednosti podle přednosti, platí první, kterou postava umí). Místo bez známé dovednosti se nekreslí.

| Úroveň       | Strážce 1            | 2                         | 3            | Mág 1         | 2            | 3             |
| ------------ | -------------------- | ------------------------- | ------------ | ------------- | ------------ | ------------- |
| 1, 2         | Drtivý úder          | –                         | Železná kůže | Jiskrová runa | –            | Ochranná runa |
| 3, 4         | Drtivý úder          | –                         | Železná kůže | Jiskrová runa | Mrazivá runa | Ochranná runa |
| 5 až 7       | Drtivý úder          | Podseknutí                | Železná kůže | Jiskrová runa | Mrazivá runa | Hojivá runa   |
| 8, 9         | Drtivý úder          | Podseknutí                | Železná kůže | Runový výbuch | Mrazivá runa | Hojivá runa   |
| 10 až 23     | Drtivý úder          | Úder štítem               | Železná kůže | Runový výbuch | Mrazivá runa | Hojivá runa   |
| Hradba, Břit | Opora, Otevřená rána | Úder štítem (Hozený štít) | Drtivý úder  |               |              |               |
| Blesk        |                      |                           |              | Úder blesku   | Mrazivá runa | Hojivá runa   |
| Lucerna      |                      |                           |              | Kruh světla   | Mrazivá runa | Runový výbuch |

Bojový pokřik mezi nimi není schválně: stisknutý omylem přivolá všechny tvory okolo.

- **Odpověď (R3):** první tlačítko vlastní odpovědi leží na prvním místě, kde ho palec zná, a co odsunulo, jde na místo, odkud přišlo, jinak na třetí. Kdo odpoví (nebo dostane odpověď půjčenou), když už tlačítko
  pod palcem má, tomu se **nic nepřestěhuje**: jeho místo se v tu chvíli uloží (`withAnswer`). Na stránku se dvěma místy, kam se to jeho nevejde, přijde místo prvního, má na stisk 1,8 až 3,4 s; jen když si tam hráč něco dal sám, zůstane to jeho.
- **Ukazují totéž co slot** (`skillSlot`): čekání, manu, sesílání, cestu na dosah, „ještě ne“, zlatý prstenec, když mají svou chvíli, body run. Ťuknutí je `SKILLS.use`, tedy totéž co klávesa, i když
  dovednost na liště neleží; na tlačítko, které teď použít nejde, řekne proč. Dovednost, která přišla s novou úrovní, svítí, dokud ji hráč nepoužije, nejdéle 12 s.
- **Podržení** (0,4 s) otevře kartu (`skill-card.ts`): co dovednost v rukou téhle postavy udělá, proč teď nejde, a obrázky ostatních, které postava umí. Prst sjede na jinou a pustí ji sem, nebo ho hráč zvedne a na jinou
  ťukne. Dovednost, která leží na jiném místě, se s ní vymění. **Žádný jiný kruh se volbou nezmění** (`withSkill`, test projde všechny odpovědi, místa i dovednosti). Podržení samo nic nepoužije, ani vedle palce na páčce. Další dotek jinde kartu zavře; na světě neudělá nic jiného (`.skill-card-behind`), na tlačítku
  platí. Karta stojí nad tlačítkem, bez místa vlevo od něj (`cardPlace`).
- **Volba patří postavě:** `ronnage.thumb.v1.<id postavy>` a část účtu `thumb` ([client-account-settings.md](client-account-settings.md)), jeden řádek bez odpovědi a jeden pro každé první tlačítko odpovědi. Uloží se jen
  místa, na která hráč sáhl, ostatní se dál mění s úrovní.
- Zmizí pod oknem Postava a knihou dovedností, které to místo potřebují (`--topright-floor` je tam zase nižší), za oknem, které ztmaví svět, a po smrti.
- Co je vidět při podržení a v knize („Asi 97 zranění běžnému tvorovi tvé úrovně“): [client-skills.md](client-skills.md#popisky-s-výsledkem).

### Rozložení

Čísla jsou tokeny na `html.is-touch .screen--world` (`gauges.css`, `hud-layout.css`, `touch/action-grid.css`).

| Token                             | Hodnota                                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--touch-small`, `--touch-low`    | skok 0px/1px: HUD užší než 1240 nebo nižší než 720 px; nižší než 640 px (iPad mini s kartami)              |
| `--thumb`                         | jeden px kulatého tlačítka: 1px, na malé stránce 0,92px, na nízké 0,75px. Útok 101, ostatní 77 × `--thumb` |
| `--grid-bottom`, `--grid-right`   | pravý dolní roh mřížky: 3 px nad řadou životů, 12 px od kraje; u cestovního kamene vlevo od jeho panelu    |
| `--grid-low`                      | skok 0px/1px: od šířky 1366 px stojí mřížka vedle konce řady životů, hned nad tlačítky oken                |
| `--grid-beside`                   | skok 0px/1px: mřížka se pod minimapu nevejde (malý iPad s velkým rozhraním), stojí vlevo od ní             |
| `--grid-third`                    | skok 0px/1px: třetí dovednost se pod minimapu vejde i se 120 px pro sledované úkoly                        |
| `--p1-right`                      | kde stojí první dovednost: 196 × `--thumb` od rohu mřížky, před koncem chatu nejméně 178                   |
| `--stop-beside`                   | skok 0px/1px: „Stát“ se vejde vedle Sednout a Běh, jinak zakryje Sednout                                   |
| `--topright-floor`                | sledované úkoly končí 8 px nad nejvyšším kruhem; s panelem kamene 0, panel potřebuje celý sloupec          |
| `--slot-size`                     | pozice lišty, viz „Velikost lišty“; `--slot-min` 44 px obrazovky                                           |
| `--side-least`, `--cluster-side`  | co musí zůstat volné po každé straně lišty (179 px, složené 62 px) a co tam opravdu zbývá                  |
| `--roomy`                         | 0px až 1px: kolik z plné velikosti sousedů lišty se vejde (0 do šířky 1210 px, 1 od 1366 px)               |
| `--page-switch`                   | přepínač stránek lišty: 46 až 52 px (nejméně `--tap`) a 4 px mezery                                        |
| `--menu-w`, `--menu-btn`          | šířka 46 až 64 px (kolik se vejde) a výška tlačítka okna; dvě nad sebou jsou vysoká jako lišta             |
| `--cluster-top`                   | horní hrana řady životů nad okrajem tabletu: od ní se počítá vše, co stojí nad lištou                      |
| `--chat-line`                     | složený řádek chatu: od 151 px až k liště (16 px vzduchu), nejvýš jako otevřený chat; i „Monitor výkonu“   |
| `--chat-lift`, `--fold-w`         | o kolik stojí otevřený chat výš a jak široké je pod ním tlačítko, které ho složí                           |
| `--left-floor`, `--cluster-lift`  | chat `--tap` + 26 px nad krajem, pod ním řada levého palce; na výšku obojí nad lištou                      |
| `--chat-w-legacy`, `--chat-h-max` | chat 360 × 480, na malé stránce 320 × 210, na výšku 328 × 300                                              |

#### Velikost lišty

**Lišta s přepínačem stránek stojí přesně uprostřed stránky** (přání majitele). Medailon úrovně, vlastní sesílání i pruh cestování jsou proto pod vlastní postavou.

**Jedno pravidlo místo seznamu zařízení:** pozice lišty je tak velká, jak dovolí šířka stránky, nejvýš 78 px. Po **každé** straně musí zůstat `--side-least`: 12 px, složený řádek
chatu (151 px: kanál, „Napiš…“ a šipka) a 16 px vzduchu. Čtyři tlačítka oken na druhém konci potřebují méně, zbytek vpravo zůstává volný. Všechno ostatní v celku (mezery, okraj, řada
životů, medailon, písmo, značky) je podíl pozice. Na nízké stránce (malý iPad s velkým rozhraním) ji omezí i výška (11,5 % výšky), jinak by nezbylo místo na okna.

| Stránka                    | Pozice před zvětšením | Pozice | Řádek chatu | Okna mají na výšku |
| -------------------------- | --------------------- | ------ | ----------- | ------------------ |
| 13″ (1373 × 889)           | 52                    | **78** | 208         | 692                |
| 11″ (1210 × 702)           | 49                    | **74** | 151         | 513                |
| 11″ s kartami (1180 × 677) | 47                    | **71** | 151         | 494                |
| mini (1133 × 612)          | 45                    | **67** | 151         | 438                |
| 11″ na výšku (834 × 1078)  | 47                    | **61** | 328         | 894                |
| 13″ na výšku (1032 × 1240) | 52                    | **78** | 328         | 1021               |

Místní px při velikosti rozhraní 1 a s okrajem 20 px, který si iPad nechává. Kdy se celek skládá pod chat, se nezměnilo (`--cluster-min`). Že je pozice na každém iPadu a při každé
velikosti rozhraní větší než před zvětšením, že se vystředěním nezmenšila, že medailon stojí uprostřed a nic se nepřekrývá, počítá ze samotných stylů `ui/touch/bar-size.test.ts` (čte je `testing/css-lengths.ts`).

- **Tlačítka oken** jsou dvě a dvě vpravo hned za přepínačem a 48 px od pravého kraje zůstává volných: tam začíná roh, který patří iPadOS.
- **Nad složenou lištou** (na výšku a při velkém rozhraní) by vedle vystředěné lišty čtyři tlačítka nestála, leda by se pozice zmenšily. Stojí proto po dvou na obou koncích: vlevo Postava
  a Úkoly, vpravo Dovednosti a Mapa. Je to pořád jedna mřížka (`.hud-menu`), jen mezera mezi jejími sloupci je široká jako lišta; sama prsty nebere, jen tlačítka.
- **Řada životů a many** kryje jen lištu a přepínač. Šesticiferné zdraví se vejde i při rozhraní 1,4 (písmo se řídí šířkou ukazatele).
- **Kniha dovedností** končí nad lištou. Kde na ni pod rámečkem cíle nezbývá místo, začne výš a rámeček zakryje: na lištu se z ní musí dát nosit.

Vlevo dole nad řádkem chatu zůstává volné místo 313 × 313 px pro páčku (čárkovaný obrys končí před řadou životů). Pravý dolní roh drží iPadOS i úchytem okna,
proto se ve světě neukazuje ani verze.

#### Spodní kraj

Proužek zkušeností má u prstů stejných 14 px jako na počítači a leží až u kraje stránky, **o okraj tabletu (20 px) už neroste**: ťukat se tam nemá, ale barevný proužek tam ležet smí.
Text v něm stojí uprostřed jako na počítači (rozhodnutí majitele 28. 12. 2026; do té doby stál pod levým koncem lišty kvůli čárce iPadOS pro návrat na plochu, která po chvíli sama zmizí).

**Jak nízko smí stát lišta** (změřeno v simulátoru, `iPad Pro 13″`): systém stránce vezme jen prst, který dosedne do 10 px od kraje **a** táhne nahoru (`pointercancel` u 4 a 8 px, od 12 px už
ne). Ťuknutí i ťuknutí, které o 6 px ujede, dostane stránka odkudkoli. Lišta je přesto 26 px nad krajem a její pozice začínají 34 px nad ním: mimo celý okraj, který Apple
vyhrazuje systému (20 px), a ještě kus nad ním, protože prst je široký a při spěchu dosedne níž, než míří. Níž by se získalo pár bodů a ztratila by se jistota, že
uspěchané ťuknutí neodhodí hru na plochu. Proti dřívějšku (40 px) je 14 px navíc, dostala je okna a svět. Nad složenou lištou platí dál 48 px kvůli rohům.

**Prst, který dosedne pod lištu, postavu neodvede:** pruh mezi lištou s tlačítky oken a proužkem zkušeností (12 px, nad složenou lištou 34 px) ťuknutí jen pohltí (`.combat-hud::after`
v `gauges.css`). Bez něj bralo ťuknutí těsně pod pozicí svět a postava uprostřed boje odběhla devět metrů ke kameře. Pod řádkem levého palce a v rozích pruh není.

### Chat

Začíná složený do svého řádku vedle lišty: kanál, pole a tlačítko, bez ozubeného kola. Proto je v poli krátké „Napiš…“ a jméno toho, komu
hráč šeptá, se v řádku zkrátí (při psaní je chat otevřený a jméno celé). Ťuknutí do řádku ho otevře na dobu psaní, tlačítko na konci řádku
ho otevře nebo složí natrvalo a ukazuje počet nepřečtených.

- **Otevřený chat** má svou šířku (360, na malé stránce 320 px), a protože by ležel přes lištu, stojí celý nad ní, i nad jednou řadou vlastních účinků. Tlačítko, které ho skládá, zůstává
  dole a zabere celé místo řádku („Skrýt chat“): šipka je na bod tam, kde byla. Na výšku a nad klávesnicí je tlačítko zase na konci pole.
- **Vedle okna** (Postava, rozhovor, obchod, truhla, Úkoly, síň slávy) je i otevřený chat jen řádek. Po zavření okna se vrátí.
- **„Monitor výkonu“** stojí mezi řádkem chatu a tlačítky levého palce a je široký jako řádek. Kopírovat měření jde ikonou na druhém řádku. Vedle úzkého řádku
  ukazuje jen čísla, která se vejdou celá (na 11″ snímky a čas snímku bez nejhoršího 1 % a rozměru obrazu); zkopírované měření má vždycky všechno.

Volba je `collapsedTouch` v `ronnage.chat.v1`, zvlášť od počítače (`collapsed`) a **jen v zařízení**: část `chat`
účtu ji nenese (`account-settings/sections.ts`), takže se nemění ani její formát.

## Rychlost

Velikost obrazu řídí `DynamicResolution` (`render/dynamic-resolution.ts`): jednou za sekundu rozhodne, jestli obraz zmenšit, nebo zvětšit. Bez dotykového
režimu platí jen původní pravidla (0,75 až 1). **Pro prsty navíc:**

- **Pomohlo to?** Dva kroky dolů musí přinést aspoň o 3 % víc snímků. Když ne, vrátí se velikost před nimi a 30 s se nic nemění: snímky drží něco jiného
  (úsporný režim iPadu, procesor) a menší obraz by byl zbytečně neostrý. Začíná se až po dvou pomalých sekundách a měří se od té lepší, jinak by
  po jediném ztraceném snímku „pomohla“ každá velikost. Návrat je zároveň protidůkaz: když má menší obraz aspoň o 10 % víc snímků než vrácený, během pokusu
  jen přibylo co kreslit (přišlo stádo) a menší se hned vrátí.
- **Po skoku na mapě** začíná měření znovu od plné velikosti a obraz ji opravdu dostane. S myší platí dál původní chování: zůstane menší, dokud se velikost znovu nezmění.
- **`strained`:** 20 s na nejmenší velikosti pod 45 snímky. Sekunda se zásekem nad 0,2 s se nepočítá ani pro, ani proti.
- **Ostřejší „Střední“:** kde předvolba končí na jednom bodu na CSS px a displej jich má víc (`fit`), smí obraz po třech klidných sekundách (aspoň 57
  snímků) vyrůst ve dvou krocích na 1,25. První sekunda pod 55 snímky ho vezme zpátky a tatáž velikost se další půlhodinu nezkouší. „Vysoká“ ani „Nízká“ nerostou. Se „Šetřit baterii“ neroste ani „Střední“ a všechny
  hranice snímků jsou poloviční ([client-shell.md](client-shell.md#šetřit-baterii)).

**Nabídka nižší kvality** (`slowOffer`) se ptá jednou za sekundu na `WorldView.picture.strained`. Ukáže se na místě krátkých oznámení (třída `.hud__toast`, takže ji
posouvají tytéž bannery i rámeček cíle; oznámení se pod ni posune). V boji, po smrti, s otevřeným oknem a pod věncem úkolu čeká, i když už byla vidět. Zůstane, dokud hráč
neodpoví; sama nikdy nic nepřepne. Pro každou kvalitu jen jednou na zařízení. Společný základ (jednou, čekání, zápis) je `ui/quality-offer/offer.ts`; počítač s myší má vlastní
pravidla, slova i vzhled ([client-shell.md](client-shell.md#když-počítač-nestíhá)). Na rozdíl od něj se prstů ptá i na kvalitu, kterou si hráč vybral sám.

**„Zkopírovat měření“** má v dotykovém režimu řádek „Tablet“: dotykové body, ikona nebo karta, měřítko obrazu, kolikrát se ztratil obraz a nejdelší čas na pozadí (počítá
se od prvního vstupu do světa, dokud se stránka nenačte znovu, i s vypnutým monitorem). Tlačítko má pro prst místo 44 px, kresba je stejná.

### Co stojí obraz a efekty akcí

Čas grafiky na snímek (`EXT_disjoint_timer_query`), Mac mini M4, stránka 1373 × 889:

| Obraz | Lipovec | Kotvín |
| „Střední“ 1373 × 889 | 3,2 ms | 3,6 ms |
| „Střední“ v nejmenším měřítku | – | 2,5 ms |
| „Střední“ v měřítku 1,25 | – | 5,3 ms |
| „Vysoká“ 2059 × 1333 | 7,0 ms | 8,0 ms |
| „Vysoká“ v nejmenším měřítku | 4,6 ms | 4,9 ms |

- Skoro tři čtvrtiny času „Střední“ rostou s počtem bodů. Dva kroky dolů (0,84) proto ušetří pětinu, hranici 3 % tedy bezpečně překročí.
- **Efekty akcí** (`render/fx`, každý vzhled zvlášť ve čtyřech okamžicích, dvacetkrát přes sebe, aby byl vidět): nejdražší je Nová úroveň a Bitevní
  pokřik, asi 0,05 ms, medián pod hranicí měření. 25 výbuchů naráz stojí 0,75 ms, 25 pokřiků naráz 1,4 ms. Na tabletu se proto nic nevypíná.
- **Světla efektů** nic nepřidají: půjčují si lampy, které se počítají pořád. Odebrání všech lamp nezměnilo čas víc než šum.

**Co odpoví jen skutečný iPad:** kolik snímků dá „Střední“ v Lipovci, ve stádu a v Kotvíně, jestli na něm ostřejší obraz vydrží, odkud jsou dlouhé snímky
nejhoršího 1 %, zahřívání, úsporný režim a jak dlouho stránka přežije na pozadí. Simulátor kreslí grafikou Macu a nic z toho neukáže.

## Návrat z pozadí

Tablet stránky na pozadí po čase zastaví. Když se hra v dotykovém režimu vrátí dopředu a zrovna čeká na další pokus o spojení, zkusí to
hned (`App.visibilityChanged` → `ZoneConnection.pageSeen`). Pravidla serveru se nemění. Telefon se navíc zeptá, jestli spojení ještě žije ([client-phone.md](client-phone.md)).

## Testy

- `input/touch-mode.test.ts` (kdy se režim zapne, klávesy), `i18n/translator.test.ts`, `input/attack-intent.test.ts`, `ui/combat-hud.test.ts` (`addView`),
  `features/touch/feature.test.ts` (díly jen pro prsty), `tools/content-build/src/touch-texts.test.ts`.
- `tools/content-build/src/touch-words.test.ts` nad skutečnými texty: žádný text, který jde potkat pod prsty, nejmenuje myš ani klávesu (výjimky jmenovitě s důvodem)
  a všech sedm prvních kroků má text pro prsty.
- `input/pinch.test.ts` (přiblížení, rychlé otáčení, prst, který přijde a odejde).
- `input/touch-gestures.test.ts`, `input/pointer-mouse.test.ts` („fingers“), `ui/touch/fingers.test.ts` (druhý prst, podržení, bublina),
  `ui/drag/finger.test.ts`, `util/targeting.test.ts` (`touchHit`), `render/world-view-layers.test.ts` (co prst trefí ve skutečném `WorldView`).
- `input/touch-stick.test.ts` (úhel proti WASD, rychlosti, kdo ji drží), `input/steer-controller.test.ts` („the stick of a finger“), „the stick“
  v `input/touch-gestures.test.ts` a `input/pointer-mouse.test.ts`.
- `ui/chat/chat-writing.test.ts`: psaní ze složeného řádku, kanál uprostřed věty, schovaná klávesnice.
- `render/dynamic-resolution.test.ts`, `ui/touch/slow-offer.test.ts`, `ui/perf-monitor/perf-monitor.test.ts` (řádek „Tablet“, čas na pozadí).
- `ui/touch/touch-css.test.ts`: žádné pravidlo z těchto stylů se nesmí dostat na počítač.
- `ui/touch/bar-size.test.ts`: velikost lišty, střed stránky, proužek zkušeností, spodní kraj a pruh pod lištou, rohy iPadOS a otevřený chat, spočítané ze stylů pro devět stránek a čtyři velikosti rozhraní.
- Záznamy klienta `client-touch` (prsty ve světě), `client-touch-stick` (páčka, každý způsob, jak se pustí) a `client-touch-hud` (režim, návrat z pozadí). **Všechny ostatní se nesmějí změnit.**
- `ui/character-window/chosen-tooltip.test.ts` (tooltip vybrané věci, dlouhý batoh), `ui/touch/windows-css.test.ts` (44 px, přepínače, velikost okna Postava).
- Rozměry, překryvy a obrázky: `tools/touch-check`, skutečné Safari: `tools/ipad-sim` ([touch-tools.md](../touch-tools.md)).

## Omezení

- Telefon má rozložení vlastní ([client-phone.md](client-phone.md)), tenhle režim na něm platí celý.
- Panel správy se pro prsty nezvětšuje, kromě karty „Půjčená odpověď“ (R3).
- Nikde není nastavení režimu pro hráče, jen adresa.
