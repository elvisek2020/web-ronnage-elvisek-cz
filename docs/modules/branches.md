# Modul `branches`

Kód: `packages/sim/src/modules/branches/`, na serveru funkce `apps/server/src/features/answers/` a `apps/server/src/rooms/zone-lent-answer.ts`, v klientovi
`apps/client/src/answers/` a `features/answers/`. Rozhodnutí: [ADR 0093](../adr/0093-a-branch-is-a-changed-button.md), zadání, jména a stav: [R3](../milestones/R3.md).

## Účel

Ví, jakou odpověď postava má („Až se setmí, co uděláš?“) a které staré tlačítko je s ní která dovednost. Nic neumí: co podoba dělá, patří do [`skills`](skills.md),
kdo a kdy smí odpovědět, hlídají `encounters` a `quests`.

Kdo smí odpovědět a co ho to stojí, ví druhý malý modul **`answers`** (`packages/sim/src/modules/answers/`) úplně nahoře nad `quests` a `encounters`: na `branches` stojí `skills`, takže se jich
sám ptát nemůže.

**Dnešní stav:** celé od R3.2. Ptá se `question` v `content/branches.yaml` (úkol `quest.two_shadows`, svíčka). Obsah bez `question` spí jako R3.1: `answers.choose` i `answers.learn` vrací `unavailable` a odpověď si může
jen půjčit správce, na jakékoli úrovni. Kdo odpověď nemá, hraje do posledního čísla stejnou hru.

**Hodnosti IV až VI jsou hotové a spí** ([P6](../milestones/P6.md)): každá přidá jedno pravidlo tlačítku, které už postava má. Obsah, databáze i zprávy je znají, `open_ranks: 3` je drží zavřené. Co která dělá, je v `skills/deeper.ts` a v [`skills`](skills.md).

## Slova

| Slovo              | Význam                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| odpověď (`answer`) | `stay` „Zůstanu u světla.“, `go` „Vyjdu do tmy.“                                                                                      |
| větev (`branch`)   | odpověď jedné třídy: Hradba, Břit, Lucerna, Blesk                                                                                     |
| hodnost (`rank`)   | kolik toho je naučeno, 0 = bez odpovědi; 1 až 3 jsou tlačítka (první přijde s odpovědí), 4 až 6 pravidla; po změně odpovědi platí dál |
| pravidlo (`rule`)  | co přidá hodnost n + 3 tlačítku hodnosti n (`deeper`, dvanáct slov v `branch-rules.ts`)                                               |
| místo (`place`)    | dovednost povolání, jejíž tlačítko se mění; pod jejím id běží lišta, čekání i zprávy                                                  |
| podoba (`form`)    | dovednost, kterou tlačítko teď je; její id nesou sesílání, účinky, rány a plochy                                                      |
| půjčená odpověď    | platí místo vlastní, neukládá se: `trial` (souboj zkoušky, jen první tlačítko), `staff` (správce)                                     |

## Závislosti

- `dependsOn`: `presence`. Na něm stojí `skills`, `npc`, `encounters` a `quests`. `answers` závisí i na `inventory`, `progression`, `npc`, `encounters` a `quests` a na něm nic.
- Obsah: nepovinná část `branches` (`packages/content-schema/src/branches.ts`, kontroly `tools/content-build/src/branches.ts`, slova hodností IV až VI `branch-rules.ts` tamtéž: pravidlo musí mít na tlačítku na čem pracovat). Bez ní, u třídy bez větví a u bota
  serveru se žádné tlačítko nikdy nezmění. S `question` musí někdo tlačítka učit (`npc.answers`) a nesmí to být ten, kdo kalí přezky: oba by měli tutéž pátou záložku.

## Komponenta

`branches.branch {answer, rank, trial, staff}`. Kdo nemá odpověď ani půjčenou, nemá ani komponentu. Píše ji jen `writeBranch`, které každou změnu ohlásí.

## Dotazy

| Funkce                                               | Odpoví                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `answerNowOf(world, entity)`                         | odpověď, která teď platí pro tlačítka: zkouška → správce → vlastní, `null` = žádná                                                          |
| `ownAnswerOf(world, entity)`                         | jen vlastní: rozhovory (podmínka `answer`), úkol s cílem `answer`                                                                           |
| `seenAnswerOf(world, entity)`                        | co vidí ostatní: půjčená správcem nebo vlastní, nikdy ze zkoušky                                                                            |
| `branchStateOf(world, entity)`                       | celý stav pro vlastníka, `null` = není co říct                                                                                              |
| `skillFormOf(ctx, entity, místo)`                    | čím tlačítko teď je; bez odpovědi totéž id                                                                                                  |
| `skillPlaceOf(ctx, entity, podoba)`                  | na kterém tlačítku podoba leží, tedy pod jakým id běží její čekání                                                                          |
| `placesBetween(ctx, entity, před, teď)`              | tlačítka, na kterých s druhou odpovědí leží jiná dovednost než s první                                                                      |
| `isBranchSkill(content, id)`                         | patří ta dovednost některé větvi? Bez odpovědi ji nikdo nemá                                                                                |
| `ruleOf(ctx, entity, podoba)`, `ruleOfKind(…, druh)` | pravidlo, které tlačítko teď má, `null` = žádné; vlastní hodnost jen po `open_ranks`, půjčená celá. Ptej se až ve chvíli, kdy na tom záleží |
| `ranksOf(ctx, entity)`                               | kolik hodností mají větve její třídy, i zavřených; 0 = odpověď mít nemůže                                                                   |
| `lendForTrial(ctx, entity, odpověď \| null)`         | jen `encounters`: začátek souboje s `lends` a jakýkoli jeho konec                                                                           |

## Příkazy

| Typ                | Payload                          | Zdroj                                | Chyby                                                           |
| ------------------ | -------------------------------- | ------------------------------------ | --------------------------------------------------------------- |
| `answers.choose`   | `{answer}`                       | `branch_choose` (1/s)                | `ANSWERS_ERRORS` = jména a pořadí `BRANCH_REJECT_REASONS`, níže |
| `answers.learn`    | `{rank}`                         | `branch_learn` (1/s), u Alžběty      | totéž                                                           |
| `branches.restore` | `{entity, answer, rank}`         | server po vzniku postavy             | `forbidden`, `invalid`, `unavailable`                           |
| `branches.lend`    | `{entity, answer \| null, rank}` | server po auditu `gm_command answer` | totéž                                                           |

Oba příkazy hráče se nejdřív ptají v pořadí `invalid`, `unavailable` (obsah nemá otázku, bot), `level`, `dead`, `in_combat`, `busy` (běží souboj zkoušky nebo transakce batohu). Pak:

- **`choose`:** `too_far` (lampa = `object` kteréhokoli souboje s `lends`), `not_tried` (`isAsked` z `quests`: úkol z `question` je dohraný nebo čeká na cíl `answer`), `same_answer`, `no_candle`.
  **První odpověď je zadarmo, dokud žádná není**: úkol a postava mají dva zapisovatele a po pádu mezi nimi by tu mohl někdo stát s dohraným úkolem a bez odpovědi. Každá další stojí svíčku: nejdřív jedna
  transakce batohu (důvod `use`, `source_ref` `answer:<odpověď>`, pole `InventoryMutation.answer`), odpověď až po jejím potvrzení. Když ji databáze nevezme, přijde `answers.failed` (server `branch_rejected db_error`)
  a batoh se načte znovu. Ztratila-li se jen odpověď databáze a svíčka je pryč, řekne to revize načteného batohu a odpověď platí (`UnheardCandle`; kdo mezitím odešel, tomu totéž drží `ZoneAnswers.unheard`).
  **Svíčka a odpověď jsou jedna transakce:** `InventoryRepository.apply` s polem `answer` zapíše i `character.answer` (hodnost nechá, nejméně 1). Kdo odejde nebo spadne dřív, než se to v zóně projeví, má odpověď v databázi;
  kdo je mezitím zpátky, dostane ji ve hře (`answers/subscriptions.ts`, a kdo teprve vstupuje, přes `ZoneAnswers.paidLate`, protože jeho řádek mohl být přečtený dřív).
- **`learn`**, jen v rozhovoru s tím, kdo tlačítka učí (`npc.answers: true`, dnes Alžběta), a do `balance.npc.leave_range_m` (`teacherStateOf` z `npc`): `no_answer`, `no_teacher`, `not_next` (jen další otevřená hodnost vlastní odpovědi, půjčená se nepočítá), `level` (úroveň té hodnosti, jen od čtvrté), `no_sp`. Body (`progression.spendSp`) i hodnost se změní v jednom kroku, **body první**: kdo slyší
  o tlačítku, najde je už pryč.

**Uložená hodnost se vrací celá**, i když ji obsah nemá nebo zavřel: nic nedělá, ale další uložení nepřepíše zaplacené menším číslem. Půjčit si jde nejvýš tolik, kolik jich obsah má.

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
  odpověď ve značkách (`PROGRESS_SAVES.xpMarksOf(entity).answer`), ta má přednost před řádkem. Před oběma má přednost zaplacená svíčka, o které se postava nedozvěděla: `paidLate` (databáze ji potvrdila až po odchodu)
  a `unheard` (odpověď databáze se ztratila; jestli svíčku vzala, řekne revize batohu, se kterým postava přišla, nebo první nové čtení).
- `branch_state` vlastníkovi při každé změně, před `skills`, a po každém `self`, když je co říct (`again: true`, klient pak nebliká). Bez něj po `self` žádná odpověď není.
- `PlayerState.answer` (poslední pole, `''` = žádná) píše jen tahle funkce.
- **Ukládání:** při `choose` a `learn` hned `QuestXpMarks.setAnswer`, na konci kroku `saveProgress(entity)`. Odpověď jde do téhož zápisu jako body dovedností, `CharacterSaver` ji předá repozitáři jako `answered`.
  Jiná cesta by po pádu nechala tlačítko nezaplacené. Kdo se neptal, o něm žádné uložení nemluví.
  **Samotnou odpověď zapíše uložení postavy jen do prázdného řádku**, tedy tu první. Každou další platí svíčka a píše ji její transakce, takže uložení, které dřív selhalo nebo o svíčce
  ještě neví, starou odpověď nevrátí; hodnost a body jdou vždy.
- **Půjčená správcem:** `ZoneLentAnswer`, patří super režimu (`ZoneSuper`) a chová se stejně: role z databáze, řádek auditu `answer` napřed, pak příkaz, `branch_state` a `gm_result`.
  Sama se vrátí (s auditem `by: left|role_lost`) při odchodu, bojovém setrvání, vyhazovu, banu a ztrátě role; krátký výpadek a převzetí přežije.

## Klient

`BranchStore` (token `ANSWERS`): `now()`, `state()`, `changed()`, `formOf(místo)` a `onChange({places, isNews})`. Tabulku má z `__BRANCH_GUIDE__`. Co z toho hráč vidí, je v [client-answers.md](client-answers.md).

## Testy

- `skills/branch-skills.test.ts` (sim, všechny moduly): každé pravidlo podob. `answers-balance.test.ts`, `guardian.test.ts`, `answers-deeper*.test.ts` (P6) a `new-class.test.ts` v `tools/sim-runner`.
- `packages/sim/src/modules/answers/answers.test.ts` (pořadí odmítnutí, svíčka, body, bez rozhovoru nikdo nic nenaučí), `apps/server/test/answers-storm.test.ts` (náhodné pořadí odpovědí, tlačítek, odchodů, druhých oken, chyb
  a ztracených odpovědí databáze i odchod ve chvíli placení: body = cena hodnosti, svíčka za každou změnu a každá svíčka platí; starý řádek body nevrátí), `answers-attack.test.ts` (tytéž věci po jedné, i s hodnostmi IV až VI), záznam `server-branches-answer`.
- `packages/shared/src/branches.test.ts`, `packages/sim/src/modules/branches/branches.test.ts` (obnovení, půjčení nad vlastní, rozhovor, cíl úkolu).
- `apps/server/test/answer-marks.test.ts` (jeden zápis s body, selhané uložení, rychlý návrat), `persistence-repositories.test.ts` (oba repozitáře), záznamy `server-branches`,
  `server-branches-stored`, `server-branches-gone`, `server-branches-buttons` (které id nese která zpráva), `server-branches-light` (světlo pro přátele).
- `tools/content-build/src/r3.test.ts` (dodaný obsah, každé pravidlo jednou porušené, celá zkouška jako soubory), `branch-store.test.ts`, záznam `client-branches`.
- Testovací větve pro všechny balíčky: `withTestBranches`, `testFormOf` (`@ronnage/sim/testing`), v klientovi `answers/answers-fixture.ts`.
