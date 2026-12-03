/** 第二章只追加餐馆配置，保留第一段实际作者结果及其它关卡的经营规则。 */
export function appendRestaurantDefinition(definition) {
  const tomatoId = 'video-tomato-field';
  const kitchenId = 'video-kitchen';
  const coopIds = ['video-coop-1', 'video-coop-2', 'video-coop-3'];
  const dataset = definition.datasetRoot;

  /** 为独立交互点保存真实矩形，后续由 Creator 原生顶点覆盖。 */
  function area(id, product, point, width = 4, depth = 4) {
    return {
      contactId: 'video-restaurant:' + id,
      product,
      corners: [
        { x: point.x - width / 2, y: 0, z: point.z - depth / 2 },
        { x: point.x + width / 2, y: 0, z: point.z - depth / 2 },
        { x: point.x + width / 2, y: 0, z: point.z + depth / 2 },
        { x: point.x - width / 2, y: 0, z: point.z + depth / 2 },
      ],
    };
  }

  /** 以同一槽位同时保存逻辑坐标和渲染坐标，防止堆放时再次反转 Z。 */
  function slot(id, x, y, z) {
    return { id, x, y, z, position: [x, y, -z], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  }

  /** 新设施采用明确的空状态，避免继承旧祭祀台、饲料或测试库存。 */
  function station(id, name, kind, product, x, z, overrides = {}) {
    return {
      id,
      name,
      kind,
      product,
      x,
      y: 0,
      z,
      active: false,
      unlocked: false,
      stock: 0,
      capacity: 6,
      width: 6,
      depth: 6,
      usePoint: { x, y: 0, z },
      navigationObstacles: [],
      navigationAccessPoints: [],
      demandSource: false,
      regrow: 0,
      progress: 0,
      queue: [],
      processing: false,
      processingProgress: 0,
      ...overrides,
    };
  }

  /** 同一生成器重复执行只更新本章稳定 ID，不碰第一段节点及配置。 */
  function appendById(key, entries) {
    const ids = new Set(entries.map(/** 只替换这次明确生成的第二章条目。 */ (entry) => entry.id));

    definition[key] = [
      ...(definition[key] || []).filter(
        /** 第一段和外部追加条目完整保留。 */ (entry) => !ids.has(entry.id),
      ),
      ...entries,
    ];
  }

  const patches = Array.from(
    { length: 25 },
    /** 每片独立再生，挥割产出的番茄进入角色背包。 */ (_, index) => ({
      id: 'restaurant-tomato-' + index,
      x: (index % 5) * 4 - 8,
      z: Math.floor(index / 5) * 4 - 33,
      readyAt: 0,
    }),
  );

  const tomato = station(tomatoId, '番茄田', 'plant', 'tomato', 0, -25, {
    stock: patches.length,
    capacity: patches.length,
    width: 25,
    depth: 25,
    usePoint: { x: 0, y: 0, z: -25 },
    outputPoint: { x: 0, y: 0, z: -25 },
    cropPatches: patches,
    mowToInventory: true,
    mowReach: 7,
    mowRegrowSeconds: 8,
    regrowDuration: 8,
  });

  const coops = [
    { x: -53, z: -18 },
    { x: -64, z: -18 },
    { x: -42, z: -18 },
  ].map(
    /** 鸡窝使用自然生长规则，不声明任何饲料配方。 */ (point, index) =>
      station(coopIds[index], '鸡窝' + (index + 1), 'plant', 'egg', point.x, point.z, {
        width: 7,
        depth: 7,
        regrowDuration: 6,
        usePoint: { x: point.x, y: 0, z: point.z + 5 },
        outputPoint: { x: point.x, y: 0, z: point.z + 5 },
        outputSlots: Array.from(
          { length: 6 },
          /** 鸡蛋在窝前堆放，可见库存与实际可取数量一致。 */ (_, eggIndex) =>
            slot(
              'coop-' + index + '-egg-' + eggIndex,
              point.x - 1 + (eggIndex % 3),
              0.35,
              point.z + 2.5 + Math.floor(eggIndex / 3),
            ),
        ),
        navigationObstacles: [
          {
            id: 'restaurant-coop-body-' + index,
            x1: point.x - 3.5,
            x2: point.x + 3.5,
            z1: point.z - 3.5,
            z2: point.z + 1.5,
          },
        ],
      }),
  );

  const ingredientSlots = Object.fromEntries(
    [
      ['tomato', -52],
      ['egg', -44],
    ].map(
      /** 两种原料分别占独立槽组，不能混成同一堆。 */ ([product, x]) => [
        product,
        Array.from(
          { length: 12 },
          /** 每层四件，库存多时向上堆叠并保留槽位身份。 */ (_, index) =>
            slot(
              product + '-input-' + index,
              x - 0.65 + (index % 2) * 1.3,
              2.6 + Math.floor(index / 4) * 0.75,
              11.35 + (Math.floor(index / 2) % 2) * 1.3,
            ),
        ),
      ],
    ),
  );

  const kitchen = station(kitchenId, '大餐加工桌', 'machine', 'meal', -48, 12, {
    width: 12,
    depth: 5,
    capacity: 6,
    recipe: { tomato: 1, egg: 1 },
    inputs: { tomato: 0, egg: 0 },
    inputCapacity: 24,
    duration: 4,
    usePoint: { x: -48, y: 0, z: 16 },
    staffPoint: { x: -48, y: 0, z: 16 },
    inputPoint: { x: -56.5, y: 0, z: 12 },
    outputPoint: { x: -48, y: 0, z: 7 },
    restaurantInputPoints: {
      tomato: { x: -56.5, y: 0, z: 12 },
      egg: { x: -39.5, y: 0, z: 12 },
    },
    restaurantInputSlots: ingredientSlots,
    outputSlots: Array.from(
      { length: 6 },
      /** 完成大餐独立摆在朝向餐区的出餐侧。 */ (_, index) =>
        slot('meal-output-' + index, -49.3 + (index % 3) * 1.3, 2.6, 9.4 + Math.floor(index / 3)),
    ),
    navigationObstacles: [{ id: 'restaurant-kitchen-body', x1: -54, x2: -42, z1: 9.5, z2: 14.5 }],
    navigationAccessPoints: [
      { x: -48, z: 16 },
      { x: -56.5, z: 12 },
      { x: -39.5, z: 12 },
      { x: -48, z: 7 },
    ],
  });

  const tables = [
    { x: -29, z: 27 },
    { x: -20, z: 27 },
    { x: -29, z: 18 },
    { x: -20, z: 18 },
  ].map(
    /** 四桌分别保存送餐、清理、入座与走廊侧领币点。 */ (point, index) => ({
      id: 'table' + (index + 1),
      stationId: 'video-table-' + (index + 1),
      seatPoint: { x: point.x - 4.5, y: 0, z: point.z },
      servicePoint: { x: point.x, y: 0, z: point.z - 3.5 },
      cleanPoint: { x: point.x, y: 0, z: point.z - 3.5 },
      cashPoint: { x: point.x, y: 0, z: point.z - 5.5 },
      x: point.x,
      z: point.z,
    }),
  );

  const tableStations = tables.map(
    /** 餐桌不参与普通货架购物，保留设施身份供解锁、碰撞及落币使用。 */ (table, index) =>
      station(table.stationId, '餐桌' + (index + 1), 'shelf', null, table.x, table.z, {
        capacity: 0,
        width: 4.5,
        depth: 3.8,
        usePoint: table.servicePoint,
        cashPoint: table.cashPoint,
        cashApproachPoint: table.cashPoint,
        cashStackStep: { x: 0, y: 0.18, z: 0 },
        cashOutputSlots: Array.from(
          { length: 6 },
          /** 金币留在各桌朝走廊一侧，独立领取不会清理桌面。 */ (_, coinIndex) =>
            slot(
              'table-' + index + '-cash-' + coinIndex,
              table.cashPoint.x - 0.8 + (coinIndex % 3) * 0.8,
              0.25,
              table.cashPoint.z + Math.floor(coinIndex / 3) * 0.7,
            ),
        ),
        navigationObstacles: [
          {
            id: 'restaurant-table-body-' + index,
            x1: table.x - 2.25,
            x2: table.x + 2.25,
            z1: table.z - 1.9,
            z2: table.z + 1.9,
          },
        ],
      }),
  );

  appendById('stations', [tomato, ...coops, kitchen, ...tableStations]);

  const stages = [
    {
      id: 'build-video-tomato-field',
      name: '开垦番茄田',
      cost: 40,
      x: 0,
      z: -9,
      stations: [tomatoId],
      requires: ['video-expansion'],
    },
    {
      id: 'build-video-coop-1',
      name: '鸡窝一',
      cost: 40,
      x: -53,
      z: -11,
      stations: [coopIds[0]],
      requires: ['build-video-tomato-field'],
    },
    {
      id: 'build-video-kitchen',
      name: '大餐加工桌',
      cost: 60,
      x: -48,
      z: 6,
      stations: [kitchenId],
      requires: ['build-video-coop-1'],
    },
    ...tables.map(
      /** 主餐桌串行开放，每桌只引用必要的直接前置。 */ (table, index) => ({
        id: 'build-video-table-' + (index + 1),
        name: '餐桌' + (index + 1),
        cost: 40,
        x: table.x,
        z: table.z - 3.5,
        stations: [table.stationId],
        requires: [index ? 'build-video-table-' + index : 'build-video-kitchen'],
      }),
    ),
    {
      id: 'build-video-coop-2',
      name: '鸡窝二',
      cost: 80,
      x: -64,
      z: -11,
      stations: [coopIds[1]],
      requires: ['build-video-table-2'],
    },
    {
      id: 'build-video-coop-3',
      name: '鸡窝三',
      cost: 120,
      x: -42,
      z: -11,
      stations: [coopIds[2]],
      requires: ['build-video-table-4'],
    },
  ];

  appendById('stages', stages);

  appendById('jobs', [
    {
      id: 'restaurant-chef',
      name: '厨师',
      role: 'chef',
      cost: 60,
      x: -58,
      z: 22,
      spawnPoint: { x: -59, z: 19 },
      requires: ['build-video-table-1'],
      visualRole: 'worker2',
      targetStations: [kitchenId],
      products: ['meal'],
    },
    {
      id: 'restaurant-porter',
      name: '原料搬运工',
      role: 'porter',
      cost: 80,
      x: -36,
      z: -7,
      spawnPoint: { x: -36, z: -3 },
      requires: ['build-video-table-1'],
      visualRole: 'worker1',
      sourceStations: [tomatoId, ...coopIds],
      targetStations: [kitchenId],
      products: ['tomato', 'egg'],
    },
    {
      id: 'restaurant-waiter',
      name: '服务员',
      role: 'waiter',
      cost: 100,
      x: -12,
      z: 10,
      spawnPoint: { x: -12, z: 6 },
      requires: ['build-video-table-1'],
      visualRole: 'worker3',
      sourceStations: [kitchenId],
      targetStations: tables.map(/** 服务范围只含本章餐桌。 */ (table) => table.stationId),
      products: ['meal'],
    },
  ]);

  definition.productCatalog = {
    ...definition.productCatalog,
    tomato: { name: '番茄', price: 1, color: '#ee4c38', objectType: 1, demandQuota: 0 },
    egg: { name: '鸡蛋', price: 2, color: '#fff4dc', objectType: 2, demandQuota: 0 },
    meal: { name: '大餐', price: 20, color: '#f5b347', objectType: 901, demandQuota: 0 },
  };

  definition.interactionAreas ||= {};

  for (const item of [tomato, ...coops, kitchen, ...tableStations]) {
    const output = item.outputPoint || item.usePoint;

    definition.interactionAreas[item.id] = {
      input:
        item.id === kitchenId
          ? [
              area('kitchen-tomato', 'tomato', kitchen.restaurantInputPoints.tomato),
              area('kitchen-egg', 'egg', kitchen.restaurantInputPoints.egg),
            ]
          : [],
      output:
        item.product && item.capacity > 0
          ? [
              area(
                item.id + '-output',
                item.product,
                output,
                item.id === tomatoId ? 25 : 4,
                item.id === tomatoId ? 25 : 4,
              ),
            ]
          : [],
      service:
        item.id === kitchenId
          ? [area('kitchen-work', 'meal', kitchen.staffPoint)]
          : item.id.startsWith('video-table-')
            ? [area(item.id + '-service', 'meal', item.usePoint)]
            : [],
      cash: item.cashPoint ? [area(item.id + '-cash', 'cash', item.cashPoint, 3, 3)] : [],
      root: { x: item.x, y: 0, z: item.z },
      dataset,
    };
  }

  definition.restaurant = {
    requiresStage: 'video-expansion',
    kitchenStationId: kitchenId,
    tomatoFieldId: tomatoId,
    eggStationIds: coopIds,
    product: 'meal',
    spawnPoint: { x: -83, y: 0, z: -4 },
    exitPoint: { x: -83, y: 0, z: 0 },
    waitingPoints: [
      { x: -67, y: 0, z: -4 },
      { x: -67, y: 0, z: 0 },
      { x: -63, y: 0, z: -4 },
    ],
    tables: tables.map(
      /** 表现与经营读取同一组独立作者锚点，不保留临时布局字段。 */
      ({ id, stationId, seatPoint, servicePoint, cleanPoint, cashPoint }) => ({
        id,
        stationId,
        seatPoint,
        servicePoint,
        cleanPoint,
        cashPoint,
      }),
    ),
    cookSeconds: 4,
    eatSeconds: 8,
    cleanSeconds: 2,
    waitSeconds: 20,
    spawnSeconds: 5,
    maxCustomers: 7,
    mealPrice: 20,
  };

  definition.navigation.bounds.minX = Math.min(definition.navigation.bounds.minX, -85);

  return definition;
}
