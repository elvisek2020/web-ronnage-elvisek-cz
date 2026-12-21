# ADR 0009: Moby, AI, tab-target boj, smrt a respawn (M3)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md),
  [0006](0006-zone-presence.md), [0007](0007-map-movement-aoi.md), [0008](0008-fair-path-search.md)
- **Specifikace:** [docs/milestones/M3.md](../milestones/M3.md)

## Kontext

M3 přidává první hratelnou smyčku: hráč si vybere vlka, automaticky na něj útočí, vlk se brání,
umře a po `respawn_s` se objeví nový; hráč, který padne, se tlačítkem vrátí do města. Potřebujeme
rozhodnout, jak rozdělit logiku do sim modulů, jak moby posílat klientům, jak řešit smrt a co
ukládat. M4 (statistiky, XP) a M5 (loot) na to navážou, takže hranice musí vydržet.

## Rozhodnutí

1. **Čtyři nové sim moduly** s jasným vlastnictvím (pořadí po topologickém řazení:
   `spatial, movement, presence, aoi, vitals, combat, spawn, ai`):
   - `vitals` – `Health`, `Mana`, `Dead`, `CombatStats`, `Faction`, regenerace mimo boj,
     `applyDamage` (jediná cesta ke snížení HP), příkaz `vitals.respawn`;
   - `combat` – `Target`, `AutoAttack`, `SwingTimer`, příkazy `combat.target` / `combat.attack`,
     funkce `startAutoAttack` / `stopAutoAttack` (používá je i AI), systém přibližování a úderů;
   - `spawn` – komponenta `Mob`, příkaz `spawn.populate {zoneId}`, mrtvoly a respawn, událost
     `spawn.mob_killed` (s vrahem, XP/SP pro M4);
   - `ai` – `Brain` (idle → engaged → returning), aggro, oplácení útoku, leash a reset.
2. **Pohyb mobů = stejný modul `movement`.** Nová veřejná funkce `planMove(ctx, entity, cíl,
{seq, speed, by, maxPathLengthM})` dělá totéž co `move_to` (stejné kontroly, rozpočty
   ADR 0008 i události). `MovePath.by` říká, který systém cestu naplánoval (`combat`, `ai`,
   chybí = vlastní `move_to`), takže `combat` pozná, že hráč klikl jinam, a zruší auto-útok.
   Rychlost mobů nese komponenta `MoveSpeed`, mrtví mají `Immobile` (pohyb odmítnut `immobile`).
3. **Zdroj bojových čísel je komponenta `CombatStats`.** V M3 ji plní `vitals` z bloku `combat`
   povolání a `spawn` ze `stats` moba. M4 (odvozené statistiky z atributů, úrovně a vybavení)
   jen změní, kdo komponentu zapisuje; `combat` se nemění. Vzorec poškození je čistá funkce
   `resolveAttack` v `@ronnage/shared`, konstanty v `balance.yaml` (`combat`). Každý úder bere
   z `Rng` vždy tři čísla (minutí, kritický zásah, rozptyl), takže determinismus nezávisí na výsledku.
4. **Frakce místo seznamu výjimek.** `Faction` (`player` / `monster`) rozhoduje, kdo smí na koho
   útočit. PvP v M3 není (hráč nemůže napadnout hráče); později stačí změnit pravidlo frakcí.
5. **Moby ve stavu zvlášť: `state.mobs`** (Schema `.view()`, stejný AOI mechanismus jako hráči –
   modul `aoi` vidí každou entitu s `Position`). Statická pole (šablona, i18n klíč jména, úroveň,
   model, barva, měřítko) se pošlou jednou při vstupu do pohledu. Ostatní vidí jen `hpPct`
   (uint8, zaokrouhleno nahoru, 0 jen u mrtvého) a `dead`; přesné HP/MP vlastní postavy chodí
   zprávou `vitals` jen vlastníkovi, když se změní. Šetří to šířku pásma a nemusíme spoléhat na
   tagované pohledy na úrovni polí.
6. **Bojové události po ticku v dávce.** Server po kroku simulace pošle každému klientovi jednu
   zprávu `combat_events {tick, events}` s údery, jejichž útočník nebo cíl je v jeho AOI
   (nahrazuje nepoužitou `combat_event`). Protokol v4.
7. **Smrt.** Při 0 HP `vitals` přidá `Dead`, zastaví pohyb a nastaví `Immobile`. Mob leží
   `balance.spawn.corpse_s` jako mrtvola, pak entitu `spawn` zruší; nový mob (nová entita, nové id)
   vznikne `respawn_s` po smrti na náhodném průchozím místě oblasti (`Rng`). Hráč čeká na zprávu
   `respawn` a vrátí se na `spawn_point` zóny (náměstí) s plným HP/MP, bez postihu (postih až
   později). Moby se nikdy neukládají.
8. **Persistence bez změny schématu.** Sloupce `hp`/`mp` postavy existují od M1; server je nově
   čte ze simulace (autosave, odchod). Postava uložená mrtvá (`hp = 0`) se při dalším vstupu
   objeví na `spawn_point` s plným HP/MP (`presence.spawn` s `vitals.hp <= 0`). Volitelné
   pole `vitals` v `SpawnPayload` a `presence.player_entered` je aditivní (existující posluchači
   se nemění), proto ho nepovažujeme za změnu události, která by vyžadovala nový název.
9. **Zalidnění zóny je explicitní příkaz.** Simulace nezná „svou“ zónu, proto `ZoneRoom.onCreate`
   (a sim-runner, testy) zařadí `spawn.populate {zoneId}`. Spawny v YAML zóny odkazují na
   obdélníky `mob_area` z mapy (`area: hollow_meadow`); kruh `center` + `radius` zůstává pro zóny
   bez mapy (testy).
10. **Odchod z boje (doplněno po revizi M3).** Klient může socket zavřít s kódem CONSENTED
    (`room.leave(true)`), Colyseus pak volá rovnou `onLeave` bez okna pro reconnect. Aby to nebyl
    únik z prohraného boje, `ZoneRoom.onLeave` postavu, která je **v boji** (živá a buď zásah
    daný/přijatý před méně než `regen.out_of_combat_s` – `isInCombat`, nebo na ni někdo
    auto-útočí – `isAutoAttacked`), hned neodebere: zruší její vlastní auto-útok a `Target`
    (`combat.target null`), nechá ji ve světě (útočitelnou, nikdo ji neovládá, žádné zprávy) a
    po každém kroku kontroluje. Jakmile je mimo boj, mrtvá, nebo uplyne
    `balance.combat.logout_linger_max_s` (30 s), proběhne běžný odchod a uložení (mrtvá = `hp 0`
    → příště spawn na náměstí). Nový vstup téže postavy během čekání převezme existující entitu
    (stejné id, stejné HP) jako při převzetí jiným tabem. Vypnutí serveru (`shutdown`) čekání
    nepoužije. Od M4.2 (`docs/milestones/M4.2.md` §7.2) room postavu uloží hned na začátku čekání
    (úroveň, XP, SP, HP/MP, pozice; účet drží `CharacterSaveBarrier`, dokud uložení neskončí),
    aby seznam postav hned po odchodu ukazoval aktuální úroveň; závěrečné uložení při odebrání
    proběhne jako dřív.
11. **Převzetí a reconnect přenášejí bojový stav (doplněno po revizi M3).** Převzetí postavy
    novým tabem/zařízením ukončí na serveru auto-útok i `Target` (nový klient začíná bez cíle,
    server tedy nebojuje za klienta, který boj nevidí ani nezastaví); mrtvé postavě se znovu pošle
    `died` se jménem zabijáka (z `Dead.killer`). Reconnect (stejný klient si UI stav drží) dostane
    po `self` aktuální `auto_attack {target}` a případně `died`, protože zprávy z doby výpadku se
    ztratily.

## Důsledky

- Nová bojová pravidla = změna v jednom modulu; M4 přidá modul `stats` a odměny přes
  `spawn.mob_killed`, M5 loot přes stejnou událost.
- Hledání cest mobů sdílí rozpočty ADR 0008 (pojistka zóny na tick); honička přeplánovává nejvýš
  jednou za `repath_interval_ms` a jen když se cíl posunul o `repath_min_shift_m`, s krátkým
  limitem délky (`max_chase_path_m`), takže je levná.
- Klient potřebuje procedurální modely tvorů (vlk, kanec, pavouk, brouk); žádné stažené assety.
- `PROTOCOL_VERSION` 3 → 4, `CONTENT_FORMAT_VERSION` 2 → 3; DB migrace žádná.
