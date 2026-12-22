# ADR 0038: Měřítko světa a souřadnice – jedna otevřená zóna 1024 × 1024 m (M6.2)

- **Stav:** přijato (implementováno v M6.2, paralelní stavba W1–W5; sloučeno s M4.9 a M4.10, čeká na vydání)
- **Datum:** 2026-12-22
- **Navazuje na:** ADR [0006](0006-zone-presence.md), [0007](0007-map-movement-aoi.md),
  [0008](0008-fair-path-search.md), [0012](0012-partial-paths-client-movement.md),
  [0022](0022-wasd-steering.md)
- **Specifikace:** [docs/milestones/M6.2.md](../milestones/M6.2.md) §3, §7, bible světa
  [docs/world/greenhollow-world.md](../world/greenhollow-world.md)

## Kontext

Zóna `zone.greenhollow` měří 256 × 256 m (512 × 512 buněk po 0,5 m) a pro otevřený svět s úrovněmi
až 20 nestačí. Uživatel chce svět „aspoň 10× větší“. Roadmapa M6.2 počítala s krokem 1 (zvětšit
zónu v rámci kvantizace 0–1024 m) a krokem 2 (více zón s přechody). Pozice ve stavu jsou 16bitové
na 0–1024 m (`STATE_POSITION_MAX_M`) a `MAX_ZONE_EXTENT_M` je od M2 1024, takže krok 1 nepotřebuje
změnu protokolu. Paralelně vznikají M4.9 a M4.10, jejichž testy a fixtury počítají s dnešními
souřadnicemi.

## Rozhodnutí

1. **Jedna souvislá zóna 1024 × 1024 m** (2048 × 2048 buněk po 0,5 m, 16× plocha), id zůstává
   `zone.greenhollow`, zobrazovaný název „Lipovské pomezí“. Více zón s přechody se odkládá do M6.3.
2. **Stará úžlabina zůstává na x 0–256, z 0–256 (posun 0).** Žádná migrace pozic v DB, žádná
   změna fixtur, událostí (M5.1), průvodce ani teplotní mapy. map-gen kreslí okno 0–256 starými
   konstantami a vlastním proudem náhody bajtově shodně, se třemi povolenými výjimkami: otevření
   okraje v průsmycích, prodloužení cest k nim a cestovní kámen a ukazatele (M6.2 §3.1).
3. **Úroveň roste se vzdáleností od Lipovce** (SZ roh → JV roh, úrovně 1–20), pásma oddělují
   hřbety s průsmyky a řeky s mosty.
4. **Server:** A\* hledá v okně kolem startu (pomocná paměť 801–883² buněk místo 2048²), nečinné
   moby daleko od hráčů myslí řídce (`balance.ai.dormancy`). Rozpočty hledání (ADR 0008), délky
   cest (ADR 0012) a AOI (3 × 3 buňky po 32 m) se nemění.
5. **Klientská mlha mapy** zůstává pod klíčem `ronnage.mapfog.v1.*`; starý záznam 32 × 32 se po
   řádcích zkopíruje do mřížky 128 × 128 (buňka 8 m se nemění).

## Důsledky

- Protokol a nastavení klienta se kvůli velikosti nemění (vychází s protokolem v10 a nastavením
  verze 6 z M4.9 a M4.10); `CONTENT_FORMAT_VERSION` 11 přidává
  nové povrchy, rekvizity, výšky, biomy a cestovní kameny (ADR 0039, 0040).
- Kolizní mřížka a navigace mají po 4 MB, regiony `navRegions` 16 MB: v pořádku vůči `mem_limit`
  1 GB. Plná pomocná paměť A\* (84 MB) je zakázaná, proto okénkové A\*.
- Nejvzdálenější kraj je asi 1,3 km od Lipovce; cestovní kameny a body oživení to zkracují.
- Zamítnuto: posun úžlabiny do středu (migrace DB, přepis fixtur a událostí, riziko tichých chyb
  při sloučení s M4.9 a M4.10) a více zón už v M6.2 (transfer ticket, `filterBy`, mlha na serveru:
  velké riziko duplikace stavu za jeden den).
