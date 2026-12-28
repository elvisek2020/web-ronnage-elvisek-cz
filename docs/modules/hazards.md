# Modul `hazards`

Kód: `packages/sim/src/modules/hazards/`. Rozhodnutí: ADR 0070, specifikace: [M4.18 §2](../milestones/M4.18.md).

## Účel

Zem, která postavě hráče ubírá životy: dnes žhavé praskliny (`ember`) v Popelavé pustině a v Popelném kotli. Co a jak
bolí, říká obsah (`balance.hazards`); bez něj je každá průchozí zem neškodná. Tvorům zem neubližuje nikdy, aby nikdo
nenechal zabíjení na ní. Modul neřeší cesty (cenu takové země zná `movement`, část „Zem, která bolí“) ani vzhled.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals', 'gm']` – `hazardGridFor`, `hazardAt` (spatial), `applyDamage`,
  `isAlive`, `isEndless` (vitals), `Player` (presence); `gm` jen kvůli pořadí (super režim platí dřív).
- Obsah: `balance.hazards`, `ground` zkompilované mapy. Čisté výpočty `hazardBurn` a `hazardProbes` jsou v `@ronnage/shared`.

## Pravidla

- Dotek = kterýkoli bod cesty ujité v ticku (po 0,25 m), ne jen její konec: běžec by jinak prasklinu širokou metr přeskočil.
  Cesta nad 4 m je skok (přesun), počítá se jen dopad.
- První dotek pálí hned, další po `interval_ms`. Čas dalšího popálení přežije opuštění země, takže poskakování nic
  nezrychlí ani neušetří. Jedno popálení = `hp_pct_per_s × interval_ms` z maxima životů, aspoň 1.
- Popálení **není boj**: nenastaví `CombatClock`, nezamkne běh, odchod ze hry není bojový. Jen regenerace stojí
  `regen_pause_s` (`RegenPause` ve `vitals`). Přeruší to, co zásah: sezení, cestu kamenem, úkolový předmět a rozhovor. Sesílání ne.
- **Úkryt** (`HazardShelter`): kdo se někde objeví bez vlastní chůze (vstup, návrat, převzetí, oživení, přesun), je v bezpečí,
  dokud se nepohne o 0,5 m, nejdéle `grace_s`. S vypadlým spojením a po odchodu z boje po celou dobu. Před **plochami na zemi** (R2.1) chrání po návratu jen do
  vlastní první rány nebo dovednosti (`HazardShelter.fights`, `isShelteredFromMarks`): kdo bije, ten tu je. Před hořící zemí chrání dál.
  Přeskok (R2.2, `movement.teleported` s důvodem `blink`) úkryt nedává a dopad na žár pálí hned.
- **Znehybněná postava** (`Immobile`, pavučina lezouna) se nepálí a po uvolnění má `interval_ms` na to, aby sešla. Hlídá to souboj se
  dvěma lezouny na prasklině v `tools/sim-runner/src/crater.test.ts`.
- **Dočasná plocha** (R2.1, [ADR 0088](../adr/0088-marks-on-the-ground.md)): `addPatch` položí hořící zem ve tvaru plochy na daný čas (`HazardPatch`, vlastní entita). Druhý
  zdroj doteku vedle mapy, jinak platí všechno výš. Hrana má stejnou milost jako rána (`balance.marks.grace_m`). Plocha položená v tomto ticku pálí jen toho,
  kdo v ní skončil, ne toho, kdo z ní právě vyšel. Cesty ji neobcházejí. Pokládá ji `marks`, konec řídí `marks.patches` (`endPatches`).
- **Kůra** (V1, [ADR 0096](../adr/0096-the-blow-makes-the-ground-safe.md), `crusts.ts`): vlastní entita `HazardCrust` se soukromím svého tvora. Kdo na ní stojí, toho nepálí nic, ani prasklina z mapy; cizímu nepomůže. Jestli to na místě pálí, říká jen `burnsAt` z `@ronnage/shared`
  (tady `burningAt`, `hurtingGroundIn`).
- **Žár** (`HazardPatch.glow {hpPctPerS, carriesMs}`): hořící zem s vlastním číslem místo toho z `balance.hazards.grounds`. Kůra pod tím, koho by pálil, začne tát (`carries`) a taje dál i bez něj. Kdo je znehybněný, bez spojení nebo právě přišel, netaví nic.
- Mrtvá postava ani super režim „Zdraví a mana“ se nepálí.

## Příkazy

| Typ příkazu       | Payload            | Zdroj                                                         |
| ----------------- | ------------------ | ------------------------------------------------------------- |
| `hazards.shelter` | `{ entity, away }` | jen server (`rooms/zone-hazards.ts`): výpadek, odchod, `self` |

## Události

| Událost                 | Payload                                        | Kdo poslouchá                                                                                                                                   |
| ----------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `hazards.burned`        | `{ entity, hazard, amount, killed, private? }` | server (`combat_events` se `src` 0 a `hazard`), vždy před `vitals.*`; `private` (R2.4) = od země soukromého souboje, zpráva jde jen vlastníkovi |
| `hazards.changed`       | `{ entity, hazard \| null }`                   | server (`hazard_state`), konec `release_ms` po posledním doteku                                                                                 |
| `hazards.patch_ended`   | `{ patch }`                                    | server (`ground_mark_end` s `over`); entita hned potom zanikne                                                                                  |
| `hazards.crust_changed` | `{ crust }`                                    | server (`ground_mark` s týmž id): začala tát, nebo leží jinak dlouho, než se řeklo                                                              |
| `hazards.crust_ended`   | `{ crust, result }`                            | server (`ground_mark_end`): `over` roztála nebo zestárla, `cancelled` praskla novou ranou nebo skončil souboj                                   |

`vitals.damaged`, `vitals.died` a `Dead` nesou `hazard` také; `killer` je `null`, zásluhu nemá nikdo.

## Systém

`hazards.burn`, fáze `update`, `order` 30: po pohybu, bojích a účincích ticku, před kanály `travel.channel` (50) a `quests.use` (51), které
popálení přeruší. Kdo stojí na neškodné zemi a nehýbe se, nestojí skoro nic (žádný zápis).
Komu v tomto ticku nehoří žádná plocha a celý jeho krok leží mimo obdélník, ve kterém má mapa hořící zemi (`HazardGrid.bounds` a buňka navíc), toho se na body cesty vůbec neptá; stopa, úkryt i události se vedou stejně.

`hazards.crusts` (V1), `update` 31, hned po něm: kůry, kterým došel čas, zmizí a ta pod nohama toho, kdo stojí v žáru, začne tát. Až po popálení, proto se mezi dvěma kůrami, které se dotýkají, nikdo nespálí. Bez kůr se hned vrátí.

**Čí co je, se čte jednou před průchodem postavami** (`crustsByCharacter`, `patchesByCharacter`), nikdy až uprostřed: kdo v žáru zemře, tomu souboj skončí ještě v tomtéž průchodu a jeho kůry i žár zmizí. Zničená entita nemá `Private`, takže by patřila všem, a dotaz na její
komponentu by shodil krok celé zóny.

## Jak přidat další zem

Typ země do `balance.hazards.grounds` (id = typ země mapy), texty `hazard.<id>.name` a `hazard.<id>.death`, `hazard.<id>.journal`, případně `hazard_proof`
tvorům, kteří jsou na ní doma. Content-build hlídá texty i odkazy. Klient musí tu zem kreslit tak, aby bylo vidět přesně to,
co pálí.

## R2.4 (soukromá hořící zem)

`addPatch` převezme `presence.private` od toho, kdo zem položil: pálí jen toho, komu patří, a nikdo jiný ji nevidí. `endPatchesOf(ctx, source)` vezme všechnu zem jednoho
tvora hned (konec souboje).

Za tick se soukromé záplaty oddělí jednou (`patchesByCharacter`): kdo žádnou nemá, sdílí společný seznam a na `mayMeet` se neptá.
