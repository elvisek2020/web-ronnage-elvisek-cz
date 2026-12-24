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
  dokud se nepohne o 0,5 m, nejdéle `grace_s`. S vypadlým spojením a po odchodu z boje po celou dobu.
- **Znehybněná postava** (`Immobile`, pavučina lezouna) se nepálí a po uvolnění má `interval_ms` na to, aby sešla. Hlídá to souboj se
  dvěma lezouny na prasklině v `tools/sim-runner/src/crater.test.ts`.
- Mrtvá postava ani super režim „Zdraví a mana“ se nepálí.

## Příkazy

| Typ příkazu       | Payload            | Zdroj                                                         |
| ----------------- | ------------------ | ------------------------------------------------------------- |
| `hazards.shelter` | `{ entity, away }` | jen server (`rooms/zone-hazards.ts`): výpadek, odchod, `self` |

## Události

| Událost           | Payload                              | Kdo poslouchá                                                        |
| ----------------- | ------------------------------------ | -------------------------------------------------------------------- |
| `hazards.burned`  | `{ entity, hazard, amount, killed }` | server (`combat_events` se `src` 0 a `hazard`), vždy před `vitals.*` |
| `hazards.changed` | `{ entity, hazard \| null }`         | server (`hazard_state`), konec `release_ms` po posledním doteku      |

`vitals.damaged`, `vitals.died` a `Dead` nesou `hazard` také; `killer` je `null`, zásluhu nemá nikdo.

## Systém

`hazards.burn`, fáze `update`, `order` 30: po pohybu, bojích a účincích ticku, před kanály `travel.channel` (50) a `quests.use` (51), které
popálení přeruší. Kdo stojí na neškodné zemi a nehýbe se, nestojí skoro nic (žádný zápis).

## Jak přidat další zem

Typ země do `balance.hazards.grounds` (id = typ země mapy), texty `hazard.<id>.name` a `hazard.<id>.death`, `hazard.<id>.journal`, případně `hazard_proof`
tvorům, kteří jsou na ní doma. Content-build hlídá texty i odkazy. Klient musí tu zem kreslit tak, aby bylo vidět přesně to,
co pálí. Útoky na zem (dočasné plochy) mají použít stejná pravidla: další zdroj doteku, stejné popálení.
