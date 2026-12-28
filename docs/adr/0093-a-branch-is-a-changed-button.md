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

## Dodatek 27. 12. 2026: další tlačítko učí člověk

Druhé a třetí tlačítko se kupovalo v knize dovedností. Majitel (poznámka e90036a1): „Vylepšování blesku bych nedával do knihy dovedností, ale k nějakému NPC.“

- **Učí je Alžběta**, která se i ptá: příznak `npc.answers: true`, záložka „Odpověď“ v rozhovoru jako „Přezky“ Radima ([ADR 0097](0097-a-buckle-belongs-to-the-place.md)). Záložku má jen ten, kdo odpověděl.
- **Rozhoduje server:** `branch_learn` platí jen v otevřeném rozhovoru s takovým člověkem a na dosah, jinak `no_teacher`. Zpráva, ceny ani uložení se nemění, naučené zůstává.
- **Změna odpovědi zůstává u staré lampy** za svíčku. Lampa je místo, kde se rozhoduje, Alžběta ta, kdo poslouchá, co z toho je.
- **Kniha dál ukazuje kartu** a řekne kam jít a za kolik, bez tlačítka.
- **Najít ji je snadné, připomínat se nebude:** znamení nad hlavou, jen když na další tlačítko body stačí, a jedno oznámení ve chvíli, kdy začnou stačit.
- Zamítnuto: učit u lampy (je za obloukem na vrcholu Hlásky, pro nákup zbytečně daleko a karta je plná) a nechat obojí (dvě místa pro jednu věc).

## Dodatek 28. 12. 2026: hodnosti IV až VI jsou pravidla

Na úrovních 21 až 23 přibývají body dovedností a není za co je dát. Další tři hodnosti nesmí porušit nic z toho, co platí výš ([P6](../milestones/P6.md)).

- **Hodnost n + 3 přidá jedno pravidlo tlačítku hodnosti n.** Žádné nové tlačítko a žádná jiná podoba: id, obrázek, mana, čekání i čísla dovednosti zůstávají. Bod 1 rozhodnutí tak platí dál.
- **Pravidlo nemá slovo pro procento.** Je jich dvanáct (`branch-rules.ts`), každé říká, co se kdy stane, a žádné neumí „o tolik silnější“. Kdo chce nové, přidá slovo a jeho kód, ne číslo.
- **Pravidlo patří větvi, ne dovednosti** (`deeper` v `content/branches.yaml`): Naplno mají Břit i Blesk a každý k němu dostane jiné. Dovednost sama zůstává ta, která byla změřená na úrovni 20.
- **Ptá se až ve chvíli, kdy na tom záleží** (`ruleOf`), nikdy si odpověď nepamatuje: půjčená odpověď může být v dalším kroku pryč.
- **Otevírá je jedno číslo** (`open_ranks`). Dokud je 3, hráč se o nich nedozví a hra je do posledního čísla stejná; správa si půjčí všech šest i tak, aby je šlo hrát dřív, než se otevřou.
- **Zaplacená hodnost se nikdy nezmenší.** Zavřená nebo neznámá čeká uložená celá a jen neplatí, ani svíčka ani uložení ji nepřepíše. Zavřít zpátky proto jde kdykoli, vrátit se za migraci `0025` po otevření ne.
- **Slovo musí mít na čem pracovat:** `content:check` odmítne pravidlo na tlačítku, které jeho chvíli nikdy nevyvolá (`RULE_FITS`), i číslo, kterého nejde dosáhnout. Jinak by si ho někdo koupil a nikdy neviděl.
- Zamítnuto: čtvrté tlačítko (plná lišta), vyšší čísla starých tlačítek (pasivní procento pod jiným jménem) a pravidlo zapsané v dovednosti (Naplno by musely být dvě).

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
