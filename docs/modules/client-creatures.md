# Zvuky tvorů (`apps/client`)

> Část klienta, ne modul simulace: server o hlasech neví. Kód: `apps/client/src/audio/creature-voices.ts` (kdo je slyšet, čistá třída),
> `apps/client/src/features/creatures/feature.ts` (kdy). Čísla a soubory: `creatures` v `content/audio.yaml`. Jak klipy vznikají: [docs/assets.md](../assets.md#zvuky-tvorů).

## Účel

Obyčejná rána, kritická rána a smrt znějí dál stejně. Pod nimi má tvor svůj hlas: podle toho, jaké je to zvíře, jak je velké a jestli patří k silným.

| Okamžik  | Kdy                                                         | Hlasitost | Šance                       |
| -------- | ----------------------------------------------------------- | --------- | --------------------------- |
| `notice` | tvor, který nikoho neměl, si vybral cíl (`targetId` z nuly) | 0,75      | vždy, týž tvor znovu za 8 s |
| `hurt`   | dostal ránu (ne minutí, léčení ani dobíhající jed)          | 0,6       | 0,35, týž tvor po 1,4 s     |
| `fall`   | padl                                                        | 0,7       | vždy                        |
| `calm`   | je mír a tvor je do 14 m, jednou za 10 až 28 s jeden z nich | 0,3       | týž tvor znovu za 45 s      |

- **Druh je tvar tvora** (`appearance.model`): vlk, liška, kanec, býk, jelen, laň, žába, had, pavouk, brouk, vosa a drobná zvířata (`CREATURE_KINDS`). Nový tvor se známým
  tvarem má hlas sám, nový tvar bez hlasu odmítne `content:check`. Lidé (`person`) mají dál pokřiky ([client-voice.md](client-voice.md)), i Bdělí a lidé z přílivu.
- **Kdo mlčí schválně,** stojí jménem v `silent`: `mob.dream_hlaska` (sen je popel v podobě lišky, celou dobu spí a nakonec si zase lehne; vyjeknutí by říkalo, že umřel) a
  `mob.word_stone` (Zpátky je kámen, odpovídá zvuky svých dovedností). Každý další sen potřebuje totéž rozhodnutí: tvar zvířete by mu jinak dal hlas sám. O tom, kdo jak zní,
  rozhoduje jediná funkce `creatureVoiceOf` (`@ronnage/content-schema`).
- **Příliv** nepřinesl žádný nový klip. Krabi v kýblech, kabinách i Pan domácí praskají jako brouci, tím hlouběji, čím větší mají dům (kýbl 0,95, kabina 0,77, Pan domácí 0,61),
  slaný had je had, kalová ropucha žába, podpalubní krysa drobné zvíře a dunový býk býk. Pan domácí ve svém souboji (`mob.landlord_at_home`) není vzácný, proto stojí ve `strong`.
- **Velikost:** rychlost přehrání = `scale` na −0,5, k tomu náhodně nejvýš 6 % nahoru nebo dolů, vždy mezi 0,6 a 1,45. Sele je vyšší, velký kanec hlubší. Hlasitost roste jen
  trochu a nikdy nepřeleze obyčejnou ránu (`sfx.hit.volume`, hlídá i schéma).
- **Silní** (vzácní a ti, které jmenuje `strong`) mají vlastní `strong_notice` a `strong_fall`. Ty jsou hluboké už v souboru, proto se jejich výška počítá od velikosti 1,5.
  Vlče a uhlíkový kanec mezi ně nepatří, i když se vzdávají jako silní: chodí ve smečkách a jsou malí.

## Pravidla, aby to nebyl rámus

| Pravidlo                                                                                                 | Kde                             |
| -------------------------------------------------------------------------------------------------------- | ------------------------------- |
| nejvýš tři hlasy naráz, silný smí být čtvrtý a jde vždy první                                            | `max_voices`, `strong_voices`   |
| z těch tří nejvýš dva pro souboje ostatních: vlastní souboj si místo vždy najde                          | `others_voices`                 |
| dva tvorové téhož druhu totéž až po pauze: šest vlků, kteří se otočí naráz, jsou dvě zavrčení po sobě    | `kind_gap_ms`                   |
| co nestihlo přijít na řadu, nezazní (zavrčení 450 ms, rána 80 ms, pád 260 ms)                            | `late_ms`                       |
| jeden tvor má jeden hlas, jen pád smí skočit do jiného                                                   | `CreatureVoices.tried`          |
| nikdy tentýž klip dvakrát po sobě (proto aspoň dva)                                                      | `CreatureVoices.chosen`         |
| souboj někoho jiného, i bota, jen do 16 m a se 45 % hlasitosti; vlastní do 26 m                          | `others_max_m`, `others_volume` |
| nic zpoza okraje: `max_m` nesmí přes 32 m, kam server říká o všech; kdo přišel do obrazu už v boji, mlčí | `CREATURE_MAX_M`                |
| klid mlčí v boji, po smrti, když mluví člověk, a se zapnutým „Šetřit baterii“                            | `features/creatures`            |

- **Skrytá karta** nekreslí snímky, a hlas se spouští jen ze snímku: nic nezazní a po návratu se nic nedohání.
- **Ztlumené efekty nebo celý zvuk:** nehraje se a nic se nestahuje (`GameAudio.loadFiles` vrátí `false`), po zapnutí se stáhne, kdo je zrovna blízko.
- **Soukromý souboj:** tvora cizího souboje klient nezná, takže nemá čí hlas přehrát.
- **Stahování:** první tvor druhu do 32 m, nejdřív 6 s po vstupu (`rules.late_load_s`). Klip, jehož stažení selhalo nebo který nestihl přečíst zvuk vyměněný po gestu (Safari, `AudioEngine.restart`), se zkusí znovu, až bude potřeba. Druh má 37 až 154 kB, všech 153 klipů 1,2 MB, skupina `lazy`, první vstup se nezměnil. V paměti má druh 0,6 až 3,3 MB, všech dvanáct 26 MB (48 kHz).

## Testy

`audio/creature-voices.test.ts` (smečka, silný první, opakování, velikost, cizí souboj, jeden hlas, skrytá karta; nad skutečným obsahem: každý tvor, kdo mlčí, výška podle velikosti), `features/creatures/feature.test.ts` (co je zavrčení a co rána, stahování,
klid), `audio/game-audio.test.ts` („single files“), scéna v `testing/app-trace.test.ts`, `tools/content-build/src/audio.test.ts` (soubory, velikost, hlasitost, kdo
nemá hlas), `tools/asset-pipeline/src/creatures.test.ts` (otisk `APPROVED`: klipy jsou ty, které vlastník schválil).

**Co žádný test neřekne:** jestli to zní jako to zvíře. Klipy vybralo měření (spektrum, délka, obálka) a jméno souboru, vlastník je pak poslechl a 27. 12. 2026 schválil.
Tvory z přílivu s těmito hlasy ve hře zatím nikdo neposlouchal.

**Zahráno skutečným klientem** (27. 12. 2026, `tools/touch-check/lab`, zapsaný každý `start()`): šest olšových vlků naráz = tři zavrčení po 0,4 s, pak nejvýš jedno kníknutí za 2 s;
kdo stojí 15 m vedle, slyší jen zavrčení a nejvýš sedminovou hlasitostí. Krab z mělčin praská, sen mlčí, Pana domácího v soukromém souboji slyší jen jeho hráč. Se ztlumenými efekty se
nestáhl ani jeden klip, bez snímků nic nezaznělo a nic se nedohánělo.

**Naměřeno při kontrole:** soubory obyčejné rány mají před úderem tichý náběh (`hit_1` 0,21 s, `hit_2` 0,36 s, `hit_3` 0,65 s), tvor se tedy ozve dřív než úder, ne pod ním.
Některé podoby téhož okamžiku jsou z téhož kusu nahrávky, jen jinak vysoké (liška v klidu, silný sršeň, silný býk): pravidlo „ne dvakrát po sobě“ je tam sotva slyšet.
