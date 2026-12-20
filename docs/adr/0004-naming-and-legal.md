# ADR 0004: Vlastní svět a názvy, žádný obsah z Lineage II

- **Stav:** přijato
- **Datum:** 2026-12-20

## Kontext

Hra je mechanikami inspirovaná Lineage II. Herní mechaniky a pravidla nejsou chráněná
autorským právem, jejich audiovizuální vyjádření, názvy a texty ano (viz Tetris Holding v. Xio,
2012). NCSoft svá práva aktivně vymáhá, a to i kvůli podobnosti názvů (spor o hru „Aden“, 2016).

## Rozhodnutí

- Projekt se jmenuje **RonnAge** (pracovní název z PRD „Kroniky“ už neplatí), balíčky mají scope `@ronnage/*`.
- **Mechaniky** (tab-target, XP křivka, drop tabulky, enchant, karma…) volně adaptujeme.
- **Zakázáno** přebírat z Lineage II a jeho emulátorů:
  - názvy (měna, města, regiony, rasy, NPC, předměty, skilly), lore a příběh,
  - texty, grafiku, ikony, zvuky a rozložení UI,
  - data 1:1 (staty, drop tabulky, ceny, XP tabulky),
  - kód L2J a dalších server emulátorů. Nesmí sloužit ani jako vzor kódu.
- L2 wiki a podobné zdroje lze použít jen k pochopení principu mechaniky. Čísla a názvy
  vymýšlíme vlastní a texty píšeme česky v `content/i18n/cs.yaml`.
- **Assety** jen s ověřenou licencí (CC0 Kenney, KayKit a starší Quaternius; QAL v1.0 u nových
  vydání Quaternius). U každého souboru se do `assets/LICENSES.md` zapíše zdroj, licence a datum stažení.

## Důsledky

- Reviewer i agent odmítnou PR s názvem nebo hodnotou převzatou z L2.
- Obsah (YAML) je vlastní práce projektu a lze ho volně měnit a balancovat.
- Repo i image jsou privátní, bez licence pro třetí strany (`LICENSE` záměrně chybí).
