# ADR 0022: Pohyb klávesami WASD, predikce v klientovi a smiřování (M4.6)

- **Stav:** přijato
- **Datum:** 2026-12-21
- **Nahrazuje části:** ADR [0007](0007-map-movement-aoi.md) bod 4 („klient nikdy nedostane
  navigační mřížku“) a bod 10 (lehká predikce), ADR [0012](0012-partial-paths-client-movement.md)
  bod 5 („klient nepředpovídá chůzi přes překážky“) – obojí jen pro pohyb klávesami; pohyb klikem
  zůstává beze změny.
- **Navazuje na:** ADR [0008](0008-fair-path-search.md) (rozpočty A\* se pohybu klávesami netýkají),
  ADR [0016](0016-running.md) (běh, bojová prodleva a modul `locomotion` platí i pro WASD)

## Kontext

Hráčstvo z jiných her čeká pohyb klávesami; ovládání jen myší je ve 3D únavné (nápad uživatele,
[roadmapa](../roadmap.md) M4.6). Dosavadní pohyb je čistě serverový: klient pošle cíl (`move_to`),
server naplánuje A\* a pošle `path`, klient po ní kreslí postavu a nic nepředpovídá (ADR 0012).
U kláves to nestačí: každá změna směru by čekala tick + RTT (150–250 ms), postava by reagovala
pozdě a „gumovala“. Klávesy proto potřebují okamžitou predikci v klientovi a smiřování se
serverem, který zůstává autoritativní (klient posílá záměr, nikdy pozici).

Spike (Colyseus 0.18.10): SDK obsahuje modul `@colyseus/sdk/predict` (`Predict`, `Reconciler`,
`SimReconciler`) postavený na `room.input()` a serverovém `defineInput()`. Vstupy jsou binární
delta-rámce mimo `onMessage`, jeden vstup na pevný krok, potvrzení drží Colyseus
(`input.lastProcessed`) a smiřuje pole jedné Schema instance.

## Rozhodnutí

1. **Vlastní protokol místo `@colyseus/sdk/predict`.** Vestavěná predikce obchází pravidlo „každá
   C→S zpráva má Zod schéma a limit v `ZoneRoom`“ (vstupy nejdou přes `onMessage('*')`), předpokládá
   jeden vstup na tick zpracovaný přímo v roomu (náš tick a fronta příkazů patří simulaci), smiřuje
   16bitově kvantovaná pole `PlayerState` za `StateView` a je to nové API minor verze 0.18, na které
   bychom bez ADR nesměli aktualizovat. Přebíráme jen osvědčené principy: pevný lokální krok, kruhová
   historie kroků, převinutí a přehrání nepotvrzených kroků, vizuální odchylka, která plynule
   doznívá, a vykreslení mezi posledními dvěma kroky.
2. **Záměr řízení `steer {angle: u16 | null, seq, run?}`** (C→S, limit 20/s). Úhel je světový
   směr kvantovaný na 16 bitů ve stejné konvenci jako `heading` (0 = +Z, 16384 = +X), `null` =
   klávesy puštěné. Klient posílá změnu (sloučenou na nejvýš 15/s) a dokud drží klávesu, každých
   200 ms opakuje stejnou zprávu se stejným `seq` (heartbeat). Server záměr ukončí, když ho
   `balance.movement.steer_timeout_s` (0,6 s) neslyšel: kratší hodnota zastavuje postavy na Wi-Fi,
   delší nechá „utéct“ postavu po ztrátě spojení. Ukončený záměr heartbeat stejného `seq`
   neoživí, klient musí poslat nový `seq`. `seq` sdílí čítač s `move_to`/`stop`/`attack`.
3. **Serverová simulace bez A\*.** Modul `movement` dostane příkaz `movement.steer`, komponentu
   `Steer` a systém `movement.steer` (fáze `update`, pořadí 1, po `movement.advance`): každý tick
   posune řízenou postavu o `rychlost · dt` sdílenou funkcí `stepWithCollision` proti navigační
   mřížce zóny se skluzem po stěnách. Rychlost = základ × `SpeedFactor` (běh a bojová prodleva
   z ADR 0016 beze změny). Nový záměr zruší běžící cestu (`movement.stopped {reason: 'steered'}`)
   a auto-útok (událost `movement.steer_intent` při každém novém záměru, kterou `combat` obslouží
   jako vlastní `move_to`); naopak každá nová cesta (`move_to`, přiblížení k útoku), start
   vlastního útoku (i na cíl na dosah) a `stop` řízení ukončí (`superseded`). Vlastní útok
   a řízení se tak na serveru vylučují (doplněno po revizi). Převzetí postavy novým spojením
   (duplicitní přihlášení, návrat během lingeru, obnovení spojení) zařadí důvěryhodný příkaz
   `movement.steer_reset`, který uložený záměr zapomene: nová stránka počítá `seq` od nuly a její
   první `seq` se nesmí splést s heartbeatem záměru staré stránky (doplněno po revizi).
   Mrtvý se neřídí (`immobile`). Řízení nespotřebovává kredit hledání (ADR 0008). Pronásledování
   v boji míří u řízeného cíle na bod `rychlost · repath_interval` před ním.
4. **Deterministický krok v `packages/shared`.** Pozice řízené postavy jsou celá čísla v jednotkách
   1/1024 m, směr je celočíselná tabulka z 16bitového úhlu počítaná jen sčítáním, násobením
   a dělením (žádné `Math.sin`, jehož poslední bity se mezi JS enginy liší), krok jde po osách
   v podkrocích nejvýš půl buňky a na zablokované buňce se zastaví na její hraně. Server i klient
   tak stejný krok spočítají bit po bitu stejně a pozice v potvrzení je přesně zobrazitelná.
5. **Potvrzení `steer_ack {seq, steps, tick, x, z, active, ended?}`** (S→C jen vlastníkovi) po
   prvním kroku nového záměru, při jeho konci a každé 2 ticky (5/s), dokud běží. `steps` je počet
   ticků, ve kterých server záměr `seq` použil (i zablokovaných). Klient najde svůj krok se stejným
   `seq` a pořadím, změří odchylku, vezme serverovou pozici a přehraje všechny pozdější kroky.
   Rozdíl o jeden krok na přechodu mezi záměry (zpráva dorazí těsně před tickem nebo po něm) je
   vlastnost modelu: projeví se jako krátká plynulá korekce, ne jako skok. Odchylka nad 3 m skočí.
6. **Klient dostane kolizní mřížku.** Nový Vite virtuální modul `virtual:ronnage-zone-collision`
   (RLE běhy z `ZoneMap.nav`, asi 13 kB JSON pro zónu 512 × 512, vlastní chunk). Mapa je veřejná,
   prozrazení kolizí je přijatelné. Scéna (`virtual:ronnage-zone-scenes`) se nemění.
7. **Ovládání a kamera.** WASD vzhledem ke kameře (W dopředu ve směru pohledu, A/D úkrok, S dozadu,
   úhlopříčky) z registru kláves M4.5; zastavení se stěhuje z `S` na `X`, šipky ←/→ otáčejí
   kamerou. Směr se odvodí z kamery při změně držených kláves a při otáčení kamery hráčem; vlastní
   dotáčení kamery za postavu směr nemění (jinak by úkrok s dotáčením kroužil). Kamera se za postavu
   dotáčí jen při pohybu dopředu nebo šikmo dopředu, hráčovo otáčení má vždy přednost a dotáčení
   jde vypnout v nastavení (nastavení v3 s migrací kláves z v2).
8. **Jeden společný bump protokolu na v7** s paralelním milníkem M4.7 (chat): `steer`, `steer_ack`
   a `welcome.runFactor` (klient bez něj nezná přesnou rychlost běhu). Formát obsahu 8:
   `steer_timeout_s` a povinná část `tutorial` (průvodce prvními kroky, jen klient). DB beze změny.

## Zvažované alternativy

- **`@colyseus/sdk/predict` + `defineInput`** – viz bod 1.
- **Jeden vstup na tick s `dt` (klasické přehrávání po vstupech).** Přesné přehrání i na přechodech,
  ale 10 zpráv/s na hráče i ve stoji a server by musel vstupy řadit do ticků podle času klienta
  (klient by si mohl „nakoupit“ kroky). Heartbeat model má méně zpráv a server jen počítá ticky.
- **Pohyb klávesami jako opakovaný `move_to` na bod před postavou.** Žádný nový kód v simulaci, ale
  každé opakování je A\* v kreditu hráče, cesta se láme a skluz po stěně nevznikne.
- **Floatová fyzika s tolerancí.** Jednodušší kód, ale rozdílné zaokrouhlení mezi enginy a drift
  u zdí by vedly k trvalým drobným korekcím; celočíselný krok je stejně levný.
- **Kolize kamery se zdmi, skákání, ovládání myší oběma tlačítky** – mimo rozsah M4.6.

## Důsledky

- Postava na klávesu reaguje okamžitě i při 150 ms pingu; ostatní ji vidí přes běžnou interpolaci
  `PlayerState`. Pohyb klikem funguje dál, klávesa ho zruší.
- Klient obsahuje kolizní mřížku a deterministický krok; změna mapy se do něj dostane dalším
  buildem (stejný commit jako server).
- Nové metriky `ronnage_steer_started_total`, `ronnage_steer_ended_total{reason}`,
  `ronnage_steer_acks_total`. `sim:run` má scénář `steer` s invariantem stěn a měřením odchylky
  predikce (p95 pod 0,5 m), loadtest boty se `--steer`.
- Nekonečný heartbeat od hráče bez kláves (zaseknutá karta) server ukončí do 0,6 s od posledního
  rámce; skryté záložce prohlížeč zastaví `requestAnimationFrame`, a tím i heartbeat.
