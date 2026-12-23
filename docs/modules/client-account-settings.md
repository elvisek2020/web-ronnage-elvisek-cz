# Nastavení v účtu v klientovi (`apps/client/src/account-settings`, M4.16)

> Část klienta, ne modul simulace. Rozhodnutí [ADR 0056](../adr/0056-account-settings.md), zadání
> [docs/milestones/M4.16.md](../milestones/M4.16.md) §9, drát `packages/protocol/src/account-settings.ts`,
> serverová pravidla `apps/server/src/account-settings/rules.ts`.

## Účel

Co si hráč nastaví v jednom prohlížeči, má i v druhém a v aplikaci. Bez přihlášení a bez spojení se nic nemění:
platí kopie v prohlížeči.

| Jde s hráčem                                                                                                               | Zůstává v zařízení                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `controls` (klávesy, běh, útok kliknutím, automatické sbírání), `camera`, `view` (stavový panel, kompas, minimapa), `chat` | kvalita grafiky, celá obrazovka, velikost rozhraní, hlasitosti, monitor výkonu |
| na postavu `tutorial` (průvodce), `tracking` (sledované úkoly), `pins` (špendlíky), `fog` (prozkoumaná mapa)               |                                                                                |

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

1. **Zápis modulu** → `changedSections` porovná záznam po částech. Hlasitost ani velikost rozhraní nic neposílá,
   `keysNotice` se do porovnání nepočítá. Část dostane čas změny a čeká 2 s (mapa 30 s) na další.
2. **`signedIn(účet, postavy)`** po obnovení relace, přihlášení a s každým seznamem postav: `GET /api/settings`
   a porovnání po částech.
3. **Část bez `SectionMeta`** se s účtem ještě neporovnala. Účet vyhrává, ať je tu cokoli; co účet nemá, pošle se
   s největším stářím. Teprve potom mají změny svůj čas.
4. **Vstup do světa** čeká na načtení (`settled`, nejvýš 1,5 s), protože průvodce, sledované úkoly, špendlík a mapa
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

Stav (`off | synced | saving | offline`) ukazuje patička Nastavení.

## Jak přidat pole nebo část

- **Nové pole** v `controls`, `camera`, `view` nebo `chat`, nebo nová akce klávesy: zvyš číslo v `SECTION_FORMATS`.
  Starší klient pak záznam nechá být, místo aby ho uložil zpátky bez toho pole. Chybějící pole staršího záznamu
  zůstane, jaké je; chybějící akce dostane výchozí klávesu, když je volná (`bindingsFrom`). U `view` doplň
  i `VIEW_FIELDS`.
- **Nová část:** seznam a limit v `packages/protocol/src/account-settings.ts`, `SECTION_FORMATS` a kodek v
  `sections.ts`. Záznam na postavu potřebuje prefix v `RECORD_SECTIONS` (`<prefix>.<id postavy>[.<zóna>]`).
- Modul, jehož data mají jít s hráčem, musí dostat `synced.storage`, ne `localStorage`.

## Testy

`account-settings.test.ts`: dvě zařízení v obou pořadích, hodiny o den vedle, výpadek a zavřená stránka, zařízení
s historií a nové, pomalé načtení při vstupu do světa, změna po odhlášení, dva účty v jednom prohlížeči, novější
formát, rozbitá data, smazaná postava, odebraný špendlík, zóna, která vyrostla, blokované a plné úložiště, odmítnutá
část, migrace kláves, dvě karty jednoho i dvou hráčů (s událostí i před ní), relace obnovená pro jiný účet, vstup do
světa před odpovědí na známém zařízení.

## Omezení

- Záznamy smazané postavy zmizí z prohlížeče jen na stránce, která ji předtím měla v seznamu. Po obnovení stránky zůstanou
  ležet, nikam se neposílají (na serveru je smaže smazání postavy).
- Změna z druhého zařízení se neukáže uprostřed hry, až po návratu do výběru postavy.
- Obsahuje-li mapa postavy víc než 12 kB (asi tři velké zóny), zůstane jen v zařízení.
