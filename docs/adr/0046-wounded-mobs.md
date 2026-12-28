# ADR 0046: Zranění mobi – leknutí místo útěku domů, léčení jen regenerací (M4.13)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Mění:** ADR [0009](0009-mobs-combat-death.md) (leash a reset s okamžitým vyléčením) a ADR
  [0031](0031-skills-effects.md) §15 (`ai.flee` = útěk a návrat domů s vyléčením)
- **Navazuje na:** ADR [0016](0016-running.md) (v boji hráč jen chodí), ADR
  [0033](0033-events-lite.md) (útočníci invaze)
- **Specifikace:** [docs/milestones/M4.13.md](../milestones/M4.13.md) §2

## Kontext

Hráč s runovým mágem úrovně 4 hlásil, že lesní zvěř nejde zabít: než ji dorazí, otočí se, uteče
a vrátí se jí zdraví. Příčiny byly tři a sčítaly se:

1. Tvor s `ai.flee` utíkal 14–18 m rychlostí až 7,8 m/s, hráč v boji jen chodí (5 m/s).
2. Utíkající a vracející se tvor ignoroval všechny zásahy a doma se naráz vyléčil (`healFull`).
3. Stejně se vyléčil každý tvor, který v boji překročil `leash_range` (16–30 m).

Okamžité vyléčení přitom má jediný účel: aby silného tvora nešlo beztrestně vodit po mapě, dokud
nepadne. U zajíce nebo laně ten problém neexistuje.

## Rozhodnutí

1. **Obyčejný tvor se nikdy nevyléčí naráz.** Zdraví se mu vrací jen regenerací (`vitals.regen`):
   po 8 s bez zásahu, 5 % za sekundu (dřív 10 %).
2. **Útěk je leknutí.** Nejvýš jednou za boj, 8 m (schéma dovolí nejvýš 12 m), pak se tvor vrátí
   k tomu, kdo ho zasáhl naposledy. Zásahy při leknutí platí, provokace ho ukončí hned. Tvor
   zahnaný do kouta (zeď, znehybnění, cíl za hranicí pronásledování) se nelekne a bojuje dál.
   Nový boj začíná zásahem tvora s plným zdravím, bez časovače (uspaný tvor nic nezmešká).
3. **Živý boj se neutne na vodítku.** Obyčejný tvor za `leash_range` pokračuje, dokud ho někdo
   zasáhl v posledních `balance.ai.chase.provoked_s` (4 s), nejdál `leash_range ×
max_leash_factor` (1,5). Pak jde domů zraněný a zásah, provokace nebo oslabení do `leash_range`
   od domova ho vrátí do boje.
4. **Jediné pravidlo proti zneužití:** silný tvor (`rank: rare` nebo `ai.leash_reset: true`) se
   vzdá hned za `leash_range`, vyléčí se naplno a cestou domů ignoruje zásahy, provokace
   i oslabení. Označení jsou elity (`ash_foreman`, `ancient_stoneshell`) a útočníci invaze
   (`ashen_whelp`, `cinder_boar`, `ashen_packleader`); silný tvor nemá `ai.flee` (hlídá test).
   _Doplněno po vydání 20261228.0800:_ hluchý je jen ten, kdo se vzdal živého nepřítele. Kdo jde domů, protože nepřítel padl,
   vyléčený ještě není, a tak ho zásah do `leash_range` od domova vrátí do boje; jinak by se nechal cestou beztrestně dorazit.
5. **Druhá půlka téhož pravidla: vyhnutí se slabšímu střelci.** Obyčejný tvor, který je aspoň
   o `chase.evade_level_gap` (3) úrovně výš než nepřítel a `chase.evade_after_s` (4 s) na něj nedosáhl,
   se při konci boje (k nepříteli nevede cesta, nebo vodítko) zachová jako silný. Tvorů blízké úrovně
   se to netýká.
6. **Auto-útok hráče se kvůli leknutí neztratí.** Když nejde naplánovat přiblížení k odstupovému
   bodu, `combat` jednou zkusí přímo pozici cíle.

## Zvažované možnosti

- **Zrušit útěk úplně:** nejjednodušší, ale zvěř by se chovala stejně jako vlci. Krátké leknutí
  povahu tvora zachová a boj nezkazí.
- **Zrychlit hráče nebo zkrátit zámek běhu:** měnilo by to každý boj a pronásledování vlkem
  (ADR 0016) kvůli jedné vlastnosti šesti tvorů.
- **Vyléčit všechny až doma:** hráč by stále viděl, že rozbitý boj začíná od nuly, a u tvora na
  kraji vodítka by se to opakovalo.
- **Tabulka ohrožení a „evade“ jako u bossů pro všechny:** pro obyčejné tvory zbytečná složitost.
- **Vyhnutí bez ohledu na úroveň:** v mapě má místo do 18,5 m, odkud k tvorovi nevede cesta do 60 m,
  21 % tvorů úrovní 1–5 (potok, hradby), ale jen 1–2 % silnějších. Vyléčení srnky za potokem by vrátilo
  přesně to, co hráč hlásil.
- **Strop XP za tvora mnohem vyšší úrovně:** zavřel by jen XP, ne kořist, a měnil by postup všem.

## Důsledky

- Každý boj, který hráč začne a neopustí, skončí (`tools/sim-runner/src/hunt.test.ts`: obě třídy,
  úrovně 1–8, všichni tvorové `rank: normal` do ±2 úrovní). Prohrát jde dál, jen ne kvůli léčení.
- **Přijaté omezení:** obyčejného tvora do dvou úrovní nad hráčem jde bezpečně ustřílet přes vodu nebo
  ho vodit do 1,5násobku vodítka. Dá odměnu jednoho obyčejného zabití. Mnohem silnější tvor ani silní
  tvorové ne (nad skutečným obsahem hlídá `hunt.test.ts`).
- Zraněný tvor si nese i podíly na kořisti (`loot.DamageTally`), ale jen na zdraví, které mu pořád
  chybí: regenerace podíly poměrně zmenšuje. Kdo tvora zranil a odešel, neblokuje kořist tomu, kdo ho
  dorazil.
- Další elita nebo boss s `rank: normal` musí v obsahu dostat `ai.leash_reset: true`.
- Formát obsahu 12: povinné `balance.ai.chase` (čtyři čísla), nepovinné `ai.leash_reset`. Protokol ani DB se nemění.
