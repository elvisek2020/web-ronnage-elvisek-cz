# @ronnage/sim-runner – headless simulace s invarianty

Spouští simulaci zóny (`@ronnage/sim`, stejné moduly jako server) bez serveru, sítě a databáze:
N ticků se seedovaným RNG, scénář posílá příkazy a po každém ticku se kontrolují invarianty (PRD
§12). Stejný seed, obsah a moduly dávají stejný `digest`, takže běh jde porovnat mezi stroji
i commity.

```bash
alias pnpm='npx --yes pnpm@12.30.1'
pnpm sim:run                                        # content build + scénář walkers, 1000 ticků
pnpm sim:run -- --scenario combat
pnpm --filter @ronnage/sim-runner run start -- --scenario steer   # bez content buildu
pnpm --filter @ronnage/sim-runner run start -- --help
```

## Scénáře

| Scénář    | Co dělá                                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idle`    | žádné příkazy, jen moby (`spawn.populate`) a invarianty                                                                                                                                 |
| `walkers` | výchozí; 50 chodců chodí klikem (`movement.move_to`) na náhodné průchozí cíle, každý sudý běží (M4.5)                                                                                   |
| `combat`  | jako `walkers`, každý druhý bojuje s nejbližším mobem a po smrti se oživí (M3, M4)                                                                                                      |
| `steer`   | M4.6: chodci se řídí klávesami (`movement.steer`) přes simulovanou síť a model klienta měří odchylku predikce ([docs/milestones/M4.6.md](../../docs/milestones/M4.6.md) §9.1, ADR 0022) |

Každý scénář na začátku zaplní zónu moby a běží s invarianty pohybu (`positions_walkable`,
`speed_bounded`, AOI), boje, progrese, běhu (`run_lockout`) a od M4.6 řízení
(`steer_state_valid`).

## Scénář `steer` (M4.6)

Chodci se objeví jako ve `walkers` (chodec 0 na spawnu zóny, ostatní na náhodných místech spojených
se spawnem) a řídí se jen příkazem simulace `movement.steer`:

- náhodný úhel drží 5–30 kroků klienta, potom s pravděpodobností 0,3 stojí (`angle: null`) 0–10
  kroků, jinak hned nový úhel;
- dokud drží směr, posílají heartbeat každých 200 ms; každý dvacátý záměr heartbeaty 8 kroků
  vynechá, takže ho server po `balance.movement.steer_timeout_s` (0,6 s) ukončí (`expired`) a klient
  pošle nový záměr jako aplikace;
- každý sudý chodec běží (první záměr nese `run`, server zařadí `locomotion.set_run`);
- zabitý chodec (agresivní moby) pustí klávesy, po pauze pošle `vitals.respawn` a pokračuje.

**Měření odchylky (desync).** Každý chodec má deterministický model klienta v čase událostí:
snímky po 16 ms od vlastní fáze, rozhodování na vlastní mřížce kroků, `SteerPredictor` ze
`@ronnage/shared` (stejný kód jako prohlížeč) a stejná kolizní mřížka, jakou dostává klient
z build modulu. Zprávy jedou každým směrem 75 ms + 0–20 ms (vlastní PRNG, pořadí se zachová);
zpráva, která dorazí v intervalu ((n−1)·tick, n·tick], se zpracuje v ticku n. Po každém ticku model
serveru pošle `steer_ack` podle pravidel M4.6 §8.2 (přepsaných zde ze `steerStateOf`) a při změně
`run_state`. Klient každé potvrzení smíří (`reconcile`) a sbírá `error` (vzdálenost serverové
pozice od své předpovědi po stejném kroku). Souhrn vypíše počet, p50, p95, p99, maximum a podíl
nenulových odchylek; běh skončí kódem 1, když nic nešlo porovnat nebo p95 dosáhne
`--max-desync-m` (výchozí 0,5 m).

Nenulové odchylky vznikají jen na přechodu mezi záměry (zpráva dorazí těsně před tickem nebo po
něm, takže server použije předchozí záměr o krok déle či kratší dobu než klient) a při změně
bojové prodlevy běhu; jsou velké přesně jeden krok (0,5 m chůze, 0,7 m běh) a klient je plynule
dorovná. Viz ADR 0022 bod 5.

## Volby

| Volba                | Význam                                                                |
| -------------------- | --------------------------------------------------------------------- |
| `--ticks <n>`        | počet ticků (výchozí 1000)                                            |
| `--seed <n>`         | seed (výchozí 42)                                                     |
| `--tick-ms <n>`      | délka ticku v ms (výchozí 100)                                        |
| `--hz <n>`           | frekvence ticků jako `TICK_RATE_HZ` serveru (místo `--tick-ms`)       |
| `--bundle <cesta>`   | content bundle (výchozí `content/dist/content.bundle.json`)           |
| `--scenario <s>`     | `idle`, `walkers`, `combat` nebo `steer` (výchozí `walkers`)          |
| `--walkers <n>`      | počet chodců 0–10 000 (výchozí 50)                                    |
| `--max-desync-m <m>` | scénář `steer`: hranice p95 odchylky predikce v metrech (výchozí 0,5) |

Kód 0 = bez porušení, 1 = porušený invariant, chyba simulace, neúspěšný spawn, `spawn.populate`,
méně než polovina přijatých pohybů (u `steer` nových záměrů) nebo (u `steer`) odchylka nad hranicí,
2 = chybný vstup.
