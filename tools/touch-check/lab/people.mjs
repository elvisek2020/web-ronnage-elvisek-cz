// Made-up people for „Uživatelé“ in „Správa hry“ (U1, docs/touch-tools.md): the same ones in every run, nobody real, every address at `ronnage.test`.
const DAY_MS = 86_400_000;

const NAMES =
  'Miki Ardena Kvido Bořivoj Květoslava Jindra Vratko Lubka Radovan Zdislava Hynek Drahomíra Vojen Slavěna Čestmír Božka Ota Milada Prokop Ludiše Svatava Tibor Hedva Neklan'.split(
    ' ',
  );
const GUESTS = 'HostTichýRys HostBystráLiška HostMladýJelen HostŠedýVlk HostVeseláVydra'.split(' ');
const WARDEN = ['ridge_mace', 'ridge_shield', 'ridge_helm', 'ridge_armor', 'ridge_leggings'];
const MAGE = ['beacon_staff', 'beacon_cowl', 'beacon_robe', 'beacon_leggings', 'beacon_boots'];
const THINGS = 'strong_healing_draught healing_draught mana_tonic boar_hide alder_root granite_chip dusk_pelt turquoise_ember ember_core road_bread glade_mace barrow_shard weaver_silk'; // prettier-ignore

const plain = (name) => name.toLowerCase().normalize('NFD').replace(/[^a-z]/gu, ''); // prettier-ignore
const uuid = (kind, n) => `${kind}${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;

/** Whoever of them is in the game (`ardena.1`). */
export const PLAYING = { account: uuid('a', 1), character: uuid('c', 10), level: 5 };

/** Things of the content only: what it does not have is left out. */
const lay = (content, names, prefix, step = 1) =>
  names
    .filter((name) => content.items[`item.${name}`])
    .map((name, n) => {
      const { id, stackable } = content.items[`item.${name}`];
      return {
        itemId: id,
        qty: stackable ? 1 + ((n * 37) % 120) : 1,
        slot: `${prefix}:${n * step}`,
      };
    });
const wear = (content, names) =>
  names.flatMap((name) => {
    const item = content.items[`item.${name}`];
    return item?.slot ? [{ itemId: item.id, qty: 1, slot: `equip:${item.slot}` }] : [];
  });

function person(content, now, n, over = {}) {
  const name = NAMES[n % NAMES.length] ?? 'Miki';
  const seen = new Date(now - n * n * 0.21 * DAY_MS - 1_500_000);
  const createdAt = new Date(now - (n * 5.3 + 1) * DAY_MS);
  const things = THINGS.split(' ');
  const character = (k, more = {}) => ({
    id: uuid('c', n * 10 + k),
    name: k === 0 ? name : `${name}${'xyz'[k - 1]}`,
    classId: (n + k) % 2 === 0 ? 'class.warden' : 'class.rune_mage',
    level: Math.max(1, ((n * 7 + 19) % 23) + 1 - k * 4),
    currency: (n * 1373 + 250) % 90_000,
    createdAt,
    updatedAt: seen,
    lastSeenAt: seen,
    deletedAt: null,
    items: [
      ...wear(content, (n + k) % 2 === 0 ? WARDEN : MAGE),
      ...lay(content, things.slice(k * 3), 'bag', 1 + (n % 2)),
    ],
    chest: k === 0 ? lay(content, things.slice(4), 'chest') : null,
    ...more,
  });
  return {
    id: uuid('a', n),
    kind: 'player',
    email: `${plain(name)}.${n}@ronnage.test`,
    emailVerifiedAt: n % 9 === 5 ? null : createdAt,
    role: n === 2 ? 'gm' : 'player',
    createdAt,
    bannedUntil: null,
    sessions: [
      { createdAt: seen, expiresAt: new Date(seen.getTime() + 30 * DAY_MS), revokedAt: null },
    ],
    mutes: [],
    characters: Array.from({ length: (n % 3) + 1 }, (_, k) => character(k)),
    shared: n % 4 === 3 ? null : { currency: 12_500, items: lay(content, things, 'chest', 2) },
    claimEndsAt: null,
    isReported: false,
    ...over,
    ...(n === 1 && {
      characters: [
        ...[character(0), character(1), character(2, { name: 'Bořena' })],
        character(3, {
          id: uuid('c', 19),
          name: 'Kvidonek',
          deletedAt: new Date(now - 9 * DAY_MS),
        }),
      ],
    }),
  };
}

export function madeUpPeople(content, now = Date.now()) {
  const players = NAMES.concat(NAMES.slice(0, 16)).map((_, n) => person(content, now, n));
  const [, , , muted, banned] = players;
  muted.mutes = [{ expiresAt: new Date(now + DAY_MS), revokedAt: null }];
  banned.bannedUntil = new Date(now + 7 * DAY_MS);
  players[7].characters = [];
  players[11].email = 'velmi.dlouha.adresa.ktera.se.do.radku.opravdu.nevejde@nejaka-dlouha-domena.ronnage.test'; // prettier-ignore
  const guests = GUESTS.map((name, n) => {
    const one = person(content, now, n);
    const [first] = one.characters;
    const level = 1 + n * 3;
    return {
      ...{ ...one, id: uuid('b', n), kind: 'guest', emailVerifiedAt: null, role: 'player' },
      ...{ email: `guest-${n}@placeholder.ronnage.test`, shared: null },
      characters: [{ ...first, id: uuid('d', n), name, level, chest: null, currency: level * 40 }],
    };
  });
  return [...players, ...guests];
}

/** The account of whoever looks, with one character. */
export function ownAccount(content, { accountId, email, createdAt, id, name }, now = Date.now()) {
  const one = person(content, now, 0);
  const own = { ...one.characters[0], id, name, createdAt };
  return { ...one, id: accountId, email, createdAt, role: 'admin', characters: [own] };
}
