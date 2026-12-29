# Události v klientovi (`apps/client`, M5.1)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: pruh invaze pod kompasem,
> karta odměny, odznak `XP ×N` u lišty zkušeností, vlastní barva jmenovek útočníků, řádky do
> kanálu Systém a Deníku a příkazy `/gm event …`. Specifikace:
> [docs/milestones/M5.1.md](../milestones/M5.1.md) §3, §8 a §9, rozhodnutí:
> [ADR 0033](../adr/0033-events-lite.md), drát: `packages/protocol/src/events.ts`
> (`event_state`, `event_progress`, `event_reward`, `EVENT_SYSTEM_KEYS`, GM příkazy). Simulace:
> [events.md](events.md).

## Účel

Hráč má poznat, že na město útočí nájezd, kolik vln a útočníků zbývá a kolik času je na obranu,
jestli už dost pomohl, aby dostal odměnu, a co nakonec dostal. Víkend nebo ruční zvýšení
zkušeností má být vidět u lišty zkušeností. Klient nic nepočítá: podíl, nárok, odměny, vlny
i násobek posílá server, klient je jen ukazuje. Hráč se do události nepřihlašuje, prostě bojuje
(žádná nová zpráva C→S).

## Soubory

| Oblast            | Soubor (`apps/client/src/`)                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kontrola zpráv    | `net/event-messages.ts` – `toEventState`, `toEventProgress`, `toEventReward` (Zod schémata protokolu + soulad druhu a polí)                        |
| Stav              | `events/event-store.ts` – `EventStore` (stav podle druhu, čas přijetí, vlastní podíl, poslední odměna), `deadlineOf`, `remainingOf`                |
| Model (bez DOM)   | `ui/event-banner-model.ts` – `eventBannerView`, `xpBoostBadgeView`, `formatClock`, `EVENT_UI_KEYS`                                                 |
| Texty odměny      | `events/event-reward.ts` – `eventRewardText` (karta), `chat/journal.ts` – `journalOfEventReward`, `eventSystemParams`, `journalOfEventSystem`      |
| Pruh              | `ui/event-banner.ts` – `createEventBanner` (časovač 1 s, atribut `data-event-banner` na obrazovce světa)                                           |
| Odznak            | `ui/xp-boost-badge.ts` – `createXpBoostBadge` (pilulka v liště zkušeností, tooltip)                                                                |
| Celek             | `ui/event-hud.ts` – `createEventHud` (obchod + pruh + karta odměny + odznak + Deník), jedna instance na návštěvu světa                             |
| Styly             | `ui/styles/events.css` (importuje ho `event-banner.ts`): pruh, karta, skládání s pruhem údržby, odznak, jmenovky útočníků                          |
| Jmenovky          | `render/mobs.ts` – `MobSnapshot.eventMob` → třída `nameplate--event`, značka ⚔, barva `eventMobColor`                                              |
| Chat a GM příkazy | `chat/chat-controller.ts`, `chat/chat-net.ts`, `chat/slash-commands.ts` ([client-chat.md](client-chat.md))                                         |
| Zapojení          | `features/events/feature.ts` (M4.20, [client-host.md](client-host.md)): tři zprávy, nová místnost, odchod; stav pro panel správy je token `EVENTS` |
| Kořist            | `inventory/inventory-controller.ts` – `inventory_delta` s důvodem `event_reward` bez obecného oznámení kořisti (řádky Deníku „Získáno“ zůstávají)  |

Všechna rozhodnutí jsou v čistých modulech a testují se ve Vitestu v prostředí node:
`net/event-messages.test.ts`, `events/event-store.test.ts`, `ui/event-banner-model.test.ts`
(pohled pruhu a odznaku, texty proti `cs.yaml` včetně plurálů, sada klíčů proti
`tools/content-build/src/events-i18n-keys.ts`), `ui/events-css.test.ts` (statická kontrola
skládání pruhů), `chat/journal.test.ts`, `chat/chat-controller.test.ts`, `chat/chat-net.test.ts`,
`chat/slash-commands.test.ts`, `inventory/inventory-controller.test.ts`,
`net/connection.test.ts`. DOM soubory jsou tenké a ověřují se v prohlížeči.

## Stav a čas

- Jeden stav na druh (`invasion`, `xp_boost`); `ended` stav smaže. Invaze je aktivní ve fázích
  `announced`, `running`, `success`, `failure`; odznak jen při `running` s násobkem nad 1.
- Odpočet běží od okamžiku přijetí zprávy (`Date.now()` při příjmu + `remainingMs`), nikdy
  z `endsAt` proti hodinám prohlížeče (rozjeté hodiny nevadí), stejně jako pruh údržby z P1.2.
  Čas se ukazuje jako `m:ss` (sekundy zaokrouhlené nahoru, od hodiny `h:mm:ss`).
- Vlastní podíl (`event_progress`) se ukazuje jen pro právě běžící invazi se stejným `id`;
  nové ohlášení, jiná událost nebo `ended` ho zapomene.
- Nový room (nový vstup, převzetí, restart serveru) obchod vyprázdní (`reset`); server aktivní
  události pošle znovu hned po `self`.

## Pruh invaze

- Nahoře uprostřed hned pod kompasem, mezi informačním panelem a minimapou. Když je vidět pruh
  údržby (P1.2, `data-maintenance-banner`), pruh invaze je pod ním (`--events-top` =
  `--maintenance-banner-h`), takže se nikdy nepřekryjí. Dokud je pruh vidět, obrazovka světa má
  `data-event-banner` a rámeček cíle a hlášky (`.hud__notice`, `.hud__toast`) jdou níž o výšku
  pruhu (`--event-banner-h`) i pruhu údržby. Pravidla v `events.css` mají vyšší specifičnost
  (`:is()` + zdvojená třída) než pravidla údržby, takže na pořadí načtení stylů nezáleží.
  Otevřená kniha dovedností (M7, `K`) začíná pod celým zásobníkem pruhů (6 px mezera), v úzkém
  okně pod rámečkem cíle (`--skills-top` přepsané v `events.css`), takže ji rámeček nepřekryje.
- Pruh má pevnou výšku ve všech fázích (řádek podílu je bez obsahu jen neviditelný), takže
  rámeček cíle pod ním neposkakuje. V úzkém okně (pod 760 px) jde jako pruh údržby pod minimapu.
- Řádky: malý popisek `ui.events.banner_label` a název události (`nameKey`), stav a podíl:
  - `announced`: `banner_announced {time}` (začátek za m:ss), okraj pulzuje;
  - `running`: `banner_wave {wave, waves}` · `banner_mobs_left {count}` · `banner_time_left
{time}`; v poslední minutě výraznější barva;
  - `success`: `banner_success`, podíl zůstává s konečným číslem; `failure`: `banner_failure`;
  - podíl: proužek (zelený s nárokem), `contribution_label {share}` (ICU procenta) a
    `contribution_eligible` / `contribution_not_eligible`.
- Čtečky obrazovky: `role="status"`, `aria-live="polite"`; proužek je `role="progressbar"`.
- Pruh zmizí při `ended` (po `result_s`, zastavení správou hry, údržbě) a při odchodu ze světa.

## Odměna

- `event_reward` ukáže pod pruhem kartu na 8 s (`EVENT_REWARD_TOAST_MS`): `reward_title`,
  název události, `reward_xp {xp, sp}` (plurály, SP vynechá při 0), peníze přes klíč částky
  katalogu předmětů (`currency.gold.amount`), předměty (`reward_item_qty {item, qty}` nebo jen
  název) a případně `reward_items_forfeited` a `reward_xp_forfeited`. Dokud je karta vidět, obrazovka má
  `data-event-reward` a rámeček cíle a hlášky jdou níž i o její výšku (`--event-reward-h`).
- Deník: `journal_reward {name, details}` a případně `reward_items_forfeited` a `reward_xp_forfeited`. Zkušenosti
  a peníze ze stejné odměny zapíší i obvyklé řádky (`xp_gain`, „Získáno: …“ z `inventory_delta`).
- `inventory_delta` s důvodem `event_reward` nevyvolá obecné oznámení kořisti ani zvuk sebrání
  (odměnu ukazuje karta), řádky Deníku zůstávají. M4.15: karta má před penězi a předměty jejich ikonu
  (`EventRewardText.icons`).

## Odznak `XP ×N`

- Pilulka uvnitř lišty zkušeností za popiskem (`ProgressHud.mountBoostBadge`), text
  `ui.events.xp_badge {factor}` (`XP ×2`, `XP ×1,5` – číslo podle češtiny).
- Tooltip (`title`, `aria-label`): `xp_badge_title {factor}`, při známém konci `xp_badge_until
{at}` (datum a čas konce podle hodin prohlížeče = čas přijetí + `remainingMs`) a u ručního
  zvýšení `xp_badge_manual`.
- Skryje se při `ended` nebo násobku 1.

## Jmenovky útočníků

`MobState.eventMob` (statické) → jmenovka má třídu `nameplate--event`, před jménem značku ⚔
(`role="img"`, popisek `ui.events.event_mob`) a jméno v barvě `balance.ui.event_mob_color`
(katalog předmětů `eventMobColor`, CSS proměnná `--event-mob-color`). Vzhled útočníka přebíjí
vzhled vzácného moba (hvězda se neukáže).

## Systém, Deník a GM příkazy

- `system_msg` s klíčem z `EVENT_SYSTEM_KEYS` (`notice.event.*`): parametry z
  `EVENT_SYSTEM_KEY_PARAMS` (`name`) jsou i18n klíče, klient je nejdřív přeloží
  (`eventSystemParams`; hodnota, která nevypadá jako klíč, zůstane beze změny). Úspěch, neúspěch
  a zapnutí či vypnutí zvýšených zkušeností jdou navíc do Deníku (`journalOfEventSystem`).
- `gm_result` příkazů událostí: parametr `event` je klíč názvu, klient ho přeloží; `event_xp`
  smí mít místo `event_xp_set` klíč `event_xp_off` (výjimka v `toGmResult`; od M4.12 ještě
  `ui.gm.result.banned_permanent` u `ban`).
- `/gm event start <id>` (předponu `event.` doplní), `/gm event stop [id]` (R2.3: bez id nejdřív invaze, pak řetěz), `/gm event xp
<násobek|off>` (`1,5` i `1.5`, jedno desetinné místo, `off`/`vyp`); špatné argumenty =
  `ui.gm.usage` s řádkem nápovědy `ui.gm.help_event_*`. Nápověda správy (`/gm help`) je má na konci.

## Texty

Klíče jsou pevné (`tools/content-build/src/events-i18n-keys.ts`, M5.1 přidal
`ui.events.reward_item_qty`), znění v `content/i18n/cs.yaml` (bloky `notice.event:`,
`ui.events:`, `ui.gm.help_event_*`, `ui.gm.result.event_*` před `ui.credits`). Rodově neutrální
čeština (projde `findGenderedWording`), plurály `one`/`few`/`other`, násobky přes
`{factor, number}` (desetinná čárka).

## Ověření v prohlížeči

Snímky z ruční kontroly patří do `/private/tmp/claude-501/s/854900531972/scratchpad/events/`
(mimo repozitář). Postup v [M5.1.md](../milestones/M5.1.md) §15: čerstvé účty potvrzené přes
vlastní mail sink, GM `/gm event start gate_drill` a `/gm event xp 2`, snímky pruhu s vlnou,
pruhu pod pruhem údržby (`maintenance announce --in 10m`), karty odměny a odznaku.

## Velká voda (P5)

Slova pruhu jsou podle řetězu a kroku (`STEP_WORDS`, `stepWordsOf`); krok bez vlastních slov mluví jako „Cizí oheň“. Krok s `lights` nehasí, ale rozsvěcí: tatáž vrstva `event-fires` kreslí lampy, tmavá čeká a rozsvícená je hotová. Při otevřeném kroku `defend`
dostane nejbližší loď, kterou zvedá příliv, náklad. Podrobnosti [client-shoals.md](client-shoals.md).

## Známá omezení

- Odpočet nezná zpoždění sítě (běží od přijetí zprávy), takže může být o zlomek sekundy pozadu
  za serverem; o konci rozhoduje vždy server (`event_state` s novou fází).
- Během krátkého výpadku spojení pruh ukazuje poslední známý stav; po obnovení ho server pošle
  znovu hned po `self`.
- Tooltip odznaku ukazuje čas konce podle hodin prohlížeče (bez časového pásma serveru).
- Na úzkém okně se karta odměny a pruh mohou dostat pod minimapu (jako pruh údržby).

## Řetěz událostí (R2.3)

Pravidla a zprávy: [events.md](events.md#řetěz-r23), rozdělení práce: [R2.md](../milestones/R2.md) část R2.3. Server říká jen id kroku a čísla; místa, jména a věci zná klient
z obsahu (`__EVENT_GUIDE__`). **Bez řetězu v obsahu nic z toho nevznikne** (druhý pruh, vrstva ohňů, posluchači) a počítač se nezmění ani o bod.

| Oblast            | Soubor (`apps/client/src/`)                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zprávy            | `net/event-messages.ts`: `toEventState` (stav řetězu bez `step` se zahodí), `toEventAftermath`; hašení čte `quest_use_state`                                           |
| Stav              | `events/event-store.ts`: `chain`, `chainProgress`, `aftermaths`; změna `aftermath`. Podíl se drží podle id, takže nájezd a řetěz se neruší                             |
| Krok teď          | `events/step-now.ts`: `stepNow` (čistá funkce): běží, je otevřený, týká se mě, které ohně hoří. Čtou ho ohně, klávesa i mapy                                           |
| Průvodce          | `events/event-guide.ts`: `bakedEventGuide`, `stepGuideOf`, `aftermathGuideOf`                                                                                          |
| Pruh a karta      | `ui/event-chain-banner.ts` (`chainBannerView`, čistá), `ui/event-banner.ts` (společný díl), `ui/event-hud.ts`, `events/event-reward.ts`                                |
| Funkce            | `features/event-chains/feature.ts`: ohně, klávesa, klik, chůze k ohni, značky, vzduch, zvuky; `public.ts` dává jméno práce pruhu sesílání (`EVENT_WORK`)               |
| Ohně ve světě     | `render/event-fires/`: `layer.ts` (vrstva 3D světa), `plume.ts` (kouř), `plate.ts` (jmenovka); tvar `foreign_fire` v `render/quest-models.ts`                          |
| Vzduch dozvuku    | `render/atmosphere/air.ts` ([client-atmosphere.md](client-atmosphere.md#vzduch-dozvuku-r23))                                                                           |
| Mapy a kompas     | `ui/nav/event-places.ts`, `event-draw.ts` ([client-nav.md](client-nav.md#krok-události-r23))                                                                           |
| Texty             | `content/i18n/cs.event-chain.yaml`, klíče `EVENT_CHAIN_KEYS` a `tools/content-build/src/event-chain-i18n-keys.ts`                                                      |
| Pokus bez serveru | `events/chain-fixture.ts` (malý průvodce pro testy a záznam `client-chain`), režim fotografie `fires=`, `cold=`, `air=` ([client-photo-mode.md](client-photo-mode.md)) |

### Pruh a karta

- Popisek je jméno řetězu, nadpis jméno kroku, pak co dělat („Uhas ohně 1 / 3“, „Najdi a zažeň: Popelmistr“, „Ubraň sklad, vlna 2 / 3“), čas a vlastní podíl. Kdo stojí u skladu, je
  důležitější než kolik jich jde; od `need` tvorů pruh zčervená a odpočítává („Sklad padne za 0:12!“). Podíl je vidět i po prohře, protože i ta platí.
- **Nájezd a krok naráz se vejdou na místo jednoho pruhu** (`data-event-banner="2"`): dva proužky po dvou řádcích, podíl je čára po spodní hraně (čtečky slova slyší dál). Vyhrazená
  výška se nemění, takže rámeček cíle neposkočí podruhé.
- Pod `minLevel` není pruh, značka, klávesa ani znamení kroku (zvon, varování). Ohně a kouř vidí a zasyčení uhašeného slyší každý. S postupem na úroveň se pruh ukáže hned (`levelChanged`).
- Víc odměn naráz (nájezd i krok, nebo co čekalo na návrat): karty jdou jedna po druhé, žádná nepřepíše předchozí.
- Karta: „Odměna za zásah“, po prohraném kroku (`partial`) „Odměna za pomoc“, stejně i řádek Deníku.

- **Vlastní souboj (R2.4) má místo pruhu pro sebe:** dokud běží, pruhy událostí se schovají (`EVENT_BANNER_PLACE`, `data-encounter`) a po něm se vrátí tak, jak zrovna jsou
  ([client-encounters.md](client-encounters.md#pruh)).

### Hašení ohně

- Ohně hoří od ohlášení, hasit jdou, až krok běží. Uhašený je černá hromádka, dokud krok neskončí. Kolize ani entita to není.
- `F`, klik na oheň i jmenovku, ťuknutí a kulaté tlačítko „Použít“: v dosahu odejde `quest_use`, dál postava nejdřív dojde (`QuestUseIntent`, stejné pravidlo jako u předmětu úkolu).
  Pořadí klávesy: vlastní kořist → předmět úkolu → oheň v dosahu → člověk → totem → oheň do 12 m, na který postava jen vidí. Dokud je oheň na dosah, člověk vedle klávesu neukazuje
  (`PEOPLE.addThingAtHand`, víc funkcí naráz). **Uprostřed boje `F` od boje neodvádí:** odpoví jen oheň, u kterého postava stojí, a server řekne „nejdřív boj“.
- Průběh ukazuje pruh sesílání („Hašení ohně“, `EVENT_WORK`), jmenovka po tu dobu zmizí. Přeruší ho totéž co práci na předmětu úkolu: pohyb, vlastní akce, zásah, smrt, posazení.
- Další `F` během hašení nedělá nic (ani „nic k sebrání“, ani rozhovor s člověkem vedle, který by práci přerušil).
- Když je někdo rychlejší nebo je krok mezitím prohraný, cesta k ohni nic nespustí. Uhašení vidí a slyší všichni kolem (`smoke_out`, zvuk `smoke`).
  Kdo oheň uhasil sám, na toho může nejbližší nosič ohně zakřičet (`EVENT_WORK.doused`, [client-voice.md](client-voice.md#slova-vedle-boje)).
- **Kouř** je jedno volání kreslení pro všechny ohně, pohybuje ho shader. Je vidět do 460 m i na `low`: co je za hranicí dohledu, kreslí se na ní ve stejné velikosti na obrazovce.
  Barvu bere z barvy mlhy, proto sedí ve dne, v noci i v každé kvalitě. Zblízka je to jen závoj a před kamerou žádný, aby byl vidět boj.
- Omezený pohyb (`prefers-reduced-motion`): kouř stojí a zmizí s ohněm.

### Výpadek spojení

Další `self` v téže místnosti: server znovu řekne všechno, co běží, ale ne všechno, co mezitím skončilo (o konci nájezdu a násobku zkušeností mlčí, o konci
kroku a dozvuku řekne). `features/events` proto nejdřív zapomene všechno (`EventStore.sameRoomAgain`) a zprávy hned za `self` to, co trvá, vrátí bez zvonu, páry
a prolínání. Co skončilo, zmizí beze slova: konec něčeho, co klient už nezná, nehraje, nekreslí ani nepíše nic. Do R2.3 zůstal pruh nájezdu i odznak `XP ×N`,
které skončily během výpadku, na obrazovce až do dalšího vstupu. Hlídají `event-store.test.ts` a záznam `client-chain`.

### Prst a jmenovka

Když za jmenovkou ohně stojí živý tvor, ťuknutí i klik patří jemu, stejně jako u předmětu úkolu: nejdřív stráže. Tlačítko „Použít“ a `F` platí vždy ohni.

### Zvuky

Žádný nový soubor: ohlášení kroku `bell`, uhašený oheň `smoke`, sklad v ohrožení `mark_warn` (jednou), vyhraný krok s vlastním podílem `quest_progress`. Slyší je, kdo je do 220 m od místa
kroku. Co server pošle hned po `self`, není novinka: nic nezazní, kouř stojí a vzduch dozvuku je takový hned.
