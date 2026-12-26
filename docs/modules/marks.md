# Modul `marks`

Kód: `packages/sim/src/modules/marks/`, geometrie `packages/shared/src/ground-marks.ts`. Rozhodnutí: [ADR 0088](../adr/0088-marks-on-the-ground.md),
zadání: [R2 §2](../milestones/R2.md).

## Účel

Útoky ohlášené na zemi. Tvor začne sesílat, na zemi se rozsvítí tvar a leží. Když sesílání skončí, zasáhne každého z druhé strany, jehož střed je
uvnitř. Modul ví, kde plochy leží, komu se nic nestane a jestli je plocha poctivá. Sesílání a rána patří [`skills`](skills.md), hořící zem, která po
ní zůstane, [`hazards`](hazards.md), rozhodnutí sesílat [`ai`](ai.md). Kreslení a zvuk patří klientovi.

## Závislosti

- `dependsOn`: `['spatial', 'movement', 'presence', 'vitals', 'hazards']`; `skills` závisí na něm.
- Obsah: `skill.ground {shape, at, leaves?}` (varování = `cast_time_s`), `balance.marks`, `balance.movement.player_speed_mps`. Bez `balance.marks` tvor
  žádnou plochu nepoloží.

## Tvary

| Tvar              | Počátek a směr          |
| ----------------- | ----------------------- |
| `circle {r}`      | střed                   |
| `cone {r, deg}`   | tvor, kam se dívá       |
| `line {len, w}`   | tvor, dopředu           |
| `ring {inner, r}` | tvor, uvnitř je bezpečí |

`at: target` (jen `circle`) = kde stojí cíl, když sesílání začne. `at: near` s `near_m` (R2.4, jen `ring` a jen v souboji `content/encounters`) = volné místo
nejvýš tak daleko od cíle: střed kruhu je jediné bezpečné místo, `fairWarnMs` a `worstWayOutM` proto berou `nearM`. Tamtéž smí rána brát podíl zdraví (`damage.hp_share`).
`friends: true` (R3): světlo pro vlastní lidi, nikoho nezasáhne, viz níže.

Čisté funkce pro všechny (simulace, `content:check`, boti, klient):

| Funkce                                                | Co vrací                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `insideMark(mark, x, z, graceM)`                      | leží bod uvnitř tvaru zmenšeného o `graceM`? S nulou je to nakreslený tvar.                 |
| `wayOut(mark, from, {walkable, maxM, graceM, free?})` | nejkratší cesta ven: rovně přes hranu, jinak kolem zdí po buňkách; `null` = žádná do `maxM` |
| `worstWayOutM(shape, graceM)`                         | nejdelší cesta ven na volné zemi                                                            |
| `fairWarnMs(shape, rules, speedMps, plain?)`          | nejkratší poctivé varování                                                                  |
| `walkBeforeHitM(warnMs, rules, speedMps)`             | kolik metrů stihne ten, kdo plochu vidí                                                     |

## Pravidla

- **Plocha se nehne** a na konci se neptá na cíl ani na dosah. Počítá se poloha po pohybu téhož ticku.
- **Milost 0,3 m** (`grace_m`): co se jen dotkne hrany, hráče nezasáhne. Plocha hráče je přesně tak velká, jak se kreslí.
- **Poctivá plocha** (`isFairMark`, jen pro tvory): každý hráč uvnitř, který může jednat, musí mít cestu ven do `max_way_out_m` a do toho, co po varování
  stihne ujít. Cesta končí mimo všechny plochy, které se plní, a mimo zem, která pálí, a cizí plochou, ve které hráč nestojí, ani nevede (dopadla by na něj cestou). Kdo stojí ještě v jiné ploše, má jen její zbylý čas. Jinak
  `useSkill` vrátí `no_way_out`, nic se nespotřebuje a tvor udeří obyčejně.
- **Ušetřený** je hráč, kterého kdykoli během plnění drželo znehybnění (`Immobile`), nebo byl v úkrytu (`HazardShelter`: vstup, oživení, přesun, vypadlé
  spojení; po návratu jen do vlastní první rány nebo dovednosti, jinak by každý krátký výpadek dal 30 s bezpečí před všemi plochami). Zapíše se do `GroundMark.spared` a platí do konce, i když pak popojde. Tvory plocha hráče zasáhne vždy.
- **Tvorové si neubližují**, hráči také ne: zasahuje jen druhou stranu.
- **Soukromá plocha** (R2.4, [ADR 0090](../adr/0090-private-fights.md)): plocha soukromého tvora patří týmž postavám jako on, zasáhne jen je a ostatním v cestě ven
  nepřekáží. Ptá se `mayMeet` podle toho, kdo ji položil.
- Konec sesílatele plochu zruší: smrt, přerušené sesílání, vodítko, zmizení ze světa.

## Komponenty

| Komponenta   | Pole                                                                                                                                | Popis                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `marks.mark` | `source`, `skillId`, `side`, `shape`, `heading`, `fromMs`, `landsMs`, `armsMs?`, `pulses?`, `again?`, `limit?`, `leaves?`, `spared` | Vlastní entita s `Position` (počátek) a `InZone`, takže ji vidí `aoi`. Neukládá se. |

## Veřejné rozhraní (`index.ts`)

`aimMark` (kam plocha padne; u `at: near` dostane místo hotové), `isFairMark`, `layMark`, `landMark` (koho zasáhla, vzestupně podle id; položí i hořící zem), `cancelMark`, `sprungTraps`, `endTraps`, `dueStrikes` a `strikeAgain` (R2.2), `marksAround` (nakreslené
plochy druhé strany, ve kterých entita stojí), `GroundMark`.
Volá je jen `skills`.

## Události

| Událost       | Payload                                | Kdo poslouchá                                                                                     |
| ------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `marks.ended` | `{mark, source, skillId, result, hit}` | server (`ground_mark_end`); `result` `landed`, `cancelled` nebo `over`, entita hned potom zanikne |

## Systémy

| Systém          | Fáze     | Pořadí | Co dělá                                                                                                           |
| --------------- | -------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| `marks.watch`   | `update` | 16     | do ploch tvorů zapíše, kdo teď nemůže jednat; před `effects.update` (20), které by právě končící pavučinu sundalo |
| `marks.patches` | `update` | 16     | ukončí dohořelé plochy (`endPatches` z `hazards`), před `hazards.burn` (30)                                       |

Dopad je v `skills.cast` (15).

## Server a klient

Funkce serveru `fights` (`apps/server/src/features/fights/zone-marks.ts`): `ground_mark` při `aoi.entered` a po každém `self`, `ground_mark_end` tomu, kdo místo
ještě vidí. Kdo odejde z dohledu, konec neuslyší a řídí se `remainingMs`. Hořící zem je táž zpráva s `hazard`. Zásahy chodí v `combat_events` s `mark: true`, past má v `ground_mark` navíc `armedInMs`.
Co má postavit klient, je v [R2 §6](../milestones/R2.md).

Sesílání zastaví tvorovi auto-útok, `MobState.targetId` ale po celou dobu dál říká, s kým bojuje (`features/fights/zone-aims.ts`, z `Casting.resumeAttack`). Bez toho by
ho `T`, `Tab`, další útočník, rámeček cíle i boti u každé plochy dvě vteřiny pokládali za tvora, který s nikým nebojuje.

Boti služby z plochy odejdou reflexem `StepOff` ([bots.md](bots.md)), `pnpm loadtest` ne.

## Jak přidat plochu tvorovi

Dovednost s `ground`, `cast_time_s` a `target: enemy`, id do `skills` šablony. `content:check` řekne nejkratší varování a odmítne ji vedle pavučiny. `leaves` je id
z `balance.hazards.grounds`; dovednost třídy ho mít nesmí, hořící zem pálí jen hráče.

Dnes ji má šest silných tvorů (tabulka a naměřené souboje v [R2 §2.1](../milestones/R2.md)): Prastarý kamenokrunýř, Kamenohřbetý kolos, Strážce oblouku, Popelavý předák, Popelavý vládce (dvě)
a Bouřný tur, který po své čáře i proběhne. Novou plochu změř s hráčem, který uhýbá (`dodge` v `duel` a `partyFight`), i s tím, který stojí. `marks-fair.test.ts` si ji najde sám, jen jeho
seznam doplň ručně. Klíč tabulky je tvor i dovednost, takže dva tvorové smějí mít tutéž (Popelavý švih má od R2.2 i Popelmistr).

## Pasti hráčů

Past je plocha s `armsMs`: do té doby neškodná, `landsMs` je konec čekání. `sprungTraps` vrátí natažené pasti, ve kterých někdo stojí, a prošlé ukončí (`over`); `endTraps` nahradí
starou past novou. Nikdo ji nesesílá, proto ji smrt majitele ruší tady (`vitals.died`), ne ve `skills`. Účinky patří [`skills`](skills.md). Tvor past mít nesmí, nikoho by nevarovala.

Past se ptá v každém ticku, proto se kdo kde stojí zjišťuje jednou pro všechny: 30 natažených pastí na skutečné mapě stojí asi 0,7 ms na tick (každá zvlášť by to bylo 18 ms).

## Plocha, která udeří víckrát (R2.2, jen hráči)

Dovednost s `ground.pulses` a `every_s` (Zpěv kamenů). První rána je konec sesílání: varování skončí jako `landed` a na témž místě vznikne **nová** plocha s vlastním id a polem `pulses {left, everyMs,
nextMs}`; `landsMs` je poslední rána. `dueStrikes` vrátí ty, které mají právě udeřit, `strikeAgain` řekne, kdo v nich teď stojí, a po poslední ráně plochu ukončí (`over`).
Neuhne, neskončí odchodem sesílatele, jen jeho smrtí nebo zmizením (`cancelled`). `limit` (`ground.max_targets`): z těch uvnitř jen cíl sesílání a ti, kdo už bojují, nejvýš tolik, nejblíž středu.
Tvor takovou plochu mít nesmí (`content:check`): kdo z varování odejde, je z ní venku.

## Světlo pro vlastní lidi (R3, `ground.friends`, jen dovednost větve)

Táž plocha, která udeří víckrát, jen se `strikeAgain` i `landMark` ptají na přátele (`GroundMark.friends` = kolik jich nejvýš): sesílatel, když v ní stojí, a nejbližší živé postavy
uvnitř, boti serveru až po hráčích. Nikdo nemusí bojovat, nikoho nezasáhne a tvorové o ní nevědí. `marks.ended.hit` = koho dosáhla. Zůstane, když sesílatel odejde; skončí jen s ním. Na drátě je to
obyčejná `ground_mark` hráče, klient ji pozná podle `ground.friends` dovednosti v katalogu.

## Testy

- `ground-marks.test.ts` (shared): každý tvar proti slovnímu popisu na husté síti bodů, tabulka varování z návrhu, cesta ven z každého bodu za nejkratší varování, zdi,
  rohy, druhá plocha.
- `marks.test.ts` (sim, všechny moduly): dopad, milost, boj, pořadí hodů, kdo je ušetřený, dvory a brány, hořící zem, shoda dvou běhů.
- `ai/casting.test.ts`: tvor čeká na konec sesílání, provokace, leknutí, smrt nepřítele, vodítko.
- `marks-fair.test.ts` (sim-runner): z každé plochy obsahu odejde každý s odezvou do 200 ms a reakcí do 600 ms, kliknutím i klávesami, z nejhoršího místa a na skutečné mapě.
- `marks-balance.test.ts` (sim-runner): co plochy udělají se souboji šesti tvorů, pro obě třídy.
- Invariant `mark_still` v každém scénáři sim-runneru, scény `marks` a `marks-connection` v záznamu serveru, `skills.test.ts` v content-build.
