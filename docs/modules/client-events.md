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

| Oblast            | Soubor (`apps/client/src/`)                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kontrola zpráv    | `net/event-messages.ts` – `toEventState`, `toEventProgress`, `toEventReward` (Zod schémata protokolu + soulad druhu a polí), zapojené v `net/connection.ts` |
| Stav              | `events/event-store.ts` – `EventStore` (stav podle druhu, čas přijetí, vlastní podíl, poslední odměna), `deadlineOf`, `remainingOf`                         |
| Model (bez DOM)   | `ui/event-banner-model.ts` – `eventBannerView`, `xpBoostBadgeView`, `formatClock`, `EVENT_UI_KEYS`                                                          |
| Texty odměny      | `events/event-reward.ts` – `eventRewardText` (karta), `chat/journal.ts` – `journalOfEventReward`, `eventSystemParams`, `journalOfEventSystem`               |
| Pruh              | `ui/event-banner.ts` – `createEventBanner` (časovač 1 s, atribut `data-event-banner` na obrazovce světa)                                                    |
| Odznak            | `ui/xp-boost-badge.ts` – `createXpBoostBadge` (pilulka v liště zkušeností, tooltip)                                                                         |
| Celek             | `ui/event-hud.ts` – `createEventHud` (obchod + pruh + karta odměny + odznak + Deník), jedna instance na návštěvu světa                                      |
| Styly             | `ui/styles/events.css` (importuje ho `event-banner.ts`): pruh, karta, skládání s pruhem údržby, odznak, jmenovky útočníků                                   |
| Jmenovky          | `render/mobs.ts` – `MobSnapshot.eventMob` → třída `nameplate--event`, značka ⚔, barva `eventMobColor`                                                       |
| Chat a GM příkazy | `chat/chat-controller.ts`, `chat/chat-net.ts`, `chat/slash-commands.ts` ([client-chat.md](client-chat.md))                                                  |
| Zapojení          | `app.ts` (`enterWorld`: `createEventHud`, `mountEvents`, `mountBoostBadge`, tři zprávy, `reset` v `onRoom`, `destroy` v `teardownWorld`)                    |
| Kořist            | `inventory/inventory-controller.ts` – `inventory_delta` s důvodem `event_reward` bez obecného oznámení kořisti (řádky Deníku „Získáno“ zůstávají)           |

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
- `/gm event start <id>` (předponu `event.` doplní), `/gm event stop`, `/gm event xp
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

## Známá omezení

- Odpočet nezná zpoždění sítě (běží od přijetí zprávy), takže může být o zlomek sekundy pozadu
  za serverem; o konci rozhoduje vždy server (`event_state` s novou fází).
- Během krátkého výpadku spojení pruh ukazuje poslední známý stav; po obnovení ho server pošle
  znovu hned po `self`.
- Tooltip odznaku ukazuje čas konce podle hodin prohlížeče (bez časového pásma serveru).
- Na úzkém okně se karta odměny a pruh mohou dostat pod minimapu (jako pruh údržby).
