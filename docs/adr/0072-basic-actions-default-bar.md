# ADR 0072: Základní akce mimo lištu, výchozí lišta a nejlepší lektvar

- Stav: přijato (M4.18, 23. 12. 2026)
- Mění: [ADR 0032](0032-hotbar-persistence.md) §2 (výchozí lišta), doplňuje [ADR 0036](0036-hotbar-items.md)
- Souvisí: [ADR 0055](0055-default-keys-running.md) (klávesy `E` a `V`)

## Kontext

Útok a sednutí nejsou dovednosti, ale zabíraly místa na liště a nesly čísla. Od vydání 20261223.2200 má útok klávesu `E`
a sednutí `V`, takže tatáž věc měla dvě klávesy a na obrazovce byla vidět ta horší. Kdo si útok z lišty omylem odebral, dostal
upozornění, že si ho má vrátit z knihy dovedností. Majitel hry chce obě akce vedle lišty jako tlačítka oken, s jejich klávesou.

Lektvary na lištu hráč skládal ručně a po zesílení (silný, velký) znovu.

## Rozhodnutí

1. **Útok a sednutí mají vlastní skupinu dvou tlačítek vlevo od lišty** (`ui/basic-actions.ts`), ve vzhledu tlačítek oken.
   Stojí tam vždy: nejdou přetáhnout, odebrat ani přepsat. Nesou klávesu, která je opravdu přiřazená; bez klávesy nic.
2. **Lišta je jen na dovednosti a věci.** `hotbar_set` s akcí odmítne server důvodem `basic_action`. Kniha dovedností obě akce
   jen popisuje.
3. **Uložené lišty se nemění.** Útok nebo sednutí, které na nich leží, dál funguje, smí změnit pozici a jde odebrat; zpátky už
   ne. Server proto akci bere, jen dokud na liště leží, a klient ji při výměně posílá na nové místo dřív, než přepíše staré
   (`dropMessages`).
4. **Výchozí lišta obou tříd** (`defaultBar` v `@ronnage/shared`, stejná na serveru i v klientovi): 1–5 dovednosti v pořadí
   knihy, 6 prázdná, 7 léčivý lektvar, 8 lektvar many, 9 a 0 prázdné. Platí pro nové postavy a pro ty, které lištu nikdy
   nezměnily (nemají žádný řádek).
5. **Položka „nejlepší lektvar“** `{type: 'draught', id: 'healing' | 'mana'}`: vypije nejsilnější lektvar druhu, který postava
   nese a na který má úroveň. Vybírá klient (`bestDraught`) a pošle běžné `item_use`; bez lektvaru je pozice šedá. Účastní se
   předměty s polem `draught`, ne chléb, ryba ani čaj. Hráč ji dá na lištu z konce knihy dovedností.
6. V databázi je to řádek `type 'action', ref 'draught_healing'`: podmínka tabulky se nemění, starší server čte prázdnou pozici.

## Zvažované možnosti

- _Akce nechat na liště a jen jim ukázat `E` a `V`_: číslo pozice by dál fungovalo a mlčelo o tom, místa by nepřibylo.
- _Uložené lišty převést_: hráč, který má útok na `1` v prstech, by o něj přišel bez ptaní.
- _Skupina vpravo mezi lištou a okny_: dvě skupiny téhož vzhledu vedle sebe by se četly jako jedna.
- _Vybírat lektvar na serveru_: nový druh příkazu a žádná výhoda, server použití stejně ověří.

## Důsledky

- Spodní celek je o 109 px širší. Lišta zůstává uprostřed obrazovky, ustoupil chat (jen tam, kde byl širší než 400 px)
  a na malých oknech velikost pozic; celek se kvůli skupině nikdy neskládá pod chat ([client-hud.md](../modules/client-hud.md)).
- Vydání 20261223.1845 dalo útoku klávesu `1` na liště a vlastní žádnou; bez útoku na liště by takový hráč útočil jen myší. Kdo má pořád
  přesně ty klávesy (útok bez klávesy, kamera na `Q` a `E`), dostane dnešní výchozí: `E` útočí, kameru otáčejí šipky, a chat to jednou
  řekne (`giveAttackItsKey`, bez nové verze nastavení, i pro klávesy z účtu). Kdo si útok sám odpojil nebo má na `E` něco jiného,
  tomu se nemění nic.
- Nová třída s více než pěti dovednostmi zaplní i volná místa lišty.
