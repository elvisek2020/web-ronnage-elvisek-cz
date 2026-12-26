# Chat v klientovi (`apps/client`, M4.7)

> Nejde o herní modul simulace (`packages/sim`), ale o část klienta: panel chatu, Deník, bubliny
> nad hlavami, kontextová nabídka jména, nahlášení, nastavení chatu a seznam blokovaných.
> Specifikace: [docs/milestones/M4.7.md](../milestones/M4.7.md) §10, rozhodnutí:
> [ADR 0023](../adr/0023-chat.md) (chat) a [ADR 0024](../adr/0024-roles-moderation.md) (role,
> sankce), drát: `packages/protocol/src/chat.ts`, serverová služba: [chat.md](chat.md).
> Navazuje na skořápku klienta ([client-shell.md](client-shell.md): překryvy, pořadí `Esc`)
> a orientační HUD ([client-nav.md](client-nav.md)).

## Účel

Klient jen zobrazuje a posílá záměry. O příjemcích, filtru, limitech, blokování i rolích
rozhoduje server; klient nic z toho nevynucuje, jen to hezky ukáže. Skrývání vulgarismů
v klientovi je kosmetické (navíc nad serverovým filtrem, vypnutelné); build do klienta zapéká
jen `leet`, `profanity` a `allow` (`ChatMaskFilter`), seznam odmítaných slov (`blocked`)
a pravidla odkazů zůstávají na serveru. Veškerý text (řádky, jména,
bubliny, parametry systémových zpráv) jde do DOM výhradně přes `textContent`, nikdy `innerHTML`.

## Soubory

| Oblast                | Soubor (`apps/client/src/`)                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Model logu            | `chat/chat-model.ts` – `ChatModel` (záložky, limity, nepřečtené, dedupe), `ScrollLock`, `InputHistory`, `isNearBottom`                   |
| Příkazy               | `chat/slash-commands.ts` – `parseChatInput(raw, ctx) → ChatIntent`, `parseGmCommand`                                                     |
| Deník                 | `chat/journal.ts` – záznamy z `xp_gain`, `level_up`, `died`, `RespawnTracker`                                                            |
| Nastavení             | `chat/chat-settings.ts` – `ChatSettingsSchema`, úložiště pod klíčem `ronnage.chat.v1`                                                    |
| Kontrola zpráv        | `chat/chat-net.ts` – `toChatMessage`, `toChatRejected`, `toChatStatus`, `toSystemMessage`, `toGmResult`, `toBlockList`, `toSocialResult` |
| Filtr                 | `chat/chat-filter.ts` – `bakedChatFilter()` z `__CHAT_FILTER__`, `bakedContextMuteMinutes()`, `displayChatText`                          |
| Řadič                 | `chat/chat-controller.ts` – `ChatController`, logika kláves `chatKeyAction` / `bindChatKeys`                                             |
| Sestavení UI          | `ui/chat/index.ts` – `createChatUi` (řadič, panel, nabídka, dialogy, posluchač kláves)                                                   |
| Panel                 | `ui/chat/chat-panel.ts`, styly `ui/chat/chat.css`                                                                                        |
| Skrytí (M4.8.1)       | `ui/chat/chat-collapse.ts` – `ChatCollapseModel`, `chatSettingsCollapseStorage`, `collapsedBadgeText`; ikony `ui/chat/chat-icons.ts`     |
| Nabídka jména         | `ui/chat/context-menu.ts` (`chatMenuEntries`, `openChatContextMenu`)                                                                     |
| Nahlášení             | `ui/chat/report-dialog.ts` (`reportFormState`, `openReportDialog`)                                                                       |
| Nastavení + blokovaní | `ui/chat/chat-settings-panel.ts` (`openChatSettings`)                                                                                    |
| Bubliny               | `render/chat-bubbles.ts` (`ChatBubbles`, `bubbleDurationS`, `bubbleState`) + háček ve `render/world-view.ts`                             |
| Konec spojení         | `net/connection.ts` (`banned`, `kicked`), `net/errors.ts` (fatální kódy 4008, 4009)                                                      |

Logika je v čistých modulech bez DOM (`chat/*`, časování bublin) a testuje se ve Vitestu
v prostředí node; DOM (`ui/chat/*`) a CSS2D (`ChatBubbles`) jsou jen tenké lepidlo.

## Tok zpráv

- `App.enterWorld` vytvoří `createChatUi(...)` a vloží panel do slotu `WorldHud.mountChat`
  (dole v levém sloupci HUD `.hud__left` nad ukazatelem běhu a nápovědou, pod kartou průvodce
  M4.6). Na jednu návštěvu světa jeden chat, při odchodu
  `destroy()` (odpojí klávesy, předplatné, řadič).
- `ZoneConnection` `onRoom(room)` → `chat.setRoom(room)`. Řadič si sám přihlásí `room.onMessage`
  pro `chat_message`, `chat_rejected`, `chat_status`, `system_msg`, `gm_result`, `block_list`,
  `social_result` a pro Deník `xp_gain`, `level_up`, `died` (SDK Colyseus dovoluje víc posluchačů
  stejného typu, takže `ZoneConnection` se kvůli chatu neměnila). Zprávy starší místnosti se
  zahazují; nová místnost zapomene id zpráv (po restartu serveru čítač začíná znovu od 1).
- Záměry jdou přes `ZoneConnection.send` (validace schématem protokolu): `chat`, `block`,
  `unblock`, `report_player`, `gm_command`. Když odeslat nejde (bez místnosti), objeví se místní
  hláška `error.server_unavailable` a text v poli zůstane.
- Vlastní příznak `dead` ze stavu (`App.selfChanged`) → `chat.ownDeadChanged(dead)`: přechod
  z mrtvé na živou postavu zapíše do Deníku návrat do města.

## Záložky a řádky

- Záložky Vše, Okolí, Zóna, Šepot, Systém, Deník (`CHAT_TABS`). Vše ukazuje chat a systémové
  zprávy (ne Deník). Místní hlášky (odmítnutí, výsledky, nápověda, použití příkazů) jdou do Vše,
  Systému a navíc do právě otevřené kanálové záložky, aby je hráč viděl tam, kde píše.
- Každá záložka drží nejvýš 300 řádků, Deník 200 (jen po dobu návštěvy). Zprávy chatu se
  deduplikují podle `id` (posledních 1 000 id v místnosti).
- Nepřečtené: počítají se řádky neaktivních záložek kromě vlastních ozvěn a místních hlášek;
  odznak ukazuje nejvýš „99+“, šepot s nepřečtenými se zvýrazní. Klik na záložku ji označí jako
  přečtenou.
- Formát řádku: štítek správy (`ui.chat.staff_gm` / `staff_admin`), ve Vše předpona kanálu
  (`ui.chat.prefix_*`), jméno jako `<button class="chat__name">` (vlastní jméno jen text), `: `,
  text. Šepot má místo jména předponu se jménem: příchozí `prefix_whisper_from {name}`, vlastní
  ozvěna `prefix_whisper_to {name}` (klik = adresát). Čas `HH:MM` je v `title`, u zamaskovaného
  textu i `ui.chat.masked_hint`.
- Zámek posouvání: nový řádek posune seznam jen tehdy, když je dole (≤ 8 px). Jinak se ukáže
  „Nové zprávy ↓“ (`ui.chat.new_messages`).

## Psaní a klávesy

- **Enter** nebo **NumpadEnter** (bez Ctrl, Alt a Cmd, ne opakovaně, ne při IME; `Shift` smí být dole, v boji drží druhou stránku lišty) otevře pole, **`/`**
  ho otevře s `/` (povoleno i se Shiftem nebo AltGr). Platí jen ve světě bez otevřeného překryvu
  a herní nabídky (`App.inWorld`) a jen když fokus není ve widgetu (textové pole, tlačítko,
  odkaz, záložka): Enter na tlačítku zůstává tlačítku. `/` přiřazené v registru kláves herní akci
  zůstává té akci. Posluchač je `window` `keydown` v bublající fázi (`bindChatKeys`).
- V poli: Enter odešle (prázdné pole jen zavře, po odeslání se pole zavře), **Esc** zavře
  a nechá rozepsaný text, ↑/↓ listují posledními 20 odeslanými řádky. Pole je otevřené, dokud má
  fokus; klik do světa ho zavře.
- Herní klávesy během psaní nefungují: světový vstup ignoruje události z textových polí
  a posluchač `Esc` z M4.4 v textovém poli ve světě nic nedělá, takže `Esc` dostane pole samo.
  Sloučení s M4.6 přidalo do `input/*` uvolnění držených kláves: stisk klávesy v textovém poli
  i získání fokusu textovým polem (`window` `focusin` v `input/pointer.ts` →
  `WorldKeyRouter.textFocus()` v `input/world-keys.ts`) zapomene všechny držené klávesy, takže
  WASD držené ve chvíli, kdy Enter otevře pole, řízení hned ukončí (`steer {angle: null}`)
  a postava nejde dál až do puštění klávesy. Tuto cestu neodstraňovat.
- `Enter` a `NumpadEnter` jsou v `RESERVED_CODES` (`input/keymap.ts`), takže je v registru kláves
  nejde přiřadit herní akci; panel ovládání je ukazuje jako pevné ovládání `chat`
  (`ui.keybind.fixed_action.chat`). Kontextová nabídka, nahlášení a nastavení chatu jsou překryvy
  (`hud.overlays`), takže je `Esc` podle pořadí M4.4 zavře jako první.
- Text se v poli ořízne na 200 kódových bodů; zbytek kontroluje schéma protokolu.
- Kanálová pilulka vlevo ukazuje výchozí kanál (Okolí, Zóna, `Šepot: Jméno`), klik přepíná
  Okolí ↔ Zóna (šepot → Okolí).
- Umlčení (`chat_status.mutedUntil`): pole je vypnuté s `ui.chat.input_muted {until}` nebo
  `input_muted_permanent`; po uplynutí času se samo zapne.

## Příkazy (`parseChatInput`)

| Vstup                                                                           | Výsledek                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| text bez `/`                                                                    | `chat` do výchozího kanálu (šepot → `whisper {to}`)                                                                                                                                                                                                                                                  |
| `/s text`, `/o text` / `/z text`                                                | `chat say` / `chat zone`; bez textu přepne výchozí kanál                                                                                                                                                                                                                                             |
| `/w Jméno text`                                                                 | `chat whisper`; `/w Jméno` nastaví výchozí `Šepot: Jméno`; `/w` → `whisper_usage`                                                                                                                                                                                                                    |
| `/r text`                                                                       | šepot poslednímu, kdo šeptal; nikdo → `reply_none`; `/r` bez textu = výchozí šepot                                                                                                                                                                                                                   |
| `/block Jméno`, `/unblock Jméno`                                                | `block` / `unblock`; bez jména `name_usage {command}`                                                                                                                                                                                                                                                |
| `/report Jméno`                                                                 | dialog nahlášení                                                                                                                                                                                                                                                                                     |
| `/help`, `/?`, `/pomoc`                                                         | nápověda (`ui.chat.help_*`, správa navíc `ui.gm.help_*`)                                                                                                                                                                                                                                             |
| `/gm kick\|mute\|unmute\|announce\|tp\|teleport\|summon …`, `/gm help`          | `gm_command`; špatné argumenty `ui.gm.usage {usage}`, neznámý `ui.gm.unknown`                                                                                                                                                                                                                        |
| `/gm event start id`, `/gm event stop [id]`, `/gm event xp násobek\|off` (M5.1) | `gm_command` `event_start` (předponu `event.` doplní) / `event_stop` / `event_xp` (`1,5` i `1.5`, jedno desetinné místo, `off`/`vyp` = `null`); špatné argumenty `ui.gm.usage` s `ui.gm.help_event_*`                                                                                                |
| `/gm super rychlost\|zdravi\|rana\|vse [on\|off]`, `/gm super off` (M4.15)      | `gm_command super_mode` pro vlastní postavu; bez `on`/`off` přepne podle posledního `super_state` (`vse`: vypne, jen když je zapnuté všechno), slova i s diakritikou, `zap`/`vyp` také; špatné argumenty `ui.gm.usage` s `ui.gm.help_super`; výsledek příkazů z panelu Správa hry se do chatu nepíše |
| jiné `/x`                                                                       | `ui.chat.unknown_command {command}`                                                                                                                                                                                                                                                                  |

Jména se kontrolují jako na drátě (jen písmena, ≤ 32). `ui.gm.usage` dostane jako `usage` řádek
nápovědy daného příkazu. Po chybě použití text v poli zůstane, aby šel opravit.

## Kontextová nabídka, nahlášení, nastavení

- Klik na cizí jméno: Šeptat (předvyplní `/w Jméno `), Blokovat / Odblokovat (podle
  `block_list`), Nahlásit; správa (`chat_status.role` `gm`/`admin`) navíc umlčení na
  `gm.context_mute_minutes` z `content/moderation.yaml` (15 minut, Vite define
  `__GM_CONTEXT_MUTE_MINUTES__`, text `ui.gm.context_mute {minutes}` s plurálem; bez hodnoty
  položka chybí),
  odpojení, přesun k postavě a přivolání (server roli stejně ověří v databázi). Po zavření
  nabídky otevřené myší fokus na jménu nezůstane (Enter pak znovu otevře chat).
- Nahlášení: kategorie (povinná), nepovinná poznámka s počítadlem (≤ 200 kódových bodů),
  poznámka o soukromí `ui.moderation.report_note_hint`; výsledek přijde jako `social_result`
  (místní hláška + toast v HUD). M4.19: u bota serveru je to důvod `bot`, vysvětlení místo nahlášení
  i blokace.
- Nastavení chatu (ozubené kolo): velikost písma malé/střední/velké (12/14/16 px přes
  `.chat[data-font]`, bez inline stylů), bubliny, skrývání vulgarismů, seznam blokovaných
  s Odblokovat a počtem `{count} z {max}`.
- Úložiště `localStorage['ronnage.chat.v1']`: `{version: 1, fontSize, bubbles, profanityFilter,
channel: 'say'|'zone', collapsed}`, výchozí `medium, true, true, 'say', false` (`collapsed` přibylo
  v M4.8.1 aditivně, verze zůstává 1, starší záznam ho načte jako `false`). Při načtení se platná pole
  zachrání, zbytek dostane výchozí hodnotu, novější verze se ignoruje, výsledek se validuje Zodem
  (stejně každé `set`). Vlastní klíč, aby se neměnila verze hlavních nastavení (mění ji M4.6).
  Šepot jako výchozí kanál se neukládá.

## Velikost panelu (M4.13)

- Panel je zhruba dvakrát vyšší než dřív (480 px místo asi 237 px) a na širokých oknech i širší:
  400 px při šířce okna 1280, 425 při 1440, 479 při 1600, 629 při 1920, nejvýš 640 px. Roste jen do
  místa vlevo od lišty akcí, která zůstává uprostřed. Okna do 720 px mají dosavadní velikost.
- **Velikost je pevná.** Hráč si nepřeje panel zvětšovat tažením, takže není žádný úchyt, klávesa,
  nastavení ani nové pole v `ronnage.chat.v1`.
- Rozměry určují tokeny `--chat-w` (`ui/styles/gauges.css`) a `--chat-h`
  (`ui/styles/hud-layout.css`), pravidla sousedů (karta průvodce, okno postavy, rámeček cíle,
  nápisy) popisuje [client-hud.md](client-hud.md), Velikost chatu. Panel je sloupec flex: záložky,
  seznam (`.chat__body` a `.chat__list` zaberou zbytek), řádek pro psaní.
- **Řádky sedí u spodního okraje:** pár zpráv stojí hned nad polem pro psaní a prázdno je nahoře
  (`.chat__line:first-child { margin-top: auto }`; plný seznam jde dál posunout až na začátek).
- **Prázdná část seznamu pouští myš do světa** (atribut `data-world-through` na `.chat__list`,
  [client-mouse.md](client-mouse.md)): je pod ní vidět krajina, takže kliknutí, tažení pravým i kolečko
  tam fungují jako na plátně a pozadí panelu při najetí neztmavne. Záložky, řádky, jména a pole pro
  psaní myš drží; jakmile je seznam plný a posouvá se, drží ji celý.
- **Plný seznam má hustší pozadí** (`chat--full`, `--hud-bg`; stejná podmínka jako u myši,
  `scrollHeight > clientHeight`), aby se dlouhý text dal číst i nad světlou dlažbou. Místní hlášky
  (`/help`, výsledky správce) mají světlejší šedou `#cfc8b8`.
- Když se velikost panelu změní (velikost okna, měřítko, otevřené okno postavy ho zúží), seznam posunutý na
  konec na konci zůstane a seznam, ve kterém si hráč čte výš, se nepohne: `ResizeObserver`
  v `chat-panel.ts` a čisté `ScrollLock.resized` (`chat/chat-model.ts`). Dokud pozorovatel novou
  výšku nezpracuje, posun seznamu se nepočítá jako čin hráče. Test `chat/chat-model.test.ts`.

## Chat za oknem rozhovoru a obchodu (M6)

Okno zakryje část panelu a řádky uříznuté jeho rámem jen rušily. `ChatUi.setCovered(true)` (volá `App` při
otevření okna) proto schová seznam i záložky; zůstane řádek pro psaní s odznakem, kolik zpráv mezitím přišlo
(stejné počítání jako u sbaleného chatu, `countsAsUnseen`). Psaní seznam vrátí, široký jen k oknu.

## Skrytí chatu (M4.8.1)

- Akce `chat_toggle` v registru kláves (`input/keymap.ts`, typ `press`, sekce Rozhraní, výchozí
  `H`, popisek `ui.keybind.action.chat_toggle`, jde přemapovat). Vstup světa (`pointer.ts`) ji
  ignoruje, poslouchá ji chat sám (`ui/chat/index.ts`, posluchač `keydown` na okně, odebere ho
  `destroy`). Platí jen ve světě (`App.inWorld`) a nikdy s Ctrl/Alt/Meta, při opakování klávesy,
  během IME, v textovém poli ani pro rezervované kódy.
- Čistý model `ChatCollapseModel` (`ui/chat/chat-collapse.ts`, bez DOM): uložená volba
  `collapsed`, dočasné „nahlédnutí“ `peeking` při psaní a počet nepřečtených řádků pro odznak.
  Akce přepnout, sbalit, rozbalit, nahlédnout, ukončit nahlédnutí a započítat řádek. Odznak
  počítá zprávy ostatních a systémové řádky ve všech kanálech, nikdy vlastní zprávy, místní
  hlášky ani Deník (jinak by ho zvedal každý zisk XP); nad 99 ukazuje `99+`.
- Panel: hlavička `.chat__head` (záložky + tlačítko sbalit se šipkou), obsah `.chat__content`.
  Sbalený chat je malé tlačítko „Chat“ (`ui.chat.collapsed_tab`) s odznakem ve stejném slotu
  `.hud__chat` vlevo dole; kliknutí ho rozbalí. `aria-label` záložky je
  `ui.chat.collapsed_unread {count}` nebo `ui.chat.expand`, titulky tlačítek
  `ui.chat.collapse_title|expand_title {key}` (klávesa se čte při najetí nebo fokusu, takže
  přemapování platí hned; bez klávesy obyčejné `ui.chat.collapse|expand`).
- `Enter`, `/` nebo Šeptat v nabídce jména u sbaleného chatu panel dočasně otevřou; znovu se
  schová po odeslání, `Esc`, umlčení, odchodu fokusu, kliknutí mimo panel nebo (M4.13) do prázdné
  části seznamu, která patří světu (`pressLeavesPanel`; postava zároveň jde nebo útočí). Po znovuobjevení
  seznam skočí na konec. Pravidla fokusu a `Esc` z M4.7/M4.8 se nemění, bubliny skrytí neovlivní.
- Pod prsty chat začíná složený do řádku a volba je zvlášť (`collapsedTouch`, jen v zařízení): [client-touch.md](client-touch.md#chat).
- Volba se ukládá do `ronnage.chat.v1` (`collapsed`). Hlavní nastavení zůstávají ve verzi 4:
  uložený záznam s klávesami, ale bez `chat_toggle`, dostane `H` jen tehdy, když ji nemá žádná
  jiná akce (`migrateChatToggleBinding` v `settings/settings-store.ts`), jinak slot zůstane prázdný.
- Testy: `ui/chat/chat-collapse.test.ts` (16 čistých testů), `chat/chat-settings.test.ts`
  (výchozí `collapsed`, záchrana pole), `settings/settings-store.test.ts` (migrace `H`),
  `input/keymap.test.ts` (záznam akce, volná výchozí `H`).

## Bubliny

- `WorldView.showChatBubble(entityId, text)` a `WorldView.setChatBubbles(enabled)`; vrstva
  `ChatBubbles` vzniká při první bublině a aktualizuje se z `WorldView.frame()` podle vykreslené
  polohy postavy (`players.position(id)`), takže bubliny mají jen postavy v AOI. Postava mimo
  dohled bublinu ztratí.
- Jen zprávy Okolí (`say`) s `fromEntityId`, už zamaskované podle nastavení. Jedna bublina na
  entitu (nová nahradí starou), šířka do 220 px, nejvýš tři řádky (CSS), viditelná
  `clamp(4 + 0,06 × kódové body, 4, 10)` s, pak 0,5 s mizí. Blokované odesílatele server vůbec
  nedoručí; klient navíc skryje řádky jmen ze seznamu blokovaných (souběh hned po blokování).
- Bublina i jmenovka jsou ukotvené spodním okrajem nad hlavou. Viditelný rámeček je
  `.chat-bubble__box` (odsazení a pozadí; text s ořezem na tři řádky `.chat-bubble__text` je uvnitř bez
  svislého odsazení, jinak by pod třetím řádkem vykukoval čtvrtý), vnější `.chat-bubble` má průhledný spodní okraj 22 px, aby bublina při
  každém přiblížení stála nad dvouřádkovou jmenovkou a nezakrývala ji.
- Rozmístění jmenovek ([client-shell.md](client-shell.md#rozmístění-jmenovek)) bere bublinu jako
  součást obdélníku jmenovky vlastníka: posune-li se jmenovka nahoru, bublina se posune o stejnou
  hodnotu (CSS `translate`) a cizí jmenovky pod bublinou se odsunou nad ni.
  Nová bublina se posune s vlastníkem už v prvním snímku, kdy ještě nemá změřenou velikost;
  ostatní jmenovky si na ten snímek nechají předchozí posun.

## Systém a Deník

- `system_msg` → Systém + Vše přes `t(i18nKey, params)` (oznámení správce, umlčení, uvítání).
- `chat_rejected`, `gm_result`, `social_result` → místní hlášky (odmítnutí červeně); u
  `rate_limited` doplní `seconds` z `retryInS`. Klíče textů bere klient z tabulek protokolu, klíč
  z drátu jen tam, kde ho tabulka pro daný důvod dovoluje (`chat.rejected.muted_permanent`).
- Deník: `xp_gain` → `ui.chat.journal_xp` / `journal_xp_sp`, `level_up` → `journal_level_up`,
  `died` → `journal_died {killer}` (jméno moba přes `t(killerNameKey)` nebo jméno hráče) nebo
  `journal_died_unknown`, smrt od země (M4.18) → `hazard.<id>.journal`, návrat do života → `journal_respawned`. Server po každém obnovení
  spojení a převzetí pošle `died` téže smrti znovu; řádek je jen jeden, další až po návratu do života (`RespawnTracker.isNewDeath`). Kořist přibude v M5.
- M5.1 ([client-events.md](client-events.md)): oznámení událostí `notice.event.*` mají parametr
  `name` jako i18n klíč (`EVENT_SYSTEM_KEY_PARAMS`), controller ho před uložením řádku přeloží
  (`eventSystemParams`); `notice.event.success|failure|xp_boost_on|xp_boost_off` jdou navíc do
  Deníku (`journalOfEventSystem`). Odměna z invaze → `ui.events.journal_reward {name, details}`
  (a `reward_items_forfeited`, `reward_xp_forfeited`), přidává ji `ui/event-hud.ts` přes `addJournal`. `gm_result`
  příkazů událostí: parametr `event` (klíč názvu) se přeloží, `event_xp` smí nést klíč
  `ui.gm.result.event_xp_off` místo `event_xp_set`.
- M4.12 ([client-admin.md](client-admin.md), `docs/milestones/M4.12.md` §7.8): výsledky
  `gm_result` jen pro čtení, které posílá panel „Správa hry“ (`ADMIN_QUIET_GM_COMMANDS`: `who`,
  `player_lookup`, `bug_reports_list`, `bug_report_show`), se do Systému nepíšou (ani úspěch, ani
  odmítnutí); panel je ukáže sám. Ostatní příkazy (zákaz hry, umlčení, odpojení, označení hlášení,
  oznámení…) dál zůstávají v Systému jako záznam správce. `gm_result` čte řadič přes
  `toAdminGmResult` (`admin/admin-model.ts`, totéž co `toGmResult`): `toGmResult` od integrace M4.12
  propustí kromě `event_xp_off` i druhý alternativní klíč úspěchu `ui.gm.result.banned_permanent`
  u trvalého zákazu (`ban` s `days: null`), u jiného příkazu ho nahradí výchozím klíčem.

## Konec spojení

`ConnectionEndReason` má navíc `banned` (4008: odmítnutý vstup i živé spojení po moderátorském
dotazu) a `kicked` (4009: odpojení správcem). Obojí ukončí spojení hned po zprávě `error`
a nikdy se samo nepřipojí znovu. `banned` → odhlášení a přihlašovací formulář s `error.banned`,
`kicked` → výběr postav s `error.kicked`.

## Sloučení s M4.6 (hotovo)

Malé aditivní změny: `app.ts` (import, pole `chat` v `ActiveWorld`, `chatSettings`, vytvoření
v `enterWorld`, `chat.setRoom` v `onRoom`, `ownDeadChanged` v `selfChanged`, dvě větve
`onWorldEnded`, `destroy` v `teardownWorld`), `net/connection.ts`, `net/errors.ts`,
`ui/screens/world-hud.ts` (`mountChat`), `render/world-view.ts` (blok bublin, jeden řádek ve
`frame()` a jeden v `clearPlayers()`), `vite.config.ts` a `env.d.ts` (`__CHAT_FILTER__`,
`__GM_CONTEXT_MUTE_MINUTES__`). Při
sloučení přibyl v `input/keymap.ts` řádek pevného ovládání `chat` a `Enter`/`NumpadEnter`
v `RESERVED_CODES` (M4.7 §15) a v `input/world-keys.ts` a `input/pointer.ts` uvolnění držených
kláves, když fokus dostane textové pole (viz Psaní a klávesy). WASD z M4.6 ignoruje události
z textových polí. Panel chatu i karta průvodce M4.6 sdílejí levý sloupec HUD `.hud__left`
(`world-hud.ts`, `hud.css`): chat dole s vlastní výškou, průvodce nad ním dostane zbytek místa
a na nízkém okně se posouvá uvnitř, takže se panely nikdy nepřekryjí. Na velmi nízkém okně
(výška děleno měřítkem rozhraní) se zkrátí i seznam zpráv chatu, aby nad chatem zůstalo místo na
kartu průvodce (M4.13: chat ustupuje první, nejméně na 118 px, karta drží až 190 px).
