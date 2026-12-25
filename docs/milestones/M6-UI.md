# UI guide for M6 and M6.1 – „Runová kniha“ (rune ledger)

> **Changed in step 0 of M6:** the arch shows a **painted portrait** (`npc/portraits.ts`), not a live 3D figure; without one the role emblem on the cloth. Everything below about the figure stage, its
> camera, light and canvas is void. Item icons are painted and looked up by item id; the vector set `forged-icons.js` (§16) is not ported. The reference folder `ui-final/` is not in the repo.

Binding for every writer who touches the NPC dialogue, the shop, the quest window, the tracker, NPC plates, quest marks or the
completion moment. **Reference to copy:** `/private/tmp/claude-501/s/854900531972/scratchpad/night/ui-final/`.
If a picture and this text differ, this text wins. If this text and `M6.md` §12 / `M61.md` §9 differ on look, layout, texts or keys, this
text wins (§2 lists every change). Rules, messages, limits and data stay with those two documents.

| File in `ui-final/`                                                                  | What it is                                                          | Goes to                                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `index.html`, `standalone.html`                                                      | clickable reference (folder / one file, 1.7 MB, no requests)        | –                                                                 |
| `ledger.css`                                                                         | tokens and shared parts                                             | `apps/client/src/ui/ledger/ledger.css` (M6 W5)                    |
| `parts.js`                                                                           | DOM builders of the shared parts                                    | `ui/ledger/*.ts` (M6 W5)                                          |
| `npc-dialogue.css`, `.js`                                                            | dialogue, quest offer, hand-in                                      | `ui/npc/` (M6 W5; offer and hand-in M6.1 W4)                      |
| `shop.css`, `shop.js`                                                                | trade window                                                        | `ui/shop/`, pure parts in `shop/shop-model.ts` (M6 W5)            |
| `quest-journal.css`, `.js`                                                           | window „Úkoly“                                                      | `ui/quests/` (M6.1 W4)                                            |
| `quest-hud.css`, `.js`                                                               | tracker, plates, completion                                         | `ui/quests/`; plates `render/npcs.ts` (M6 W4, M6.1 W5)            |
| `forged-icons.js`                                                                    | 46 item icons                                                       | `ui/inventory/item-icons.ts` (M6 W5)                              |
| `cs.ui.yaml`                                                                         | Czech texts, ready to copy                                          | `content/i18n/cs.yaml` (M6 W3), quests `cs.quests.yaml` (M6.1 W2) |
| `shots/`                                                                             | screenshots `<state>-<size>.png`, `shots/webkit/` = Safari's engine | –                                                                 |
| `data.js`, `proto.*`, `parts-sheet.js`, `assets/{bg,hud,npc,world,map}-*`, `_tools/` | prototype only                                                      | never port                                                        |

Open a state: `index.html?view=hud|dialogue|shop|journal|complete|parts&state=…&scale=1.4&clean`. States are the keys of `DLG`, `SHOP`, `JR` in `proto.js`.

## 1. The idea in five rules

1. **Iron holds the things, the leaf holds the words.** Dark hammered iron carries lists, grids and tabs. Each window has exactly ONE lit linen leaf:
   the thing being read or signed. Never two leaves, never a list of goods on a leaf (the sale list is a document, so it is allowed).
2. **One gold button per window**, on the leaf or under it, always at the same spot, with its key, its verb and its price. If it cannot be used, it says why.
3. **The linden leaf is the working sign** of the game: quest marks, coin, corners, stamp, chapter twig. No „!“ and „?“ anywhere.
4. **Never by colour alone.** Cloth + icon + word, mark shape + colour, ▲/▼ + colour, rarity rim + the rarity in words.
5. **HP, MP, action bar and chat input are never covered.** Every window ends 8 px above the vitals row at every size and UI scale.

## 2. Decisions that change M6.md and M61.md

| #   | Now                                                                                                                                                                                                                                       | Was                                              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| U1  | Trade window = goods \| deed \| bag, all visible, no buy/sell mode. The deed takes whatever is picked on either side                                                                                                                      | M6 §12.3: portrait column, detail below the list |
| U2  | No column with the own character trying the weapon on (cut; the „Máš na sobě“ row answers what is being replaced). `ui.shop.try_on` goes away                                                                                             | M6 §12.3                                         |
| U3  | First tab is „Zboží“. „Koupit“ is only the verb on the button                                                                                                                                                                             | „Koupit“                                         |
| U4  | Confirmations are asked **on the leaf** in place of the reason line, focus on „Zrušit“. No dialog box                                                                                                                                     | small dialog                                     |
| U5  | „Spending more than `confirm_price_share`“ is asked only for a **double click**. The button and `Enter` do not ask: the deed already shows the price and the rest                                                                         | always                                           |
| U6  | Right click sells at once (bag); on a ware it only selects, because a purchase returns only 20 %                                                                                                                                          | –                                                |
| U7  | Dragging is optional, last in line; nothing may depend on it                                                                                                                                                                              | required                                         |
| U8  | Dialogue frame has one fixed size per room for greeting, offer and hand-in: 880 × 372, large 1180 × 484, compact (room − 208) × 352. It never moves or resizes (M6.3: the height follows the greeting, 70–100 %; pages of quests keep it) | 760 × 240 and 880 × 340                          |
| U9  | Shop row is always key `1` and the first focus, quests follow. So `G`, `Enter` (or `G`, `1`) opens the goods. Without a shop the first ready or new quest has the focus                                                                   | M61 §9.2: quests above                           |
| U10 | Quest rows in one list ordered ready, new story, new side, running, contracts, soon; the state is written at the right end. No section headings in the dialogue                                                                           | sections                                         |
| U11 | Seven quest marks by shape (§6). Text „Hledej vykřičník nad hlavou“ becomes „Nad hlavou lidí, kteří tě potřebují, visí lipový list.“                                                                                                      | lozenge with „!“ and „?“                         |
| U12 | Chapters = a linden twig in the header of „Úkoly“ (one leaf per chapter from data). The tab „Příběh“ lists the quests of the current chapter                                                                                              | vertical rune stones                             |
| U13 | Completion = own lane at the top centre: card (compact, medium) or wreath (large), 5 s, one queue with area, event and chapter banners                                                                                                    | card in the event stack                          |
| U14 | Buy-back rows are selectable like goods and use the same leaf and button „Vzít zpět“                                                                                                                                                      | button per row                                   |
| U15 | „Prodat haraburdí“ opens the sale list on the leaf. Quest materials: leaf badge, unticked, warning on a sale by hand, never a ban                                                                                                         | same rule, new place                             |

The window is called **„Úkoly“**, key `J`. „Deník“ stays the chat log. „Zpětný odkup“ is the tab, „Vzít zpět“ the verb, „haraburdí“ the junk: use no other words.

## 3. Tokens (`ledger.css` `:root`)

| Group  | Tokens                                                                                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type   | `--rl-head` RonnAge Cinzel (titles, tabs, group and leaf headings), `--rl-text` RonnAge Alegreya Sans (everything else), lining figures, tabular figures for all numbers in columns |
| Iron   | `--rl-iron-0…3`, text `--rl-fg` #f0e9d9, `-2` #c4bba7, `-3` #a39a86, lines `--rl-line`, `--rl-line-2`, `--rl-up` #93d987, `--rl-down` #f5a095                                       |
| Bronze | `--rl-bronze-hi` #f1d68e, `--rl-bronze` #c29a4f, `--rl-bronze-lo` #5a4622, `--rl-gold` #e6c46f                                                                                      |
| Leaf   | `--rl-paper` #dccfae, `--rl-ink` #251a0e, `--rl-ink-2` #453418, `--rl-madder` #7a1a0e (red ink), `--rl-verdigris` #1c4a25 (green ink), `--rl-linden` #a9c25d                        |
| Focus  | `--rl-rune` #7fd8cf on iron, #0f5c55 on the leaf, 2 px, offset 2 px                                                                                                                 |
| Size   | per window: `--fs`, `--fs-s`, `--gap`, `--pad`, `--slot` (§5)                                                                                                                       |

- **Rarity** comes from `balance.ui.rarity_colors` as `--rarity`. On iron: 72 % colour + white (52 % on a selected row). On the leaf: `color-mix(in srgb, var(--rarity) 30%, #120a02)`.
  Common on the leaf = `--rl-ink`. Always write the rarity in words on the deed.
- **Cloth per role** (`.cloth--<role>`: `--cloth`, `--cloth-lo`): weaponsmith wine red, armourer slate blue, quartermaster steel grey, alchemist linden green, innkeeper terracotta, trader heather,
  keeper (also reeve, guard, captain, beekeeper) ochre. Used on: niche drape, pennant, header ribbon, plate role text, medallion. Never on buttons, rows or marks.
- **Smallest text 14 local px.** Exceptions: key caps and tab counters (≥ 12 px).
- Measured contrast: on the darkest spot of the leaf inks 5.0–9.4, on iron 6.8–15.7, gold button 5.6, rarity names on iron ≥ 8.0.

**First thing to fix in the game (M6 W5):** `shell.css:14` `--shell-serif` starts with `Cinzel`, but `fonts.css` registers `'RonnAge Cinzel'`. The font never loads in any heading today.
Put `'RonnAge Cinzel'` first and look at the title, the lobby and the character window once, the widths change.

## 4. Parts

Pictures with all states: `shots/parts-1080.png`. „Off“ always means `aria-disabled="true"` and the node stays focusable; plain `disabled` only on the quantity steppers.

| Part (class)                                         | Anatomy                                                                                         | States                                                                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Frame `.rl-frame`                                    | iron plate, 2 px bronze edge, four corners with a leaf (58 px), content grid                    | enter 220 ms; `aria-busy` during a request                                                                                 |
| Leaf `.rl-paper`                                     | tiled linen + 9-slice torn-edge mask, inner hairline, two clasps, body                          | –                                                                                                                          |
| Niche `.rl-niche`                                    | bronze arch, drape in the cloth, lamp glow, stage (live canvas), sill, badge with the role icon | no WebGL or `low`: role icon 96 px on the cloth instead of the stage                                                       |
| Pennant `.rl-pennant`                                | role icon + role words on cloth with a notched end                                              | –                                                                                                                          |
| Primary `.rl-btn--primary`                           | key cap, verb, coin + amount                                                                    | rest, hover (sheen), pressed, off = flat with the **reason as label**, busy = „Ukládám…“ with a turning lozenge, same size |
| Second `.rl-btn--ink` (leaf), `.rl-btn--iron` (iron) | words only                                                                                      | rest, hover, pressed, off                                                                                                  |
| Danger `.rl-btn--danger`                             | red wax                                                                                         | only after a question                                                                                                      |
| Quiet `.rl-link`                                     | underlined red ink                                                                              | „Zahodit“ only                                                                                                             |
| Close `.rl-close`                                    | ≥ 32 px square                                                                                  | title with (Esc)                                                                                                           |
| Tabs `.rl-tab`                                       | Cinzel, counter pill                                                                            | selected = gold text + 3 px bronze underline + lit ground                                                                  |
| Filter pill `.rl-filter`                             | text, `aria-pressed`                                                                            | on = gold rim, lit, bold                                                                                                   |
| Slot `.rl-slot`                                      | the geometry of `slot-view.ts`; rim and glow in the rarity colour, quantity bottom right        | empty, hero (1.45 ×, bronze rim), picked (gold ring), fresh (green glow 1.1 s)                                             |
| Chip `.rl-chip`                                      | badge „Lepší“ + ▲/▼ + the strongest change. **One chip, never wraps**                           | up, down, „Nosíš“, „stejně dobré“, lock + the same delta                                                                   |
| Goal `.goal`                                         | box, words, `n/m`, thin bar                                                                     | open, done (green ink, tick), later stage (dashed box)                                                                     |
| Key cap `.rl-key`                                    | text from `primaryKeyText(bindings, …)`, never a literal                                        | hidden when the button is off                                                                                              |
| Stamp `.rl-stamp`                                    | leaf + „Zaplaceno“ / „Vyplaceno“ / „Vráceno“                                                    | 600 ms, `pointer-events: none`                                                                                             |
| Empty `.rl-empty`                                    | outline leaf, one Cinzel line, one sentence, at most one action                                 | –                                                                                                                          |
| Scroll end                                           | `.is-more-up` / `.is-more-down` inner shade while there is more                                 | set by `scrollFade()`                                                                                                      |

ARIA booleans are written as `'true'` / `'false'` always. Direction A lost its active tab because its helper wrote `aria-selected=""`. Keep the test that counts exactly one selected tab and row.

**Live figure (niche stage).** One canvas from `ui/figure-stage.ts`, transparent, 30 fps, pixel ratio ≤ 1.5, parked when closed. Figure yaw 14°, camera at eye height 1.62 m, distance 2.75 m; the window decides only the visible width, the crown always sits
3–5 % below the top of the arch: dialogue 0.40 m (large), 0.38 m (medium), 0.33 m (compact); shop 0.38, 0.32, 0.29 m. Light: hemisphere `#ffe2b8`/`#3a2a1c` 1.15, key `#ffd9a0` 3.2 from (2.6, 3.2, 3.4), warm rim `#ff9a4a` 3.6 from
(−3, 2.2, −2.6), teal rim `#66d8cc` 1.5 from (3, 2, −3). The whole head and both shoulders must be inside at every size.

Looks to change in `M6.md` §4.3, seen in close-up: `outfit_color: wine` on the **peasant** outfit renders salmon pink; the **peasant, slender** outfit shows holes at the shoulders. Use `ranger` for Božena (wine) and Vesna (moss) as in the pictures, and
check every other slender peasant in the niche before release.

## 5. Rooms and layout

All windows live in **`.rl-room`** = the rectangle of `.hud__character-slot` (M4.14): `inset: 0 0 <cluster> 0`, `container: rl-room / size`, same z-index 6. Use one shared slot element for both. Sizes are local px, layout switches only by container queries,
never by media queries.

| Screen, scale    | Room       | Class   | Shop and Úkoly                   | Dialogue            | Niche shop / dialogue | Row icon / bag cell |
| ---------------- | ---------- | ------- | -------------------------------- | ------------------- | --------------------- | ------------------- |
| 1920 × 1080, 1   | 1920 × 911 | large   | 1340 × 744 / 1280 × 800, centred | 1180 × 484, centred | 152 × 164 / 292 × 524 | 52 / 44 + price     |
| 1920 × 1080, 1.4 | 1371 × 602 | medium  | 1155 × 590, left                 | 880 × 372, centred  | 82 × 80 / 196 × 390   | 40 / 52             |
| 1280 × 720, 1    | 1280 × 563 | medium  | 1064 × 551, left                 | 880 × 372, centred  | 82 × 80 / 196 × 390   | 40 / 46             |
| 1024 × 768, 1    | 1024 × 631 | medium  | 1008 × 619                       | 816 × 372, left     | 82 × 80 / 196 × 390   | 44 / 53             |
| 1280 × 720, 1.4  | 914 × 389  | compact | 902 × 379                        | 704 × 352, left     | 46 × 46 / 142 × 330   | 40 / ≥ 44           |

- **large** ≥ 1500 × 780: `--fs` 17, `--slot` 52. **medium**: 15, 44 (40 when the room is ≤ 620 high). **compact** ≤ 1000 wide: 14.5, 40.
- From 1100 px of room the shop and Úkoly keep the right 208 px free (minimap, waystone panel). Below that they cover the minimap, never the vitals. The dialogue keeps the minimap column free at **every** size.
- Covered on purpose while open: status box, compass. The chat list and tabs fade out (`ChatPanel.setCovered`). The chat **input** line lies beside the vitals row and stays visible.
- World behind: `.rl-scrim` gradient only. **No blur.** NPC and player plates are hidden while a window is open, `visibility`, not removal.
- Exclusive group: dialogue, shop, Úkoly, character window, skill book. Opening one closes the others.
- **Hit, death, walking beyond 6 m, `npc_closed`:** the window closes at once; on a hit the toast says „Rozhovor přerušil útok.“
- With four window buttons at 1280 × 720 @ 1.4 the bag count under the first button is cut to „16/4“ in today's HUD CSS. M6.1 W4 adds the fourth button and must fix it.

## 6. Quest marks (`questMark(kind)`, one 40 × 40 drawing, replaces M61 §9.5)

| Kind        | State                          | Shape                                                | Above the head        |
| ----------- | ------------------------------ | ---------------------------------------------------- | --------------------- |
| `main`      | new story quest                | full gold leaf, tip down, turquoise lozenge above it | 38 px, glow, sways    |
| `side`      | new side quest                 | full pale leaf                                       | 38 px, glow, sways    |
| `daily`     | contract of the day            | five-petal turquoise blossom                         | 38 px, turquoise glow |
| `ready`     | hand in here                   | gold leaf in a bronze ring with eight rays           | 48 px, glow pulses    |
| `main_run`  | running story quest, talk here | golden outline leaf with the lozenge                 | 42 px, sways          |
| `daily_run` | running contract               | outline blossom                                      | –                     |
| `active`    | running, nothing to do here    | outline leaf                                         | 27 px, still          |
| `soon`      | level or predecessor missing   | thin closed bud                                      | – (dialogue row only) |
| `done`      | finished (Úkoly only)          | green leaf with a tick                               | –                     |

- One mark per person, first match in this order: ready, main, side, daily, active, soon (`soon` is not drawn in the world and on the maps, M6.1 round 2). Trivial quests (`trivial_levels`) show no mark in the world, only in the atlas with its switch.
- The same function draws them in the plate, dialogue, tracker, window, bag badge (`side`, 20 px), minimap (≥ 13 px) and atlas. At ≤ 20 px hide the veins.
- Mark visible to 60 m, plate to 40 m. Scale with distance 1 → 0.7, clamp 12 px inside the screen, fade under HUD boxes by the existing declutter rule.
- Mobs wanted by a tracked quest: 12 px turquoise lozenge before the name.

## 7. NPC plate and prompt

Plate: name 15 px bold, below role icon + role in cloth-tinted cream, dark band fading at both ends. Mark 3 px above the plate.
Prompt pill „G Promluvit“ right of the mark, only on the nearest NPC in `prompt_range_m`, only with no window open, text = the bound key of action `pickup`. Hover on NPC: plate brightens, pointer cursor. Left and right click both walk there and talk.

## 8. Dialogue

> **Changed in M4.20 (24 December 2026):** the numbered rows below are void. Under the portrait stand the same three tabs at every person, „Úkoly“ `1`, „Obchod“ `2`,
> „Zeptat se“ `3`, and „Odejít“ `Esc`; right of them the leaf and the rows of the chosen tab, or a page of a quest. Rows have no numbers, one is lit and carries the key of
> `pickup`; running and locked quests are grey lines. A row, a tab and a button of a page are at least 48 px of the screen high. Cards of a reward are picked with the arrows.
> M6.5: a keeper of the chests has a fourth tab, „Úschova“ `4`.
> U8 (sizes), U9 and U10 (order of the rows) end with it. Binding now: [client-npc.md](../modules/client-npc.md) „Záložky“, reasons in ADR 0049. Offer, hand-in, texts and motion below still hold.

Head: name, pennant, close. Greeting: leaf with the spoken text (min 5.6 em high), below it the numbered rows. Offer and hand-in: the leaf fills the body, buttons under it.

- **Row** = key, icon or mark, words, state at the right („Obchod“, „Odevzdat“, „Nový úkol · úr. 5“, „Rozdělané“, „Zakázka dne“, „Od úrovně 6“, „už víš“). Full width, one column, ≥ 34 px. Shop, ready and new rows are bold with a gold ground; `soon` rows are dashed, without a number, not usable.
  The leave row is last with `Esc`. Five rows fit at every size, more scroll with the fade.
- **Offer:** red line „Nový úkol · Vedlejší úkol · Úroveň 5“, title, text, goals under a rule; right: reward. Choices are shown in the offer too, as plain items. Buttons „Přijmout úkol“, „Teď ne“.
- **Hand-in:** red line „Úkol splněn“. With a choice: cards as a radio group with key 1–5, slot, name, delta against worn gear or „Jen Runový mág“. Nothing is preselected; the button is off with „Vyber si odměnu“. More than three cards stand upright.
- After „Dokončit“: busy → on `quest_completed` the completion moment plays and the dialogue goes on with the next quest of the same person, otherwise back to the rows.
- Text appears at once in the DOM, words fade in within 600 ms; click, `Enter` or a number finishes the fade first. Reduced motion: no fade.
- One-letter prepositions are bound to the next word (`bind()` in `texts.js`); apply it to all dialogue, quest and item names.

## 9. Shop

**Head:** niche, name, pennant, one line of the merchant (`aria-live=polite`), „Zpět k rozhovoru“, purse, close. The merchant answers what the player does, texts `ui.shop.quip.*`: better, same, poor, level, class, supply, sell, quest, bought, sold, back, buyback; with nothing picked the NPC's `again` line.

**Goods (left):** filter pills only when the shop has more than one category and more than 8 items. Groups: „Teď využiješ“ (better first, then worn and mixed, then worse; dearer first), „Od úrovně N“ (icon dimmed, lock, **the delta stays**), and behind the button
„Ukázat i zboží pro jiná povolání (N)“ the group „Pro jiná povolání“. Consumable shops have the single group „Na cestu“ plus the level groups. Four rows or fewer are drawn 1.3 × larger so a small shop does not look empty.
Row = slot, name, chip, „máš N“, price. Poor: price in `--rl-down`, the row stays readable.

**What is picked on opening:** the dearest upgrade the purse can pay → the dearest upgrade → the nearest locked upgrade → nothing (empty leaf). Consumable shops: the first usable item. A shop never opens on something worse.

**Deed (middle):** „Kupní list“ / „Výkupní list“ / „Zpětný odkup“; hero slot, name, rarity · type · level; table teď → potom → difference with **one** bar per stat (brown = kept, green = gained, red stripes = lost), order patk, matk, pdef, mdef, max_hp, max_mp, speed;
stackables instead „V batohu teď máš: N“; stepper − [n] + and 1×, 5×, 10×, max; the sum V měšci, Cena, Zůstane / Chybí; one reason line; buttons. A bronze pointer on the leaf's edge aims at the row or cell the deed belongs to and hides when that is scrolled away.

| Situation                     | Gold button                                                                    | Second           | Reason line                                                          |
| ----------------------------- | ------------------------------------------------------------------------------ | ---------------- | -------------------------------------------------------------------- |
| payable, usable gear          | Koupit ◎ 160                                                                   | Koupit a nasadit | –                                                                    |
| payable, stackable            | Koupit 5× ◎ 200                                                                | –                | –                                                                    |
| too poor                      | off „Nestačí zlaťáky“                                                          | –                | what the junk would bring, else „Něco prodej, nebo se vrať po lovu.“ |
| level or class missing        | Koupit → asks                                                                  | –                | „Nasadíš až od úrovně 6, teď máš 5.“                                 |
| from the bag                  | Prodat 9× ◎ 54, whole stack preset                                             | –                | quest item: „Patří k úkolu …“ → asks                                 |
| rare or epic from the bag     | Prodat → asks                                                                  | –                | „Opravdu prodat? Je to vzácná věc.“                                  |
| `sellPrice` 0                 | off „Nejde prodat“                                                             | –                | –                                                                    |
| bag full                      | off „Batoh je plný“                                                            | –                | –                                                                    |
| request running               | off „Ukládám…“                                                                 | off              | unchanged, nothing moves                                             |
| gear just bought              | Nasadit                                                                        | Nechat v batohu  | sum shows before → „Zůstalo“                                         |
| worn (just put on, or picked) | Další vylepšení, none without a payable upgrade                                | Koupit další     | just put on: „Nasazeno: …“ and what it cost; else no sum             |
| just sold                     | pictures, „Prodáno za ◎ 54“, „Vzít zpět ◎ 54“ (several things: „Zpětný odkup“) | –                | –                                                                    |

- **One request at a time**; every control that could send is off until the answer. Sum, bag, purse, stamp, sound and quip change only after the committed `inventory_delta`. A refusal keeps the page and writes the reason into the reason line and the merchant's line (assertive live region).
- **Koupit a nasadit** = `shop_buy`, then `item_equip` only after the delta with the new instance id. If the equip is refused, the item stays in the bag and the reason is shown; the purchase stands.
- After a purchase of stackables the page and the count stay (count clamped to what is still payable), the stamp fades by itself.
- **Bag (right):** cells ≥ 44 px, as many columns as fit, bag order kept. Price of the whole stack: large rooms always under the icon; elsewhere on hover, focus, selection, with `Alt` held, or with the pill „Ceny“. Quest materials wear a small leaf. Below: „Máš na sobě“ with the
  affected place lit, and „Prodat haraburdí ◎ 108“ (sum of what would be ticked).
- **Sale list (leaf):** „Suroviny“ ticked except quest materials („Potřebuješ na úkol“, red ink with the leaf), „Výbava, která tě neposílí“ unticked. Live total, „Prodat vybrané ◎ 108“, „Zrušit“. At most 40 lines per request, further ones after the previous answer.
- **Compact:** two columns, the bag is the third tab, the sum is one line `386 − 160   Zůstane 226`, no worn row, no key line. Picking from the bag tab works the same.

## 10. „Úkoly“ (J)

- **Head:** title, „1. kapitola · Runy nad věží · 4 z 6“, the twig: one leaf per chapter, done = green, current = gold with glow and name, later = outline with „od úrovně N“ (names only as tooltip „Zatím neznámá kapitola“). Works for 3–10 chapters.
- **List:** tabs Příběh, Vedlejší, Zakázky, Splněné with counts. Příběh = quests of the current chapter on a vine. Vedlejší has the pills „Jen tady v kraji“ and „K odevzdání“. Zakázky starts with „Nové zakázky za 5 h 12 min“ and „Dnes ještě: 4“. Ready quests first, in gold. The eye = tracked.
- **Page:** giver's medallion, line „kind · level“, title, giver; goals; map cut from the atlas image with the target circle, the mark and the own arrow; caption „Kotlina · 210 m na východ“; the giver's text; reward. Ready: gold band „Hotovo. Čeká na tebe …“, the text goes away.
  Buttons: „Ukázat na mapě“ (gold), „Sledovat / Nesledovat“, „Zahodit“ (quiet; asks in the same row, focus on „Nechat“).
- **Map:** one `<img>` of the atlas picture shifted by CSS custom properties, no second canvas. If the atlas picture is not ready: only the caption.
- **Empty:** outline leaf + sentence on the left; on the leaf „Příběh pokračuje“ with the next story quest, its map and „Ukázat na mapě“.

## 11. Tracker, completion

- **Tracker:** right column under the minimap (`--topright-bottom` 250), width `clamp(216px, 15%, 280px)`, down to 4 px above the cluster. Header „Úkoly“ + key. Row = mark, name, arrow turned by the camera + distance; goals of the current stage with a thin bar; ready = „Vrať se: …“ in gold, „Ohlas se: …“ when somebody else than the giver takes the quest (`ui.quests.turn_in_other`).
  Rows that do not fit are not drawn, the last line says „+2 další“ (one / few / other). At a waystone it folds to its 28 px header under the panel. Hidden while a dialogue, the shop or Úkoly is open. Never cut a row in half.
- **Completion:** lane top 46 px (under the compass), between status box and minimap. Card 92 px wreath + line + title + reward; in rooms ≥ 1500 × 860 the tall form with the 190 px wreath and falling leaves. Dark backing always. 5 s, no pointer events, `role=status`. One queue for area banner, event banner,
  completion and chapter; at most one visible. Chapter = same part with „Kapitola dokončena“ and the chapter's name.

## 12. Texts

`cs.ui.yaml` holds all interface texts of the three windows (checked with `findGenderedWording`: no finding). Keys of M6 §14 and M61 §10 that are not in it stay as written there. Removed: `ui.shop.try_on`, `total`, `sell_stack`, `buyback`, `junk_title`, `ui.quests.section.*`, the old `ui.quests.empty`.
`ui.quests.dir.*` has eight directions, computed on the client. New prices and counts always use `{x, number}` or a plural with `one`, `few`, `other`. Quips are neutral towards the player; NPCs speak in their own gender.

## 13. Keyboard and mouse

> **Changed in M4.20:** in the dialogue `1`–`3` are the tabs, also over a page and an answer; other numbers do nothing. `↑` `↓` `Home` `End` move the light, `F`, Space and `Enter` press it,
> `←` `→` pick a card of a reward.

Only while the window is open and the focus is not in a text field. A used key is stopped, so it never reaches the hotbar, the camera or the chat. WASD is never taken: walking away works. A text field (quantity) keeps all keys except `Enter` and `Esc`.

| Key          | Dialogue                                    | Shop                                                                        | Úkoly                          |
| ------------ | ------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------ |
| `1`–`9`      | row, in the hand-in the card                | – (goes to the hotbar)                                                      | –                              |
| `Enter`      | focused row; offer and hand-in: gold button | gold button; on another button that button                                  | focused control                |
| `↑` `↓`      | move between rows                           | move the selection                                                          | move the selection             |
| `←` `→`      | cards                                       | goods ↔ bag; inside the bag cell by cell, `←` in the first column goes back | tabs, when a tab has the focus |
| `Home` `End` | –                                           | first, last                                                                 | first, last                    |
| `+` `−`      | –                                           | count                                                                       | –                              |
| `Alt` held   | –                                           | all sale prices (`preventDefault`, Windows menu)                            | –                              |
| `Tab`        | next control                                | tabs → list → leaf → bag                                                    | tabs → list → page             |
| `Esc`        | page → rows → leaves                        | question → sale list → **back to the talk**                                 | question → closes              |
| `J`, `I`/`C` | open that window, the talk ends             | `I` moves the focus into the bag                                            | `J` closes                     |

`Enter` with a window open does not open the chat, also when no button has the focus (Safari gives none to a clicked button); `/` still does. Mouse: click picks, double click trades (one ware / the whole stack), right click on a bag cell sells, right click on a ware picks. Use one delegated `click` listener and `event.detail === 2`, never `dblclick` on nodes that may be redrawn.
Focus: a window opened by key or click takes the focus on its first useful row; the ring shows only for the keyboard (`:focus-visible`); closing gives the focus back to the world. After a sale the focus stays in the bag. Lists are `role=listbox` with `option` and roving `tabindex`, cards `radiogroup`, windows `role=dialog` without `aria-modal`.

**Nodes are kept and updated.** Never rebuild a list, the bag or the quantity field on selection, count or delta: scroll, focus and double click die with it. Only a tab, a filter or a changed stock rebuilds the list (see `rows`, `cells`, `view.upd` in `shop.js`).

## 14. Motion

| What                                          | Time                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| window enter / leaf unfolds / figure steps in | 220 / 280 / 360 ms, `--rl-ease`                                           |
| hover, pressed                                | 120 / 60 ms                                                               |
| sheen over the gold button on hover           | 550 ms, once                                                              |
| stamp                                         | in 220 ms, visible 600 ms, out 180 ms                                     |
| purse number                                  | 450 ms swell, numbers roll 400 ms                                         |
| new item in the bag                           | 1.1 s green glow                                                          |
| mark sways / ready glow                       | 2.6 s / 1.5 s loop, only in the world                                     |
| completion                                    | wreath grows 0.1–1.0 s, text 0.35 s, reward pieces 0.65–1.2 s, leaves 5 s |

Animate only `transform` and `opacity` (the wreath stem: one dash offset). All of it inside `prefers-reduced-motion: no-preference`; with reduced motion there are **zero** running animations (tested) and everything stands in its end state. Closed windows cost nothing: `hidden`, no timers, canvas parked.

## 15. Sounds

Existing manifest ids only, one new sound in M6 and the four of M6.1. A missing file is silent.

| Moment                                 | Sound                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| dialogue, shop, Úkoly open / close     | `menu_open` / `menu_close`, once; dialogue ↔ shop silent                                                                 |
| buttons, tabs, rows                    | `ui_click` by the delegated listener; list rows and cells `data-ui-sound="off"`                                          |
| committed purchase, sale, buy-back     | `coins` (M6), never before the delta                                                                                     |
| refused                                | none, the words say it                                                                                                   |
| accept / progress / complete / chapter | `quest_accept`, `quest_progress`, `quest_complete`, `quest_chapter` (M6.1); a level-up in the same moment plays after it |

`ui_hover` stays off in lists.

## 16. Item icons

`forged-icons.js` redraws all 25 icons of M5 with a light and a dark side (32 × 32 grid, own drawings, no files) and adds shapes, so club, mace, axe, hammer, three staves and four shields are told apart at 34 px. The character window, the bar and toasts get them for free through `itemIcon()`.

- `ITEM_ICONS` += `club`, `axe`, `hammer`, `staff_leaf`, `staff_rune`, `shield_round`, `shield_hide`, `shield_crest`, `focus_orb`, `cap`, `helm_full`, `hood_fur`, `chest_quilt`, `boots_fur`, `legs_hide`, `potion_red_big`, `potion_blue_big`, `bread`, `tea`, `pelt`, `fur` (part of content format 13, M6 step 0).
- Assign in YAML: iron_studded_club `club`; ashwood_staff `staff_leaf`; staves from level 6 `staff_rune`; wooden_buckler `shield_round`; hide_bound_shield `shield_hide`; beacon_shield `shield_crest`; foci from level 6 `focus_orb`; leather_cap `cap`; helms from level 14 `helm_full`; wolfhide_hood `hood_fur`; quilted_vest `chest_quilt`;
  wolfrunner_boots `boots_fur`; hide_leggings and leggings of leather tiers `legs_hide`; strong and grand potions `*_big`; wolf_pelt, dusk_pelt `pelt`; longear_fur `fur`; axes `axe`, war hammer `hammer`.
- Line icons to add to `ui/icons.ts` (paths in `LINE`, `parts.js`): `scales`, `purse`, `speech`, `leave`, `blade`, `flask`, `mug`, `crossed`, `lantern`, `undo`, `check`, `up`, `down`, `same`, `pin`, `eye`, `arrow`, `clock`; for the role shield use the shield path there. Window button „Úkoly“: scroll with a seal (path in `_tools/hudcap.mjs`).

## 17. Files, budget, browsers

- Images to ship: `leaf-paper.webp` 5 kB, `iron-plate.webp` 20 kB, `leaf-edge.webp` 2 kB. Seeded noise from `_tools/build-assets.mjs` (own work, CC0). Give them a recipe and entries in `content/assets.yaml` with evidence, group `region`. Nothing else: portraits are live, the map is the atlas picture.
- **CSP:** no `style` attributes, no `innerHTML`; numbers through `style.setProperty`; masks and pictures same-origin. The reference ran in all 38 states under the header of `apps/client/nginx/server.conf` without a violation.
- **No `filter`, `backdrop-filter`, `mix-blend-mode`** in these windows. `clip-path` only on the pennant and the pointer. The torn edge is `-webkit-mask-box-image` (Chrome and Safari); Firefox shows a straight edge, that is fine.
- Measured in Chrome headless, 1280 × 720, script + layout, without the 3D world: open shop 4.8 ms (1 047 nodes), pick a row 1.4 ms, open dialogue 0.8 ms, open Úkoly 1.3 ms. Budget in the game: open ≤ 16 ms, pick ≤ 4 ms, main fps ≤ 5 % lower with a window open.
- **Safari:** eight states rendered with the system WebKit look the same (`shots/webkit/`). Still to be measured in the game: frame rate over the running world and `Alt`.
- Low quality: no canvas in the niche, no sway, no falling leaves; textures stay.

**Optional, half an hour:** the character window and skill book of M4.14 join the family by using `.rl-frame__plate`, the corners and `.rl-tab` instead of their flat dark glass. Do it only with both windows checked at the five sizes.

## 18. Do and don't

| Do                                                                                                                    | Don't                                                  |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| say the reason inside the off button                                                                                  | grey button without a word                             |
| keep the frame where it is                                                                                            | resize or re-centre between pages                      |
| show one chip and the table                                                                                           | several chips in a row                                 |
| ask only for what cannot be undone                                                                                    | „Opravdu?“ for common things                           |
| undo in one click                                                                                                     | history dialogs                                        |
| leave a short list short, larger rows                                                                                 | empty shelves, filler boxes                            |
| write „Koupit 5× 200“                                                                                                 | „Potvrdit“, „OK“                                       |
| use a colour for one meaning: gold = main action and money, turquoise = contracts and focus, green/red = better/worse | decorative colour, full canopies, wood, blur, sparkles |

## 19. Check before merge

1. Pictures at the five sizes of §5 for: rows with 1, 3 and 6 choices, offer, hand-in with 2 and 5 cards, shop with 3 and 24 items, too poor, locked, question, busy, bought, sold, sale list, empty and full buy-back, bag tab, Úkoly in all tabs, empty, tracker with 1, 4 and folded, completion.
2. Longest names: „Rukavice z pavoučího hedvábí“, „Silný léčivý odvar“, „Vzácný lov: Jednooký šedohřbet“, „Strážce, který odešel“, money 1 234 567.
3. Port `_tools/flow.mjs` (49 checks) as unit and E2E tests: at least selected states, focus after each action, double click = one purchase, `Esc` order, question focus on cancel, quest materials unticked, zero animations with reduced motion.
4. HP bar, action bar and chat input free at every size; a hit closes the window.
5. With the keyboard only: talk, buy, equip, sell, undo, accept, hand in with a choice, track, abandon.

## 20. Not included

Search or sorting in the shop, bank, trade between players, haggling, repair, voice, facial animation, a phone layout, own skins per town, sounds of single NPCs, a tutorial for the windows, drag and drop as a requirement. In the reference the map button, the region filter and the tracker clicks have no effect, server refusals, a full bag and an expired buy-back entry
are described in §9 but not drawn (use the reason line), and `I` does nothing.
