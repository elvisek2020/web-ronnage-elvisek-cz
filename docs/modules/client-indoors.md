# Uvnitř: pod střechou (`apps/client/src/render/atmosphere/indoors.ts`, `features/indoors`, H1)

> Jen obraz a zvuk. Místnost je podlaha mapy, která to o sobě říká (`map.floors[].room`, [maps.md](../maps.md) „Podlahy nad zemí“). Nikdo tu nezná žádný dům jménem, takže Podvěží nebo sklep
> nepotřebují nic než podlahy s `room`. Server ani simulace o místnostech nevědí.

## Co se v místnosti změní

| Co                 | Jak                                                                                                                                      | Kde                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| déšť, světlušky …  | nic nepadá ani nepoletuje, ani světelné paprsky                                                                                          | `atmosphere.ts` (`underSky`)                              |
| lampy              | fond skutečných světel si bere jen lampy místností (`registerRoomLight`), a to i ve dne; venkovní odpočívají, svítily by skrz zeď        | `night-lights.ts`                                         |
| záře luceren venku | zhasne, visela by ve vzduchu před zdí, která se nekreslí                                                                                 | `night-lights.ts`                                         |
| noční barvy        | modré ladění noci a její vybledlost skoro zmizí (`ROOM_KEEPS_WARM`): u krbu má věc barvu ohně                                            | `atmosphere.ts`                                           |
| jmenovky           | co je v jiné místnosti nebo venku, nemá jmenovku, dokud postava není do 6 m (`DOOR_SIGHT_M`). Totéž obráceně: z nádvoří není vidět jméno | `label-layer.ts` (`isNameSeen`), tedy pro každou jmenovku |
| zvuk               | hudba na 45 %, ptáci, řeka a příboj na 15 % (`GameAudio.setIndoors`), plynule za 1,2 s                                                   | `game-audio.ts`                                           |

- Přechod u dveří trvá 0,45 s (`DOOR_S`), po skoku přes mapu nic nečeká.
- Které místnosti zóna má, říká ten, kdo kreslí její domy (`setRooms` v `castle-layer.ts`), kde je postava, ví atmosféra (`followIndoors` každý snímek). Proto to platí i v režimu fotografie.

## Pro ostatní funkce

`INDOORS` (`features/indoors/public.ts`): `room()` = jméno místnosti nebo `null`, `watch(fn)` = každé dveře. Kdo kreslí a potřebuje to v každém snímku, ptá se rovnou `indoorRoom()` a `indoorShare()`.

## Světlo na stěnách

Zdi, podlahy a nábytek hradu mají světlo ohňů a oken spočítané předem ([client-castle.md](client-castle.md) „Světlo v místnostech“). Skutečná světla fondu jsou hlavně pro postavy.

## Pravidla

- Nová lampa pod střechou je `registerRoomLight`, nikdy `registerNightLight`. Její plamen si musí nakreslit ten, kdo ji přidává, záři nemá.
- Co se kreslí jako jmenovka jinak než přes `WorldLabel`, musí se `isNameSeen` zeptat samo.
- Klik zdí projde jako dřív: server výšky ani zdi u rozhovoru nezná, hlídá to jen vzdálenost.

Testy: `indoors.test.ts`, `features/indoors/feature.test.ts`, `game-audio.test.ts` („under a roof“).
