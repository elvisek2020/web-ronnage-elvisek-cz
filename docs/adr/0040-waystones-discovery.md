# ADR 0040: Cestovní kameny, objevy a body oživení (M6.2)

- **Stav:** přijato (implementováno v M6.2, paralelní stavba W1–W5; sloučeno s M4.9 a M4.10, čeká na vydání)
- **Datum:** 2026-12-22
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md),
  [0009](0009-mobs-combat-death.md), [0024](0024-roles-moderation.md),
  [0025](0025-mouse-controls-resting.md), [0032](0032-hotbar-persistence.md),
  [0038](0038-world-scale-coordinates.md)
- **Specifikace:** [docs/milestones/M6.2.md](../milestones/M6.2.md) §5, §6

## Kontext

Ve světě 1 km × 1 km trvá cesta z Lipovce do nejtěžšího kraje přes dvě minuty běhu. Roadmapa chce
cestovní kameny a přehled světa; bible světa přidává objevování skrytých míst a vyhlídek a návrat
po smrti do nejbližší osady. Modul `gm` (teleport) zároveň upravuje paralelní M4.10 (menu správce),
protokol v10 patří M4.10 a nastavení v6 M4.9.

## Rozhodnutí

1. **Dva nové sim moduly:** `discovery` (co postava našla: kameny do 8 m, oblasti s `discover`
   nebo `vista`; důvěryhodné `discovery.restore` z DB; událost `discovery.found`) a `travel`
   (sesílání 4 s, přerušení vlastním pohybem, útokem, dovedností, zásahem, smrtí a posazením,
   cooldown 60 s, přistání v kruhu 2–4 m, volba bodu oživení). Čísla jsou v `balance.world`.
2. **Teleport přes nové aditivní veřejné API `movement.teleport()`**, událost
   `movement.teleported {reason}`. Modul `gm` se nemění (sloučení s M4.10).
3. **Pravidla cesty:** živá postava, mimo boj, **nesedí** (soulad s pravidlem M4.9 „nejdřív vstaň“),
   stojí do 5 m od objeveného kamene, cíl je objevený a jiný. Cesta je zdarma
   (`waystone_fee_gold: 0`, jiná hodnota je do budoucna a potřebuje tok přes ledger).
4. **Oživení:** `respawn` (vitals) vrací postavu na spawn zóny a `travel` ji ve stejném ticku
   přesune do nejbližšího bodu oživení (k místu smrti), jehož kámen postava zná. Lipovec je známý
   vždy (`known_by_default`). Smrt tak nefunguje jako teleport do neznámých míst.
5. **Protokol jen aditivně** (`packages/protocol/src/travel.ts`, na konci seznamů):
   C→S `waystone_travel {to, seq?}` (1/s); S→C `discoveries`, `discovery_found`, `travel_state`,
   `travel_rejected`. `PROTOCOL_VERSION` M6.2 nezvyšuje.
6. **DB:** migrace `0012_m6_2_discovery`, tabulka `character_discovery (character_id FK cascade,
zone_id, kind waystone|landmark, ref_id, discovered_at, PK(character_id, zone_id, kind,
ref_id))`, jen `INSERT … ON CONFLICT DO NOTHING`. Načtení v `onAuth` (selhání = jen Lipovec,
   nikdy chyba vstupu; oprava z revize: sken postavy se pak pozastaví, aby se XP za už uložené
   místo nevyplatilo podruhé, a autosave načtení opakuje), zápis každého objevu. Cooldown cesty se neukládá.

## Důsledky

- Objev je trvalý a idempotentní; duplicita ani ztráta nevzniká ani při převzetí postavy nebo
  výpadku (opakovaný zápis je no-op, akceptace E2E `world`).
- Klient bere kameny a body oživení z `__WORLD_GUIDE__`; atlas a cestovní panel posílají jen záměr.
- Zamítnuto: teleport přes `gm.teleport` (konflikt s M4.10), placené cesty už teď (bez obchodů
  M6 nemají smysl), svitek návratu (odloženo), mlha mapy na serveru (odloženo do M6.3).
- **Dodatek 28. 12. 2026:** od začátku zná každý jen kámen v Lipovci. Kotvín (od M6.3 `known_by_default`) postava najde, nebo ji ho naučí přijetí úkolu „Dopis do Kotvína“
  (`teaches: kotvin`, od 4. úrovně). Postavám založeným dřív ho zapsala migrace `0026_kotvin_known`. Kdo padne daleko na jihu a Kotvín nezná, probudí se v Lipovci.
