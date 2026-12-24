# ADR 0071: Vzácný lov má konec

- Stav: přijato (M4.18, 23. 12. 2026)
- Souvisí: [ADR 0051](0051-quests.md), [M4.18 §4](../milestones/M4.18.md), moduly [`quests`](../modules/quests.md)
  a [`spawn`](../modules/spawn.md)

## Kontext

Vzácný mob nahrazuje obyčejného s šancí 5–12 % při jeho oživení. Kdo na něj měl úkol a četl „Trpělivost“, stál a čekal. Čekání
ale nikdy nepomohlo, protože bez zabíjení se nic neoživuje, a ani dlouhý lov nic nezaručoval.

## Rozhodnutí

1. **Text říká, co dělat:** lov obyčejnou zvěř na označeném místě, dokud vzácný mob nevyjde.
2. **Jistota po daném počtu kusů** (`rare.after` u spawnu: 16, 20 nebo 8). Je to dnešní průměr, takže nejdelší lov trvá, co dřív
   průměrný. Náhodná šance při oživení zůstává.
3. **Počítadlo patří lovci,** ne místu. Počítá zabití, za která má zásluhu, u kteréhokoli obyčejného tvora na té půdě. Je uložené
   s úkolem, takže přežije odchod i restart. Kdo přijde pozdě k mobovi, kterého přivolal jiný, o svůj počet nepřijde.
4. **Nejvýš jeden** takový mob v zóně. Dokud žije, nic se nepočítá a každý lovec v zóně vidí, kde je (`rare_sighting`).
   Počet zůstává plný, dokud přivolaný mob nepadne: restart ani cizí rána tak lov nezahodí. Kdo má na jeho smrti zásluhu, začíná
   znovu, kdo ho přivolal a zásluhu nemá, zůstane na polovině, ostatní lovci na svém.
5. Přivolaný přijde na místo naposledy zabitého tvora 6 s po ráně. Bez nového losu, takže náhoda ostatních mobů se neposune.
   Na půdě, kde žije jiný silný mob, nahradí jen jeho (Popelavý vládce předáka): dva silní vedle sebe nikdy nestojí.

## Důsledky

- Žádná migrace: počet je v `character_quest.progress` jako `{"a": {"h": 7}}` a starší server ho čte jako „zatím nic“.
- Farmit se to nedá: je k tomu potřeba běžící úkol, který první skolení splní. Kdo si úkol schválně nechá otevřený, získá
  nanejvýš asi dvojnásobek dnešního počtu vzácných mobů, s kamarádem, který mu je bere bez jeho zásluhy, asi trojnásobek.
- `content:check` vyžaduje `after` u každého moba, na kterého je `rare_hunt`, a nedovolí víc než 20.

## Zamítnuto

- **Počítadlo místa** společné všem: poslední rána rozhodne, čí je mob, a cizí farmení by lov uspíšilo i zablokovalo.
- **Vyšší šance:** průměr by klesl, ale nejhorší lov by zůstal bez konce.
- **Vlastní mob pro každého lovce:** dva lovci vedle sebe by viděli dva „jediné“ jeleny.

## Dodatek (24. 12. 2026): doupata

Majitel hry narazil v Kotlině na Pramatku (úroveň 5) uprostřed snovaček úrovně 2. Spawn proto smí mít nepovinné `rare.lair`: vzácný
mob se objeví ve vlastním koutě mimo dosah lovců obyčejných tvorů, náhodou jen tehdy, když tam žádný nežije. Bod 5 platí dál pro
moby bez doupěte, přivolaný mob s doupětem přijde do něj a `rare_sighting` ho ukáže. V úžlabině ho mají Šedotesák a Pramatka
([`spawn`](../modules/spawn.md) „Doupata“). V doupěti nežije na místě obyčejného tvora: louka by zůstala o čtvrtinu prázdnější, dokud by
ho někdo nenašel. Zamítnuto: samostatný spawn silného moba s dlouhým oživením, protože by
z náhodného setkání i z lovu udělal pravidelnou zastávku pro kořist.
