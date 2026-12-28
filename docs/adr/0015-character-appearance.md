# ADR 0015: Vzhled postavy v obsahu, databázi a protokolu (M4.3)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md),
  [0005](0005-auth-sessions.md), [0006](0006-zone-presence.md), [0007](0007-map-movement-aoi.md),
  [0014](0014-asset-pipeline-licensing.md)
- **Specifikace:** [docs/milestones/M4.3.md](../milestones/M4.3.md) (§5, §6)

## Kontext

Akceptace M4.3 zní „vzhled se uloží a vidí ho ostatní“. Hráč si při založení postavy zvolí
stavbu těla, pleť, účes, barvu vlasů, vousy a barvu oděvu; volba musí přežít odhlášení a restart
a ostatní hráči ji musí vidět. Dosud postava nesla jen `classId` a klient ji obarvil barvou
povolání. Herní logika (simulace) vzhled nepotřebuje. Možnosti se budou rozšiřovat (placené
outfity, další účesy), takže nesmí být natvrdo v kódu.

## Rozhodnutí

1. **Katalog v obsahu.** `content/appearance.yaml` definuje sloty (pořadí = pořadí v UI i na
   drátě) druhu `body` (právě jeden, první), `part` (díly modelu, např. účes) a `tint` (barva
   pro roli meshů `skin`, `hair`, `outfit`) a jejich možnosti s neutrálními českými názvy přes
   i18n. Povolání určuje outfit, zbraně, animaci útoku a výchozí vzhled
   (`classes/*.yaml appearance`). Možnost lze omezit na povolání (`classes`). Id se ukládají do
   databáze, proto se nikdy nemažou ani nepřejmenovávají; nepoužívané se označí
   `deprecated: true` (v UI skryté, uložené dál platí). `CONTENT_FORMAT_VERSION` 6.
2. **Výběr = mapa `slot -> možnost`, ne indexy.** Je samopopisná a odolná vůči přidání slotů
   i změně pořadí. Validace a doplnění výchozích hodnot je čistá funkce v `@ronnage/shared`
   (`validateAppearance` pro nové postavy, `resolveAppearance`, která nikdy nehází, pro uložená
   nebo přijatá data); používá ji server i klient.
3. **Databáze:** sloupec `character.appearance jsonb NOT NULL DEFAULT '{}'` (migrace
   `0003_m4_3_character_appearance`). Nová postava dostane úplný, zvalidovaný výběr. Postavy
   z doby před M4.3 mají `{}` a při čtení se vyřeší na výchozí vzhled povolání – žádné
   dopočítávání dat. V M4.3 je vzhled po založení neměnný (ukládání stavu ho nepíše); změna
   v lobby je pozdější rozšíření.
4. **HTTP:** `POST /api/characters` přijme volitelné `appearance` (striktní Zod: nejvýš 12 párů
   snake_case id). Chybějící sloty doplní výchozí hodnoty povolání, neznámý slot, neznámá,
   zastaralá nebo povolání nedovolená možnost vrátí `400 appearance_invalid`
   (`error.appearance_invalid`, parametr `slot`). `GET /api/characters` vrací vyřešený vzhled
   (náhled v lobby), `GET /api/meta` katalog bez renderovacích dat (`appearance.slots`) a výchozí
   vzhled každého povolání (`classes[].appearanceDefaults`).
5. **Stav zóny:** `PlayerState.appearance` je jeden řetězec `slot=možnost;…` v pořadí slotů
   katalogu (`encodeAppearance`/`decodeAppearance` v `@ronnage/protocol`, nejvýš 400 znaků).
   Je statický: nastaví ho `ZoneRoom.onPlayerEntered` z načteného záznamu postavy a už se
   nemění, takže stojí bajty jen při vstupu do AOI (asi 80 B na hráče). Klient řetězec dekóduje
   a vyřeší proti katalogu z buildu.
6. **Simulace o vzhledu neví.** Je to prezentační údaj jako jméno; projekci dělá tenký adaptér
   `ZoneRoom` z `CharacterRecord`. Žádný nový sim modul, příkaz ani událost.
7. **`PROTOCOL_VERSION` 4 → 5.** Tvar stavu se mění a pravidlo projektu říká, že změna polí stavu
   je změna protokolu. Join options ani zprávy se nemění. Klient a server se nasazují společně;
   otevřená stará záložka dostane 4001 a obnoví se, čímž si zároveň stáhne nové modely.

## Zvažované alternativy

- **Vnořené Schema `AppearanceState` s poli:** typovaná, ale sloty jsou definované obsahem,
  takže by každé nové pole znamenalo změnu protokolu. Řetězec je obecný a statický.
- **Indexy místo id (`"0.3.1"`):** kratší, ale křehké při změně pořadí nebo přidání možnosti
  a nečitelné v databázi.
- **Samostatná tabulka `character_appearance`:** zbytečný join; jsonb ve stejném řádku se čte
  s postavou jedním dotazem.
- **Vzhled přes simulaci (`presence.spawn`):** sim by nesl data, která nepotřebuje, a porušil by
  oddělení herní logiky od prezentace.
- **Ponechat verzi 4 (aditivní pole):** Colyseus by stav dekódoval i starým klientem, ale ten by
  vzhled ignoroval a neměl modely; jasná verze je bezpečnější.

## Důsledky

- Přidání možnosti nebo slotu = úprava YAML, i18n a případně receptu assetu; kód se nemění.
- Starší postavy vypadají jako výchozí vzhled svého povolání, dokud nevznikne změna vzhledu.
- **Dodatek 28. 12. 2026:** těla `sturdy` a `slender` jsou muž a žena a tak se i jmenují („Mohutná“ a „Štíhlá“ nikdo nepochopil). Díl, který
  patří jen k jednomu tělu (plnovous), má `bodies`. Kdo ho má uložený s druhým tělem, kreslí se bez něj (`resolveAppearance`), databáze se
  nemění. Rod hráče z toho žádný text neodvozuje.
- Boti a E2E mohou vzhled vynechat (doplní se výchozí) nebo si možnosti přečíst z `/api/meta`.
