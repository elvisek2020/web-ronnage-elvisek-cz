# ADR 0093: Větev je proměněné tlačítko

- Stav: přijato (R3, 26. 12. 2026)
- Souvisí: [ADR 0021](0021-no-pay-to-win.md) (bez pay-to-win), [ADR 0031](0031-skills-effects.md) (dovednosti), [ADR 0032](0032-hotbar-persistence.md) (uložená lišta),
  [ADR 0051](0051-quests.md) (XP právě jednou), [ADR 0090](0090-private-fights.md) (vlastní souboje), specifikace [R3](../milestones/R3.md), modul [`branches`](../modules/branches.md)

## Kontext

Po 7. kapitole je na úrovni 20 hotovo a body dovedností nejsou k ničemu. Zkouška „Dva stíny“ dá každému povolání dvě odpovědi a každá má změnit, jak se hraje.
První strana lišty je plná: osm dovedností a dva lektvary. Všechno nové padá na druhou stranu, kam se v boji nikdo nedívá, a na iPadu je to ještě o ťuknutí dál.

## Rozhodnutí

1. **Větev nic nepřidá, tři stará tlačítka změní v jiná.** Kdo něco dostane, něco i odloží, a větev je tak poctivá sama od sebe. Žádné pasivní procento, žádný strom.
2. **Místo a podoba.** Tlačítko má dál id staré dovednosti (**místo**): lišta, `skills {known}`, čekání, `skill_use`, odmítnutí i chůze k cíli. Co dělá a co je vidět, říká
   **podoba**: sesílání, účinky, rány, plochy. Kdo se ptá „co je teď tohle tlačítko“, volá `formOf` (`@ronnage/shared`), v simulaci `skillFormOf`.
3. **Uložená lišta, `skills_offered`, strop dvanácti dovedností a boti se nemění vůbec.** Starší server ukáže staré tlačítko. Podobu nemá v seznamu žádné povolání.
4. **Mění se jen první strana:** místo je jedna z prvních osmi dovedností povolání (`content:check`).
5. **Odpověď je obsah** (`content/branches.yaml`, nepovinná část `branches`): každá třída má obě odpovědi se stejným počtem hodností za stejné ceny. Nová třída = další řádky.
6. **Hodnost patří postavě, ne větvi.** Po změně odpovědi platí dál. Uloží se jedním zápisem s body, které stála: odpověď cestuje ve `QuestXpMarks`, stejně jako
   XP za úkol. Místnost o ní neví a rychlý návrat (`RecentLeave`) ji přinese i s body.
7. **Půjčená odpověď leží nad vlastní** a nikdy se neukládá: souboj zkoušky půjčí první tlačítko, správce si půjčí cokoli (`gm_command answer`). Zkouška má přednost.
8. **Úroveň hlídá místo, ne podoba.** Podoby jsou od úrovně 20, ale tu kontroluje jen odpovídání. Půjčená odpověď tak funguje i níž, s tlačítky, jejichž místo postava zná.
9. **Bez odpovědi je hra do posledního čísla stejná.** Staré záznamy serveru i klienta to dokazují slovo od slova.

## Důsledky

- Protokol 11 a formát obsahu 13 zůstávají, migrace `0021` přidá dva sloupce.
- Kdo přidá zprávu nebo stav s id dovednosti, musí říct, jestli je to místo, nebo podoba.
- `content:check` bere podoby větví jako použité a hlídá, že co podoba „hned připraví“, někdo z té větve opravdu má.
- Boti odpověď nemají a úkol se zkouškou nevezmou.

## Zamítnuto

- **Nová tlačítka na druhé straně:** plná lišta, na iPadu dvě ťuknutí v boji.
- **Pasivní bonusy:** dvě třetiny poškození strážce jsou obyčejné rány, plus šest útoku nikdo nepozná.
- **Jiný seznam dovedností podle větve:** `skills_offered` je pořadí v jednom pevném seznamu, uložené lišty by se rozešly.
- **Vlastní tabulka odpovědí:** druhý zapisovatel vedle bodů dovedností, po pádu mezi zápisy tlačítko bez zaplacení nebo body bez tlačítka.
