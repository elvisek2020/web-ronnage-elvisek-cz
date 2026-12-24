# Síň slávy (M4.19)

> Část klienta a jedna trasa HTTP API, ne modul simulace. Rozhodnutí: [ADR 0065](../adr/0065-hall-of-fame.md), zadání:
> [docs/milestones/M4.19.md](../milestones/M4.19.md) §7. Díly okna: [client-ledger.md](client-ledger.md).

Okno „Síň slávy“ z herní nabídky ukazuje nejlepší živé postavy hráčů na třech záložkách: Zkušenost, Úkoly
(bez denních zakázek), Objevy. Vlastní postava je vidět vždy, i když je mimo prvních padesát.

## Soubory

| Kde      | Soubor                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| Protokol | `packages/protocol/src/hall-of-fame.ts` (tvar odpovědi, `HALL_OF_FAME_LIMITS`: 50 řádků, 60 s)                  |
| Server   | `src/fame/service.ts` (mezipaměť, pořadí), `src/http/hall-of-fame-routes.ts`, `src/persistence/hall-of-fame.ts` |
| Klient   | `fame/fame-model.ts` (čisté: řádky a věta pod seznamem), `ui/fame/fame-window.ts`, `ui/fame/fame.css`           |
| Napojení | `App.openHallOfFame`, položka v `ui/game-menu.ts` (`data-testid="menu-hall-of-fame"`), `ApiClient.hallOfFame`   |
| Texty    | `content/i18n/cs.fame.yaml`, povinné klíče `tools/content-build/src/fame-i18n-keys.ts`                          |

## Server

- `GET /api/hall-of-fame?character=<uuid>`: Bearer (token bota = 401), ověřený e-mail (jinak 403 `email_not_verified` jako
  u postav: jména hráčů vidí jen ten, kdo smí hrát), 20 za minutu na účet, špatné id = 400.
- **Jeden dotaz nejvýš za 60 s** pro všechny; kdo přijde během něj, čeká na tentýž. Když selže, platí stará čísla
  (`ageS` roste) a databáze se zkusí znovu nejdřív za 10 s. Bez jediného úspěšného čtení je odpověď 500.
- Pořadí počítá server v paměti: zkušenost podle úrovně a XP, ostatní podle počtu. **Stejný výsledek = stejné místo**
  (1, 2, 2, 4); mezi stejnými stojí dřív ten s vyšší úrovní. Kdo nemá žádný úkol nebo objev, v té síni není.
- Chybí boti, zabanované účty a smazané postavy, správci hry ne. `own` dostane jen majitel postavy; id účtu ani postavy
  z procesu nikdy neodejde.

## Okno

- Překryv nad herní nabídkou, `Esc` i křížek se vrátí do ní. Žádná klávesa. Server se ptá jednou za otevření, po chybě
  je tu „Zkusit znovu“.
- Rám a list jsou z `ui/ledger`. Protože nestojí v `.hud__character-slot`, je místností `rl-room` **sám překryv**
  (`fame.css`), takže velikosti písma a rozložení se přepínají stejně jako u obchodu.
- Místa 1–3 mají věnec (`wreath` z `ui/quests/completion.ts`: zlatý, světlý, zelený). Vlastní řádek leží na zeleném plátně
  a při posouvání zůstává u kraje seznamu (`position: sticky`); mimo prvních padesát je pod seznamem.
- Věta pod seznamem říká vlastní místo, nebo proč ho postava nemá (nová postava, žádný úkol, žádný objev, zatím jediná).
- „Čísla se obnovují zhruba jednou za minutu“ stojí v okně vždy. `ageS` z odpovědi okno neukazuje: je to jen stáří dotazu, postava
  ve hře se ukládá také jednou za minutu.
- Šipky ←/→ přepínají záložky, seznam se posouvá klávesnicí (`tabindex`).

## Testy

`apps/server/test/hall-of-fame.test.ts` (pořadí, mezipaměť, selhání), `http-hall-of-fame.test.ts`, `hall-of-fame.db.test.ts`
(koho dotaz bere), `fame/fame-model.test.ts`, `ui/fame/fame-window.test.ts`, pravidla stylu `ui/ledger/ledger-css.test.ts`.
