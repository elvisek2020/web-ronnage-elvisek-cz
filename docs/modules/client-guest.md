# Hrát jako host: klient (G1)

Kdo přijde poprvé, stiskne „Hrát“, vybere povolání a je ve světě. Rozhodnutí [ADR 0098](../adr/0098-a-guest-is-an-account-without-a-password.md), milník a kontrakty
[G1](../milestones/G1.md). Tady je jen to, co dělá klient.

**Host je obyčejný přihlášený účet.** Svět, lobby, nastavení i ukládání o něm nevědí. Liší se jen obrazovky kolem a pár míst ve hře.

## Kde to je

| Co                                                                                         | Kde                                                                |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| všechny cesty hosta, otázky, kdo teď je                                                    | `session/guest-flow.ts` (`GuestFlow`)                              |
| „Jak chceš hrát?“                                                                          | `ui/screens/entry-screen.ts`, obrazovka `entry`                    |
| první postava bez jména                                                                    | `ui/lobby/create-view.ts` (`guest`), obrazovka `guest_new`         |
| lobby s rámečkem „Založit účet“                                                            | `ui/lobby/select-view.ts` (`register`)                             |
| registrace hosta, „Potvrď e-mail“ hosta                                                    | `ui/screens/auth-screen.ts`, `verify-screen.ts` (volba `guest`)    |
| „Vyber si jméno“                                                                           | `ui/screens/name-character-dialog.ts`                              |
| otázka před přihlášením a odhlášením                                                       | `ui/question-dialog.ts`, `ui/logout-dialog.ts`                     |
| styly                                                                                      | `ui/screens/guest.css`                                             |
| co obrazovky mimo `app.ts` od aplikace potřebují; obnova hesla a odkaz z e-mailu (i hráčů) | `session/shell-host.ts`, `session/reset-flow.ts`, `verify-flow.ts` |

## Cesta

1. **„Hrát“** vede na `entry`, když `meta.guests` je (na telefonu poprvé přes [uvítání](client-phone.md#uvítání)). Server bez hostů má za „Hrát“ rovnou formulář jako dřív. `guests.open` false = místo prvního tlačítka věta. Stav dveří
   obnovuje každé otevření titulní obrazovky.
2. **Vytvoření** posílá `POST /api/guest` až po jednom pokusu o obnovení relace: mezitím se mohla přihlásit jiná karta a nový host by jí vzal cookie. V ikoně na ploše iPadu
   `icon_sign_in` znamená „nikdo tu není“, ne chybu. Vyčerpaný denní limit adresy (429 na hodiny) řekne `error.guest_limit`, ne „příliš mnoho pokusů“.
3. **„Založit účet“** (titul, lobby, herní nabídka místo „Zpětné vazby“) otevře formulář, nebo obrazovku odkazu, který je na cestě (`pendingEmail`). Host na ní nečeká:
   první tlačítko je „Hrát dál jako host“. „Změnit e-mail“ má adresu předvyplněnou, minuta mezi e-maily běží dál i po odchodu z obrazovky a odmítnutá zpráva řekne,
   za jak dlouho půjde další (`ui.guest.mail_wait`, `mail_limit`). Prošlý odkaz při „Poslat znovu“ otevře formulář s důvodem.
4. **Kdo je teď?** Odkaz se dá otevřít v jakémkoli prohlížeči, takže se klient ptá (`recheck`, `GET /api/auth/me`) při každém lobby, titulu a „Založit účet“. Hráče se neptá nikdy.
   Když se z něj stal hráč, lobby řekne „Hotovo, postava už patří k tvému účtu.“
5. **Jméno** chce lobby při „Vstoupit do světa“ od hráče, jehož postava má `nameGiven`. Postava ale může být ještě ve světě
   (409 `character_online`): chvíli po boji, nebo dokud hra běží v první kartě, protože odkaz z e-mailu se otevírá v nové. Dialog řekne obojí a dokud je otevřený, zkouší to sám po 8 s;
   server bere jen 10 pokusů za minutu na účet, častější dotaz by skončil na 429.

## Pravidla klíče

- **Hosta odhlásí jen jeho vlastní tlačítko** (červené, s otázkou). `unauthorized` ze světa vrátí do lobby, obnova hesla v témže prohlížeči ho nechá být.
- **Před přihlášením k jinému účtu se klient zeptá**, i v kartě otevřené dřív, než host vznikl: kdo o nikom neví, zkusí před přihlášením a registrací jednou obnovit relaci (`GuestFlow.isHere`).
  „Založit účet“ v takové kartě pak založí účet hostovi, ne nový prázdný, a formulář to od té chvíle říká (`AuthScreenOptions.guest` je dotaz, ne hodnota). Tlačítko, po kterém postava zmizí, je v obou otázkách červené. Špatné heslo nic nestojí, teprve úspěšné přihlášení nahradí cookie.
- **Karta nikdy tiše nezmění majitele:** přinese-li obnovení jiný účet, relace skončí (`error.session_replaced`). Platí i pro hráče.
- Mrtvý odkaz otevřený tam, kde nikdo přihlášený není, přidá větu, že nový pošle jen prohlížeč, ve kterém host hraje.
- Skončí-li klíč hosta, otevře se `entry` s větou `ui.guest.lost`, ne přihlášení: nemá se čím přihlásit. Platí i pro klíč, který skončil během hry (`showSignIn`).
- Kódy 4011, 4012 a 4013 končí jako vyhození správcem: lobby s důvodem, žádný návrat sám od sebe.

## Ve hře

- **Chat** má místo řádku pro psaní větu (`ChatUiOptions.silent`; na iPadu 13″ naležato se vejde celá, na menším je vidět po slovo „účtem“ a podržení řekne celou větu), Enter ho neotevře, nabídka jména má jen blokování a uvítání, které vysvětluje psaní, se nevypíše. Mlčí každý,
  kdo hraje pod daným jménem (`CharacterSummary.nameGiven`), stejně jako na serveru.
- **Totem** ukáže větu a serveru se neptá.
- **iPad:** poznámka o ikoně na ploše hostovi říká, ať si nejdřív založí účet.

## Zkoušky

Trace `client-guest.txt` (všechny cesty výše), `session-manager.test.ts`, `tools/touch-check` scény `guest-*`, E2E `guest`.
