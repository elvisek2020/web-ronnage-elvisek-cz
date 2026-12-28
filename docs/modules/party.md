# Družina (`party`)

Stav: **vzhůru** (`balance.party.enabled: true`; `false` ji uspí a hra je bez ní do posledního řádku). Rozhodnutí
[ADR 0099](../adr/0099-a-bond-without-a-leader.md), kontrakty, hosté a kdo co dělá: [D1](../milestones/D1.md).

## Účel

Svazek dvou nebo tří postav bez vůdce. Modul drží, kdo s kým jde, kdo má pozvání, kdo měl prsty v kterém zabití, na kom je řada s kořistí a kdo vedle koho srovnal krok. **Úrovně nezná**: ty
patří `progression`, které stojí nad ním, stejně jako `loot`, `quests` a `travel`. Nic se neukládá.

## Pravidla, která nesmí nikdo porušit

- **Bez svazku a ve spánku je hra dnešní**, do posledního řádku záznamů. Ptej se `activeParty(balance)`, nikdy `balance.party.enabled`.
- **Jediná otázka na podíl je `withAHand`.** Méně než dva = dnešní pravidla.
- **`Level` se srovnáním kroku nemění.** Boj se ptá `bodyLevelOf`, ukládání `ownVitalsOf`, všechno ostatní `Level`.
- **Drop má vždy jednoho majitele** a skupina nehází kostkou znovu.
- **Ke klientovi nikdy nejde id postavy ani účtu** a nic z toho nedostane nikdo mimo svazek. Člen má číslo (`member`), které se už nikdy nepoužije.
- **Žádná zpráva nenese volný text.** Proto tu smí být i host; kdo by text přidal, musí se zeptat dveří (`GuestDoor.isSilent`).
- Bot není ve svazku, v seznamu ani mezi těmi, kdo měli prsty.

## Co kde je

| Soubor                                             | Co                                                                                                                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/protocol/src/party.ts`                   | zprávy, limity, důvody odmítnutí, meze seznamů                                                                                                                                    |
| `packages/content-schema/src/party.ts`             | `PartyRulesSchema` (`balance.party`); kontrola proti ostatnímu obsahu `tools/content-build/src/party.ts`                                                                          |
| `packages/shared/src/party.ts`                     | `activeParty`, odměna člena `groupReward`, kolik se učí vedle silnějšího `carriedFactor`, `isBetterPiece`, nejlepší výbava z obchodů `shopGearOf`, strop výbavy těla `cappedGear` |
| `packages/sim/src/modules/party/`                  | karty a svazky `bonds.ts`, prsty `hands.ts`, řady `turns.ts`, krok `step.ts`, příkazy, události, pohledy `api.ts`                                                                 |
| `packages/sim/src/modules/progression/`            | `bodyLevelOf`, `ownVitalsOf`, příkaz `progression.step` a tělo v kroku (`step.ts`)                                                                                                |
| `packages/sim/src/modules/travel/meet.ts`          | „Sejít se“                                                                                                                                                                        |
| `apps/server/src/features/party/`                  | `ZoneParty` (níže), limity `invite-limits.ts`, přání po restartu `wishes.ts`; metriky `metrics/party-metrics.ts`                                                                  |
| `apps/client/src/{features,ui,.}/party`            | rámečky, karta, okno, mapy, klávesa `P`: [client-party.md](client-party.md)                                                                                                       |
| `content/i18n/cs.party.yaml`, `party-i18n-keys.ts` | texty a jejich povinné klíče                                                                                                                                                      |

## Simulace

`dependsOn: spatial, presence, vitals`, v pořadí těsně před `spawn`. Ve spánku nic neposlouchá, nemá žádnou komponentu a každý příkaz odmítne `unavailable`; s vypnutou i zapnutou částí obsahu je hra bez svazku totožná do poslední události (`party.test.ts`).

- **Karta** (`party.invite`, `party.answer`): na jednoho čeká nejvýš jedna, `answer_s`. Kdo pozve toho, kdo pozval jeho, řekl tím ano. Kdo někam patří, tomu karty odjinud skončí (`gone`); kdo zval dva kamarády po sobě, druhá karta platí dál. Při každém „ano“ (i u `party.again`) se modul zeptá `registerBondGate`, smí-li dotyčný do **celého** svazku: karta bývá starší než on.
- **Svazek**: kdo odejde ze hry, má místo ještě `away_s`; jeden sám není svazek. Vyřadit smí jen ten, kdo pozval. `party.again` (jen server) spojí dva bez karty, nikdo pak nikoho vyřadit nemůže.
- **Prsty** (`party.hands` na tvorovi): rána, i minutá a do štítu, otočení na sebe a už začátek útoku, kouzla nebo cesty k nim (`foughtMs`: vedle silného by první kouzlo slabšího vždy přišlo pozdě), pomoc někomu, s kým tvor bojoval (`helpedMs`).
  Rána **od** tvora (`struckMs`) platí jen tomu, kdo v posledních `within_s` sám něco udělal (`deeds`): zaparkovaná postava nemá nic. Pomoc pomáhajícímu ani léčení sebe nic není. Platí `within_s` a do `radius_m` od těla, živý i mrtvý.
  **Posádka** (`crew`) je svazek v okamžiku jeho první rány: kdo je vyřazen u poslední rány, v ní zůstává, kdo přišel později, bojuje za sebe. Zapomene se, až v ní nikdo prsty nemá. Tvora zabitého jednou ranou správy neměl v prstech nikdo.
- **Řady** (`takeTurn`): na řadě je, kdo čeká nejdéle, zvlášť peníze a zvlášť věci; kdo čekal stejně, o tom rozhodne kostka toho zabití, až po posledním hodu na kořist. Řada patří **postavě** a zapomene se po `remember_s`, ne se svazkem.
  Obléknutelný kus jde nejdřív tomu, komu je lepší než to, co má v tom místě na sobě, pak komu padne; komu nepadne, tomu tím řada neuteče. Co padne jen někomu, rozdá se první, zbytek v náhodném pořadí: dvě věci z jednoho tvora jinak dostávají pořád titíž dva.
- **Krok** (`party.steps_with`): modul drží jen dvojici a důvod konce, sílu těla `progression`. V boji konec počká (`waits`) a kdo si to rozmyslí nebo se kamarád vrátí, krokuje dál; hned končí jen odchod ze hry a vlastní souboj. Hlídá to systém `party.watch` (`pre_update` 5).
- **Odmítnutí** říká jen `refuseParty`, právě jedno na žádost, i pro `progression.step` a `travel.meet`.

## Server (`ZoneParty`)

Funkce `party`, poslední ze všech. Ve spánku odpoví na každou zprávu `party_rejected unavailable` a simulace se o ní nedozví. Vzhůru drží jen to, co simulace vědět nemůže:
jména, blokace, umlčení, hosty, limity účtu, pokřiky a kdo koho jmenoval po restartu. Všech devět zpráv jde přes `messages`, i ty, které jsou jedním příkazem: bota odmítne dřív, než příkaz vznikne.

- **Co simulace o svazku řekne, odchází až po kroku** (`report`), za `inventory_delta` a společně s odpověďmi, které dává server místo ní. Proto se nedá poznat, kdo odpovídal.
- **Blokace je ticho.** Kdo účet zablokoval, pozvánku nikdy neuvidí a zvoucí dostane totéž a ve stejných krocích jako od někoho, kdo neodpovídá: `invited`, podruhé `asked`, po minutě
  `no_answer`, a počítá se mu to do limitu. Platí to i tehdy, když blokace stojí mezi pozvaným a jiným členem svazku. Koho zablokoval zvoucí sám, ten je `not_found`. Nový druh odpovědi na pozvání
  proto patří i do `pretend` a `isUnseenOver`; hlídá to test, který obě hry porovná zprávu po zprávě.
- **Seznam ukazuje i toho, kdo tazatele zablokoval.** Kdo v seznamu není, ale pozvat jde, by se jinak prozradil. Chybí jen, koho zablokoval tazatel.
- **Kdo dvakrát po sobě neodpověděl**, toho tentýž účet 10 minut zvát nemůže (`unanswered`, stejně i za blokací); jinak by dva účty na střídačku držely něčí jedinou kartu a kamarád by slyšel jen `asked`.
- **Zablokovat člena = odejít ze svazku**, a dotyčný čte proč (`left_blocked`). V tom kroku už nikdo ze svazku nedostane `party_state`, takže další místo neuvidí. Blokace během čekající pozvánky je „Teď ne“.
- **Limity jsou na účet** a nové spojení ani jiná postava je nezruší: hráč 5, host 3 pozvání za 10 minut, dvě „Teď ne“ za sebou = 10 minut ticha, pokřiky tři a pak jeden za 2 s (zprávu samu pustí
  místnost nejvýš jednou za sekundu). Umlčený nezve a nevolá, přijmout a chodit smí.
- **`party_state`** jde každému členovi zvlášť, po každém `self` a při změně nejvýš po 250 ms; když se změnilo jen místo, zdraví nebo mana, nejvýš jednou za sekundu, a když nic, tak vůbec. Odpočty (`leftMs`, `meetMs`)
  zprávu nespustí, ty si klient odečítá sám. Nové pole, které se mění samo, patří do `shapeOf`.
- **`party_again`** je pro restart: platí `again_s` po startu místnosti, přání jen jednou. Mlčí, ať to dopadne jakkoli, jinak by prozradilo, kdo je ve hře; nahlas (`expired`) odmítne jen to, co ví tazatel sám: server běží dlouho, nebo se s těmi
  lidmi rozešel. Kdo odešel, byl vyřazen nebo zablokoval, má dvojici na `remember_s` v `Wishes.part`: vrátí je jen nová karta, ne paměť jiného zařízení. Po restartu to server neví ([ADR 0099](../adr/0099-a-bond-without-a-leader.md)).
- Zavírá-li se zóna, o odchodu ostatních se nemluví.
- Pamatuje si id postav, které jsou ve hře nebo ve svazku; limity účtu, přání a odpočinek „Sejít se“ ještě nejvýš deset minut potom. Všechno jen v paměti místnosti. V logu ani v metrikách není jméno, id ani účet.

Co se stane při výpadku, převzetí, setrvání v boji a odchodu, je v tabulce znamení (`signOf`): `lost` s odpočtem okna pro návrat, setrvávající `fights`, kdo odešel `away` s odpočtem svého místa.

## Testy

`packages/protocol/src/party.test.ts` (co drát pustí), `tools/content-build/src/party.test.ts` (čísla, žebříček zkušeností proti skutečným tvorům, co kontrola odmítne),
`apps/client/src/net/party-messages.test.ts`, záznam místnosti ve spánku `apps/server/test/zone-trace-party.test.ts` (ptá se host, druhý hráč se nedozví nic).
Server vzhůru: `zone-party.test.ts` (co se který klient dozví a kdy, blokace proti tichu krok za krokem, limity, znamení, návrat po restartu), `party-limits.test.ts`, záznamy `server-party-{evening,connection,refused,closing}`
(`zone-trace-party-awake.test.ts`), skutečné sokety a třetí klient, který se nic nedozví, `zone-room-party.test.ts`. Celá cesta se skutečným obsahem a databází: E2E `party` (`tools/e2e`).
Pravidla: `packages/shared/src/party.test.ts` (odměna, strop výbavy), `modules/party/party.test.ts` (karty, svazky, spánek), `kills.test.ts` (prsty, zkušenosti, kořist, tisíc náhodných zabití), `progression/step.test.ts`, `travel/meet.test.ts`, `quests/friends.test.ts`,
svět `testing/party-fixture.ts`. Nad skutečným obsahem `tools/sim-runner`: `party-rewards.test.ts` (tabulka odměn; krok není pro slabšího nikdy horší než se nechat nést, host na 1. až 3. úrovni, kdo jen stojí) a `party-step.test.ts` (kolik krok platí silnějšímu); měň obsah, ne pásma. Co vyšlo: [D1 §9](../milestones/D1.md#9-measured).
