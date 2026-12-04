// 从1201复用模型与商品资源，独立重排视频露天院落；地图通过Creator作者场景交付。
import fs from 'node:fs/promises';
import { WORKER_FATIGUE_DEFAULTS } from '../cocos-first/assets/scripts/simulation/WorkerFatigueSystem.ts';
import { DEFAULT_CARRY_DECAY } from '../cocos-first/assets/scripts/simulation/CarryDecaySystem.ts';
import { THIEF_DEFAULTS } from '../cocos-first/assets/scripts/simulation/ThiefSystem.ts';
import { appendRestaurantDefinition } from './egypt_chapter2_definition.mjs';
import { appendClinicDefinition } from './egypt_chapter3_definition.mjs';

const assets = new URL('../cocos-first/assets/', import.meta.url);
const source = new URL('resources/mm/unity-egypt1201/', assets);
const target = new URL('resources/mm/unity-egypt1201-video/', assets);
const original = JSON.parse(await fs.readFile(new URL('level-definition.json', source), 'utf8'));
const originalScene = JSON.parse(await fs.readFile(new URL('scene.json', source), 'utf8'));

const originalMap = JSON.parse(
  await fs.readFile(new URL('editor-models-unity1201/mesh-map.json', assets), 'utf8'),
);

const originalSlots = JSON.parse(
  await fs.readFile(new URL('interaction-slots.json', source), 'utf8'),
);

const datasetRoot = 'mm/unity-egypt1201-video';
const serviceShiftZ = 5;
const laterUnlockCosts = { cottonMower: 80, clothTransporter: 120, westExpansion: 200 };

/** 在世界Y轴追加半周，统一主机、地毯和原料槽朝向，保留来源中的微小倾斜。 */
function reverseLoomRotation(rotation = [0, 0, 0, 1]) {
  const [x, y, z, w] = rotation;

  return [z, w, -x, -y];
}

const placements = {
  u142: { x: 31, z: -25, scale: 1.8 },
  u140: { x: 10, z: 20, scale: 1 },
  u11: { x: 40, z: 17 + serviceShiftZ, scale: 1 },
  u145: { x: 51, z: 22 + serviceShiftZ, scale: 1.1 },
};

/** 源设施局部距离整体换算，库存槽、作物片、碰撞与模型使用相同标定。 */
function relocate(value, from, to) {
  if (Array.isArray(value))
    return value.map(
      /** 数组中的点位独立换算；旋转等纯数字数组原样保留。 */ (item) => relocate(item, from, to),
    );

  if (!value || typeof value !== 'object') return value;

  const result = Object.fromEntries(
    Object.entries(value).map(
      /** 递归保留未知来源字段，坐标型字段在下面统一覆盖。 */ ([key, item]) => [
        key,
        relocate(item, from, to),
      ],
    ),
  );

  const scale = to.scale || 1;

  if (Number.isFinite(value.x) && Number.isFinite(value.z)) {
    result.x = to.x + (value.x - from.x) * scale;
    result.z = to.z + (value.z - from.z) * scale;

    if (value.position) result.position = [result.x, value.y || 0, -result.z];
  }

  if (Number.isFinite(value.x1)) {
    result.x1 = to.x + (value.x1 - from.x) * scale;
    result.x2 = to.x + (value.x2 - from.x) * scale;
    result.z1 = to.z + (value.z1 - from.z) * scale;
    result.z2 = to.z + (value.z2 - from.z) * scale;
  }

  return result;
}

/** 新服务点用清晰的矩形原生触发范围，之后可在Creator逐顶点修改。 */
function area(id, product, x, z, width = 4, depth = 4) {
  return {
    contactId: 'video:' + id,
    product,
    corners: [
      { x: x - width / 2, y: 0, z: z - depth / 2 },
      { x: x + width / 2, y: 0, z: z - depth / 2 },
      { x: x + width / 2, y: 0, z: z + depth / 2 },
      { x: x - width / 2, y: 0, z: z + depth / 2 },
    ],
  };
}

const stations = [],
  slots = {},
  interactions = {},
  nativeNodes = [],
  sceneNodes = [];

for (const [id, placement] of Object.entries(placements)) {
  const base = original.stations.find(
    /** 稳定设施ID保证仍共享原1201生产引擎及模型索引。 */ (item) => item.id === id,
  );

  const station = relocate(base, base, placement);

  const sourceNodes = originalMap.nodes.filter(
    /** 场景仅保留视频需要的原设施，原双柜台/其它产品链不混入新地图。 */ (node) =>
      id === 'u11'
        ? node.sourcePath.includes('items_mm_altar01_desk01_egyptPro')
        : node.facilityId === id && !node.sourcePath.includes('items_mm_altar01_desk01_egyptPro'),
  );

  for (const node of sourceNodes) {
    const descriptor = originalScene.nodes[node.sourceIndex];

    const rotation = id === 'u140' ? reverseLoomRotation(node.rotation) : node.rotation;

    const translation = [
      placement.x + (node.translation[0] - base.x) * placement.scale,
      node.translation[1],
      -placement.z + (node.translation[2] + base.z) * placement.scale,
    ];

    if (id === 'u140') {
      translation[0] = -(node.translation[0] - base.x) * 0.65;
      translation[2] = -23 - (node.translation[2] + base.z) * 0.65;
    }

    const scale = node.scale.map(
      /** 水平尺寸按设施占位标定，保持原资源垂直身高。 */ (value, index) =>
        value * (id === 'u140' ? 0.65 : index === 1 ? 1 : placement.scale),
    );

    if (node.sourcePath.includes('items_mm_altarMural_egyptPro')) {
      translation.splice(0, 3, 57, 2.5, -29 - serviceShiftZ);
    }

    if (id === 'u11') {
      translation.splice(0, 3, 40, 2.5, -20 - serviceShiftZ);
      scale.splice(0, 3, 1, 1, 1);
    }

    const sourcePath = id === 'u11' ? 'Video1201/u11/纱布低长桌' : node.sourcePath;

    const extras = {
      ...node.extras,
      facilityId: id,
      sourceRoot: id === 'u11' ? 'Video1201/u11' : node.sourceRoot,
    };

    nativeNodes.push({
      ...node,
      sourcePath,
      sourceRoot: extras.sourceRoot,
      facilityId: id,
      extras,
      sourceIndex: nativeNodes.length,
      translation,
      rotation,
      scale,
    });

    sceneNodes.push({ ...descriptor, name: sourcePath, extras, translation, rotation, scale });
  }

  slots[id] = relocate(originalSlots[id], base, placement);
  interactions[id] = relocate(original.interactionAreas[id], base, placement);
  interactions[id].dataset = datasetRoot;
  station.navigationAccessPoints = [];
  stations.push(station);
}

const field = stations.find(
  /** 仅首棉田参与首分钟，另两块田是未来布局占位。 */ (item) => item.id === 'u142',
);

// 用户最新要求覆盖旧自动飞棉方案：挥割进入大背包，必须搬到入口逐件投料。
field.mowToInventory = true;
delete field.autoFeedTargets;
field.mowReach = 7;
const loom = stations.find(/** 开局有限布卷只有此机提供。 */ (item) => item.id === 'u140');

loom.stock = 2;
loom.inputs = { cotton: 0 };
loom.usePoint = { x: 27, y: 3, z: 15 };
loom.outputPoint = { ...loom.usePoint };
// 用户指定左侧木箱投棉；站位留在箱前，避免角色走进机器或贴住左墙。
loom.inputPoint = { x: -4.5, y: 3, z: 17 };
loom.navigationAccessPoints = [loom.usePoint, loom.inputPoint];

loom.navigationObstacles = [
  { id: 'loom-spindle', x1: -5, x2: 8, z1: 19, z2: 27 },
  { id: 'loom-frames', x1: 9, x2: 25, z1: 12, z2: 29 },
];

interactions.u140.output = [area('loom-output', 'cloth', 27, 15, 4, 7)];
interactions.u140.input = [area('loom-input', 'cotton', -4.5, 17)];

// 原料槽跟随主机绕自身原点反转和缩放，右侧四架布框及其成品槽保持原布局。
const originalLoom = original.stations.find(
  /** 原槽坐标使用来源设施原点，不能混入新关设施逻辑中心的十单位偏移。 */
  (station) => station.id === 'u140',
);

slots.u140.inputGroups = originalSlots.u140.inputGroups.map(
  /** 每组原料独立保留商品标识，只变换实际摆放姿态。 */
  (group) => ({
    ...group,
    slots: group.slots.map(
      /** 原料模型与主机统一0.65比例，并将世界坐标写回资源槽。 */
      (slot) => {
        // 原料落到左侧木箱，不再堆到右侧料斗；成品仍从四架木框旁领取。
        const x = (slot.x - originalLoom.x) * 0.65;
        const y = slot.y * 0.65;
        const z = 23 - (slot.z - originalLoom.z) * 0.65;

        return {
          ...slot,
          x,
          y,
          z,
          position: [x, y, -z],
          rotation: reverseLoomRotation(slot.rotation),
          scale: (slot.scale || [1, 1, 1]).map(
            /** 货物大小与缩小后的原机料斗一致，不改变库存实际数量。 */
            (value) => value * 0.65,
          ),
        };
      },
    ),
  }),
);

const supply = stations.find(
  /** 祭台左前方独立布卷输入，不使用顾客货架购物。 */ (item) => item.id === 'u11',
);

supply.name = '祭台布卷供应';
supply.capacity = 9999;
supply.stock = 0;
supply.platformHeight = 2.5;
supply.usePoint = { x: 39.094, y: 0, z: 11.977 };
// 放布区按用户红框移到台阶左下地面，台上长桌与库存槽保持原位。
supply.inputPoint = { x: 39.094, y: 0, z: 11.977 };

supply.navigationObstacles = [
  { id: 'video-supply', x1: 37.9, x2: 42.1, z1: 16.4 + serviceShiftZ, z2: 23.6 + serviceShiftZ },
];

supply.shelfServiceEdge = [
  { x: 37.9, z: 16.4 + serviceShiftZ },
  { x: 42.1, z: 16.4 + serviceShiftZ },
];

interactions.u11.input = [
  {
    ...area('altar-cloth-ground', 'cloth', 39.094, 11.977, 4, 4),
    contactHeight: 0,
  },
];

// 纱布按低长桌上的两列三行逐层堆起，槽位随作者节点保存，不再使用高立式货架槽。
slots.u11.inputSlots = Array.from(
  { length: 96 },
  /** 每层六卷，先铺台面再叠高；真实库存超出可见层仍完整记账。 */ (_, index) => {
    const x = 39.25 + (index % 2) * 1.5;
    const z = 17.7 + serviceShiftZ + Math.floor((index % 6) / 2) * 1.55;
    const y = 4.8 + Math.floor(index / 6) * 1.05;

    return { x, y, z, position: [x, y, -z], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  },
);

supply.inputSlots = slots.u11.inputSlots;
loom.outputSlots = slots.u140.outputSlots;

const altar = stations.find(
  /** 服务工作位、金币领取与东侧出棺分开，避免互相遮挡。 */ (item) => item.id === 'u145',
);

altar.name = '木乃伊祭祀台';
altar.platformHeight = 2.5;
altar.usePoint = { x: 47, y: 2.5, z: 14 + serviceShiftZ };
altar.staffPoint = { ...altar.usePoint };
altar.cashPoint = { x: 60, y: 2.5, z: 14.5 + serviceShiftZ };
altar.cashApproachPoint = { x: 60, y: 0, z: 8 + serviceShiftZ };
// 叠放步长是方向向量，不继承旧设施位置的平移。
altar.cashStackStep = { x: 0, y: 0.18, z: 0 };

altar.navigationObstacles = [
  { id: 'video-altar-table', x1: 46, x2: 56, z1: 18 + serviceShiftZ, z2: 25 + serviceShiftZ },
];

altar.queueSlots = [];

altar.cashOutputSlots = Array.from(
  { length: 12 },
  /** 金币按4列3行堆在平台右前，不混入布卷供应。 */ (_, index) => ({
    id: 'video-cash-' + index,
    x: 57 + (index % 4) * 1.1,
    y: 2.8,
    z: 13.5 + serviceShiftZ + Math.floor(index / 4),
  }),
);

interactions.u145.service = [area('altar-service', 'cash', 47, 14 + serviceShiftZ, 4, 4)];

interactions.u145.cash = [
  area('altar-cash', 'cash', 59, 14.5 + serviceShiftZ, 6, 4),
  {
    ...area('altar-cash-ground', 'cash', 60.5, 8 + serviceShiftZ, 10, 5),
    contactHeight: 0,
  },
];

const stages = [
  {
    id: 'build-145',
    name: '祭祀台（已建）',
    cost: 0,
    x: 47,
    z: 12 + serviceShiftZ,
    stations: ['u145'],
    requires: [],
  },
  {
    id: 'build-140',
    name: '织布区（已建）',
    cost: 0,
    x: 10,
    z: 10,
    stations: ['u140'],
    requires: [],
  },
  {
    id: 'build-11',
    name: '布卷供应（已建）',
    cost: 0,
    x: 40,
    z: 9 + serviceShiftZ,
    stations: ['u11'],
    requires: [],
  },
  { id: 'build-142', name: '开垦棉田', cost: 20, x: 31, z: -8, stations: ['u142'], requires: [] },
  {
    id: 'video-expansion',
    name: '向西扩展院落',
    cost: laterUnlockCosts.westExpansion,
    x: -2,
    y: 0.1,
    z: 5,
    stations: [],
    requires: ['job:worker-3'],
  },
];

const jobs = [
  {
    id: 'worker-4',
    name: '祭祀台员工',
    role: 'cashier',
    cost: 20,
    x: 69,
    y: 0,
    z: 6.5,
    spawnPoint: { x: 47, z: 7 },
    requires: ['build-142'],
    visualRole: 'worker2',
    cashierStationId: 'u145',
  },
  {
    id: 'cotton-mower',
    name: '棉田工',
    role: 'mower',
    cost: laterUnlockCosts.cottonMower,
    x: 36,
    z: -7,
    spawnPoint: { x: 36, z: -10 },
    requires: ['job:worker-4'],
    visualRole: 'worker1',
    sourceStations: ['u142'],
    targetStations: ['u140'],
    products: ['cotton'],
  },
  {
    id: 'worker-3',
    name: '布卷运输员',
    role: 'shelf',
    cost: laterUnlockCosts.clothTransporter,
    x: 17,
    z: 8,
    spawnPoint: { x: 18, z: 5 },
    requires: ['job:cotton-mower'],
    visualRole: 'worker1',
    sourceStations: ['u140'],
    targetStations: ['u11'],
    products: ['cloth'],
  },
];

const definition = {
  ...original,
  id: 'unity-minimart-egypt-1201-video',
  datasetRoot,
  playerSpawn: { x: 27, z: 2 },
  initialCash: [],
  startingMoney: 0,
  stages,
  jobs,
  stations,
  walkableSurfaces: [
    {
      id: 'ritual-platform',
      x1: 36,
      x2: 66,
      z1: 11 + serviceShiftZ,
      z2: 31 + serviceShiftZ,
      height: 2.5,
    },
    ...Array.from(
      { length: 4 },
      /** 每阶的真实范围和台面高度与Creator初建保持一致，后续以作者组件覆盖。 */ (_, index) => ({
        id: 'ritual-step-' + index,
        x1: 42.25,
        x2: 51.75,
        z1: 3 + serviceShiftZ + index * 2,
        z2: 5 + serviceShiftZ + index * 2,
        height: (index + 1) * 0.625,
      }),
    ),
  ],
  interactionAreas: interactions,
  initialUnlockedStages: ['build-145', 'build-140', 'build-11'],
  customerActivationSlots: [],
  customerGroups: [],
  customerSpawns: [{ x: 16, z: 39 }],
  customerExits: [{ x: 16, z: 39 }],
  // 原片25.50至26.50秒移动段约每秒一台宽；采用原1201的23.4而非旧10.2慢速。
  simulation: {
    ...original.simulation,
    speed: original.simulation.speed,
    capacity: 60,
    cottonCarryCapacity: 30,
    cottonWorkerBatch: 12,
    maxCustomers: 0,
  },
  navigation: { bounds: { minX: -77, maxX: 77, minZ: -42, maxZ: 42 }, obstacles: [] },
  camera: {
    offset: { x: 77.379997, y: 253.929993, z: 310.619995 },
    orthoHeight: 35,
    overviewBounds: { minX: -117, maxX: 117, minZ: -58, maxZ: 60, minY: 0, maxY: 28 },
  },
  completionStageId: 'video-expansion',
  continuousOperation: true,
  completionAllPads: false,
  upgradeRules: null,
  progressionPlan: {
    version: 1,
    id: 'egypt-video-v1',
    name: '木乃伊广告独立服务',
    tasks: [],
    firstShelf: null,
    cameraEvents: {},
    upgradeCue: null,
  },
  workerFatigue: { ...WORKER_FATIGUE_DEFAULTS },
  carryDecay: { ...DEFAULT_CARRY_DECAY },
  thief: {
    ...THIEF_DEFAULTS,
    spawnPoint: { x: 16, y: 0, z: 40 },
    entryPoint: { x: 16, y: 0, z: 36 },
    stealPoint: { x: 60, y: 0, z: 13 },
    patrolBounds: { minX: 0, maxX: 70, minZ: -2, maxZ: 35 },
    requiredStageId: 'video-expansion',
    requiredJobId: 'worker-4',
  },
  ritual: {
    altarStationId: 'u145',
    supplyStationId: 'u11',
    product: 'cloth',
    materialPerService: 2,
    cashCapacity: 300,
    bodySupply: { capacity: 3, initial: 2 },
    bodyDeliveryRoute: [
      { x: 16, y: 0, z: 47 },
      { x: 16, y: 0, z: 42 },
      { x: 25, y: 0, z: 34 + serviceShiftZ },
      { x: 52, y: 1, z: 34 + serviceShiftZ },
    ],
    reward: 20,
    firstReward: 20,
    firstWrapSeconds: 1.2,
    loadSeconds: 0.65,
    wrapSeconds: 2.5,
    outputSeconds: 0.45,
    transportSeconds: 1.6,
    serviceRadius: 4.5,
    inboundPoint: { x: 52, y: 1, z: 34 + serviceShiftZ },
    tablePoint: { x: 51, y: 4.8, z: 22 + serviceShiftZ },
    route: [
      { x: 51, y: 4.8, z: 22 + serviceShiftZ },
      { x: 61, y: 3, z: 22 },
      { x: 66, y: 3, z: 18 },
      { x: 76, y: 3, z: 14 },
    ],
  },
};

appendRestaurantDefinition(definition);
appendClinicDefinition(definition);

await fs.mkdir(target, { recursive: true });

/** 资源基线不写meta；所有UUID由随后Creator导入产生。 */
async function write(name, value) {
  await fs.writeFile(new URL(name + '.json', target), JSON.stringify(value, null, 2) + '\n');
}

await write('level-definition', definition);

await write('scene', {
  geometryRoot: 'mm/unity-egypt1201',
  omitGround: true,
  showCashierZones: false,
  nodes: sceneNodes,
});

for (const station of definition.stations) {
  if (!station.id.startsWith('video-')) continue;

  slots[station.id] = {
    inputSlots: station.inputSlots || [],
    outputSlots: station.outputSlots || [],
    inputGroups: Object.entries(station.restaurantInputSlots || {}).map(
      /** 双原料显式标记商品，渲染和转移动画不会把鸡蛋误放到番茄木箱。 */
      ([productId, groupSlots]) => ({ productId, slots: groupSlots }),
    ),
  };
}

await write('interaction-slots', slots);
await write('checkout-anchors', {});
await write('world-ui-anchors', { inputs: {}, jobs: {}, maxSlots: {} });
const padDescriptors = {};

for (const item of [...definition.stages, ...definition.jobs]) {
  const isJob = definition.jobs.includes(item);

  padDescriptors[isJob ? 'job:' + item.id : item.id] = {
    icon: isJob ? (item.role === 'cashier' ? 'Cashier' : 'Shelver') : 'storeExpansionIcon',
    title: item.name,
    shelf: false,
    hasVisualBlockedGround: false,
  };
}

await write('pad-visuals', { visualRoot: 'mm/big-store1', padDescriptors });
await fs.mkdir(new URL('../temp/egypt-video/', import.meta.url), { recursive: true });

await fs.writeFile(
  new URL('../temp/egypt-video/native-map.json', import.meta.url),
  JSON.stringify({ ...originalMap, nodes: nativeNodes, ground: null }),
);

console.log('已按广告重排独立视频关：北织布、东北祭台、南棉田、向西扩展。');
