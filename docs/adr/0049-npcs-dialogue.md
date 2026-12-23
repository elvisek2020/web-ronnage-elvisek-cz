# ADR 0049: Lidé a rozhovory – postavy jako obsah, rozhovor vede server (M6)

- **Stav:** přijato
- **Datum:** 2026-12-23
- **Navazuje na:** ADR [0002](0002-sim-isolation-and-module-contract.md) (moduly simulace),
  [0004](0004-naming-and-legal.md) (vlastní svět), [0025](0025-mouse-controls-resting.md) (interakce
  myší, sezení), [0040](0040-waystones-discovery.md) (kámen jako obsah zóny)
- **Souvisí:** ADR 0050 (obchody a ceny)
- **Specifikace:** [docs/milestones/M6.md](../milestones/M6.md) §4, §5, §9.1

## Kontext

Svět má šest osad a devět cestovních kamenů, ale nikdo v nich nežije. Hráč nemá komu prodat
suroviny, které sbírá od M5, a úkoly (M6.1) nemá kdo zadávat. Zadání zní: lidé v každé vesnici.

Nabízely se dvě cesty. Postava jako entita simulace (jako mob) by měla stav ve Schema, AOI, tick
a respawn, přestože nechodí, nebojuje a neumírá. Postava jako obsah nemá nic z toho, ale rozhovor
s ní musí i tak hlídat server, protože na něm visí obchod a později odměny.

## Rozhodnutí

1. **Postava je statický obsah, ne entita.** Adresuje se id z obsahu (`npc.smith_radim`) stejně jako
   cestovní kámen. Nemá stav ve Schema, AOI ani tick. Klient ji zná z buildu (`__NPC_GUIDE__`), takže
   je vidět dál než okno AOI. Nová postava je jen YAML a texty.
2. **Rozhovor vede server.** Drží sezení (`NpcSession`: postava, uzel, obchod), vyhodnocuje podmínky
   a posílá aktuální uzel s viditelnými volbami. Klient nikdy nerozhoduje, co je na výběr, takže
   M6.1 přidá podmínky úkolů bez zásahu do jeho logiky.
3. **Rozhovor je krátký a plochý.** Uzel je jedna promluva (nejvýš 240 znaků) a nejvýš šest voleb:
   `goto`, `shop`, `end`. **Každý uzel jedné postavy nese stejné řádky**, mění se jen text, takže okno
   neposkakuje a není potřeba řádek „zpět“. Obchod je vždy první volba.
4. **Podmínky jsou malý uzavřený výčet** (`first_visit`, `level_min`, `level_max`, `class`), všechny musí
   platit. Fakta dodávají poskytovatelé (`registerDialogueFacts`), další pole přidá M6.1. Žádný
   skriptovací jazyk v obsahu.
5. **`first_visit` je jen v paměti** zóny podle id postavy. Po restartu serveru se lidé představí
   znovu, databáze se kvůli pozdravu nemění.
6. **Vzdálenosti:** rozhovor se otevře do 2,5 m, ze 40 m si postava dojde sama, za 6 m se rozhovor
   i obchod ukončí (`balance.npc`). Ukončí je i zásah, útok, cesta kamenem a smrt.
7. **Ostatní hráči rozhovor nevidí.** Postava se otočí jen k tomu, kdo s ní mluví, a jen u něj.
8. **Bez kolizí a bez nové mapy.** Lidé ani jejich pulty neblokují chůzi, mapa zůstává bajtově stejná.
   Aby nikdo nestál ve zdi ani v cestě, hlídá místa `content:check`.
9. **„V každé vesnici“ je pravidlo, ne slib:** každá oblast `town` a každý cestovní kámen má člověka do
   40 m, jinak obsah neprojde. Obchodník stojí v osadě nebo do 10 m od kamene; kdo neprodává, smí stát
   i v přírodě, když k němu žádný agresivní tvor nedohlédne na 30 m.
10. **Podoba se skládá z existujícího vzhledu postav** (`content/appearance.yaml`) a namalovaného
    portrétu v okně rozhovoru. Nikdo se nejmenuje ani nevypadá podle postavy jiné hry (ADR 0004).

## Důsledky

- Obsah: kolekce `npcs`, `dialogues`, nové `shops`, umístění `zone.npcs`; formát obsahu 13. Dvacet lidí
  na deseti místech, osmnáct z nich obchoduje.
- `content:check` (`tools/content-build/src/npcs.ts`, `maps/npc-places.ts`) hlídá odkazy, graf rozhovoru
  (dosažitelné uzly, konec bez podmínky, obchod první), délku promluv, místa, pokrytí osad a sortiment.
- Změna postavy, místa nebo textu vyžaduje nový build klienta i serveru ze stejného commitu, protože
  klient má lidi zapečené. Starý klient dostane 4001 (`contentHash`, M6 §8.1).
- Lidé nemohou chodit, bojovat ani mít otevírací dobu. Kdyby to někdy bylo potřeba, bude to nový druh
  entity vedle nich, ne rozšíření tohoto návrhu.
- **Zamítnuto:** postavy jako moby bez útoku (provoz a tick za nic), strom rozhovoru v klientovi
  (obcházel by server), uložený stav „už jsme se viděli“ (tabulka kvůli jedné větě), živá 3D postava
  v okně (druhý WebGL kontext, nahradil ji portrét).
