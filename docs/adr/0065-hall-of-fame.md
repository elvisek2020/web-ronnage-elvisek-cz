# ADR 0065: Síň slávy – jeden dotaz za minutu, pořadí v paměti

- **Stav:** přijato (M4.19)
- **Datum:** 2026-12-23
- **Zadání:** [docs/milestones/M4.19.md](../milestones/M4.19.md) §7

## Kontext

Hráči mají vidět nejlepší postavy: zkušenost, splněné úkoly, objevy. Každý má vidět i svoje místo, i když je mimo
zobrazených padesát.

## Rozhodnutí

1. **Jeden dotaz nejvýš jednou za 60 s** přečte všechny živé postavy skutečných hráčů s počty; pořadí a výběr spočítá server
   v paměti a snímek slouží všem. Žádná tabulka pořadí, žádná úloha na pozadí: bez zájmu se nepočítá nic.
2. **Čte se databáze, ne simulace.** Úroveň je nejvýš o jedno průběžné uložení (60 s) starší, zato jsou v pořadí i postavy mimo hru.
3. **Ven jde jen** jméno, povolání, úroveň a počty. Boti a zabanované účty chybí. Správci hry zůstávají.
4. **Jen s ověřeným e-mailem**, jako seznam postav: jinak by jména hráčů četl kdokoli s vymyšlenou adresou.
5. **HTTP, ne zpráva místnosti:** odpověď není součástí hry, má vlastní limit a jde uložit do mezipaměti.

## Důsledky

- Do desítek tisíc postav je dotaz levný (indexy podle postavy existují). Potom patří pořadí do databáze.
- Stejný výsledek = stejné místo.
