/**
 * Quest, bag and level messages of a real session (E2E scenario `quest`, production build, PostgreSQL,
 * 23. 12. 2026), in the order they came. Recorded by the M6.1 server writer.
 */
export const SESSION: readonly (readonly [string, unknown])[] = [
  ['self', { entityId: 595 }],
  [
    'inventory',
    {
      revision: 1,
      bagSlots: 40,
      currency: 0,
      items: [
        {
          slot: 'bag:0',
          instanceId: '00000000-0000-4000-8000-000000000000',
          itemId: 'item.healing_draught',
          qty: 2,
        },
        {
          slot: 'equip:right_hand',
          instanceId: '00000000-0000-4000-8000-000000000001',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'equip:left_hand',
          instanceId: '00000000-0000-4000-8000-000000000002',
          itemId: 'item.wooden_buckler',
          qty: 1,
        },
        {
          slot: 'equip:head',
          instanceId: '00000000-0000-4000-8000-000000000003',
          itemId: 'item.leather_cap',
          qty: 1,
        },
      ],
    },
  ],
  ['progress', { level: 1, xp: 0, xpToNext: 100, sp: 0 }],
  [
    'quest_log',
    {
      available: true,
      day: '2026-12-23',
      resetInS: 78778,
      acceptedToday: 0,
      active: [],
      done: [],
      doneToday: [],
    },
  ],
  [
    'quest_rejected',
    {
      action: 'accept',
      reason: 'no_session',
      i18nKey: 'error.quest_no_session',
      questId: 'quest.first_steps',
    },
  ],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'quest.first_steps',
      entry: { questId: 'quest.first_steps', period: '', stage: 0, counts: {} },
    },
  ],
  [
    'quest_rejected',
    {
      action: 'accept',
      reason: 'already_active',
      i18nKey: 'error.quest_already_active',
      questId: 'quest.first_steps',
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.first_steps',
      entry: { questId: 'quest.first_steps', period: '', stage: 0, counts: { a: 1 } },
    },
  ],
  [
    'quest_rejected',
    {
      action: 'turn_in',
      reason: 'wrong_npc',
      i18nKey: 'error.quest_wrong_npc',
      questId: 'quest.first_steps',
    },
  ],
  [
    'inventory_delta',
    {
      revision: 2,
      reason: 'quest_reward',
      upserted: [
        {
          slot: 'bag:0',
          instanceId: '00000000-0000-4000-8000-000000000000',
          itemId: 'item.healing_draught',
          qty: 4,
        },
      ],
      removed: [],
      currency: 5,
      gained: [
        { itemId: 'currency.gold', qty: 5 },
        { itemId: 'item.healing_draught', qty: 2 },
      ],
    },
  ],
  [
    'quest_completed',
    {
      questId: 'quest.first_steps',
      period: '',
      xp: 40,
      sp: 3,
      currency: 5,
      next: 'quest.honey_meadow',
      items: [{ itemId: 'item.healing_draught', qty: 2 }],
    },
  ],
  ['progress', { level: 1, xp: 40, xpToNext: 100, sp: 3 }],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'quest.honey_meadow',
      entry: { questId: 'quest.honey_meadow', period: '', stage: 0, counts: {} },
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.honey_meadow',
      entry: { questId: 'quest.honey_meadow', period: '', stage: 0, counts: { a: 1 } },
    },
  ],
  ['progress', { level: 1, xp: 56, xpToNext: 100, sp: 4 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.honey_meadow',
      entry: { questId: 'quest.honey_meadow', period: '', stage: 0, counts: { a: 2 } },
    },
  ],
  ['progress', { level: 1, xp: 72, xpToNext: 100, sp: 5 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.honey_meadow',
      entry: { questId: 'quest.honey_meadow', period: '', stage: 0, counts: { a: 3 } },
    },
  ],
  ['progress', { level: 1, xp: 88, xpToNext: 100, sp: 6 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.honey_meadow',
      entry: { questId: 'quest.honey_meadow', period: '', stage: 0, counts: { a: 4 } },
    },
  ],
  ['progress', { level: 2, xp: 4, xpToNext: 528, sp: 7 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.honey_meadow',
      entry: { questId: 'quest.honey_meadow', period: '', stage: 0, counts: { a: 5 } },
    },
  ],
  ['progress', { level: 2, xp: 20, xpToNext: 528, sp: 8 }],
  [
    'quest_rejected',
    {
      action: 'turn_in',
      reason: 'busy',
      i18nKey: 'error.quest_busy',
      questId: 'quest.honey_meadow',
    },
  ],
  [
    'inventory_delta',
    {
      revision: 3,
      reason: 'quest_reward',
      upserted: [],
      removed: [],
      currency: 10,
      gained: [{ itemId: 'currency.gold', qty: 5 }],
    },
  ],
  [
    'quest_completed',
    {
      questId: 'quest.honey_meadow',
      period: '',
      xp: 80,
      sp: 7,
      currency: 5,
      next: 'quest.smoke_and_thyme',
      items: [],
    },
  ],
  ['progress', { level: 2, xp: 100, xpToNext: 528, sp: 15 }],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'quest.smoke_and_thyme',
      entry: { questId: 'quest.smoke_and_thyme', period: '', stage: 0, counts: {} },
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.smoke_and_thyme',
      entry: {
        questId: 'quest.smoke_and_thyme',
        period: '',
        stage: 0,
        counts: { a: 1 },
        points: { a: [5] },
      },
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.smoke_and_thyme',
      entry: {
        questId: 'quest.smoke_and_thyme',
        period: '',
        stage: 0,
        counts: { a: 2 },
        points: { a: [5, 3] },
      },
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.smoke_and_thyme',
      entry: {
        questId: 'quest.smoke_and_thyme',
        period: '',
        stage: 0,
        counts: { a: 3 },
        points: { a: [5, 3, 0] },
      },
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.smoke_and_thyme',
      entry: {
        questId: 'quest.smoke_and_thyme',
        period: '',
        stage: 0,
        counts: { a: 4 },
        points: { a: [5, 3, 0, 1] },
      },
    },
  ],
  [
    'inventory_delta',
    {
      revision: 4,
      reason: 'quest_reward',
      upserted: [
        {
          slot: 'bag:0',
          instanceId: '00000000-0000-4000-8000-000000000000',
          itemId: 'item.healing_draught',
          qty: 6,
        },
        {
          slot: 'bag:1',
          instanceId: '00000000-0000-4000-8000-000000000004',
          itemId: 'item.mana_tonic',
          qty: 1,
        },
      ],
      removed: [],
      currency: 15,
      gained: [
        { itemId: 'currency.gold', qty: 5 },
        { itemId: 'item.healing_draught', qty: 2 },
        { itemId: 'item.mana_tonic', qty: 1 },
      ],
    },
  ],
  [
    'quest_completed',
    {
      questId: 'quest.smoke_and_thyme',
      period: '',
      xp: 120,
      sp: 10,
      currency: 5,
      next: 'quest.wolves_beyond_ford',
      items: [
        { itemId: 'item.healing_draught', qty: 2 },
        { itemId: 'item.mana_tonic', qty: 1 },
      ],
    },
  ],
  ['progress', { level: 2, xp: 220, xpToNext: 528, sp: 25 }],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 0, counts: {} },
    },
  ],
  [
    'quest_update',
    {
      change: 'stage',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1 } },
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 1 } },
    },
  ],
  ['progress', { level: 2, xp: 260, xpToNext: 528, sp: 28 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 2 } },
    },
  ],
  ['progress', { level: 2, xp: 300, xpToNext: 528, sp: 31 }],
  ['self', { entityId: 614 }],
  [
    'quest_log',
    {
      available: false,
      day: '2026-12-23',
      resetInS: 78694,
      acceptedToday: 0,
      active: [],
      done: [],
      doneToday: [],
    },
  ],
  [
    'inventory',
    {
      revision: 4,
      bagSlots: 40,
      currency: 15,
      items: [
        {
          slot: 'bag:0',
          instanceId: '00000000-0000-4000-8000-000000000000',
          itemId: 'item.healing_draught',
          qty: 6,
        },
        {
          slot: 'bag:1',
          instanceId: '00000000-0000-4000-8000-000000000004',
          itemId: 'item.mana_tonic',
          qty: 1,
        },
        {
          slot: 'equip:right_hand',
          instanceId: '00000000-0000-4000-8000-000000000001',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'equip:left_hand',
          instanceId: '00000000-0000-4000-8000-000000000002',
          itemId: 'item.wooden_buckler',
          qty: 1,
        },
        {
          slot: 'equip:head',
          instanceId: '00000000-0000-4000-8000-000000000003',
          itemId: 'item.leather_cap',
          qty: 1,
        },
      ],
    },
  ],
  ['progress', { level: 2, xp: 300, xpToNext: 528, sp: 31 }],
  [
    'quest_log',
    {
      available: true,
      day: '2026-12-23',
      resetInS: 78694,
      acceptedToday: 0,
      active: [
        { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 2 } },
      ],
      done: ['quest.first_steps', 'quest.honey_meadow', 'quest.smoke_and_thyme'],
      doneToday: [],
    },
  ],
  ['self', { entityId: 615 }],
  [
    'quest_log',
    {
      available: false,
      day: '2026-12-23',
      resetInS: 78691,
      acceptedToday: 0,
      active: [],
      done: [],
      doneToday: [],
    },
  ],
  [
    'inventory',
    {
      revision: 4,
      bagSlots: 40,
      currency: 15,
      items: [
        {
          slot: 'bag:0',
          instanceId: '00000000-0000-4000-8000-000000000000',
          itemId: 'item.healing_draught',
          qty: 6,
        },
        {
          slot: 'bag:1',
          instanceId: '00000000-0000-4000-8000-000000000004',
          itemId: 'item.mana_tonic',
          qty: 1,
        },
        {
          slot: 'equip:right_hand',
          instanceId: '00000000-0000-4000-8000-000000000001',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'equip:left_hand',
          instanceId: '00000000-0000-4000-8000-000000000002',
          itemId: 'item.wooden_buckler',
          qty: 1,
        },
        {
          slot: 'equip:head',
          instanceId: '00000000-0000-4000-8000-000000000003',
          itemId: 'item.leather_cap',
          qty: 1,
        },
      ],
    },
  ],
  ['progress', { level: 2, xp: 300, xpToNext: 528, sp: 31 }],
  [
    'quest_log',
    {
      available: true,
      day: '2026-12-23',
      resetInS: 78691,
      acceptedToday: 0,
      active: [
        { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 2 } },
      ],
      done: ['quest.first_steps', 'quest.honey_meadow', 'quest.smoke_and_thyme'],
      doneToday: [],
    },
  ],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 3 } },
    },
  ],
  ['progress', { level: 2, xp: 340, xpToNext: 528, sp: 34 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 4 } },
    },
  ],
  ['progress', { level: 2, xp: 380, xpToNext: 528, sp: 37 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 5 } },
    },
  ],
  ['progress', { level: 2, xp: 420, xpToNext: 528, sp: 40 }],
  [
    'quest_update',
    {
      change: 'progress',
      questId: 'quest.wolves_beyond_ford',
      entry: { questId: 'quest.wolves_beyond_ford', period: '', stage: 1, counts: { a: 1, b: 6 } },
    },
  ],
  ['progress', { level: 2, xp: 460, xpToNext: 528, sp: 43 }],
  [
    'inventory_delta',
    {
      revision: 5,
      reason: 'gm_grant',
      upserted: [
        {
          slot: 'bag:2',
          instanceId: '00000000-0000-4000-8000-000000000005',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:3',
          instanceId: '00000000-0000-4000-8000-000000000006',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:4',
          instanceId: '00000000-0000-4000-8000-000000000007',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:5',
          instanceId: '00000000-0000-4000-8000-000000000008',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:6',
          instanceId: '00000000-0000-4000-8000-000000000009',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:7',
          instanceId: '00000000-0000-4000-8000-000000000010',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:8',
          instanceId: '00000000-0000-4000-8000-000000000011',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:9',
          instanceId: '00000000-0000-4000-8000-000000000012',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:10',
          instanceId: '00000000-0000-4000-8000-000000000013',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:11',
          instanceId: '00000000-0000-4000-8000-000000000014',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:12',
          instanceId: '00000000-0000-4000-8000-000000000015',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:13',
          instanceId: '00000000-0000-4000-8000-000000000016',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:14',
          instanceId: '00000000-0000-4000-8000-000000000017',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:15',
          instanceId: '00000000-0000-4000-8000-000000000018',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:16',
          instanceId: '00000000-0000-4000-8000-000000000019',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:17',
          instanceId: '00000000-0000-4000-8000-000000000020',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:18',
          instanceId: '00000000-0000-4000-8000-000000000021',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:19',
          instanceId: '00000000-0000-4000-8000-000000000022',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:20',
          instanceId: '00000000-0000-4000-8000-000000000023',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:21',
          instanceId: '00000000-0000-4000-8000-000000000024',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:22',
          instanceId: '00000000-0000-4000-8000-000000000025',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:23',
          instanceId: '00000000-0000-4000-8000-000000000026',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:24',
          instanceId: '00000000-0000-4000-8000-000000000027',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:25',
          instanceId: '00000000-0000-4000-8000-000000000028',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:26',
          instanceId: '00000000-0000-4000-8000-000000000029',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:27',
          instanceId: '00000000-0000-4000-8000-000000000030',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:28',
          instanceId: '00000000-0000-4000-8000-000000000031',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:29',
          instanceId: '00000000-0000-4000-8000-000000000032',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:30',
          instanceId: '00000000-0000-4000-8000-000000000033',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:31',
          instanceId: '00000000-0000-4000-8000-000000000034',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:32',
          instanceId: '00000000-0000-4000-8000-000000000035',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:33',
          instanceId: '00000000-0000-4000-8000-000000000036',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:34',
          instanceId: '00000000-0000-4000-8000-000000000037',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:35',
          instanceId: '00000000-0000-4000-8000-000000000038',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:36',
          instanceId: '00000000-0000-4000-8000-000000000039',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:37',
          instanceId: '00000000-0000-4000-8000-000000000040',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:38',
          instanceId: '00000000-0000-4000-8000-000000000041',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
        {
          slot: 'bag:39',
          instanceId: '00000000-0000-4000-8000-000000000042',
          itemId: 'item.oak_cudgel',
          qty: 1,
        },
      ],
      removed: [],
      gained: [{ itemId: 'item.oak_cudgel', qty: 38 }],
    },
  ],
  [
    'quest_rejected',
    {
      action: 'turn_in',
      reason: 'bag_full',
      i18nKey: 'error.quest_bag_full',
      questId: 'quest.wolves_beyond_ford',
      params: { slots: 1 },
    },
  ],
  ['inventory_delta', { revision: 6, reason: 'destroy', upserted: [], removed: ['bag:2'] }],
  [
    'inventory_delta',
    {
      revision: 7,
      reason: 'quest_reward',
      upserted: [
        {
          slot: 'bag:2',
          instanceId: '00000000-0000-4000-8000-000000000043',
          itemId: 'item.iron_studded_club',
          qty: 1,
        },
      ],
      removed: [],
      currency: 25,
      gained: [
        { itemId: 'currency.gold', qty: 10 },
        { itemId: 'item.iron_studded_club', qty: 1 },
      ],
    },
  ],
  [
    'quest_completed',
    {
      questId: 'quest.wolves_beyond_ford',
      period: '',
      xp: 300,
      sp: 25,
      currency: 10,
      next: 'quest.what_scares_wolves',
      items: [{ itemId: 'item.iron_studded_club', qty: 1 }],
    },
  ],
  ['progress', { level: 3, xp: 232, xpToNext: 1397, sp: 68 }],
  [
    'quest_rejected',
    {
      action: 'accept',
      reason: 'not_today',
      i18nKey: 'error.quest_not_today',
      questId: 'contract.wolf_watch',
    },
  ],
  [
    'quest_rejected',
    {
      action: 'accept',
      reason: 'not_today',
      i18nKey: 'error.quest_not_today',
      questId: 'contract.weaver_nests',
    },
  ],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'contract.boar_fields',
      entry: { questId: 'contract.boar_fields', period: '2026-12-23', stage: 0, counts: {} },
    },
  ],
  [
    'quest_rejected',
    {
      action: 'accept',
      reason: 'level_too_low',
      i18nKey: 'error.quest_level_too_low',
      questId: 'contract.stone_road',
      params: { level: 4 },
    },
  ],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'contract.market_furs',
      entry: { questId: 'contract.market_furs', period: '2026-12-23', stage: 0, counts: {} },
    },
  ],
  ['quest_update', { change: 'abandoned', questId: 'contract.boar_fields', entry: null }],
  [
    'quest_update',
    {
      change: 'accepted',
      questId: 'contract.boar_fields',
      entry: { questId: 'contract.boar_fields', period: '2026-12-23', stage: 0, counts: {} },
    },
  ],
];
