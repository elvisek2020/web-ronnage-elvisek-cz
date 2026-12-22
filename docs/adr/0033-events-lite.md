# ADR 0033: Události lite – invaze na město a zvýšené zkušenosti (M5.1)

- **Stav:** přijato
- **Datum:** 2026-12-22
- **Navazuje na:** ADR [0006](0006-zone-presence.md), [0009](0009-mobs-combat-death.md),
  [0010](0010-progression-stats.md), [0024](0024-roles-moderation.md),
  [0026](0026-maintenance-telemetry.md), [0027](0027-inventory-ledger.md),
  [0028](0028-loot-rights.md), [0031](0031-skills-effects.md)
- **Specifikace:** [docs/milestones/M5.1.md](../milestones/M5.1.md)

## Kontext

Nápad uživatele: co nejdřív a bez úkolů dát hráčům společný boj. Roadmapa (M5.1) chce invazi vln
mobů na město a víkend dvojnásobných zkušeností, start podle rozvrhu nebo příkazem správy hry,
oznámení a postup pro celou zónu, odměnu pro každého, kdo přispěl, a scénář se seedem v `sim:run`.
Pravidla projektu přitom platí beze změny: herní logika jen v čisté simulaci bez kalendáře
(`Clock` a `Rng` jsou injektované), předměty a peníze jen přes InventoryService a ledger, protokol
v9 ještě nevyšel (smí se rozšířit, ne zvýšit), formát obsahu 10 se nezvyšuje.

## Rozhodnutí

1. **Jeden sim modul `events`** (ne `world_events` z roadmapy) a jeden soubor
   `content/events.yaml` jako **nepovinná část bundlu `events`** (jako `audio` a `moderation`,
   bez zvýšení formátu). Bez souboru žádná invaze neexistuje a násobek zkušeností je 1. Modul
   nedeklaruje `events` v `contentSchemas` (chybějící část by jinak shodila simulaci), čte
   `content.events` sám; schéma hlídá content-build.
2. **Kalendář má jen server.** Simulace nezná den ani hodinu. Server vyhodnocuje
   `timezone` (Europe/Prague), okna zvýšených zkušeností a rozvrh invazí přes `Intl` (správně i
   přes změnu času) a posílá systémové příkazy `events.start {eventId}` a
   `events.set_xp_boost {factor, source}`. Zmeškaný start (server neběžel) se nedohání.
3. **Násobek zkušeností** platí jen pro XP za zabití (`killReward(…, xpFactor)`, vzorec
   `clampXpFactor` v `@ronnage/shared`), ne pro SP ani pro odměnu z události. Účinný násobek =
   ruční nastavení (GM nebo CLI, i `1` pro vypnutí víkendu) → jinak okno z rozvrhu → jinak 1.
   Ruční násobek se ukládá do `event_run` (druh `xp_boost`), přežije restart a sám skončí po
   `manual_max_hours` (zapomenutý boost). Strop `xp_boost.max_factor` (3) je v obsahu.
4. **Průběh invaze je celý v simulaci a deterministický:** fáze `announced` (odpočet
   `announce_s`) → `running` (vlny) → `success` (všechny vlny poražené) nebo `failure` (vypršel
   `duration_s`, zbylí útočníci zmizí) → po `result_s` `ended`. Další vlna přijde po
   `wave_gap_s` od poražení předchozí, nejpozději `wave_interval_s` po jejím objevení; živých
   útočníků je nejvýš `max_alive`. Pozice v kruhu u brány i hody odměn jdou z vlastních generátorů
   běhu, takže invaze nerozhodí náhodu zbytku světa. Na serveru je seje klíčované semínko roomu
   (`SimContext.keyedSeeds`, HMAC-SHA256 s tajným klíčem jako kořist M5, proudy `event_spawn`
   a `event_reward` s `runId` a solí): z míst objevení vln, která klient vidí, se tak nedá zpětně
   najít logované 31bitové semínko simulace a předpovědět hody odměn. Testy a sim-runner bez klíče
   používají `eventSeed(seed, runId, salt)` (otisky beze změny).
5. **Útočníci jsou zvláštní šablony mobů bez tabulky kořisti** (`mob.ashen_whelp`,
   `mob.cinder_boar`, `mob.ashen_packleader`; content-build to vynucuje). Dávají běžné XP za
   zabití (i zvýšené), ale žádnou kořist, aby se invaze nedala farmit. Objevují se přes nové
   veřejné API `spawn.spawnMobAt` (mimo spawn sloty, nikdy se neobnovují) a mají od `ai` cíl
   pochodu (`setMarchGoal`): jdou od brány k tržišti, cestou útočí na každého hráče a po boji
   pokračují tam, kde přestali (domov se posouvá s pochodem, takže je vodítko netáhne k bráně).
   Ve stavu je `MobState.eventMob`, klient je kreslí vlastní barvou a značkou.
6. **Příspěvek = účinné poškození útočníkům + léčení ran od útočníků** (`heal_weight` za HP).
   Léčení se počítá jen do výše HP, které léčený v tomto běhu ztratil s útočníky a ještě mu je
   nikdo nevyléčil (každé takové HP jednou, smrt je vynuluje). Léčení ve městě bez boje ani léčení
   ran od běžných mobů kdekoli v zóně tak nic nepřináší; dřívější pravidlo „léčení bojujícího
   hráče“ šlo po jediném zásahu od útočníka obejít léčením sebe sama jinde (revize M5.1). Příspěvek se vede podle `characterId`, odhlášení
   ho nesmaže. Hráč vidí svůj podíl (`event_progress`, nejvýš jednou za 2 s).
7. **Odměna je pro všechny oprávněné stejná:** oprávněný je, kdo má aspoň
   `max(1, všechny body × min_share)` bodů (`min_share` 2 %). Pevné XP, SP a peníze plus
   jeden hod na předmět. Odměnu podle podílu jsme zamítli: trestá léčitele a vede k honbě za
   posledním úderem; prahem se odfiltrují jen ti, kdo nic nedělali.
8. **Doručení odměny přesně jednou:** XP přes `progression.grantXp`, peníze a předmět jako
   mutace inventáře s ledger důvodem `event_reward` (migrace `0010_m5_1_events` rozšiřuje
   kontrolu `item_ledger.reason`). Server z mutace odvodí klíč `event:<instance roomu>:<běh>:<postava>`
   a zapíše ho do `loot_claim` ve stejné transakci, takže druhý pokus skončí `already_claimed`
   a nic se nezdvojí ani při obnovení spojení. Plný batoh: peníze a XP přijdou, předmět propadne
   (hráč to vidí). Chyba databáze nebo konflikt revize: tři pokusy, pak jen XP; nový pokus přijde
   až v dalším kroku, bez čekající mutace postavy a po změně obrazu inventáře (serverové
   znovunačtení po konfliktu), nejpozději po 2 s, jinak by stále stará revize znovunačtení
   blokovala. Ztracenou odpověď zapsané odměny vyřeší klíč v `loot_claim` (`already_claimed` =
   doručeno). Odměnu dostane, kdo je v zóně v době
   úspěchu; oprávněný hráč, který zrovna chybí, ji má v paměti roomu `hold_s` (10 min) a dostane
   ji při dalším vstupu. Doběhne-li zápis peněz až po odchodu postavy (odchod, údržba), XP počká
   v simulaci na její další vstup (opět do `hold_s`) a `event_reward` vždy ukazuje jen skutečně
   udělené XP (jinak `xpForfeited`). Restart serveru tyto čekající odměny ztratí (vědomá mezera,
   zdokumentovaná).
9. **Start a konec:** GM příkazy `/gm event start <id>`, `/gm event stop`,
   `/gm event xp <násobek|off>` (role se čte znovu z DB, každý příkaz jde do `gm_audit` jako
   v M4.7), operátorské CLI `events status|start|stop|xp|history` a rozvrh z obsahu. CLI se se
   serverem nebaví přímo: zapíše řádek do `event_request`, server frontu čte každých
   `EVENTS_POLL_INTERVAL_S` (5 s, vzor P1.2) a zapíše výsledek; požadavek starší než 120 s
   server neprovede (`expired`), aby zastavený server po startu nespustil zapomenutou invazi.
   Zastavení (GM, CLI) i údržba nebo SIGTERM ukončí běh bez odměn (`stopped`, resp. `aborted`);
   transakce odměn, které už běží, počká drain inventáře z M5. Běh restart nepřežije: server při
   startu otevřené běhy uzavře jako `aborted`. Zavřená zóna (drain údržby, zavřené okno P1.2,
   vypínání) žádnou invazi nespustí – rozvrh, GM i CLI dostanou `server_closed`, aby nevznikaly
   běhy bez hráčů, které by zkreslily historii a metriky.
10. **Protokol v9 (rozšíření, bez zvýšení verze):** S→C `event_state` celé zóně (změna a po
    `self`), `event_progress` a `event_reward` vlastníkovi, oznámení jako `system_msg`
    s klíči `notice.event.*` (parametr `name` je vždy i18n klíč, klient ho přeloží), tři GM
    příkazy a `MobState.eventMob`. Žádná nová zpráva C→S: hráč se do události nepřihlašuje,
    prostě bojuje.

## Důsledky

- Nový obsah události = jen YAML (vlny, odměny, rozvrh); kód se nemění.
- Historie běhů a ručních boostů je v `event_run`, CLI ji ukáže; plánovaný víkend se neukládá
  (odvozuje se z obsahu).
- Velké události (světový boss, sezónní akce, kořist podle podílu) zůstávají M8.1; tento modul je
  jejich základ (fáze, příspěvek, odměny přes ledger).
- Mezery: čekající odměna nepřežije restart; při desítkách hráčů může pevný práh `min_share`
  vyřadit i poctivé hráče (práh je v obsahu, při potížích se sníží); invaze nepoškozuje město.
