# ADR 0025: Ovládání myší (levé tlačítko útočí) a sezení s rychlejší regenerací (M4.8)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Upřesňuje:** ADR [0009](0009-mobs-combat-death.md) (boj, regenerace mimo boj),
  ADR [0016](0016-running.md) (bojová prodleva běhu), ADR [0022](0022-wasd-steering.md) (WASD)
- **Předbíhá:** část milníku M7 z [roadmapy](../roadmap.md) („sednout a odpočívat“) a vstupní
  bod rozhovorů s NPC z M6
- **Vydání:** změny protokolu se vyvíjely jako v8, ta se ale samostatně nevydala. M4.8 vychází
  v jednom nočním vydání s P1.2 ([ADR 0026](0026-maintenance-telemetry.md)) se společným bumpem
  na **v9** (M5 a M7 do v9 přidají další změny). Zmínky o „v8“ níže popisují vývojový stav.

## Kontext

Nápad uživatele (prosinec 2026): „levé tlačítko pro pohyb, ale když stojí na nepříteli nebo
zvířeti, tak útočí; pravé tlačítko nechat na NPC a komunikaci s ním (dialog pro questy);
umožni postavě si sednout a její rychlost regenerace se zvýší trojnásobně.“

Do M4.7 platilo: levé tlačítko na zem = chůze, levé na moba nebo hráče = jen výběr cíle, pravé
tlačítko bez tažení na moba = auto-útok, tažení pravým = kamera. Útok tedy vyžadoval druhé
tlačítko, které má v jiných hrách význam „mluvit, sebrat, prohlédnout“. Regenerace běží mimo boj
(`balance.regen.out_of_combat_s` = 8 s bez úderu) rychlostí 2 % maxima za sekundu a hráč nemá jak
ji urychlit, takže po boji jen stojí a čeká.

## Rozhodnutí

### Myš (jen klient, protokol se kvůli ní nemění)

1. **Levé tlačítko** na zem = chůze (beze změny). Levé na **tvora** (každý mob: útočný,
   neutrální i pasivní zvíře, živý) = vybrat ho a hned zahájit auto-útok stávající zprávou
   `attack` (server postavu dovede na dosah). Levé na mrtvého tvora = jen výběr. Levé na **jiného
   hráče** = jen výběr (PvP v MVP není). Levé na vlastní postavu nedělá nic.
2. **Nastavení `controls.clickAttack`** (`instant` výchozí, `second_click`): ve druhém režimu
   první kliknutí tvora vybere a útočí až kliknutí na už vybraného tvora (pro hráčstvo, které chce
   omylem nezačínat boje). Nastavení klienta má verzi 4 (migrace z v3).
3. **Pravé tlačítko** bez tažení na postavu nebo tvora = **interakce** (`interact(entityId)`
   v klientovi). V M4.8 jen vybere cíl a jednou za relaci ukáže, že rozhovory přijdou později;
   M6 tu otevře dialog NPC (úkoly, obchod), M5 sebrání kořisti (od sloučení s M5 hotové: pravý
   i levý klik na kořist ji sebere, `docs/modules/client-mouse.md`). Útok pravým tlačítkem končí.
   Tažení pravým dál otáčí a naklání kameru. `Tab`, `F`, `Esc` a WASD se nemění.

### Sezení (autoritativně na serveru, protokol v8, vydáno ve v9)

4. **Nový sim modul `rest`** (závisí na `movement`, `presence`, `vitals`, `combat`): komponenta
   `Sitting {sinceMs}`, příkaz `rest.sit {sit}`, událost `rest.sit_changed {entity, sitting,
reason}`, dotazy `isSitting`, `restStateOf`. Do `locomotion` nepatří: ten řeší rychlost pohybu,
   sezení mění regeneraci a ruší pohyb i útok. Vlastní malý modul drží pravidla na jednom místě.
5. **Rychlejší regenerace obecným násobičem ve `vitals`**: komponenta `RegenFactor` a API
   `setRegenFactor(ctx, entity, factor)` (po vzoru `SpeedFactor`, ADR 0016 §5). `vitals.regen`
   násobí přírůstek HP i MP za tick (`regenPerTick` v `@ronnage/shared`). Modul `rest` nastaví při
   sednutí `balance.regen.sit_factor` (3) a při vstání 1. `vitals` o sezení neví a násobič později
   poslouží buffům a lektvarům (M7). Pravidlo „regenerace jen mimo boj“ se nemění.
6. **Kdy si sednout nejde:** mrtvá postava (`dead`) a postava v boji (`in_combat`), tedy do
   `balance.regen.out_of_combat_s` (8 s) od posledního vlastního úderu nebo zásahu, i minutí.
   Je to stejné okno, které zastavuje regeneraci, takže sednutí vždy hned regeneruje a indikátor
   „regenerace ×3“ nelže. Kratší okno běhu (4 s) by dovolilo sedět bez regenerace. Odmítnutí jde
   zprávou `sit_rejected {reason, i18nKey}`. Vstát jde vždy.
7. **Sednutí zastaví** auto-útok, chůzi po cestě i řízení klávesami (`stopAutoAttack`,
   `stopMoving`, `stopSteering`).
8. **Co postavu zvedne** (ve stejném ticku, synchronně v obsluze příkazu nebo úderu, tedy dřív,
   než v tom ticku proběhnou systémy pohybu, boje a regenerace): vlastní nová cesta
   (`movement.started`: `move_to`, přibližovací cesta útoku), nový směr WASD
   (`movement.steer_intent`), zahájení auto-útoku (`combat.auto_attack_started`), úder, který na
   ni míří, i minutí (`combat.attack_resolved` s ní jako `dst`), poškození (`vitals.damaged`)
   a smrt (`vitals.died`). Zvedání řídí modul `rest` z událostí, ne adaptér serveru: invariant
   „sedící postava se nehýbe a neútočí“ tak platí pro každou cestu do simulace (i budoucí
   příkazy) a heartbeat WASD (stejné `seq`, ADR 0022) postavu nezvedne, protože nic nespustí.
   Odmítnutý pohyb (např. klik do vody) postavu nezvedne. Respawn není potřeba: smrt sezení
   zruší.
9. **Neukládá se.** Vstup do hry = postava stojí. Převzetí postavy a obnovení spojení entitu
   zachovají, takže sezení trvá; server nové relaci pošle aktuální stav.
10. **Protokol v8, vydaný ve společné v9 s P1.2** (nekompatibilní změna stavu): C→S `sit {sit: boolean}` (Zod, limit 2/s),
    S→C vlastníkovi `sit_state {sitting, regenFactor, reason?}` po spawnu, převzetí, obnovení
    spojení (bez `reason`) a po každé změně (rozdíl po kroku jako `run_state`), `sit_rejected`
    a `PlayerState.sitting` (ostatní vidí sedící postavu). `regenFactor` jde ve zprávě, aby
    klient číslo z `balance.yaml` nikde neopakoval.
11. **Obsah formátu 9**: povinné `balance.regen.sit_factor` (1–10). Precedens M4.5 a M4.6: nové
    povinné pole bundlu zvyšuje `CONTENT_FORMAT_VERSION`, i když bundle vzniká vždy se serverem.
    Přibalí se nepovinné pravidlo vzhledu `rules.sit_pose` a akce kláves `sit` v průvodci.
12. **Sedící póza je procedurální.** Dodané animační sady (`ual1.glb`, `ual2.glb`) klip sezení
    nemají. Lokální archiv UAL1 má `Sitting_Idle_Loop`, ale je to sezení na židli (pánev 0,54 m
    nad zemí, posunutá dozadu), na zemi by postava visela ve vzduchu nebo se nohy propadly terénem.
    Klient proto na smyčku `idle` přidá rotace kostí stehen, kolen a páteře a sníží kořen figury
    (`sit_pose` v `content/visuals/characters.yaml`): postava sedí na zemi s nataženýma, mírně
    pokrčenýma nohama. Kosti nohou se vsedě nejdřív prolnou z animace do klidové pózy (smyčka
    `idle` stojí s jednou nohou vpředu a druhou vzadu; přičtená rotace by jednu nohu zvedla do
    vzduchu a druhou zabořila do země, ukázala to kontrola v prohlížeči). Procedurální figura
    (kvalita `low`) se sníží a pokrčí. Nový klip by vyžadoval pipeline assetů a ruční kontrolu, odloženo do grafické práce.
13. **Klávesa `sit`** (výchozí `V`, přemapovatelná), tlačítko „Sednout si“ / „Vstát“ vedle
    tlačítka útoku, příkaz chatu `/sednout` a malý indikátor „Odpočíváš (regenerace ×3)“.

## Důsledky

- Útok je o kliknutí rychlejší a pravé tlačítko je volné pro NPC (M6) a kořist (M5). Kdo je
  zvyklý na pravé tlačítko k útoku, má `F` a tlačítko útoku; omylné boje řeší `second_click`.
- Společný bump protokolu na v9 (M4.8 + P1.2) odpojí přihlášené klienty v7 (4001) jako každé
  vydání s bumpem.
- Sezení je třikrát rychlejší regenerace jen mimo boj; v boji nedává nic, a úder ho přeruší.
  Balanc jde ladit jedním číslem `sit_factor`.
- `RegenFactor` je obecný: buffy a lektvary v M7 ho budou skládat (pak bude potřeba pravidlo pro
  více zdrojů, dnes ho nastavuje jen `rest`).
- Moby si nesedají; AI se nemění. Útočný mob, který sedící postavu zasáhne, ji zvedne.
