# Modul `branches`

Kód: `packages/sim/src/modules/branches/`, na serveru funkce `apps/server/src/features/answers/` a `apps/server/src/rooms/zone-lent-answer.ts`, v klientovi
`apps/client/src/answers/` a `features/answers/`. Rozhodnutí: [ADR 0093](../adr/0093-a-branch-is-a-changed-button.md), zadání, jména a stav: [R3](../milestones/R3.md).

## Účel

Ví, jakou odpověď postava má („Až se setmí, co uděláš?“) a které staré tlačítko je s ní která dovednost. Nic neumí: co podoba dělá, patří do [`skills`](skills.md),
kdo a kdy smí odpovědět, hlídají `encounters` a `quests`.

**Dnešní stav (R3.1, krok Z1):** tlačítka s odpovědí opravdu dělají něco jiného, ale nikdo se zatím neptá: `choose` i `learn` vrací `unavailable` a odpověď si může jen půjčit
správce, na jakékoli úrovni. Bez ní je hra do posledního čísla stejná.

## Slova

| Slovo              | Význam                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| odpověď (`answer`) | `stay` „Zůstanu u světla.“, `go` „Vyjdu do tmy.“                                                  |
| větev (`branch`)   | odpověď jedné třídy: Hradba, Břit, Lucerna, Blesk                                                 |
| hodnost (`rank`)   | kolik tlačítek je naučených, 0 = bez odpovědi, první přijde s ní; po změně odpovědi platí dál     |
| místo (`place`)    | dovednost povolání, jejíž tlačítko se mění; pod jejím id běží lišta, čekání i zprávy              |
| podoba (`form`)    | dovednost, kterou tlačítko teď je; její id nesou sesílání, účinky, rány a plochy                  |
| půjčená odpověď    | platí místo vlastní, neukládá se: `trial` (souboj zkoušky, jen první tlačítko), `staff` (správce) |

## Závislosti

- `dependsOn`: `presence`. Na něm stojí `skills`, `npc`, `encounters` a `quests`.
- Obsah: nepovinná část `branches` (`packages/content-schema/src/branches.ts`, kontroly `tools/content-build/src/branches.ts`). Bez ní, u třídy bez větví a u bota
  serveru se žádné tlačítko nikdy nezmění.

## Komponenta

`branches.branch {answer, rank, trial, staff}`. Kdo nemá odpověď ani půjčenou, nemá ani komponentu. Píše ji jen `writeBranch`, které každou změnu ohlásí.

## Dotazy

| Funkce                                       | Odpoví                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `answerNowOf(world, entity)`                 | odpověď, která teď platí pro tlačítka: zkouška → správce → vlastní, `null` = žádná |
| `ownAnswerOf(world, entity)`                 | jen vlastní: rozhovory (podmínka `answer`), úkol s cílem `answer`                  |
| `seenAnswerOf(world, entity)`                | co vidí ostatní: půjčená správcem nebo vlastní, nikdy ze zkoušky                   |
| `branchStateOf(world, entity)`               | celý stav pro vlastníka, `null` = není co říct                                     |
| `skillFormOf(ctx, entity, místo)`            | čím tlačítko teď je; bez odpovědi totéž id                                         |
| `skillPlaceOf(ctx, entity, podoba)`          | na kterém tlačítku podoba leží, tedy pod jakým id běží její čekání                 |
| `placesBetween(ctx, entity, před, teď)`      | tlačítka, na kterých s druhou odpovědí leží jiná dovednost než s první             |
| `isBranchSkill(content, id)`                 | patří ta dovednost některé větvi? Bez odpovědi ji nikdo nemá                       |
| `ranksOf(ctx, entity)`                       | kolik hodností mají větve její třídy, 0 = odpověď mít nemůže                       |
| `lendForTrial(ctx, entity, odpověď \| null)` | jen `encounters`: začátek souboje s `lends` a jakýkoli jeho konec                  |

## Příkazy

| Typ                | Payload                          | Zdroj                                | Chyby                                                                 |
| ------------------ | -------------------------------- | ------------------------------------ | --------------------------------------------------------------------- |
| `branches.choose`  | `{answer}`                       | `branch_choose` (1/s)                | jména a pořadí `BRANCH_REJECT_REASONS`; dnes `invalid`, `unavailable` |
| `branches.learn`   | `{rank}`                         | `branch_learn` (1/s)                 | totéž                                                                 |
| `branches.restore` | `{entity, answer, rank}`         | server po vzniku postavy             | `forbidden`, `invalid`, `unavailable`                                 |
| `branches.lend`    | `{entity, answer \| null, rank}` | server po auditu `gm_command answer` | totéž                                                                 |

Hodnost nad počtem v obsahu se počítá jako poslední.

## Událost

`branches.changed {entity, cause, before, now}`: `before` a `now` jsou odpovědi, které platí pro tlačítka; stejné, když se změnilo jen to, co leží pod půjčenou. Příčina
`restore`, `choose`, `learn`, `trial`, `staff`. Příkaz, který nic nezměnil, ji nevydá. Slyší ji server, `quests` (cíl `answer`) a `skills` (dojití na dosah, přebíjení po `choose` a `learn`).

## Co podoby dělají a jak jsou vyvážené

Čtyři větve, jedenáct podob, čísla v `content/skills/<podoba>.yaml`, pravidla v [`skills`](skills.md) (část „Tlačítko, které je jinou dovedností“). Kdo zůstane, vyhraje nad davem, na kterém povolání
dnes končí, a sám s jedním tvorem loví sotva rychleji; kdo jde, loví o desetinu rychleji a v davu za to zaplatí. Pásma hlídá `answers-balance.test.ts`, soukromého strážce `guardian.test.ts`
s **nezměněnými** pásmy (obojí `tools/sim-runner`); co se naměřilo, je v [R3 §7.1](../milestones/R3.md). Páky: Blesk `per_rune.share`, Hradba **velikost** štítu (delší čekání nepomáhá).
Jak opatrný hráč podoby tiskne, drží `answers-hands.ts`: `withAnswer` vymění tlačítka v `HANDS` (`Button.skill` = podoba, `place` = co se pošle), `holdsMark` nechá Hradbu stát v ploše, kterou její štít unese celou.

## Server

- `answers` (za `encounters`): uloženou odpověď přečte z řádku postavy, který vstup stejně načetl, a po vzniku entity ji vrátí. **Kdo se vrátil do půl minuty**, má novější
  odpověď ve značkách (`PROGRESS_SAVES.xpMarksOf(entity).answer`), ta má přednost.
- `branch_state` vlastníkovi při každé změně, před `skills`, a po každém `self`, když je co říct (`again: true`, klient pak nebliká). Bez něj po `self` žádná odpověď není.
- `PlayerState.answer` (poslední pole, `''` = žádná) píše jen tahle funkce.
- **Ukládání:** `QuestXpMarks.setAnswer` a hned `saveProgress(entity)`. Odpověď jde do téhož zápisu jako body dovedností, `CharacterSaver` ji předá repozitáři jako `answered`.
  Jiná cesta by po pádu nechala tlačítko nezaplacené. Kdo se neptal, o něm žádné uložení nemluví.
- **Půjčená správcem:** `ZoneLentAnswer`, patří super režimu (`ZoneSuper`) a chová se stejně: role z databáze, řádek auditu `answer` napřed, pak příkaz, `branch_state` a `gm_result`.
  Sama se vrátí (s auditem `by: left|role_lost`) při odchodu, bojovém setrvání, vyhazovu, banu a ztrátě role; krátký výpadek a převzetí přežije.

## Klient

`BranchStore` (token `ANSWERS`): `now()`, `state()`, `changed()`, `formOf(místo)` a `onChange({places, isNews})`. Tabulku má z `__BRANCH_GUIDE__`. Sám dnes nic nekreslí,
jen ukáže odmítnutí. Co přibude v R3.1 a R3.2, je v [R3 §7.3](../milestones/R3.md).

## Testy

- `skills/branch-skills.test.ts` (sim, všechny moduly): každé pravidlo podob. `answers-balance.test.ts`, `guardian.test.ts` a `new-class.test.ts` v `tools/sim-runner`.
- `packages/shared/src/branches.test.ts`, `packages/sim/src/modules/branches/branches.test.ts` (obnovení, půjčení nad vlastní, rozhovor, cíl úkolu).
- `apps/server/test/answer-marks.test.ts` (jeden zápis s body, selhané uložení, rychlý návrat), `persistence-repositories.test.ts` (oba repozitáře), záznamy `server-branches`,
  `server-branches-stored`, `server-branches-gone`, `server-branches-buttons` (které id nese která zpráva), `server-branches-light` (světlo pro přátele).
- `tools/content-build/src/r3.test.ts` (dodaný obsah, každé pravidlo jednou porušené, celá zkouška jako soubory), `branch-store.test.ts`, záznam `client-branches`.
- Testovací větve pro všechny balíčky: `withTestBranches`, `testFormOf` (`@ronnage/sim/testing`), v klientovi `answers/answers-fixture.ts`.
