# ADR 0099: Družina je svazek bez vůdce

- Stav: přijato (D1 „Družina“, 27. 12. 2026), body 3 až 5 a 8 upřesněné po útoku a zkušebním večeru 28. 12. 2026
- Souvisí: [ADR 0010](0010-progression-stats.md) (zkušenosti), [ADR 0021](0021-no-pay-to-win.md) (bez pay-to-win), [ADR 0023](0023-chat.md) (blokace a umlčení po účtech),
  [ADR 0028](0028-loot-rights.md) (právo na kořist), [ADR 0051](0051-quests.md) (zásluha za zabití), [ADR 0062](0062-staff-travel.md) (poloha ostatních), [ADR 0064](0064-server-bots.md) (boti),
  [ADR 0082](0082-feature-hosts.md) (hostitelé funkcí), [ADR 0098](0098-a-guest-is-an-account-without-a-password.md) (hosté), [D1](../milestones/D1.md), modul [`party`](../modules/party.md)

## Kontext

Kdo dnes hraje s kamarádem, tomu hra spíš překáží: zkušenosti má jen ten, kdo dá poslední ránu, kořist ten, kdo dal nejvíc, a na mapě jeden druhého nevidí. Skuteční hráči této hry jsou na úrovních
20, 14 a 4. Vedle mága na úrovni 20 žije tvor úrovně 4 jeden a půl vteřiny (změřeno v simulaci), takže ani spravedlivé dělení nikomu nic nepřinese: slabší se nestihne zapojit. Zároveň platí, že poloha
hráče je soukromá, že kdokoli si může založit druhou postavu nebo přijít jako host a že hra nesmí nikomu vyplácet za společnost, která jen stojí vedle.

## Rozhodnutí

1. **Svazek nejvýš tří postav, bez vůdce.** Zvát smí každý, odejít také. Vyřadit někoho smí jen ten, kdo ho pozval. Vždycky je potřeba souhlas pozvaného a karta mu říká, co to znamená: uvidí se navzájem
   na mapě.
2. **Žije jen v paměti simulace**, podle id postavy. Žádná tabulka, žádná migrace. Kdo vypadne, má místo 10 minut. Restart serveru svazek zruší a obnoví ho jen to, že se dva navzájem jmenují.
3. **Jediná otázka „měl v tom prsty?“** (`withAHand`) pro zkušenosti, úkoly i kořist: v posledních 20 s tvora udeřil, pustil se do něj (útok nebo kouzlo začalo), přetáhl ho, nebo pomohl tomu, kdo s ním bojuje, a stojí do 60 m.
   Stát vedle nestačí a nestačí ani dostávat rány: ta se počítá jen tomu, kdo v téže chvíli sám něco dělá. Práva má ten, kdo byl ve svazku při jeho první ráně tomu tvorovi.
4. **Zkušenosti dostane každý, kdo v tom měl prsty, ale nikoho nejde vytáhnout.** Tvor se počítá nejvýš jako o dvě úrovně vyšší než postava, ve dvou a ve třech má každý 0,8 a 0,7, a vedle těla víc než o třetinu
   silnějšího, než je jeho lov, klesá díl tak, jak roste žebříček zkušeností, nejvýš na 0,4 (20 vedle 14 je společnost, 13 vedle 4 už ne). Kdo v tom měl prsty sám, má přesně dnešní pravidla, svazek ho nikdy nic nestojí.
5. **Kořist po řadě, vždy s jedním majitelem.** Nároky svazku se sčítají proti cizím a každá věc pak patří jednomu. Řada patří postavě, ne svazku, takže odejít a vrátit se nic nepřinese. Kus výbavy jde
   nejdřív tomu, komu je lepší než to, co má na sobě. Účetní kniha, ochrana i stav zůstávají, skupina nevyrobí ani zlaťák navíc.
6. **„Srovnat krok“ mění tělo, nikdy úroveň.** Silnější si dobrovolně vezme čísla úrovně slabšího, výbava se počítá nejvýš jako nejlepší z obchodu pro tu úroveň. Dovednosti, úkoly, obchody i ukládání se
   ptají dál na `Level`, jen boj na `bodyLevelOf`. Uložené zdraví je vždy zdraví vlastní síly (`ownVitalsOf`).
   Silnější dostane čtvrtinu obyčejného tvora své úrovně krát to, čím je tvor pro srovnané tělo: za žábu skoro nic, za silného tvora víc.
7. **Modul `party` stojí pod `progression`, `loot`, `quests` a `travel` a nezná úrovně.** Ví jen, kdo s kým jde, kdo v čem měl prsty a kdo vedle koho srovnal krok. Jinak by se s `progression` potřebovaly navzájem.
8. **Nikdo cizí se nic nedozví a nikdo nic nepíše.** Poloha, volání i karta jdou jen členům. Pokřiky jsou jedna ze šesti hodnot, jména říká server. Proto smí být v družině i host.
   Kdo účet zablokoval, tomu pozvání nikdy nepřijde a ten, kdo zval, dostane tutéž odpověď jako od někoho, kdo neodpověděl. V seznamu proto zůstává: bez něj by se z ticha poznalo, kdo blokuje.
   Zablokovat člena znamená ze svazku odejít. Kdo se rozešel schválně, toho bez nové karty zpátky nepřivede ani paměť jiného zařízení.
9. **Boti ve svazku nejsou.** Všichni, kdo stojí vedle mága a berou rány, by mu lov zlepšili o desítky procent.
10. **Vypínač `balance.party.enabled`.** Bez něj, nebo s `false`, je hra přesně ta dnešní.

## Důsledky

- Protokol 11, formát obsahu 13 i nastavení 8 zůstávají, všechno jen přibývá.
- **Kdo přidá způsob, jak se dostat k odměně za zabití, ptá se `withAHand`.** Kdo přidá místo, kde rozhoduje síla v boji, ptá se `bodyLevelOf`. Kdo přidá místo, kde se ukládá zdraví, bere `ownVitalsOf`.
- Funkce serveru vidí u člena místnosti blokace a umlčení (`Member.social`). Ptají se pokaždé znovu, nikdy si je nepamatují.
- Seznam „Kdo právě hraje“ vidí i host, tedy někdo bez e-mailu. Vědomě přijaté: jsou v něm jen jména, povolání a úrovně, a tatáž jména dnes čte v kanálu Zóna.
- Restart serveru je vidět: svazek se skládá znovu. Tabulka by to vyřešila, ale taky by si pamatovala, kdo s kým hraje.
- Po restartu server neví, kdo se před ním rozešel. Kdo na jednom zařízení odešel a do deseti minut po restartu vstoupí na druhém, které si ještě pamatuje, může být zase ve svazku, když ho ten druhý jmenuje také.
  Přečte si to hned a jedním klepnutím odejde.

## Zamítnuto

- **Vůdce skupiny:** mezi třemi kamarády je to slovo navíc a při každém odchodu by se muselo rozhodovat, kdo je další.
- **Všechno rovným dílem každému poblíž:** vyplatilo by se mít druhou postavu zaparkovanou opodál.
- **Zkušenosti podle podílu na zranění:** léčitel a ten, kdo stojí vpředu, by prodělali, a vedle dvacítky by čtyřka měla necelou pětinu.
- **Automatické srovnání úrovní při vstupu do svazku:** sebrat někomu sílu smí jen on sám.
- **Server vyšší úrovně tvora podle skupiny** (víc zdraví za každého): hodí se pro nové tvory (`mob.fighters`), u obyčejných by každý kolemjdoucí ztěžoval lov ostatním.
- **Svazek v databázi:** viz bod 2 a důsledky.
