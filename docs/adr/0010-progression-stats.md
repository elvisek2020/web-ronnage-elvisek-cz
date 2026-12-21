# ADR 0010: Zkušenosti, úrovně a statistiky postavy (M4)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md),
  [0009](0009-mobs-combat-death.md)
- **Specifikace:** [docs/milestones/M4.md](../milestones/M4.md)

## Kontext

M3 bere bojová čísla hráče přímo z bloku `combat` třídy a XP/SP z mobů jen nese v události
`spawn.mob_killed`. M4 přidává úrovně 1–20, zkušenosti, body dovedností (SP) a odvozené
statistiky z vlastností (atributů) a úrovně. Potřebujeme rozhodnout, kde ta logika žije, jak se
čísla dostanou do boje, co se ukládá a jak to posílat klientovi, aniž bychom zbytečně měnili
`combat` a protokol.

## Rozhodnutí

1. **Nový sim modul `progression`** (`dependsOn: presence, vitals, spawn`; výsledné pořadí
   `spatial, movement, presence, aoi, vitals, combat, spawn, ai, progression`). Vlastní komponenty
   `Level`, `Experience {xp, sp}` a `StatSheet {attributes, stats}`. Poslouchá
   `presence.player_entered` (načtení úrovně), `spawn.mob_killed` (XP/SP vrahovi) a `vitals.died`
   (postih za smrt, v M4 nastavený na 0). Veřejná funkce `grantXp` je jediná cesta k přidání XP.
   Systémy ani příkazy nemá, klient nic neposílá.
2. **Jeden zdroj statistik = vzorec `derivePlayerStats`** v `packages/shared/src/formulas.ts`
   (třída + úroveň + koeficienty `balance.stats`). Volá ho `vitals` při vstupu hráče (úroveň
   z `presence.player_entered.progress`) a `progression` při postupu na vyšší úroveň přes novou
   funkci `vitals.applyStats`. `combat` dál čte jen komponentu `CombatStats`; přibylo nepovinné
   `critChance` (moby ho nemají → `balance.combat.crit_chance`). S vlastnostmi na
   `attribute_base` (10) a úrovní 1 vyjdou přesně základní čísla třídy, takže testy M3 platí beze
   změny.
3. **Model XP „po úrovních“:** `xp` je postup uvnitř aktuální úrovně (0 ≤ xp < xpToNext, na
   maximu 0), `sp` se jen sčítá. Tabulka `balance.progression.xp_to_next` (19 hodnot) je
   vygenerovaná vzorcem `xpToNext` (`round(100 · L^2,4)`) a uložená jako data; content-build
   hlídá délku (`max_level − 1`) a růst. Víc úrovní najednou je možné; na úrovni 20 se další XP
   zahazují. Postup na úroveň doplní HP i MP.
4. **Snížení XP za slabé moby:** faktor 1, dokud je mob nejvýš `free_levels` (2) pod hráčem, pak
   −25 % za každou další úroveň, minimálně 10 % (`balance.progression.level_diff_xp`). Silnější
   mob bonus nedává. XP i SP se zaokrouhlují dolů. Bez party: vše dostane ten, kdo zasadil
   poslední ránu.
5. **Databáze beze změny schématu.** Sloupce `level`, `xp`, `sp` v tabulce `character` existují
   od M1 (`pnpm db:generate` hlásí „No schema changes“), takže žádná migrace. Ukládají se stejnými
   cestami jako HP/MP (odchod, autosave, vypnutí; optimistický zámek `version`).
   `GET /api/characters` vrací uloženou úroveň.
6. **Protokol zůstává v4.** Nové zprávy S→C jen přibývají: `progress {level, xp, xpToNext, sp}`,
   `stats {level, attributes, maxHp, …}`, `xp_gain {xp, sp, source}` (dřív definovaná, nikdy
   neposílaná) a `level_up {level}`. Ostatní hráči vidí úroveň v `PlayerState.level`. Žádná nová
   zpráva C→S, join options ani stav se nemění, takže starý klient nic nerozbije.
7. **Vlastní názvy vlastností:** síla, obratnost, odolnost, intelekt, moudrost, vůle (klíče
   `str, dex, con, int, wis, will`, zkratky SÍL/OBR/ODO/INT/MOU/VŮL). Žádné názvosloví z Lineage II.

## Důsledky

- `combat` se mění jen v jednom místě (crit z `CombatStats.critChance`).
- Ladění růstu postavy je čistě v YAML (`content/classes/*.yaml` `growth`, `balance.stats`,
  `balance.progression`).
- Změna tabulky XP může nechat uložené `xp` nad novým požadavkem; při načtení se jen ořízne
  (žádný automatický postup), další zisk XP úroveň zvedne.
- Postih za smrt, party a sdílení XP, utrácení SP a vybavení ovlivňující statistiky přijdou
  později; `StatSheet` a `derivePlayerStats` jsou místo, kam se napojí.
