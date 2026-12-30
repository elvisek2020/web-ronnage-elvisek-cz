// What happens in the shots of the real game (docs/trailer-tools.md). Everybody is moved by keys, like a player would.

/** The gear of a warden who has just learnt to live in the valley: level 3, everything from here. */
const VALLEY_WARDEN = [
  'item.iron_studded_club',
  'item.hide_bound_shield',
  'item.wolfhide_hood',
  'item.boarhide_jerkin',
  'item.hide_leggings',
  'item.hide_gloves',
  'item.wolfrunner_boots',
];

/** The clothes of the last keeper and what the ninth voice left: the finest there is at level 20. */
const KEEPER = ['item.keeper_leggings', 'item.keeper_gloves', 'item.keeper_boots'];
const KEEPER_WARDEN = [
  ...['item.keeper_helm', 'item.keeper_armor', ...KEEPER],
  ...['item.ninth_voice_mace', 'item.ninth_voice_shield'],
];
const KEEPER_MAGE = [
  ...['item.keeper_cowl', 'item.keeper_robe', ...KEEPER],
  ...['item.ninth_voice_staff', 'item.ninth_voice_focus'],
];
const WARDEN = { name: 'Radovan', classId: 'class.warden', level: 20, wears: KEEPER_WARDEN };
const MAGE = { name: 'Světlana', classId: 'class.rune_mage', level: 20, wears: KEEPER_MAGE };

/** Waits until the nearest creature of a kind begins one of these skills, then `after` ms more. False = it never did. */
async function whenCasts({ ask, wait }, kind, { x, z }, skills, { after = 0, most = 20_000 } = {}) {
  for (let ms = 0; ms < most; ms += 60) {
    const one = await ask(`return lab.creature('${kind}', { x: ${x}, z: ${z} })`);
    if (one && skills.includes(one.casting)) {
      await wait(after);
      return true;
    }
    await wait(60);
  }
  return false;
}
/** A skill of the second page of the bar. */
async function pressShift({ down, press, up }, code) {
  await down('ShiftLeft');
  await press(code);
  await up('ShiftLeft');
}

/** The fire bowl on the top of Černá Hláska. */
const BOWL = { x: 746, z: 603 };
/** Nobody wakes up on a rock without a way: whoever fights there is put there once he is in the world. */
const upThere = ({ ask, entity }) =>
  ask(
    `(await lab.room()).sim.enqueue({ type: 'gm.teleport', actor: null, payload: { entity: ${entity}, x: 744.6, z: 605.2 } }); return 1`,
  );
const lastEmber = (lab, id) => lab.control(`return lab.busy(${id}, 'quest.last_ember', 1)`);

export const SCENES = {
  12: {
    name: 'Vlci v Kotlině',
    sky: { hour: 0.43, weather: 'clear', biome: 'valley' },
    hero: {
      ...{ name: 'Radovan', classId: 'class.warden', level: 3, wears: VALLEY_WARDEN },
      at: { x: 203, z: 56 },
    },
    // Towards Lipovec; the fight runs from the right to the left, so one sees both sides of it.
    camera: { look: 270, tilt: 11, dist: 6.8 },
    // Everybody else out of the picture, behind the camera.
    clear: { x: 195, z: 60, radius: 60, to: [240, 70], stay: ['mob.grey_wolf'] },
    creatures: [
      [
        'mob.grey_wolf',
        [
          [191.5, 65, 45],
          [194, 69, 0],
          [189.5, 68.5, 60],
        ],
      ],
    ],
    seconds: 8.5,
    async play({ press, down, up, wait }) {
      await down('KeyW');
      await down('KeyA');
      await wait(900);
      await press('Tab');
      await wait(120);
      await up('KeyA');
      await up('KeyW');
      await press('KeyE');
      await wait(500);
      await press('Digit3');
      await wait(1500);
      await press('Digit1');
      await wait(2600);
      await press('Digit2');
    },
  },
  13: {
    name: 'Mág sesílá kouzlo',
    sky: { hour: 0.71, weather: 'clear', biome: 'crow_cliffs' },
    hud: false,
    hero: { ...MAGE, at: { x: 748, z: 1452 } },
    // The enemies on the left, so one sees where the spell lands.
    camera: { look: 326, tilt: 11, dist: 5.4 },
    clear: { x: 750, z: 1450, radius: 80, to: [860, 1300], stay: ['mob.gale_wolf'] },
    creatures: [
      [
        'mob.gale_wolf',
        [
          [737.5, 1457.5, 120],
          [736, 1454, 120],
          [739, 1461, 120],
        ],
      ],
    ],
    seconds: 11,
    async play(world) {
      const { press, wait } = world;
      await press('Tab');
      await wait(150);
      await press('Digit5');
      await wait(3200);
      await pressShift(world, 'Digit1');
      await wait(2300);
      await press('Digit3');
      await wait(1200);
      await press('Digit1');
    },
  },
  14: {
    name: 'Úskok z oranžové plochy',
    sky: { hour: 0.6, weather: 'clear', biome: 'highland' },
    hud: false,
    hero: { ...WARDEN, at: { x: 953, z: 399 } },
    camera: { look: 270, tilt: 14, dist: 9 },
    clear: { x: 944, z: 398, radius: 60, to: [1000, 350], stay: ['mob.stoneback_colossus'] },
    creatures: [['mob.stoneback_colossus', [[943, 398.5, 90]]]],
    seconds: 16,
    async play(world) {
      const { press, hold, wait } = world;
      await press('Tab');
      await wait(150);
      await press('KeyE');
      const stomp = ['skill.ground_stomp'];
      await whenCasts(world, 'mob.stoneback_colossus', { x: 943, z: 398 }, stomp, { after: 550 });
      await hold('KeyS', 1150);
      await wait(1500);
      await press('KeyE');
    },
  },
  15: {
    name: 'Přerušené sesílání',
    sky: { hour: 0.45, weather: 'clear', biome: 'barrow_vale' },
    hero: { ...WARDEN, at: { x: 668, z: 1001 } },
    camera: { look: 172, tilt: 12, dist: 5.6 },
    clear: { x: 662, z: 990, radius: 60, to: [760, 1010], stay: ['mob.ash_smoker'] },
    creatures: [['mob.ash_smoker', [[663, 990, 0]]]],
    seconds: 14,
    async play(world) {
      const { press, wait } = world;
      await press('Tab');
      await wait(150);
      await press('KeyE');
      await whenCasts(world, 'mob.ash_smoker', { x: 663, z: 990 }, ['skill.ash_smoke'], {
        after: 900,
      });
      await press('Digit6');
      await wait(1500);
      await press('Digit1');
    },
  },
  16: {
    name: 'Popeláři u ohně',
    sky: { hour: 0.88, weather: 'clear', biome: 'ash_waste' },
    hud: false,
    hero: { ...WARDEN, at: { x: 660, z: 648 } },
    // Past the pile of wood, the fire on the right and the volcano behind it.
    camera: { look: 62, tilt: 11, dist: 5.6 },
    clear: { x: 672, z: 656, radius: 70, to: [600, 700], stay: [] },
    creatures: [
      ['mob.ash_shieldbearer', [[673.5, 651.5, 270]]],
      ['mob.ash_stoker', [[674.5, 648.5, 260]]],
      ['mob.ash_brander', [[677.5, 653, 270]]],
      ['mob.ash_master', [[676.5, 650, 270]]],
    ],
    seconds: 13,
    async play(world) {
      const { press, down, up, wait } = world;
      await down('KeyW');
      await wait(900);
      await press('Tab');
      await up('KeyW');
      await press('KeyE');
      await wait(1500);
      await press('Digit3');
      await wait(1400);
      await press('Digit9');
      await wait(1800);
      await press('Digit1');
      await wait(1500);
      await press('Digit4');
    },
  },
  17: {
    name: 'Družina tří',
    sky: { hour: 0.42, weather: 'clear', biome: 'crow_cliffs' },
    hero: { ...WARDEN, at: { x: 966, z: 1461 } },
    friends: [
      { ...MAGE, at: { x: 976, z: 1467 } },
      { ...MAGE, name: 'Bohdan', at: { x: 955, z: 1464 } },
    ],
    camera: { look: 345, tilt: 16, dist: 14 },
    clear: { x: 966, z: 1470, radius: 70, to: [900, 1390], stay: ['mob.storm_aurochs'] },
    creatures: [['mob.storm_aurochs', [[964, 1472, 180]]]],
    seconds: 14,
    async play({ press, wait, friends }) {
      await press('Tab');
      await wait(120);
      await press('KeyE');
      await wait(1300);
      await press('Digit3');
      for (const { hands } of friends) {
        await hands.press('Tab');
        await wait(150);
        await hands.press('Digit5');
      }
      await wait(1100);
      await press('Digit1');
      await wait(1700);
      for (const { hands } of friends) await hands.press('Digit3');
      await wait(700);
      await press('Digit9');
      await wait(900);
      for (const { hands } of friends) await hands.press('Digit1');
      await wait(1200);
      for (const { hands } of friends) await pressShift(hands, 'Digit1');
      await press('Digit4');
    },
  },
  18: {
    name: 'Pan domácí na mělčině',
    sky: { hour: 0.6, weather: 'clear', biome: 'tide_flats', sea: 'flood' },
    hud: false,
    hero: { ...WARDEN, level: 23, at: { x: 437, z: 1793 } },
    camera: { look: 185, tilt: 12, dist: 11 },
    tall: { dist: 14.5 },
    seconds: 18,
    async play(world) {
      const { press, hold, wait } = world;
      await press('Tab');
      await wait(150);
      await press('KeyE');
      await wait(2200);
      await press('Digit1');
      const claw = ['skill.landlord_claw', 'skill.landlord_barrel'];
      await whenCasts(world, 'mob.landlord', { x: 436, z: 1782 }, claw, { after: 500 });
      await hold('KeyD', 1200);
      await wait(900);
      await press('KeyE');
      await wait(1500);
      await press('Digit1');
    },
  },
  19: {
    name: 'Strážce na vrcholu Hlásky',
    sky: { hour: 0.93, weather: 'clear', biome: 'ash_waste' },
    hud: false,
    hero: { ...WARDEN, at: { x: 741, z: 610 }, before: lastEmber },
    camera: { look: 40, tilt: 12, dist: 6.4 },
    ready: upThere,
    seconds: 22,
    async play(world) {
      const { press, hold, wait } = world;
      await press('KeyF');
      await wait(5200);
      await press('Tab');
      await wait(150);
      await press('KeyE');
      const blows = ['skill.kept_sweep', 'skill.kept_spark'];
      await whenCasts(world, 'mob.kept_flame', BOWL, blows, { after: 550 });
      await hold('KeyS', 1000);
      await wait(1200);
      await press('KeyE');
      await wait(1600);
      await press('Digit1');
    },
  },
  20: {
    name: 'Strážce kleká',
    sky: { hour: 0.93, weather: 'clear', biome: 'ash_waste' },
    hud: false,
    hero: { ...WARDEN, at: { x: 741, z: 610 }, before: lastEmber },
    camera: { look: 40, tilt: 11, dist: 5.4 },
    async ready(world) {
      const { press, wait } = world;
      await upThere(world);
      await wait(4000);
      await press('KeyF');
      await wait(5500);
      await press('Tab');
      await wait(150);
      await press('KeyE');
    },
    rest: 0,
    seconds: 9,
    async play({ ask, press, wait }) {
      await wait(1200);
      await ask(`const one = await lab.creature('mob.kept_flame', { x: 746, z: 603 });
        await lab.weaken(one.entity, 0.01); return 1`);
      await press('Digit1');
    },
  },
  23: {
    name: 'S Toníkem na cestě',
    sky: { hour: 0.66, weather: 'clear', biome: 'lake' },
    hud: false,
    hero: {
      ...{ ...WARDEN, level: 8, at: { x: 356, z: 492 } },
      wears: [
        'item.guild_armor',
        'item.guild_leggings',
        'item.guild_gloves',
        'item.guild_boots',
        'item.guild_mace',
        'item.guild_shield',
      ],
      before: (lab, id) => lab.control(`return lab.companion(${id})`),
    },
    camera: { look: 90, tilt: 10, dist: 6.5 },
    tall: { look: 65, dist: 12.5 },
    clear: { x: 380, z: 470, radius: 80, to: [300, 560] },
    async ready({ ask, entity, press, wait }) {
      await ask(
        `(await lab.room()).sim.enqueue({ type: 'companions.order', actor: ${entity}, payload: { do: 'whistle' } }); return 1`,
      );
      await press('KeyR');
      await wait(9000);
    },
    seconds: 10,
    async play({ down, hold, up }) {
      // At a slant to the camera, so his friend does not walk in front of him.
      await down('KeyA');
      await hold('KeyW', 9500);
      await up('KeyA');
    },
  },
};
