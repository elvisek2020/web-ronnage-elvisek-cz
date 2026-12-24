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

- (24. 12. 2026) Okno se otevírá u totemů ve světě, ne z herní nabídky, viz dodatek.
- Do desítek tisíc postav je dotaz levný (indexy podle postavy existují). Potom patří pořadí do databáze.
- Stejný výsledek = stejné místo.

## Dodatek: totemy v osadách (24. 12. 2026)

Majitel hry nechtěl síň slávy v herní nabídce, ale ve světě. V každé osadě proto stojí vyřezávaný totem a okno se otevírá u něj.

1. **Totem je rekvizita mapy, ne entita ani NPC.** Místo zná jen mapa (`fame_totem`, `tools/map-gen/src/totems.ts`), klient z ní bere kresbu, jmenovku i značku
   na mapách. Žádná nová část obsahu, zpráva ani stav na serveru.
2. **Server se neptá, kdo u totemu stojí.** Seznam je veřejný pro každého s ověřeným e-mailem, trasa HTTP se nemění; dosah je jen pravidlo hry v klientovi. Cesta k totemu je
   obyčejné `move_to`.
3. **Okno se chová jako rozhovor** (stejná místnost HUD, dosahy `balance.npc`, zavře ho zásah, vlastní útok, cestování, smrt a odchod), ne jako překryv nabídek.
4. **Položka v herní nabídce zmizela.** Jedna cesta k oknu, vždycky ve světě; v osadě je hráč často a totem vidí na minimapě i v atlasu.
