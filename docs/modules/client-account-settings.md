# Nastavení v účtu v klientovi (`apps/client/src/account-settings`, M4.16)

> Část klienta, ne modul simulace. Rozhodnutí [ADR 0056](../adr/0056-account-settings.md), zadání
> [docs/milestones/M4.16.md](../milestones/M4.16.md) §9, drát `packages/protocol/src/account-settings.ts`,
> serverová pravidla `apps/server/src/account-settings/rules.ts`.

## Účel

Co si hráč nastaví v jednom prohlížeči, má i v druhém a v aplikaci. Bez přihlášení a bez spojení se nic nemění:
platí kopie v prohlížeči.

| Jde s hráčem                                                                                                                              | Zůstává v zařízení                             |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `controls` (klávesy, běh, útok kliknutím, automatické sbírání), `camera`, `view` (stavový panel, kompas, minimapa, skrytá přilba), `chat` | kvalita grafiky (`graphics`), celá obrazovka   |
| `audio` (šest hlasitostí i s vypínači), `display` (velikost rozhraní, monitor výkonu)                                                     | boti na mapě správců (`interface.showMapBots`) |
| na postavu `tutorial` (průvodce), `tracking` (sledované úkoly), `thumb` (dovednosti pod palcem), `fog` (prozkoumaná mapa)                 |                                                |

## Soubory

| Soubor                | Co dělá                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| `contracts.ts`        | rozhraní `AccountSettings`, záznam `SyncMeta`, čísla formátů `SECTION_FORMATS`                          |
| `synced-storage.ts`   | `Storage` pro moduly hry: ohlásí zápis **před** provedením; co prohlížeč nevezme, drží v paměti stránky |
| `sections.ts`         | část ↔ záznamy v úložišti (`sectionCodec`), které části zápis změnil (`changedSections`), co je výchozí |
| `sync-model.ts`       | čistá pravidla: co po odpovědi převzít, poslat, sjednotit nebo nechat být (`resolveSection`)            |
| `account-settings.ts` | přihlášení, střídání účtů, odesílání, opakování                                                         |

`main.ts` vytvoří `createSyncedStorage(localStorage)` a dá ho všem modulům, které něco ukládají, `App` přidá volání s tokenem
(`AppDeps.accountSettings`).

## Jak to běží

1. **Zápis modulu** → `changedSections` porovná záznam po částech. Kvalita grafiky nic neposílá,
   `keysNotice` se do porovnání nepočítá. Část dostane čas změny a odejde 2 s po poslední změně, nejpozději 10 s po
   první: tažený posuvník pošle, kde skončil, a na limit 30 požadavků za minutu nedosáhne. Co se změní, když je
   požadavek na cestě, neodchází hned po odpovědi, ale čeká zase svůj čas. Mapa čeká 30 s.
2. **`signedIn(účet, postavy)`** po obnovení relace, přihlášení a s každým seznamem postav: `GET /api/settings`
   a porovnání po částech.
3. **Část bez `SectionMeta`** se s účtem ještě neporovnala. Účet vyhrává, ať je tu cokoli; co účet nemá, pošle se
   s největším stářím. Teprve potom mají změny svůj čas.
4. **Vstup do světa** čeká na načtení (`settled`, nejvýš 1,5 s), protože průvodce, sledované úkoly a mapa
   se čtou při stavbě světa. Pak se jejich záznamy odpovědí na načtení až do výběru postavy nemění.
5. **Odeslání** po jednom požadavku, nejvýš 16 částí a 22 kB dat, části nad limit zůstanou místní. Odpověď říká, co je
   uložené teď; když mezitím vyhrálo jiné zařízení, převezme se to. Po chybě znovu za 5, 15, 60 a 300 s a s událostí
   `online`. Část, kterou server odmítne (400), se pošle sama, aby nezdržela ostatní, a pak čeká na další změnu.
6. **`flush`** při odchodu ze světa, odhlášení, skrytí karty a `pagehide` (`keepalive`).
7. **Jiný účet:** části dosavadního vlastníka se odloží do `SyncMeta.parked` (nejvýš 4 účty) a nový dostane svoje
   odložené, nebo výchozí. První změna po odhlášení si předtím odloží stav, takže změna cizího hráče nikdy
   neskončí v účtu toho předchozího.

8. **Víc karet jednoho prohlížeče** sdílí záznamy i `ronnage.sync.v1`. Karty jednoho hráče se sledují událostí
   `storage` (`reread()` obchodů) a `set()` zapisuje jen to, co hráč změnil. Když se v jiné kartě přihlásí jiný účet,
   patří kopie jemu (`SyncMeta.owner`): karta prvního hráče to pozná dřív, než na sdílený záznam sáhne
   (`checkOwner`, `SyncedStorage.onAccess`), dál drží nastavení jen v paměti (`isolate`), změny si ukládá do svých
   `parked` a nic neposílá. Zpátky si kopii vezme dalším `signedIn`. Volání za účet, kterému už obnovená relace
   nepatří, odmítne `App.requireAccount`.
9. **Známé zařízení, které vstoupí do světa bez odpovědi:** změna části postavy si zapamatuje, kdy ji zařízení vidělo
   naposled (`SectionMeta.base`), a čeká. Neměnil-li ji od té doby nikdo jiný (tolerance 30 s), odejde jako běžná
   změna; jinak vyhraje účet a průvodci se sjednotí (`mergeGuide`: splněné kdekoli je splněné, znovu spuštěný vyhraje).

Stav (`off | synced | saving | offline`) ukazuje patička Nastavení, jen když se neukládá k účtu (`off`, `offline`).

### Části `audio` a `display`

Do 24. 12. 2026 patřily zařízení (`LATE_SECTIONS`). Každá je samostatná část, ne nové pole ve `view`: starší klient
neznámou část přeskočí a svoje části synchronizuje dál, s vyšším formátem `view` by o něj přišel.

- **Prohlížeč z doby předtím** má hodnoty bez `SectionMeta`. Má-li účet svoje, platí ty; nemá-li, zůstanou hodnoty zařízení
  a uloží se k účtu. Když se jako první přihlásí jiný hráč, nechá si je také, nevynulují se nikomu.
- **Chybějící nebo neplatná položka** (i jen `volume` nebo `muted` jednoho kanálu) nechá hodnotu tohoto zařízení.
- **Starší server** neznámou část odmítne (400), ostatní uloží; část počká na příští načtení stránky.
- **Stará otevřená stránka** vedle nové o hlasitosti nic nehlásí. Co v ní hráč změní, uvidí nová stránka hned a pošle to
  s příští vlastní změnou zvuku; přijde-li dřív odpověď účtu, platí účet.
- **Zvuk se přizpůsobí hned:** kodek píše přes obchod nastavení, `main.ts` volá `audio.setVolumes`. Před prvním gestem si
  zvuk hodnotu jen zapamatuje, `AudioContext` tím nevznikne.

### Formát 2 až 4 u `view`, formát 2 u `audio`

`view` má navíc `hideHead` (skrytá přilba, [client-armour.md](client-armour.md)) od formátu 3 `passingWords` (hlášky lidí, [client-voice.md](client-voice.md)) a od formátu 4 `companionWords` (Toník si povídá, [client-companions.md](client-companions.md)), `audio` kanál `voice` ([hlasy](client-voice.md)). Proto má `view` formát 4 a `audio` formát 2:
otevřená stránka staršího vydání je nechá být. Záznam bez těchto polí nechá hodnoty zařízení, výchozí jsou `false`, u `passingWords` a `companionWords` `true`, a 85 %.
Odložený záznam jiného hráče ze stejného prohlížeče (`parked`) si místo nich vezme výchozí hodnoty, nikdy volbu toho, kdo hrál před ním.

### Formát 2 u `controls`

`controls` má navíc `nextAttacker` (další útočník po zabití, [client-mouse.md](client-mouse.md#další-útočník-featurescombatnext-targetts)), výchozí zapnuto.
Platí totéž: starší stránka záznam nechá být a záznam bez pole nechá hodnotu zařízení.

### Část `thumb`

Od 29. 12. 2026, na postavu, formát 1, nejvýš 1 kB: `{v: 1, by: {'<první tlačítko odpovědi nebo prázdné>': [id | null, id | null, id | null]}}` ([client-touch.md](client-touch.md#tři-dovednosti-pod-palcem)).
Starší server ji odmítne (400) a volba zůstane v zařízení, starší klient ji přeskočí.

## Jak přidat pole nebo část

- **Nové pole** v `controls`, `camera`, `view` nebo `chat`, nebo nová akce klávesy: zvyš číslo v `SECTION_FORMATS`.
  Starší klient pak záznam nechá být, místo aby ho uložil zpátky bez toho pole. Chybějící pole staršího záznamu
  zůstane, jaké je; chybějící akce dostane výchozí klávesu, když je volná (`bindingsFrom`). U `view` a `display`
  doplň i `VIEW_FIELDS` nebo `DISPLAY_FIELDS`.
- **Nová část:** seznam a limit v `packages/protocol/src/account-settings.ts`, `SECTION_FORMATS` a kodek v
  `sections.ts` (co dosud patřilo zařízení, i do `LATE_SECTIONS`). Záznam na postavu potřebuje prefix v `RECORD_SECTIONS` (`<prefix>.<id postavy>[.<zóna>]`).
- Modul, jehož data mají jít s hráčem, musí dostat `synced.storage`, ne `localStorage`.

## Testy

`account-settings.test.ts`: dvě zařízení v obou pořadích, hodiny o den vedle, výpadek a zavřená stránka, zařízení
s historií a nové, pomalé načtení při vstupu do světa, změna po odhlášení, dva účty v jednom prohlížeči, novější
formát, rozbitá data, smazaná postava, odebraný záznam, zóna, která vyrostla, blokované a plné úložiště, odmítnutá
část, migrace kláves, dvě karty jednoho i dvou hráčů (s událostí i před ní), relace obnovená pro jiný účet, vstup do
světa před odpovědí na známém zařízení. Hlasitosti, velikost rozhraní a monitor: zařízení z vydání předtím, chybějící
a rozbitá pole, starší server, stará stránka vedle nové, dva hráči, minuta tažení posuvníku (i na pomalém spojení),
změna během pokusu po výpadku, odpověď uprostřed tažení
a zvuk před prvním gestem.

## Omezení

- Záznamy smazané postavy zmizí z prohlížeče jen na stránce, která ji předtím měla v seznamu. Po obnovení stránky zůstanou
  ležet, nikam se neposílají (na serveru je smaže smazání postavy).
- Změna z druhého zařízení se neukáže uprostřed hry, až po návratu do výběru postavy.
- Kdo na novém zařízení ztlumí hru na úvodní obrazovce a teprve pak se přihlásí, dostane hlasitosti svého účtu.
- Obsahuje-li mapa postavy víc než 12 kB (asi tři velké zóny), zůstane jen v zařízení.
