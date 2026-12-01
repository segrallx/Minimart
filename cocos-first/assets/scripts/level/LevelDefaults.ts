import { SLOT_DATA } from '../SlotData.ts';
import { P } from '../simulation/SimulationMath.ts';
import type { Station } from '../simulation/SimulationTypes.ts';
import { CUSTOMER_ACTIVATION_SLOTS } from '../CustomerSpawnRules.ts';
import type { LevelDefinition, UnlockDefinition, WorkerJobDefinition } from './LevelDefinition.ts';

export const PRODUCTS = Object.freeze({
  tomato: {
    name: '番茄',
    color: '#ee4c38',
    price: 1,
  },
  wheat: {
    name: '小麦',
    color: '#e6ba3f',
    price: 1,
  },
  egg: {
    name: '鸡蛋',
    color: '#fff4dc',
    price: 2,
  },
  milk: {
    name: '牛奶',
    color: '#e5f5fc',
    price: 2,
  },
  sauce: {
    name: '番茄酱',
    color: '#cb3e2c',
    price: 3,
  },
  flour: {
    name: '面粉',
    color: '#e9d9b0',
    price: 3,
  },
  bread: {
    name: '面包',
    color: '#c88536',
    price: 5,
  },
});

export const INITIAL_CASH = [-24.6, -22.3].flatMap(
  /** 逐行展开原版开局纸币位置，保持固定排布与稳定编号。 */ (z, row) =>
    [1.6, 3.4, 5.2, 7, 8.8].map(
      /** 为该行每个位置生成独立的一元起始纸币。 */ (x, column) => ({
        id: `initial-cash-${row * 5 + column}`,
        x,
        y: 1.1,
        z,
        value: 1,
      }),
    ),
);

export const CONFIG = {
  speed: 23,
  turnSpeed: 1000,
  radius: 3,
  capacity: 3,
  interactRange: 5.2,
  interactionInterval: 0.05,
  plantRegrow: 1.2000000476837158,
  wheatRegrow: 2,
  customerSpeed: 10,
  customerInterval: 0,
  maxCustomers: null,
  customerPickupInterval: 0.5,
  workerPickupInterval: 0.019999999552965164,
  workerDropOffInterval: 0.019999999552965164,
  workerJobPause: 0.5,
  customerItemWaitTime: 3,
  customerItemPatienceTime: 10,
  goal: 1500,
  gridSize: 2,
  coinPickupInterval: 0.0182,
  coinPickupRange: 5.8,
  coinPickupDelay: 0,
  padRange: 5,
  padDwell: 0.30000001192092896,
  padPaymentInterval: 0.10000000149011612,
  padCashIncreaseInterval: 0.009999999776482582,
  padCashIncreaseDivisor: 1000,
  padCashPaymentSpeedIncrease: 1,
  padCashTailThreshold: 10,
  padCashFlightDuration: 0.45,
};

export const RECONSTRUCTION = {
  version: 1,
  economy: [
    'APK default item prices, base production durations, player stack ',
    'upgrade prices and limits; APK offline StarPath-disabled upgrade gating;',
    ' temporary boosts not implemented',
  ].join(''),
  unlockOrder: 'APK 1.89.5 serialized defaults; remote variants may differ',
  navigation: 'grid A*; original navigation mesh not imported',
  remaining: ['temporary boosts', 'demand pressure quotas', 'offscreen cash-flight optimization'],
};

export const STAGES: UnlockDefinition[] = [
  {
    id: 'cashierA',
    name: '收银台 A',
    cost: 4,
    x: 5.0,
    z: -10.0,
    stations: ['cashierA'],
    requires: [],
    nodeName: 'Mat_Activate_Cashier',
  },
  {
    id: 'tomatoShelf',
    name: '番茄货架',
    cost: 3,
    x: 16.5,
    z: 10.5,
    stations: ['tomatoShelf'],
    requires: ['cashierA'],
    nodeName: 'Mat_Activate_Tomato_Shelf',
  },
  {
    id: 'tomato1',
    name: '番茄田 1',
    cost: 3,
    x: 16.0,
    z: -25.0,
    stations: ['tomato1'],
    requires: ['tomatoShelf'],
    nodeName: 'Mat_Activate_Plant_Tomato',
  },
  {
    id: 'tomato2',
    name: '番茄田 2',
    cost: 10,
    x: 26.0,
    z: -25.0,
    stations: ['tomato2'],
    requires: ['tomato1'],
    nodeName: 'Mat_Activate_Plant_Tomato2',
  },
  {
    id: 'eggShelf',
    name: '鸡蛋货架',
    cost: 10,
    x: -5.199999809265137,
    z: 10.0,
    stations: ['eggShelf'],
    requires: ['tomato2'],
    nodeName: 'Mat_Activate_Egg_Shelf',
  },
  {
    id: 'chicken1',
    name: '鸡舍 1',
    cost: 20,
    x: -0.49718809127807617,
    z: -27.00152587890625,
    stations: ['chicken1'],
    requires: ['eggShelf'],
    nodeName: 'Mat_Activate_Chicken',
  },
  {
    id: 'sauceShelf',
    name: '番茄酱货架',
    cost: 15,
    x: 10.600000381469727,
    z: 33.099998474121094,
    stations: ['sauceShelf'],
    requires: ['job:shelfA'],
    nodeName: 'Mat_Activate_TomatoSauce_Shelf',
  },
  {
    id: 'blender',
    name: '搅拌机',
    cost: 25,
    x: 32.0,
    z: 32.0,
    stations: ['blender'],
    requires: ['sauceShelf'],
    nodeName: 'Mat_Activate_Blender',
  },
  {
    id: 'chicken2',
    name: '鸡舍 2',
    cost: 50,
    x: -2.5,
    z: -36.58000183105469,
    stations: ['chicken2'],
    requires: ['job:cashierA'],
    nodeName: 'Mat_Activate_Chicken2',
  },
  {
    id: 'tomato3',
    name: '番茄田 3',
    cost: 150,
    x: 16.0,
    z: -37.0,
    stations: ['tomato3'],
    requires: ['chicken2'],
    nodeName: 'Mat_Activate_Plant_Tomato3',
  },
  {
    id: 'tomato4',
    name: '番茄田 4',
    cost: 300,
    x: 26.0,
    z: -37.0,
    stations: ['tomato4'],
    requires: ['tomato3'],
    nodeName: 'Mat_Activate_Plant_Tomato4',
  },
  {
    id: 'tile1',
    name: '第一次扩建',
    cost: 95,
    x: 49.5,
    z: 8.0,
    stations: [],
    requires: ['blender'],
    nodeName: 'Mat_Activate_StoreTile1',
  },
  {
    id: 'wheatShelf',
    name: '小麦货架',
    cost: 60,
    x: 53.0,
    z: -11.800000190734863,
    stations: ['wheatShelf'],
    requires: ['tile1'],
    nodeName: 'Mat_Activate_Wheat_Shelf',
  },
  {
    id: 'wheat1',
    name: '小麦田 1',
    cost: 65,
    x: 46.0,
    z: -25.600000381469727,
    stations: ['wheat1'],
    requires: ['wheatShelf'],
    nodeName: 'Mat_Activate_Plant_Wheat1',
  },
  {
    id: 'wheat2',
    name: '小麦田 2',
    cost: 75,
    x: 51.5,
    z: -25.603370666503906,
    stations: ['wheat2'],
    requires: ['wheat1'],
    nodeName: 'Mat_Activate_Plant_Wheat2',
  },
  {
    id: 'wheat3',
    name: '小麦田 3',
    cost: 85,
    x: 56.5,
    z: -25.600000381469727,
    stations: ['wheat3'],
    requires: ['wheat2'],
    nodeName: 'Mat_Activate_Plant_Wheat3',
  },
  {
    id: 'flourShelf',
    name: '面粉货架',
    cost: 70,
    x: 39.900001525878906,
    z: 10.600000381469727,
    stations: ['flourShelf'],
    requires: ['wheat1'],
    nodeName: 'Mat_Activate_FlourBag_Shelf',
  },
  {
    id: 'mill',
    name: '磨坊',
    cost: 160,
    x: 34.0,
    z: -11.5,
    stations: ['mill'],
    requires: ['flourShelf'],
    nodeName: 'Mat_Activate_WheatMill',
  },
  {
    id: 'milkShelf',
    name: '牛奶冷柜',
    cost: 230,
    x: 62.5,
    z: 32.400001525878906,
    stations: ['milkShelf'],
    requires: ['wheat3'],
    nodeName: 'Mat_Activate_Fridge_Shelf',
  },
  {
    id: 'cow',
    name: '牛舍',
    cost: 370,
    x: 73.0,
    z: -38.0,
    stations: ['cow'],
    requires: ['milkShelf'],
    nodeName: 'Mat_Activate_Cow',
  },
  {
    id: 'tile2',
    name: '第二次扩建',
    cost: 595,
    x: 80.0,
    z: 8.0,
    stations: [],
    requires: ['wheat3'],
    nodeName: 'Mat_Activate_StoreTile2',
  },
  {
    id: 'breadShelf',
    name: '面包货架',
    cost: 360,
    x: 85.0,
    z: 11.600000381469727,
    stations: ['breadShelf'],
    requires: ['tile2'],
    nodeName: 'Mat_Activate_Bread_Shelf',
  },
  {
    id: 'oven',
    name: '烤箱',
    cost: 500,
    x: 63.0,
    z: 10.300000190734863,
    stations: ['oven'],
    requires: ['breadShelf'],
    nodeName: 'Mat_Activate_Oven_Tabletop',
  },
  {
    id: 'cashierB',
    name: '收银台 B',
    cost: 450,
    x: 77.5,
    z: -10.0,
    stations: ['cashierB'],
    requires: ['breadShelf'],
    nodeName: 'Mat_Activate_Cashier_Desk_2',
  },
  {
    id: 'nextMart',
    name: '完成第一家超市',
    cost: 100,
    x: 91.0,
    z: 32.5,
    stations: [],
    requires: ['oven'],
    nodeName: 'Mat_Activate_NextMart',
  },
  {
    id: 'wheat4',
    name: '小麦田 4',
    cost: 95,
    x: 46.0,
    z: -30.600000381469727,
    stations: ['wheat4'],
    requires: ['milkShelf'],
    nodeName: 'Mat_Activate_Plant_Wheat4',
  },
  {
    id: 'wheat5',
    name: '小麦田 5',
    cost: 105,
    x: 51.5,
    z: -30.600000381469727,
    stations: ['wheat5'],
    requires: ['wheat4'],
    nodeName: 'Mat_Activate_Plant_Wheat5',
  },
  {
    id: 'wheat6',
    name: '小麦田 6',
    cost: 115,
    x: 56.5,
    z: -30.600000381469727,
    stations: ['wheat6'],
    requires: ['wheat5'],
    nodeName: 'Mat_Activate_Plant_Wheat6',
  },
  {
    id: 'wheat7',
    name: '小麦田 7',
    cost: 185,
    x: 46.0000114440918,
    z: -35.603370666503906,
    stations: ['wheat7'],
    requires: ['wheat6'],
    nodeName: 'Mat_Activate_Plant_Wheat7',
  },
  {
    id: 'wheat8',
    name: '小麦田 8',
    cost: 205,
    x: 51.5,
    z: -35.603370666503906,
    stations: ['wheat8'],
    requires: ['wheat7'],
    nodeName: 'Mat_Activate_Plant_Wheat8',
  },
  {
    id: 'wheat9',
    name: '小麦田 9',
    cost: 225,
    x: 56.5,
    z: -35.603370666503906,
    stations: ['wheat9'],
    requires: ['wheat8'],
    nodeName: 'Mat_Activate_Plant_Wheat9',
  },
  {
    id: 'wheat10',
    name: '小麦田 10',
    cost: 425,
    x: 46.0,
    z: -40.603370666503906,
    stations: ['wheat10'],
    requires: ['wheat9'],
    nodeName: 'Mat_Activate_Plant_Wheat10',
  },
  {
    id: 'wheat11',
    name: '小麦田 11',
    cost: 485,
    x: 51.5,
    z: -40.603370666503906,
    stations: ['wheat11'],
    requires: ['wheat10'],
    nodeName: 'Mat_Activate_Plant_Wheat11',
  },
  {
    id: 'wheat12',
    name: '小麦田 12',
    cost: 545,
    x: 56.5,
    z: -40.603370666503906,
    stations: ['wheat12'],
    requires: ['wheat11'],
    nodeName: 'Mat_Activate_Plant_Wheat12',
  },
];

export const JOBS: WorkerJobDefinition[] = [
  {
    id: 'cashierA',
    name: '收银员 A',
    role: 'cashier',
    cost: 40,
    requires: ['blender'],
    x: -3.0,
    z: -10.0,
    nodeName: 'Mat_Unlock_Worker_CashierA',
  },
  {
    id: 'shelfA',
    name: '补货员 A',
    role: 'shelf',
    cost: 30,
    requires: ['chicken1'],
    x: -5.0,
    z: -51.0,
    nodeName: 'Mat_Unlock_Worker_ShelfA',
    products: ['tomato', 'egg', 'sauce'],
  },
  {
    id: 'farmerA',
    name: '饲养员',
    role: 'feed',
    cost: 315,
    requires: ['cow'],
    x: 65.0,
    z: -51.0,
    nodeName: 'Mat_Unlock_Worker_FarmerA',
    stations: ['chicken1', 'chicken2', 'cow'],
  },
  {
    id: 'chefA',
    name: '加工师',
    role: 'feed',
    cost: 750,
    requires: ['wheat9'],
    x: 20.0,
    z: -51.0,
    nodeName: 'Mat_Unlock_Worker_ChefA',
    stations: ['blender', 'mill', 'oven'],
  },
  {
    id: 'shelfB',
    name: '补货员 B',
    role: 'shelf',
    cost: 250,
    requires: ['cashierB'],
    x: 35.0,
    z: -51.0,
    nodeName: 'Mat_Unlock_Worker_ShelfB',
    products: ['wheat', 'flour', 'bread', 'milk'],
  },
  {
    id: 'cashierB',
    name: '收银员 B',
    role: 'cashier',
    cost: 565,
    requires: ['cashierB'],
    x: 69.5,
    z: -10.0,
    nodeName: 'Mat_Unlock_Worker_CashierB',
  },
];

const shelfSpecs: Array<[string, string, number, number, number, number]> = [
  ['tomatoShelf', 'tomato', 16.5, 18.5, 16.50001, 10.38999],
  ['eggShelf', 'egg', -5, 18, -5.14, 12.92],
  ['sauceShelf', 'sauce', 10.5, 40.5, 5.05, 37.76],
  ['wheatShelf', 'wheat', 53, -4, 53, -9.58],
  ['flourShelf', 'flour', 40, 18.5, 40, 11],
  ['breadShelf', 'bread', 85, 20.5, 85, 13],
  ['milkShelf', 'milk', 62.5, 40.5, 62.5, 33],
];

const recipes: Array<
  [
    string,
    string,
    string,
    number,
    number,
    Record<string, number>,
    {
      x: number;
      z: number;
    },
    {
      x: number;
      z: number;
    },
    number,
  ]
> = [
  ['blender', '搅拌机', 'sauce', 32, 40, { tomato: 1 }, P(35.43, 34.32), P(27.96, 35), 4],
  ['mill', '磨坊', 'flour', 34, -4.4, { wheat: 1 }, P(30.25, -9.4), P(37.46, -9.4), 4],
  ['oven', '烤箱', 'bread', 63, 17.5, { flour: 1, egg: 1 }, P(55.34, 11.6), P(68.67, 11.6), 5],
  [
    'chicken1',
    '鸡舍 1',
    'egg',
    -11.107187,
    -25.00152,
    { tomato: 1 },
    P(-5.5929, -21.1404),
    P(-14.5429, -29.8587),
    2.5,
  ],
  [
    'chicken2',
    '鸡舍 2',
    'egg',
    -13.8,
    -35.5,
    { tomato: 1 },
    P(-9.04, -30.74),
    P(-16.34, -40.88),
    2.5,
  ],
  [
    'cow',
    '牛舍',
    'milk',
    76.94529,
    -26.78199,
    { wheat: 1 },
    P(71.1098, -28.0894),
    P(81.5488, -28.6085),
    3,
  ],
];

/** 从原版规格建立设施运行初值，并附加真实交互槽、占地和现金区域。 */
export function createDefaultStations(): Station[] {
  const stations: Station[] = shelfSpecs.map<Station>(
    /** 从原版货架规格建立互不共享的运行对象。 */ ([id, product, x, z, ux, uz], i) => ({
      id,
      active: false,
      unlocked: false,
      kind: 'shelf',
      name: PRODUCTS[product].name + (product === 'milk' ? '柜' : '架'),
      product,
      x,
      z,
      stock: i === 0 ? 3 : i === 3 ? 2 : 0,
      capacity: 18,
      usePoint: P(ux, uz),
      customerPoint: P(x, z - 5.3),
      width: product === 'egg' ? 5.8 : 8,
      depth: 4.8,
    }),
  );

  for (const [id, name, product, x, z, recipe, inputPoint, outputPoint, duration] of recipes)
    stations.push({
      id,
      name,
      active: false,
      unlocked: false,
      kind: id.startsWith('chicken') || id === 'cow' ? 'animal' : 'machine',
      product,
      x,
      z,
      recipe,
      inputs: Object.fromEntries(
        Object.keys(recipe).map(/** 为配方中每种原料建立零库存。 */ (k) => [k, 0]),
      ),
      inputCapacity: 4,
      inputPoint,
      outputPoint,
      usePoint: outputPoint,
      stock: 0,
      capacity: 4,
      processingProgress: 0,
      processing: false,
      duration,
      width: id === 'cow' ? 11 : id.startsWith('chicken') ? 7 : 10,
      depth: id === 'cow' ? 9 : id.startsWith('chicken') ? 5.4 : 6,
    });

  const tomatoCoords = [
    [16, -25],
    [26, -25],
    [16, -36.889999],
    [26, -36.889999],
  ];

  tomatoCoords.forEach(
    /** 按原版坐标与顺序生成番茄采集点。 */ ([x, z], i) =>
      stations.push({
        id: `tomato${i + 1}`,
        active: false,
        unlocked: false,
        name: '番茄采集点',
        kind: 'plant',
        product: 'tomato',
        x,
        z,
        stock: 0,
        capacity: 3,
        regrow: 0,
        usePoint: P(x, z),
        width: 2.8,
        depth: 2.8,
      }),
  );

  const wheatCoords = [
    [46.25, -26],
    [51.25, -26],
    [56.75, -25.496637],
    [46.25, -30.49663],
    [51.25, -30.500002],
    [56.249989, -30.49663],
    [46.25, -36],
    [51.25, -36],
    [56.25, -36],
    [46.25, -41],
    [51.25, -41],
    [56.25, -41],
  ];

  wheatCoords.forEach(
    /** 按原版坐标与顺序生成小麦采集点。 */ ([x, z], i) =>
      stations.push({
        id: `wheat${i + 1}`,
        active: false,
        unlocked: false,
        name: '小麦采集点',
        kind: 'plant',
        product: 'wheat',
        x,
        z,
        stock: 0,
        capacity: 1,
        regrow: 0,
        usePoint: P(x, z),
        width: 1.2,
        depth: 1.2,
      }),
  );

  for (const [id, x, z] of [
    ['cashierA', 5, -3],
    ['cashierB', 77.5, -2.9000001],
  ] as Array<[string, number, number]>)
    stations.push({
      id,
      active: false,
      unlocked: false,
      kind: 'cashier',
      name: id === 'cashierA' ? '结算台 A' : '结算台 B',
      x,
      z,
      product: null,
      stock: 0,
      capacity: 6,
      queue: [],
      usePoint: P(x, z - 4.36),
      customerPoint: P(x, z + 6),
      width: 14,
      depth: 5,
      progress: 0,
    });

  for (const station of stations) {
    const stage = STAGES.findIndex(
      /** 确定设施首次出现的扩建阶段。 */ (g) => g.stations.includes(station.id),
    );

    station.stage = stage < 0 ? 0 : stage;
    station.active = station.unlocked = false;
    const slots = SLOT_DATA[station.id];

    if (slots) {
      for (const kind of [
        'customerSlots',
        'inputSlots',
        'cashOutputSlots',
        'queueSlots',
        'lookAtPoints',
      ])
        station[kind] = (slots[kind] || []).map(
          /** 复制槽位对象，避免运行数据修改原版槽位表。 */ (slot) => ({ ...slot }),
        );
    }

    if (station.kind === 'shelf') {
      station.stock = 0;
      station.capacity = station.inputSlots.length;
      station.customerPoint = P(station.customerSlots[0].x, station.customerSlots[0].z);
    }

    if (station.kind === 'cashier') {
      station.capacity = station.queueSlots.length;
      station.customerPoint = P(station.queueSlots[0].x, station.queueSlots[0].z);

      const cx = station.id === 'cashierB' ? 74.25 : 1.75,
        cz = station.id === 'cashierB' ? -3.9 : -4;

      station.cashPickupArea = [
        P(cx - 8.25, cz - 5),
        P(cx + 8.25, cz - 5),
        P(cx + 8.25, cz + 5),
        P(cx - 8.25, cz + 5),
      ];

      station.cashStackStep = {
        x: 0,
        y: 0.18,
        z: 0,
      };
    }
  }

  return stations;
}

/** 为每次开局生成独立的第一关定义，原版布局、导航与客流配置互不共享。 */
export function createDefaultLevelDefinition(): LevelDefinition {
  return {
    id: 'minimart-apk-1.89.5-level1',
    playerSpawn: { x: 5, z: -45 },
    initialCash: INITIAL_CASH.map(
      /** 复制起始纸币，防止本局拾取影响下次开局。 */ (c) => ({ ...c }),
    ),
    stages: JSON.parse(JSON.stringify(STAGES)),
    jobs: JSON.parse(JSON.stringify(JOBS)),
    stations: createDefaultStations(),
    customerSpawns: [
      { x: -60.3, z: 7.3 },
      { x: -48.7, z: -28 },
      { x: -38.5, z: 76.5 },
      { x: 13.9, z: 76 },
    ],
    customerExits: [
      { x: -75.8, z: -8.1 },
      { x: -81.8, z: 16.5 },
      { x: -14.8, z: 91.1 },
      { x: 46.5, z: 78.2 },
      { x: 137.2, z: 80.5 },
    ],
    customerActivationSlots: JSON.parse(JSON.stringify(CUSTOMER_ACTIVATION_SLOTS)),
    initialUnlockedStages: [],
    facilityTransforms: {},
    navigation: {
      bounds: {
        minX: -84,
        maxX: 137,
        minZ: -72,
        maxZ: 94,
      },
      obstacles: [
        {
          id: 'wall-right',
          x1: 103.3,
          z1: -16,
          x2: 105,
          z2: 44,
        },
        {
          id: 'wall-back-left',
          x1: -48,
          z1: 43.3,
          x2: -13,
          z2: 45,
        },
        {
          id: 'wall-back-middle',
          x1: 1,
          z1: 44.3,
          x2: 84,
          z2: 45,
        },
        {
          id: 'wall-back-right',
          x1: 98,
          z1: 43.3,
          x2: 105,
          z2: 45,
        },
        {
          id: 'office-left',
          x1: -49,
          z1: 16,
          x2: -47,
          z2: 44,
        },
        {
          id: 'office-bottom',
          x1: -48,
          z1: 15.3,
          x2: -24,
          z2: 17,
        },
        {
          id: 'office-divider',
          x1: -25,
          z1: 16,
          x2: -23,
          z2: 44,
        },
        {
          id: 'side-low',
          x1: -25,
          z1: -16,
          x2: -23,
          z2: -7,
        },
        {
          id: 'side-high',
          x1: -25,
          z1: 7,
          x2: -23,
          z2: 16,
        },
        {
          id: 'office-desk',
          x1: -41,
          z1: 38,
          x2: -28,
          z2: 42,
        },
        {
          id: 'office-chair',
          x1: -40,
          z1: 22,
          x2: -34,
          z2: 27,
        },
      ],
    },
    camera: {
      offset: {
        x: 77.379997,
        y: 253.929993,
        z: 310.619995,
      },
      orthoHeight: 35,
    },
  };
}
