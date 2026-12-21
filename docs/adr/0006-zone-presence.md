# ADR 0006: Přítomnost hráčů v zóně, duplicitní přihlášení a reconnect (M1)

- **Stav:** přijato
- **Datum:** 2026-12-20

## Kontext

V M1 vstupují postavy do zóny a vidí se navzájem. Pozici potřebují i další systémy (pohyb v M2,
moby v M3). Simulace nesmí sahat na DB, ukládání má reagovat na události. Hráč může otevřít hru
ve dvou záložkách nebo na dvou zařízeních a spojení přes mobilní sítě občas spadne.

## Rozhodnutí

1. **Dva moduly simulace:**
   - `spatial` vlastní komponentu `spatial.position` (`x`, `z`, `heading`) a pomocné funkce
     geometrie zóny. Nemá příkazy ani systémy. Pohyb (M2) a moby (M3) na něm stavějí.
   - `presence` (`dependsOn: ['spatial']`) vlastní komponentu `presence.player`, systémové příkazy
     `presence.spawn` / `presence.despawn` (actor musí být `null`, klient je poslat nemůže)
     a události `presence.player_entered` / `presence.player_left`. `player_left` se emituje
     **před** zničením entity a nese poslední pozici.
2. **Kde se postava objeví:** adaptér pošle uloženou pozici, pokud je postava uložená v zóně
   této room, jinak `null`. `presence` použije uloženou pozici, jen když leží uvnitř zóny,
   jinak spawn point zóny z obsahu. Rozhodnutí je deterministické a testovatelné v sim.
3. **Persistence** poslouchá `presence.player_left` (a autosave čte stav světa) v adaptéru
   `ZoneRoom` a ukládá přes `CharacterRepository.saveState` s optimistickým zamykáním `version`.
   Ukládá se při odchodu, periodicky (`AUTOSAVE_INTERVAL_S`, výchozí 60 s) a při vypnutí serveru
   (onDispose zařadí `despawn` všech hráčů s důvodem `shutdown`, provede jeden krok simulace
   a počká na dokončení zápisů).
4. **Duplicitní přihlášení** stejné postavy řeší adaptér bez účasti simulace: starší spojení
   dostane zprávu `error` `{4006, error.kicked_duplicate_login}` a server ho zavře
   (`client.leave(CloseCode.CONSENTED)`), nové spojení **převezme existující entitu** (pozice,
   id entity i rozpracovaná `version` zůstanou, ostatní hráči nic nepoznají). Starší spojení při
   odchodu už nic neukládá ani nedespawnuje. Pokud starší spojení čeká v reconnect okně, jeho
   reconnect se zruší (`Deferred.reject()`); zprávu 4006 dostat nemůže (nemá socket).
   - **Vyhrává novější spojení, i proti automatickému rejoinu.** Klient posílá v join options
     `resume: true` u každého **automatického** rejoinu (retry po ztrátě spojení), explicitní
     join po akci hráče (`Vstoupit`, `Vstoupit znovu`) ho neposílá. Server automatický rejoin
     **odmítne** s `4006 kicked_duplicate_login` (v `onAuth`, pro souběh ještě jednou v `onJoin`),
     pokud postavu právě hraje jiné **připojené** spojení. Klient pak skončí jako
     `kicked_duplicate` a nabídne „Vstoupit znovu“. Stará záložka nebo notebook probuzený ze
     spánku tak postavu novějšímu zařízení nevezme zpět. Pokud držitel postavy sám čeká v reconnect
     okně (nikdo ji nehraje živě), automatický rejoin ji převzít smí (typicky vlastní místo, na
     které SDK rezignovalo). Explicitní join převezme postavu vždy.
   - Mezera: když server ještě nezaznamenal pád starého socketu (half-open TCP, do ping
     timeoutu), považuje staré spojení za živé a automatický rejoin téhož klienta odmítne; hráč
     klikne na „Vstoupit znovu“.
5. **Reconnect:** při nedobrovolném výpadku (`onDrop`) adaptér zavolá
   `allowReconnection(client, RECONNECT_WINDOW_S)` (výchozí 20 s, 0 = vypnuto). Postava mezitím
   zůstává ve světě. Když se klient vrátí, pokračuje beze změny (dostane znovu `self`). Když okno
   vyprší, Colyseus zavolá `onLeave` a postava odchází jako při běžném odhlášení. SDK klienta
   reconnect zkouší samo (`room.onDrop` / `onReconnect`), vlastní rejoin klienta s novým joinem
   přichází až po neúspěchu.
6. **Projekce stavu:** `ZoneState.players` (mapa podle id entity) se plní z událostí presence
   a pozice se každý tick synchronizují z komponenty `spatial.position`. V M1 vidí každý hráč
   všechny hráče v room, filtrování podle okolí (AOI) přijde v M2. Tvar stavu popisuje
   `ZoneStateView` v `@ronnage/protocol`.
7. **Jedna room na zónu a proces (singleton).** Matchmaking vystavuje jen `joinOrCreate`
   a `reconnect` (`matchMaker.controller.exposedMethods`, `create`/`join`/`joinById` jsou
   vypnuté), takže klient nemůže založit další instanci zóny. Room se sama neruší
   (`autoDispose = false`, zóna je trvalý svět a běží i bez hráčů) a druhá instance téže definice
   se odmítne vytvořit (registr v `defineZoneRoom`, uvolní se až po závěrečném uložení
   v `onDispose`). `bindings` jediné room je tak procesně jediná přítomnost postav a duplicitní
   login se nemůže obejít přes jinou room. Více zón nebo instancí (M2+) bude potřebovat registr
   přítomnosti napříč room (Colyseus presence / Redis).

## Důsledky

- Simulace zůstává čistá: spawn a despawn jsou běžné příkazy, takže je sim-runner může přehrát.
- Mezi joinem a prvním tickem (max. 1 tick) klient ještě nemá entitu. `actor = null` v simulaci
  znamená důvěryhodný systémový příkaz (`core/commands.ts`, `presence` to tak používá), proto
  adaptér zprávy klienta bez entity (ještě nespawnutý, nahrazený, vyhozený) **zahodí** a do
  simulace nikdy nepošle. Příkaz od klienta má vždy `actor` = jeho entita.
- Při pádu procesu (bez graceful shutdown) se ztratí změny od posledního autosave (max. 60 s).
