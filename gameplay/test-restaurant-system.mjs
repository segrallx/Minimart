import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './Game.ts';
import { validateRestaurantDefinition } from '../cocos-first/assets/scripts/simulation/RestaurantSystem.ts';

/** 独立经营夹具明确提供有限原料；菜品、顾客、收入和垃圾均由正式系统推进产生。 */
function fixture({ tableCount = 4, maxCustomers = 7, restaurant = true } = {}) {
  const tables = Array.from(
    { length: 4 },
    /** 四个独立服务面和现金落点让跨桌串单、共用现金堆错误能够被发现。 */
    (_, index) => ({
      id: `table-${index + 1}`,
      stationId: `fixture-table-${index + 1}`,
      seatPoint: { x: index * 14, z: 28 },
      servicePoint: { x: index * 14, z: 18 },
      cleanPoint: { x: index * 14, z: 18 },
      cashPoint: { x: index * 14 + 6, y: 0.5, z: 23 },
    }),
  );

  const stations = [
    station('fixture-kitchen', 'machine', 'meal', -35, 0, {
      usePoint: { x: -35, z: -9 },
      staffPoint: { x: -35, z: -9 },
      inputPoint: { x: -44, z: 0 },
      outputPoint: { x: -35, z: 9 },
      recipe: { tomato: 1, egg: 1 },
      inputs: { tomato: 0, egg: 0 },
      inputCapacity: 12,
      capacity: 6,
      duration: 4,
    }),
    station('fixture-tomato', 'plant', 'tomato', -65, 10, {
      stock: 3,
      capacity: 3,
      mowToInventory: true,
      mowReach: 6,
      mowRegrowSeconds: 8,
      cropPatches: [
        { id: 'tomato-a', x: -65, z: 10, readyAt: 0 },
        { id: 'tomato-b', x: -64, z: 10, readyAt: 0 },
        { id: 'tomato-c', x: -66, z: 10, readyAt: 0 },
      ],
    }),
    station('fixture-coop', 'plant', 'egg', -65, -15, {
      stock: 0,
      capacity: 6,
      regrowDuration: 1,
    }),
    ...tables.map(
      /** 桌子通过所属建设阶段启用，不能把锁着的桌子当成免费席位。 */
      (table) =>
        station(table.stationId, 'shelf', null, table.seatPoint.x, 23, {
          capacity: 0,
          usePoint: table.servicePoint,
          cashOutputSlots: [{ ...table.cashPoint, id: 'cash' }],
          cashPickupArea: [
            { x: table.cashPoint.x - 1, z: table.cashPoint.z - 1 },
            { x: table.cashPoint.x + 1, z: table.cashPoint.z - 1 },
            { x: table.cashPoint.x + 1, z: table.cashPoint.z + 1 },
            { x: table.cashPoint.x - 1, z: table.cashPoint.z + 1 },
          ],
        }),
    ),
  ];

  const stages = [
    {
      id: 'fixture-open',
      name: '餐馆区域',
      cost: 1,
      x: 85,
      z: 85,
      requires: [],
      stations: ['fixture-kitchen', 'fixture-tomato', 'fixture-coop'],
    },
    ...tables.map(
      /** 每桌保留单独的付费建设阶段，方便核对未解锁桌不接客。 */
      (table) => ({
        id: `build-${table.id}`,
        name: table.id,
        cost: 1,
        x: 85,
        z: 80,
        requires: ['fixture-open'],
        stations: [table.stationId],
      }),
    ),
  ];

  const events = [];

  const definition = {
    id: 'restaurant-system-test',
    continuousOperation: true,
    startingMoney: 0,
    datasetRoot: 'restaurant-unit',
    interactionAreas: {
      'fixture-tomato': {
        dataset: 'restaurant-unit',
        root: { x: -65, z: 10 },
        input: [],
        output: [
          {
            contactId: 'restaurant-unit:tomato-harvest',
            product: 'tomato',
            corners: [
              { x: -69, z: 6 },
              { x: -61, z: 6 },
              { x: -61, z: 14 },
              { x: -69, z: 14 },
            ],
          },
        ],
      },
    },
    playerSpawn: { x: 75, z: -60 },
    initialCash: [],
    initialUnlockedStages: [
      'fixture-open',
      ...tables.slice(0, tableCount).map(
        /** 夹具只预开待测桌数，其余桌保留真实锁定状态。 */
        (table) => `build-${table.id}`,
      ),
    ],
    stages,
    jobs: ['chef', 'porter', 'waiter'].map(
      /** 三种岗位各自只依赖餐馆开放，招聘不能暗中捆绑另一岗位。 */
      (role, index) => ({
        id: `fixture-${role}`,
        name: role,
        role,
        cost: 1,
        x: 80,
        z: 60 - index * 8,
        spawnPoint: { x: -10, z: 0 },
        requires: ['fixture-open'],
        sourceStations: ['fixture-tomato', 'fixture-coop', 'fixture-kitchen'],
        targetStations: [
          'fixture-kitchen',
          ...tables.map(
            /** 服务员覆盖本餐馆四桌，不跨到旧章祭祀设施。 */
            (table) => table.stationId,
          ),
        ],
      }),
    ),
    stations,
    customerSpawns: [{ x: 0, z: -30 }],
    customerExits: [{ x: 65, z: -30 }],
    customerActivationSlots: [],
    facilityTransforms: {},
    productCatalog: {
      tomato: { name: '番茄', color: '#ef4739', price: 1 },
      egg: { name: '鸡蛋', color: '#fff1d6', price: 2 },
      meal: { name: '大餐', color: '#e7a13b', price: 20 },
    },
    simulation: { capacity: 60, maxCustomers: 0, radius: 0.5 },
    navigation: {
      bounds: { minX: -100, maxX: 100, minZ: -80, maxZ: 80 },
      obstacles: [],
    },
    ...(restaurant
      ? {
          restaurant: {
            requiresStage: 'fixture-open',
            kitchenStationId: 'fixture-kitchen',
            tomatoFieldId: 'fixture-tomato',
            eggStationIds: ['fixture-coop'],
            product: 'meal',
            spawnPoint: { x: 0, z: -30 },
            exitPoint: { x: 65, z: -30 },
            waitingPoints: [
              { x: 0, z: -15 },
              { x: 7, z: -15 },
              { x: 14, z: -15 },
            ],
            tables,
            cookSeconds: 4,
            eatSeconds: 8,
            cleanSeconds: 2,
            waitSeconds: 20,
            spawnSeconds: 2,
            maxCustomers,
            mealPrice: 20,
            escapeChance: 0,
          },
        }
      : {}),
  };

  const game = new Game({
    levelDefinition: definition,
    /** 只记录系统真实发送的事件，不用事件回调修改经营状态。 */
    onEvent: (event) => events.push(event),
  });

  return { game, events, tables, definition };
}

/** 补齐普通设施的确定性初始字段，避免夹具依赖另一关的同名设施默认配置。 */
function station(id, kind, product, x, z, overrides = {}) {
  return {
    id,
    name: id,
    kind,
    product,
    x,
    z,
    width: 2,
    depth: 2,
    active: true,
    unlocked: true,
    stock: 0,
    capacity: 6,
    regrow: 0,
    processing: false,
    processingProgress: 0,
    usePoint: { x, z },
    navigationObstacles: [],
    ...overrides,
  };
}

/** 固定小步推进完整Game，让生产、客流、站位交互和存档所用时钟保持一致。 */
function tick(game, seconds, input = {}) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) game.update(0.05, input);
}

/** 等待实际业务条件而非写入阶段，失败时输出当前餐馆快照帮助定位。 */
function until(game, predicate, seconds = 40) {
  for (let elapsed = 0; elapsed < seconds && !predicate(); elapsed += 0.05) game.update(0.05);

  assert(
    predicate(),
    JSON.stringify({
      restaurant: game.state.restaurant,
      workers: game.state.workers,
      kitchen: game.station('fixture-kitchen'),
    }),
  );
}

/** 夹具定位只用于单项站位验证；资金、成品、餐桌阶段与顾客进度不会被直接设置。 */
function stand(game, point) {
  game.teleport(point.x, point.z);
}

/** 入座等待独立计时，未收到餐盘时应在三十秒后腾出干净桌且不产生餐费。 */
test('入座等餐超时生气离开并释放未用餐桌', () => {
  const { game, events, definition } = fixture({ tableCount: 1, maxCustomers: 1 });

  definition.restaurant.mealWaitSeconds = 30;

  until(
    game,
    /** 只有真实到座后才开始本次耐心验收，走路与入口等待不计入。 */
    () =>
      game.state.customers.some(
        /** 取正式系统生成并实际入座的第一位顾客。 */
        (customer) => customer.phase === 'restaurant-food',
      ),
  );

  const customer = game.state.customers.find(
    /** 保存该顾客的引用，之后离场也能核对其未付费。 */
    (entry) => entry.phase === 'restaurant-food',
  );

  definition.restaurant.maxCustomers = 0;
  tick(game, 29);
  assert.equal(customer.phase, 'restaurant-food');
  assert.equal(game.state.restaurant.tables[0].phase, 'waiting');
  tick(game, 1.1);
  assert.equal(customer.phase, 'restaurant-exit');
  assert.equal(customer.angry, true);
  assert.equal(game.state.restaurant.tables[0].phase, 'clean');
  assert.equal(game.state.restaurant.tables[0].customerId, null);
  assert.equal(game.state.restaurant.served, 0);
  assert.equal(game.state.checkoutRevenue, 0);
  assert.equal(game.state.cashPickups.length, 0);

  assert(
    events.some(
      /** 明确区分入座没上餐与门口没座位的生气原因。 */
      (event) => event.type === 'restaurant-angry' && event.reason === 'meal-timeout',
    ),
  );
});

/** 桌钟随存档保留，临近超时读档不能重新获得完整等待时间。 */
test('等餐耐心读档续计并清理服务员失效预约但保留餐盘', () => {
  const { game, definition } = fixture({ tableCount: 1, maxCustomers: 1 });

  until(
    game,
    /** 到桌后再截取剩余耐心，避免把寻路计时误当等待计时。 */
    () =>
      game.state.customers.some(
        /** 本夹具只允许一个顾客进入，故其等餐身份唯一。 */
        (customer) => customer.phase === 'restaurant-food',
      ),
  );

  definition.restaurant.maxCustomers = 0;
  tick(game, 28);
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  const table = loaded.state.restaurant.tables[0];

  const customer = loaded.state.customers.find(
    /** 使用存档里的稳定顾客标识恢复关联，不构造替代顾客。 */
    (entry) => entry.id === table.customerId,
  );

  // 仅此边界夹具构造途中预约，验证超时不会吞掉员工已经携带的实物。
  const worker = {
    id: 'fixture-delayed-waiter',
    role: 'waiter',
    inventory: ['meal'],
    restaurantTask: { kind: 'serve', tableId: table.id },
    path: [{ x: 40, z: 40 }],
    target: { x: 40, z: 40 },
    x: 80,
    z: 70,
    yaw: 0,
  };

  loaded.state.workers.push(worker);
  tick(loaded, 1);
  assert.equal(customer.phase, 'restaurant-food');
  tick(loaded, 1.1);
  assert.equal(customer.phase, 'restaurant-exit');
  assert.equal(worker.restaurantTask, null);
  assert.deepEqual(worker.inventory, ['meal']);
  assert.equal(table.phase, 'clean');
  assert.equal(loaded.state.restaurant.served, 0);
});

/** 使用有限双原料库存制作指定份数，每份必须经真实厨位加工完成。 */
function cook(game, count) {
  const kitchen = game.station('fixture-kitchen');

  kitchen.inputs.tomato = count;
  kitchen.inputs.egg = count;
  stand(game, kitchen.staffPoint);

  until(
    game,
    /** 只以实际完成份数结束等待，原料齐备或processing标志都不算完成。 */ () =>
      kitchen.stock === count,
    count * 5 + 2,
  );

  stand(game, { x: 75, z: -60 });
}

/** 从成品取餐位背起真实餐盘，不通过直接增加玩家背包代替取餐。 */
function takeMeal(game) {
  const before = game.state.player.inventory.length;

  stand(game, game.station('fixture-kitchen').outputPoint);

  until(
    game,
    /** 真实取餐必须增加背包内容，不能仅凭站到取餐区判定成功。 */ () =>
      game.state.player.inventory.length > before,
    2,
  );

  assert(game.state.player.inventory.includes('meal'));
}

/** 手动送到已有顾客的一桌，待真实吃完离席后再返回，保留脏桌与落地金币。 */
function serve(game, table) {
  until(
    game,
    /** 以对应餐桌的真实经营阶段作为等待条件。 */ () =>
      game.state.restaurant.tables.some(
        /** 只有真正入座等待餐盘的顾客才接受本次送达。 */
        (state) => state.id === table.id && state.phase === 'waiting',
      ),
  );

  takeMeal(game);
  stand(game, table.servicePoint);

  until(
    game,
    /** 以对应餐桌的真实经营阶段作为等待条件。 */ () =>
      game.state.restaurant.tables.some(
        /** 大餐从背包扣除后桌子才进入真实进餐阶段。 */
        (state) => state.id === table.id && state.phase === 'eating',
      ),
    2,
  );

  stand(game, { x: 75, z: -60 });

  until(
    game,
    /** 以对应餐桌的真实经营阶段作为等待条件。 */ () =>
      game.state.restaurant.tables.some(
        /** 顾客离桌是出钱和脏桌的权威业务时刻。 */
        (state) => state.id === table.id && state.phase === 'dirty',
      ),
    12,
  );
}

/** 玩家取餐上限只阻止新增，不截断旧档餐盘或干涉员工原有业务。 */
test('玩家最多端一份大餐，旧档多份保留且员工领取不受此限制', () => {
  const { game, definition } = fixture({ maxCustomers: 0 });
  const kitchen = game.station('fixture-kitchen');

  cook(game, 4);
  takeMeal(game);
  tick(game, 2);
  assert.deepEqual(game.state.player.inventory, ['meal']);
  assert.equal(kitchen.stock, 3);
  assert.equal(game.interaction.blocked, true);
  assert.match(game.interaction.description, /先去送餐/);
  game._act(game.state.player, { kind: 'output', s: kitchen });
  assert.deepEqual(game.state.player.inventory, ['meal']);
  assert.equal(kitchen.stock, 3);

  // 此边界模拟已有多餐旧存档，载入后不以新限制删除任何真实餐盘。
  game.state.player.inventory.push('meal');
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  tick(loaded, 0.5);
  assert.deepEqual(loaded.state.player.inventory, ['meal', 'meal']);
  assert.equal(loaded.station('fixture-kitchen').stock, 3);

  const worker = {
    ...loaded.state.player,
    id: 'fixture-waiter',
    role: 'waiter',
    inventory: ['meal'],
  };

  loaded._act(worker, { kind: 'output', s: loaded.station('fixture-kitchen') });
  assert.deepEqual(worker.inventory, ['meal', 'meal']);
  assert.equal(loaded.station('fixture-kitchen').stock, 2);
  assert.equal(loaded.discardInventory('meal'), 2);
  tick(loaded, 0.5);
  assert.deepEqual(loaded.state.player.inventory, ['meal']);
  assert.equal(loaded.station('fixture-kitchen').stock, 1);
});

/** 原料上限按每种分别核验，十九补一后停止，超额旧库存与包中原料均不截断或吞掉。 */
test('厨房每种原料满二十后停止收货，超额旧档保持守恒', () => {
  const { definition } = fixture({ maxCustomers: 0 });

  const source = definition.stations.find(
    /** 使用当前通用厨房夹具的真实输入区域，只把两种原料上限设为二十。 */
    (station) => station.id === definition.restaurant.kitchenStationId,
  );

  source.inputCapacity = 20;
  const game = new Game({ levelDefinition: definition });
  const kitchen = game.station('fixture-kitchen');

  kitchen.inputs = { tomato: 19, egg: 20 };
  game.state.player.inventory = ['tomato', 'tomato', 'egg'];
  stand(game, kitchen.inputPoint);
  tick(game, 1);
  assert.deepEqual(kitchen.inputs, { tomato: 20, egg: 20 });
  assert.deepEqual(game.state.player.inventory, ['tomato', 'egg']);
  game._act(game.state.player, { kind: 'input', s: kitchen, product: 'egg' });
  assert.deepEqual(kitchen.inputs, { tomato: 20, egg: 20 });
  assert.deepEqual(game.state.player.inventory, ['tomato', 'egg']);
  kitchen.inputs = { tomato: 24, egg: 21 };
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  tick(loaded, 1);
  assert.deepEqual(loaded.station('fixture-kitchen').inputs, { tomato: 24, egg: 21 });
  assert.deepEqual(loaded.state.player.inventory, ['tomato', 'egg']);
});

/** 双原料开工后离开厨位暂停，回来继续且加工中途读档不重复消费材料。 */
test('餐馆只有双料齐全且人在厨位才加工，离开和锁控均暂停', () => {
  const { game } = fixture({ maxCustomers: 0 });
  const kitchen = game.station('fixture-kitchen');

  kitchen.inputs.tomato = 2;
  stand(game, kitchen.staffPoint);
  tick(game, 5);
  assert.equal(kitchen.stock, 0);
  assert.equal(kitchen.inputs.tomato, 2);
  kitchen.inputs.egg = 2;
  stand(game, { x: 75, z: -60 });
  tick(game, 5);
  assert.equal(kitchen.stock, 0);
  assert.equal(kitchen.inputs.egg, 2);
  stand(game, kitchen.staffPoint);
  tick(game, 1);
  assert.equal(kitchen.inputs.tomato, 1);
  assert.equal(kitchen.inputs.egg, 1);
  assert(kitchen.processingProgress > 0 && kitchen.processingProgress < 1);
  const progress = kitchen.processingProgress;

  stand(game, { x: 75, z: -60 });
  tick(game, 5);
  assert.equal(kitchen.processingProgress, progress);
  stand(game, kitchen.staffPoint);
  tick(game, 5, { controlsLocked: true });
  assert.equal(kitchen.processingProgress, progress);
  const loaded = fixture({ maxCustomers: 0 }).game;

  assert(loaded.load(game.serialize()));
  stand(loaded, loaded.station('fixture-kitchen').staffPoint);

  until(
    loaded,
    /** 读档后完成同一份餐，确认不会重复开启扣料。 */ () =>
      loaded.station('fixture-kitchen').stock === 1,
    5,
  );

  assert.equal(loaded.station('fixture-kitchen').inputs.tomato, 1);
  assert.equal(loaded.station('fixture-kitchen').inputs.egg, 1);
});

/** 番茄沿用挥割命中和逐片再生，割下的实物背在玩家身上而不是自动飞入厨房。 */
test('餐馆番茄田挥割背起番茄，成熟片耗尽后按本田时间再生', () => {
  const { game } = fixture({ maxCustomers: 0 });
  const field = game.station('fixture-tomato');

  stand(game, field.usePoint);

  until(
    game,
    /** 以背包中实际出现三颗番茄验证挥割命中，而非只观察镰刀动画。 */
    () =>
      game.state.player.inventory.filter(
        /** 只统计番茄，不让附近其它商品混入采集结果。 */
        (product) => product === 'tomato',
      ).length === 3,
    3,
  );

  assert.equal(field.stock, 0);
  assert.equal(game.station('fixture-kitchen').inputs.tomato, 0);

  assert(
    field.cropPatches.every(
      /** 每片的截止时间须晚于当前时刻，表明本刀真正消耗了成熟作物。 */
      (patch) => patch.readyAt > game.state.time,
    ),
  );

  stand(game, { x: 75, z: -60 });
  tick(game, 9);
  assert.equal(field.stock, 3);
  assert.equal(game.state.player.inventory.length, 3);
});

/** 自然鸡窝没有配方也能生蛋，满库存后暂停，取走后重新产出。 */
test('餐馆鸡窝不吃番茄自然生蛋，满仓停产且取走后恢复', () => {
  const { game } = fixture({ maxCustomers: 0 });
  const coop = game.station('fixture-coop');

  assert.equal(coop.recipe, undefined);
  tick(game, 8);
  assert.equal(coop.stock, 6);
  assert.equal(game.station('fixture-kitchen').inputs.tomato, 0);
  stand(game, coop.usePoint);

  until(
    game,
    /** 必须从鸡窝真实拾起鸡蛋，验证取货释放了库存槽。 */ () =>
      game.state.player.inventory.includes('egg'),
    2,
  );

  stand(game, { x: 75, z: -60 });
  tick(game, 2);
  assert.equal(coop.stock, 6);
});

/** 四桌收入逐桌落在走廊金币点，垃圾保留后等位客超时不会凭空进桌或支付。 */
test('四桌吃饭后各自出币并被垃圾占住，等位客超时生气离开', () => {
  const { game, tables } = fixture();

  cook(game, 4);

  for (const table of tables) serve(game, table);

  assert.equal(game.state.restaurant.served, 4);
  assert.equal(game.state.money, 0);

  assert.equal(
    game.state.cashPickups.reduce(
      /** 收入按实际面额求和，不能用可见网格数量代替金额。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
    80,
  );

  for (const table of tables) {
    const coins = game.state.cashPickups.filter(
      /** 每桌使用自己的设施标识绑定现金堆，不允许共用第一桌现金点。 */
      (coin) => coin.cashierId === table.stationId,
    );

    assert.equal(coins.length, 20);

    assert(
      coins.every(
        /** 叠层只改变高度，平面坐标始终对应当前桌的走廊落点。 */
        (coin) => coin.x === table.cashPoint.x && coin.z === table.cashPoint.z,
      ),
    );
  }

  const before = game.state.restaurant.angryLeft;

  tick(game, 30);
  assert(game.state.restaurant.angryLeft > before);

  assert(
    game.state.restaurant.tables.every(
      /** 等位超时不会自动抹掉脏桌，仍需玩家或员工来清理。 */
      (table) => table.phase === 'dirty',
    ),
  );

  assert.equal(game.state.restaurant.served, 4);
});

/** 清理必须持续在桌边完成；收金币不能清桌，半途离开也不能瞬间恢复座位。 */
test('清桌恢复接客且与领取金币独立，离开清理位不远程清扫', () => {
  const { game, tables } = fixture({ tableCount: 1, maxCustomers: 3 });

  cook(game, 1);
  serve(game, tables[0]);
  stand(game, tables[0].cashPoint);
  until(game, /** 全部落地币真正进入钱包后再验证脏桌仍存在。 */ () => game.state.money === 20, 4);
  assert.equal(game.state.restaurant.tables[0].phase, 'dirty');
  stand(game, tables[0].cleanPoint);
  tick(game, 0.6);
  stand(game, { x: 75, z: -60 });
  tick(game, 3);
  assert(['dirty', 'cleaning'].includes(game.state.restaurant.tables[0].phase));
  assert.equal(game.state.restaurant.served, 1);
  stand(game, tables[0].cleanPoint);

  until(
    game,
    /** 只有清理动作完整完成才能记下首次清桌。 */ () => game.state.restaurant.firstCleaned,
    4,
  );

  stand(game, { x: 75, z: -60 });

  until(
    game,
    /** 清洁后的同桌必须让下一位顾客实际入座待餐。 */ () =>
      game.state.restaurant.tables[0].phase === 'waiting',
    15,
  );

  assert.equal(game.state.restaurant.served, 1);
});

/** 顾客吃饭中和出钱后的脏桌分别读档，真实订单不会再次扣餐或再次发钱。 */
test('进餐和脏桌中途存档继续经营，不重复生成收益和餐盘', () => {
  const original = fixture({ tableCount: 1, maxCustomers: 1 });
  const { game, tables } = original;

  cook(game, 1);

  until(
    game,
    /** 清洁后的同桌必须让下一位顾客实际入座待餐。 */ () =>
      game.state.restaurant.tables[0].phase === 'waiting',
  );

  takeMeal(game);
  stand(game, tables[0].servicePoint);

  until(
    game,
    /** 实物送达后才进入进餐阶段，不能在取餐时提前计算。 */ () =>
      game.state.restaurant.tables[0].phase === 'eating',
    2,
  );

  stand(game, { x: 75, z: -60 });
  tick(game, 3);
  const eating = fixture({ tableCount: 1, maxCustomers: 1 }).game;

  assert(eating.load(game.serialize()));

  until(
    eating,
    /** 继续完成读档前的那一位顾客，以真实离桌计数确认。 */ () =>
      eating.state.restaurant.served === 1,
    8,
  );

  assert.equal(eating.state.cashPickups.length, 20);
  assert.equal(eating.state.player.inventory.length, 0);
  const dirty = fixture({ tableCount: 1, maxCustomers: 1 }).game;

  assert(dirty.load(eating.serialize()));
  tick(dirty, 25);
  assert.equal(dirty.state.restaurant.served, 1);
  assert.equal(dirty.state.cashPickups.length, 20);
  assert.equal(dirty.state.restaurant.tables[0].phase, 'dirty');
});

/** 未解锁餐桌不接客；无餐馆配置的旧关继续既有自动加工，不被站位规则污染。 */
test('餐馆桌解锁和旧关自动生产彼此隔离', () => {
  const locked = fixture({ tableCount: 0 }).game;

  tick(locked, 10);
  assert.equal(locked.state.customers.length, 0);
  const old = fixture({ maxCustomers: 0, restaurant: false }).game;
  const kitchen = old.station('fixture-kitchen');

  kitchen.inputs.tomato = 1;
  kitchen.inputs.egg = 1;
  tick(old, 5);
  assert.equal(kitchen.stock, 1);
  assert.equal(old.state.restaurant, undefined);
});

/** 三岗独立付费招聘后，原料工真实割菜取蛋、厨师就位加工，服务员端餐清桌形成持续营业。 */
test('厨师原料工服务员独立招聘并持续协作，未雇岗位不被自动赠送', () => {
  const { definition } = fixture({ tableCount: 1, maxCustomers: 3 });

  definition.startingMoney = 3;
  const game = new Game({ levelDefinition: definition });

  assert(game.hire('fixture-porter'));
  assert.deepEqual(game.state.hired, ['fixture-porter']);
  assert.equal(game.state.workers[0].role, 'porter');
  assert(game.hire('fixture-chef'));
  assert.equal(game.state.workers.length, 2);
  assert(game.hire('fixture-waiter'));
  assert.equal(game.state.money, 0);
  stand(game, { x: 75, z: -60 });

  until(
    game,
    /** 至少完成两位顾客，才能证明一次送餐后的脏桌真正被员工释放并再次利用。 */
    () => (game.state.restaurant?.served || 0) >= 2,
    160,
  );

  assert(game.state.restaurant.firstSupplied);
  assert(game.state.restaurant.firstCooked);
  assert(game.state.restaurant.firstCleaned);
  assert.equal(game.state.money, 0, '服务员不替玩家收取桌旁金币');
  assert(game.state.cashPickups.length >= 40);
  assert(game.state.stats.harvested > 0, '番茄必须经挥割采集而不是直接生成机器原料');
});

/** 所有桌已占用且门外有人等位时，空手服务员即使有成品也先释放脏桌，再返回送餐。 */
test('服务员有等位且无干净桌时优先清桌，完成后恢复送餐', () => {
  const { definition, tables } = fixture();
  const events = [];

  definition.startingMoney = 1;

  const game = new Game({
    levelDefinition: definition,
    /** 记录清理与送达的实际先后顺序，避免只检查服务员所选任务名称。 */
    onEvent: (event) => events.push(event),
  });

  cook(game, 2);
  serve(game, tables[0]);

  until(
    game,
    /** 确认真有顾客等位，不能把单纯没有空桌误当紧急清理。 */
    () =>
      game.state.customers.some(
        /** 等位是餐馆专有阶段，不混入已经入座等餐的人。 */
        (customer) => customer.phase === 'restaurant-wait',
      ),
    12,
  );

  assert.equal(game.station('fixture-kitchen').stock, 1);
  assert(game.hire('fixture-waiter'));
  const before = events.length;

  until(
    game,
    /** 两个真实动作都发生后再比较顺序，避免挑选任务后卡路也算通过。 */
    () =>
      events.slice(before).some(
        /** 送餐事件只可能来自服务员，玩家一直待在区域外。 */
        (event) => event.type === 'restaurant-served',
      ),
    40,
  );

  const actions = events.slice(before).filter(
    /** 只保留与优先级相关的业务完成事件。 */
    (event) => ['restaurant-cleaned', 'restaurant-served'].includes(event.type),
  );

  assert.equal(actions[0].type, 'restaurant-cleaned');
  assert.equal(actions[1].type, 'restaurant-served');
});

/** 手持另一份餐盘仍能清桌，离开后服务员可接手剩余清理进度而不吞掉玩家食物。 */
test('玩家携餐可清桌且中途离开允许服务员接手', () => {
  const { definition, tables } = fixture({ tableCount: 1, maxCustomers: 3 });

  definition.startingMoney = 1;
  const game = new Game({ levelDefinition: definition });

  cook(game, 2);
  serve(game, tables[0]);
  takeMeal(game);
  stand(game, tables[0].cleanPoint);
  tick(game, 0.6);
  assert.equal(game.state.restaurant.tables[0].phase, 'cleaning');
  assert(game.state.restaurant.tables[0].timer > 0);
  assert(game.state.player.inventory.includes('meal'));
  stand(game, { x: 75, z: -60 });
  assert(game.hire('fixture-waiter'));

  until(
    game,
    /** 玩家离开之后只由员工完成清理，不让旧cleanerId永久锁住桌子。 */
    () => game.state.restaurant.firstCleaned,
    20,
  );

  assert(game.state.player.inventory.includes('meal'));
});

/** 扩展同一关时只补餐馆新增设施，旧章钱包、原料、背包和祭祀中间状态必须原样保留。 */
test('同关第一章旧存档升级补餐馆设施，不赠资不丢旧库存和祭祀状态', () => {
  const current = fixture({ tableCount: 0, maxCustomers: 0 });
  const oldDefinition = structuredClone(current.definition);

  delete oldDefinition.restaurant;

  oldDefinition.stations = oldDefinition.stations.filter(
    /** 旧章只存在这一座旧田，其他餐馆设施在新定义中才出现。 */
    (station) => station.id === 'fixture-tomato',
  );

  oldDefinition.stages = [
    {
      ...oldDefinition.stages[0],
      stations: ['fixture-tomato'],
    },
  ];

  oldDefinition.jobs = [];
  oldDefinition.startingMoney = 17;
  const old = new Game({ levelDefinition: oldDefinition });

  old.state.player.inventory = ['tomato', 'egg'];
  old.station('fixture-tomato').stock = 2;

  old.state.ritual = {
    phase: 'transport',
    timer: 0.3,
    completed: 4,
    dispatched: 3,
    sequence: 4,
    serviceId: 'ritual-4',
    operatorId: null,
    materialConsumed: true,
    rewardCreated: true,
    coffinProgress: 0.2,
    queuedBodies: 2,
    startedAt: 12,
  };

  const progress = structuredClone(old.state.ritual);

  assert(current.game.load(old.serialize()));
  assert.equal(current.game.state.money, 17);
  assert.deepEqual(current.game.state.player.inventory, ['tomato', 'egg']);
  assert.deepEqual(current.game.state.ritual, progress);
  assert.equal(current.game.station('fixture-tomato').stock, 2);
  assert.equal(current.game.station('fixture-kitchen').inputs.tomato, 0);
  assert.equal(current.game.station('fixture-kitchen').inputs.egg, 0);
  assert.equal(current.game.state.cashPickups.length, 0);
  assert.equal(current.game.station('fixture-table-1').active, false);
  const saved = current.game.serialize();

  assert(current.game.load(saved), '迁移后的档能再次正常载入');
  assert.equal(current.game.state.money, 17);
  const ordinary = fixture({ restaurant: false, tableCount: 0 }).game;

  assert.equal(ordinary.load(old.serialize()), false, '普通关不接受缺失设施的残缺档');
});

/** 作者移动餐桌后旧档继续采用新业务点和现金槽，收入面额及已服务人数不随布局变化重算。 */
test('餐桌作者位置变化后读档重排现金到新槽，金额和服务次数保持不变', () => {
  const { game, tables, definition } = fixture({ tableCount: 1, maxCustomers: 1 });

  cook(game, 1);
  serve(game, tables[0]);
  const saved = game.serialize();
  const moved = structuredClone(definition);
  const table = moved.restaurant.tables[0];

  const station = moved.stations.find(
    /** 现金槽与桌业务点必须属于同一个稳定设施，不能误改其他桌的落点。 */
    (entry) => entry.id === table.stationId,
  );

  for (const key of ['cashPoint', 'seatPoint', 'servicePoint', 'cleanPoint']) {
    table[key].x += 10;
    table[key].z -= 5;
  }

  station.x += 10;
  station.z -= 5;
  station.usePoint = { ...table.servicePoint };
  station.cashOutputSlots = [{ ...table.cashPoint, id: 'moved-cash' }];

  for (const point of station.cashPickupArea) {
    point.x += 10;
    point.z -= 5;
  }

  const loaded = new Game({ levelDefinition: moved });

  assert(loaded.load(saved));
  assert.equal(loaded.state.restaurant.served, 1);
  assert.equal(loaded.state.served, 1);
  assert.equal(loaded.state.money, 0);
  assert.equal(loaded.state.checkoutRevenue, 20);

  assert.equal(
    loaded.state.cashPickups.reduce(
      /** 只按存档中真实面额核对守恒，布局迁移不得补发任何零钱。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
    20,
  );

  assert(
    loaded.state.cashPickups.every(
      /** 重排必须使用当前作者槽的平面坐标和稳定槽编号。 */
      (coin) =>
        coin.x === table.cashPoint.x &&
        coin.z === table.cashPoint.z &&
        coin.slotId === 'moved-cash',
    ),
  );

  assert.deepEqual(loaded.levelDefinition.restaurant.tables[0].seatPoint, table.seatPoint);
  assert.deepEqual(loaded.levelDefinition.restaurant.tables[0].servicePoint, table.servicePoint);
  assert.equal(loaded.state.restaurant.tables[0].phase, 'dirty');
  assert(loaded.load(loaded.serialize()));
  assert.equal(loaded.state.cashPickups.length, 20, '反复载入新布局不复制金币');
});

/** 非法时间与重复标识必须在开局时拒绝，不能用零秒循环吞料或让两桌共享存档状态。 */
test('餐馆拒绝零值与非有限时长，以及重复桌号或桌设施号', () => {
  const { definition } = fixture({ maxCustomers: 0 });

  for (const key of [
    'cookSeconds',
    'eatSeconds',
    'cleanSeconds',
    'waitSeconds',
    'mealWaitSeconds',
    'spawnSeconds',
  ]) {
    for (const value of [0, -1, NaN, Infinity]) {
      const invalid = structuredClone(definition.restaurant);

      invalid[key] = value;

      assert.throws(
        /** 直接校验保留NaN原值，避免JSON序列化把非法数字悄悄转换为null。 */
        () => validateRestaurantDefinition(invalid),
        new RegExp(`${key}.*有限正数`),
      );
    }
  }

  for (const key of ['id', 'stationId']) {
    const invalid = structuredClone(definition.restaurant);

    invalid.tables[1][key] = invalid.tables[0][key];

    assert.throws(
      /** 桌业务身份和设施身份都不可重复，现金与顾客预约必须逐桌独立。 */
      () => validateRestaurantDefinition(invalid),
      /餐桌标识不可为空或重复/,
    );
  }
});

/** 等位容量受真实作者点限制，只有一桌时不能生成超出三个等位点的顾客堵住出生口。 */
test('一桌三等位满员停生客，脏桌只保留三位等位且清桌后继续接客', () => {
  const { definition, tables } = fixture({ tableCount: 1, maxCustomers: 7 });
  const events = [];

  definition.restaurant.waitSeconds = 9999;
  definition.restaurant.mealWaitSeconds = 9999;

  const game = new Game({
    levelDefinition: definition,
    /** 通过真实入场事件验证清桌后重新放客，不直接增加顾客或重置生成时钟。 */
    onEvent: (event) => events.push(event),
  });

  /** 每个模拟帧同时检查等位与总容量，避免只在末帧看到恰好没有超员。 */
  function assertCapacity() {
    const waiting = game.state.customers.filter(
      /** 已预约桌位或离店者不占用入口等位点。 */
      (customer) => customer.phase === 'restaurant-wait',
    );

    const staying = game.state.customers.filter(
      /** 离店通道中的角色尚可见，但不作为餐馆营业接待名额。 */
      (customer) => customer.phase !== 'restaurant-exit',
    );

    const atSpawn = game.state.customers.filter(
      /** 出生点附近不能同时叠出两名顾客，额外等位者不能被塞回出生点。 */
      (customer) => Math.hypot(customer.x, customer.z + 30) < 1,
    );

    assert(waiting.length <= 3, '作者只提供三个等位点');
    assert(staying.length <= 4, '一张桌加三个等位点最多接待四位顾客');
    assert(atSpawn.length <= 1, '出生点不可叠客');
  }

  for (let frame = 0; frame < 800; frame++) {
    game.update(0.05);
    assertCapacity();
  }

  assert.equal(game.state.customers.length, 4);

  assert.equal(
    game.state.customers.filter(
      /** 满容量时应恰好有三位等位，另一位已经入桌。 */
      (customer) => customer.phase === 'restaurant-wait',
    ).length,
    3,
  );

  assert(
    game.state.customers.every(
      /** 三个等位点都应能实际到达，满员后入口保持空闲而非停在回退出生点。 */
      (customer) => Math.hypot(customer.x, customer.z + 30) > 1,
    ),
  );

  cook(game, 1);
  serve(game, tables[0]);

  for (let frame = 0; frame < 600; frame++) {
    game.update(0.05);
    assertCapacity();
  }

  assert.equal(game.state.restaurant.tables[0].phase, 'dirty');
  assert.equal(game.state.customers.length, 3, '脏桌期间只能留下三个真实等位名额');

  assert(
    game.state.customers.every(
      /** 脏桌不允许新客预约，也不能把第四位顾客挤在出生点等待。 */
      (customer) => customer.phase === 'restaurant-wait',
    ),
  );

  const arrivals = events.filter(
    /** 在清桌前记录入场次数，用于区分旧客入座和真正恢复补员。 */
    (event) => event.type === 'restaurant-arrival',
  ).length;

  stand(game, tables[0].cleanPoint);

  until(
    game,
    /** 释放桌位必须由玩家真实清理完成，不能直接改为clean绕过调度。 */
    () => game.state.restaurant.firstCleaned,
    4,
  );

  stand(game, { x: 75, z: -60 });

  until(
    game,
    /** 有一位等位客真实入桌并补进新客，才说明容量门槛不会永久封死客流。 */
    () =>
      game.state.restaurant.tables[0].phase === 'waiting' &&
      events.filter(
        /** 统计系统正式生成的入场事件。 */
        (event) => event.type === 'restaurant-arrival',
      ).length > arrivals,
    20,
  );

  assertCapacity();
  assert.equal(game.state.restaurant.served, 1);
});

/** 反馈读取正式配方和生产状态，实际开工后不因原料已扣空而错误报告缺料。 */
test('厨房反馈区分真实缺料、六秒加工、离位暂停及餐台已满', () => {
  const { definition } = fixture({ maxCustomers: 0 });

  const source = definition.stations.find(
    /** 保持正式双料配方和六秒时长，仅使用专项夹具的独立站位。 */
    (station) => station.id === definition.restaurant.kitchenStationId,
  );

  source.recipe = { tomato: 4, egg: 4 };
  source.capacity = 4;
  definition.restaurant.cookSeconds = 6;
  const game = new Game({ levelDefinition: definition });
  const kitchen = game.station('fixture-kitchen');

  kitchen.inputs = { tomato: 2, egg: 1 };
  stand(game, kitchen.staffPoint);
  tick(game, 1);
  let feedback = game.restaurantSystem.getKitchenFeedback();

  assert.equal(feedback.engaged, true);
  assert.equal(feedback.status, 'missing');
  assert.equal(feedback.text, '番茄缺2 · 鸡蛋缺3');
  assert.equal(game.interaction.description, feedback.text);
  assert.equal(kitchen.processing, false);
  assert.deepEqual(kitchen.inputs, { tomato: 2, egg: 1 });
  kitchen.inputs = { tomato: 4, egg: 4 };
  tick(game, 3);
  feedback = game.restaurantSystem.getKitchenFeedback();
  assert.equal(feedback.status, 'processing');
  assert(Math.abs(feedback.progress - 0.5) < 1e-8);
  assert(!feedback.text.includes('缺'));
  assert.deepEqual(kitchen.inputs, { tomato: 0, egg: 0 });
  stand(game, { x: 70, z: -60 });
  tick(game, 2);
  feedback = game.restaurantSystem.getKitchenFeedback();
  assert.equal(feedback.status, 'paused');
  assert.equal(feedback.engaged, false);
  assert(Math.abs(feedback.progress - 0.5) < 1e-8);
  assert.equal(kitchen.stock, 0);
  stand(game, kitchen.staffPoint);
  tick(game, 3);
  assert.equal(kitchen.stock, 1);
  assert.equal(game.restaurantSystem.getKitchenFeedback().status, 'missing');
  kitchen.stock = 4;
  tick(game, 0.1);
  feedback = game.restaurantSystem.getKitchenFeedback();
  assert.equal(feedback.status, 'full');
  assert.equal(feedback.progress, null);
});

/** 十二秒加工与四份成品上限共同生效，满台期间不能预扣下一单原料或推进加工。 */
test('十二秒一份大餐，满四份停工，真实取走后才继续下一单', () => {
  const { definition } = fixture({ maxCustomers: 0 });

  const source = definition.stations.find(
    /** 仅调整本夹具厨房的产能参数，其他设施和既有回归保持原定义。 */
    (entry) => entry.id === definition.restaurant.kitchenStationId,
  );

  source.capacity = 4;
  source.duration = 12;
  definition.restaurant.cookSeconds = 12;
  const game = new Game({ levelDefinition: definition });
  const kitchen = game.station('fixture-kitchen');

  kitchen.inputs.tomato = 5;
  kitchen.inputs.egg = 5;
  stand(game, kitchen.staffPoint);
  tick(game, 11.95);
  assert.equal(kitchen.stock, 0, '不足十二秒不得产出首餐');
  assert(kitchen.processingProgress > 0.99 && kitchen.processingProgress < 1);
  tick(game, 0.05);
  assert.equal(kitchen.stock, 1, '满十二秒才产出一份');
  tick(game, 36);
  assert.equal(kitchen.stock, 4);
  assert.equal(kitchen.processing, false);
  assert.equal(kitchen.processingProgress, 0);
  assert.deepEqual(kitchen.inputs, { tomato: 1, egg: 1 });
  tick(game, 24);
  assert.equal(kitchen.stock, 4, '人在厨位也不能让成品台超过四份');
  assert.equal(kitchen.processingProgress, 0, '满台不能推进下一份加工');
  assert.deepEqual(kitchen.inputs, { tomato: 1, egg: 1 }, '满台不能预扣下一单原料');
  takeMeal(game);
  assert.equal(kitchen.stock, 3);
  assert.deepEqual(kitchen.inputs, { tomato: 1, egg: 1 }, '离开厨位取餐不会自动开下一单');
  stand(game, kitchen.staffPoint);
  tick(game, 11.95);
  assert.equal(kitchen.stock, 3);
  assert.deepEqual(kitchen.inputs, { tomato: 0, egg: 0 });
  tick(game, 0.05);
  assert.equal(kitchen.stock, 4);

  assert.equal(
    game.state.player.inventory.filter(
      /** 玩家实际取走的那份仍留在背包，与台上四份合计五份。 */
      (product) => product === 'meal',
    ).length,
    1,
  );
});

/** 旧成品台六份缩为四份时，余下两份回到背包，满背包也不能吞掉旧玩家财产。 */
test('旧餐馆六份成品迁移为台四背二且总量守恒，重复读档和其他店不受影响', () => {
  const { game: oldGame, definition } = fixture({ maxCustomers: 0 });

  cook(oldGame, 6);
  oldGame.state.money = 73;
  oldGame.state.player.inventory = Array(60).fill('tomato');
  oldGame.station('fixture-kitchen').inputs = { tomato: 3, egg: 4 };
  const save = oldGame.serialize();
  const current = structuredClone(definition);

  const kitchenSource = current.stations.find(
    /** 新版本只降低餐馆成品台容量，旧档实物数量仍须完整保留。 */
    (entry) => entry.id === current.restaurant.kitchenStationId,
  );

  kitchenSource.capacity = 4;
  kitchenSource.duration = 12;
  current.restaurant.cookSeconds = 12;
  const loaded = new Game({ levelDefinition: current });

  assert(loaded.load(save));
  const kitchen = loaded.station('fixture-kitchen');

  assert.equal(kitchen.capacity, 4);
  assert.equal(kitchen.stock, 4);
  assert.equal(loaded.state.player.inventory.length, 62, '旧物暂超背包上限也不能被删除');

  assert.equal(
    loaded.state.player.inventory.filter(
      /** 原有六十份原料保持顺序和数量，不把迁移成品替换成原料。 */
      (product) => product === 'tomato',
    ).length,
    60,
  );

  assert.equal(
    loaded.state.player.inventory.filter(
      /** 台上超出的两份变为真实可送餐商品，不能只保留一个诊断计数。 */
      (product) => product === 'meal',
    ).length,
    2,
  );

  assert.deepEqual(kitchen.inputs, { tomato: 3, egg: 4 });
  assert.equal(kitchen.processing, false);
  assert.equal(kitchen.processingProgress, 0);
  assert.equal(loaded.state.money, 73);
  assert.equal(loaded.state.cashPickups.length, 0);
  const migratedSave = loaded.serialize();
  const repeated = new Game({ levelDefinition: current });

  assert(repeated.load(migratedSave));
  assert.equal(repeated.station('fixture-kitchen').stock, 4);
  assert.deepEqual(repeated.state.player.inventory, loaded.state.player.inventory);
  assert.equal(repeated.state.money, 73);
  const ordinary = fixture({ maxCustomers: 0, restaurant: false });

  cook(ordinary.game, 6);
  ordinary.definition.stations[0].capacity = 4;
  const ordinaryLoaded = new Game({ levelDefinition: ordinary.definition });

  assert(ordinaryLoaded.load(ordinary.game.serialize()));

  assert.equal(
    ordinaryLoaded.station('fixture-kitchen').stock,
    6,
    '普通关原有库存不受餐馆专属迁移影响',
  );

  assert.deepEqual(ordinaryLoaded.state.player.inventory, []);
});

/** 缩容时已经开工的那份保存原进度，满台暂停，释放槽位后续作且不重复扣料。 */
test('餐馆缩容保留已扣原料和加工进度，取走满台成品后续作不重复扣料', () => {
  const { game: oldGame, definition } = fixture({ maxCustomers: 0 });

  cook(oldGame, 5);
  const oldKitchen = oldGame.station('fixture-kitchen');

  oldKitchen.inputs = { tomato: 2, egg: 3 };
  stand(oldGame, oldKitchen.staffPoint);
  tick(oldGame, 2);
  assert.equal(oldKitchen.stock, 5);
  assert.equal(oldKitchen.processing, true);
  assert(Math.abs(oldKitchen.processingProgress - 0.5) < 1e-8);
  const progress = oldKitchen.processingProgress;
  const inputs = structuredClone(oldKitchen.inputs);
  const current = structuredClone(definition);

  current.stations[0].capacity = 4;
  current.stations[0].duration = 12;
  current.restaurant.cookSeconds = 12;
  const loaded = new Game({ levelDefinition: current });

  assert(loaded.load(oldGame.serialize()));
  const kitchen = loaded.station('fixture-kitchen');

  assert.equal(kitchen.stock, 4);
  assert.deepEqual(loaded.state.player.inventory, ['meal']);
  assert.equal(kitchen.processing, true);
  assert.equal(kitchen.processingProgress, progress);
  assert.deepEqual(kitchen.inputs, inputs);
  stand(loaded, kitchen.staffPoint);
  tick(loaded, 12);
  assert.equal(kitchen.stock, 4);
  assert.equal(kitchen.processingProgress, progress, '旧档加工中的餐在满台时也必须暂停');
  assert.deepEqual(kitchen.inputs, inputs);
  // 玩家已持迁移保留的一餐，由员工实际领取一份，释放成品台继续既有加工。
  const waiter = { id: 'legacy-waiter', inventory: [], ...kitchen.outputPoint };

  loaded._act(waiter, { kind: 'output', s: kitchen });
  assert.equal(kitchen.stock, 3);
  assert.deepEqual(waiter.inventory, ['meal']);
  stand(loaded, kitchen.staffPoint);
  tick(loaded, 5.95);
  assert.equal(kitchen.stock, 3);
  tick(loaded, 0.05);
  assert.equal(kitchen.stock, 4);
  assert.equal(kitchen.processing, false);
  assert.deepEqual(kitchen.inputs, inputs, '延续原来的半份加工不重复扣除双料');
  assert.deepEqual(loaded.state.player.inventory, ['meal']);
});

/** 给既有餐馆夹具添加真实入口现金台，省略此扩展的历史夹具仍逐桌出币。 */
function withCentralRestaurantCash(definition) {
  const current = structuredClone(definition);
  const cashId = 'fixture-restaurant-cash';
  const cashPoint = { x: -75, y: 0.5, z: -35 };

  current.restaurant.cashStationId = cashId;

  current.stations.push(
    station(cashId, 'cashier', null, cashPoint.x, cashPoint.z, {
      capacity: 0,
      queue: [],
      queueSlots: [],
      customerSlots: [{ x: -70, z: -35 }],
      progress: 0,
      checkout: null,
      cashOutputSlots: [{ ...cashPoint, id: 'restaurant-entrance-cash' }],
      cashPickupArea: [
        { x: cashPoint.x - 1.5, z: cashPoint.z - 1.5 },
        { x: cashPoint.x + 1.5, z: cashPoint.z - 1.5 },
        { x: cashPoint.x + 1.5, z: cashPoint.z + 1.5 },
        { x: cashPoint.x - 1.5, z: cashPoint.z + 1.5 },
      ],
    }),
  );

  current.stages
    .find(
      /** 入口现金台随第一餐桌启用，不增加免费收银服务或额外建设阶段。 */
      (stage) => stage.stations.includes(current.restaurant.tables[0].stationId),
    )
    .stations.push(cashId);

  return current;
}

/** 四桌的新餐费统一落到入口现金台，清理仍逐桌执行，领取不再回到各桌边。 */
test('四桌餐费集中到入口现金台且在那里实际收取，不产生普通收银队列', () => {
  const { definition, tables } = fixture();
  const current = withCentralRestaurantCash(definition);
  const game = new Game({ levelDefinition: current });

  cook(game, 4);

  for (const table of tables) serve(game, table);

  until(
    game,
    /** 四位顾客必须实际走到入口交币，离桌脏桌并不等于已完成付款。 */
    () => game.state.restaurant.served === 4,
    40,
  );

  assert.equal(game.state.restaurant.served, 4);
  assert.equal(game.state.cashPickups.length, 80);

  assert(
    game.state.cashPickups.every(
      /** 每个金币只有一个现金台归属，不能让四桌各自在重叠位置生成一堆。 */
      (coin) =>
        coin.cashierId === current.restaurant.cashStationId && coin.x === -75 && coin.z === -35,
    ),
  );

  assert(
    game.state.restaurant.tables.every(
      /** 收入集中不会替玩家清掉任何桌子的垃圾。 */
      (table) => table.phase === 'dirty',
    ),
  );

  stand(game, tables[0].cashPoint);
  tick(game, 3);
  assert.equal(game.state.money, 0, '原桌边位置不再收取集中现金');
  stand(game, { x: -75, z: -35 });

  assert(
    !game._actions(game.state.player).some(
      /** 入口现金台只负责拾币，不能向玩家显示普通等待排队或打包收银操作。 */
      (action) => action.s.id === current.restaurant.cashStationId,
    ),
  );

  until(
    game,
    /** 必须由既有CashSystem实际拾取全部金币，不能迁移时直接加钱包。 */
    () => game.state.money === 80,
    12,
  );

  assert.equal(game.state.cashPickups.length, 0);
  assert.deepEqual(game.station(current.restaurant.cashStationId).queue, []);
  assert.equal(game.station(current.restaurant.cashStationId).checkout, null);
  assert.equal(game.state.restaurant.served, 4);
});

/** 已玩餐馆十三设施存档只补新增现金台，旧桌金币合池时保留编号、钱数和原有桌况。 */
test('已玩餐馆十三设施迁移十四设施，旧四桌金币统一归池且金额与状态守恒', () => {
  const { definition, tables } = fixture();

  for (let index = 0; index < 6; index++) {
    definition.stations.push(
      station(
        `legacy-chapter-${index}`,
        index === 0 ? 'cashier' : 'plant',
        index === 0 ? null : 'tomato',
        80,
        -55 + index * 6,
        index === 0
          ? {
              queue: [],
              queueSlots: [],
              checkout: null,
              cashOutputSlots: [{ id: 'legacy-cash', x: 80, y: 0.5, z: -55 }],
            }
          : {},
      ),
    );
  }

  const old = new Game({ levelDefinition: definition });

  assert.equal(old.state.stations.length, 13);
  cook(old, 4);

  for (const table of tables) serve(old, table);

  old.state.money = 73;
  old._spawnCash(7, old.station('legacy-chapter-0'));
  const oldCoins = structuredClone(old.state.cashPickups);
  const oldRestaurant = structuredClone(old.state.restaurant);
  const oldInventory = [...old.state.player.inventory];
  const save = old.serialize();
  const current = withCentralRestaurantCash(definition);
  const loaded = new Game({ levelDefinition: current });

  assert(loaded.load(save));
  assert.equal(loaded.state.stations.length, 14);
  assert.equal(loaded.station(current.restaurant.cashStationId).active, true);
  assert.deepEqual(loaded.state.restaurant, oldRestaurant);
  assert.deepEqual(loaded.state.player.inventory, oldInventory);
  assert.equal(loaded.state.money, 73);
  assert.equal(loaded.state.cashPickups.length, oldCoins.length);

  assert.equal(
    loaded.state.cashPickups.reduce(
      /** 迁移不能增发、销毁或提前收取已落地的任何金额。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
    87,
  );

  const oldTableIds = new Set(
    tables.map(
      /** 只有本餐馆旧桌金币需要改归属，第一章现金必须保留原台。 */
      (table) => table.stationId,
    ),
  );

  for (const original of oldCoins) {
    const migrated = loaded.state.cashPickups.find(
      /** 同一金币仍使用原编号，不能删除后重新生成一批替代金币。 */
      (coin) => coin.id === original.id,
    );

    assert(migrated);
    assert.equal(migrated.value, original.value);
    assert.equal(migrated.age, original.age);

    if (oldTableIds.has(original.cashierId)) {
      assert.equal(migrated.cashierId, current.restaurant.cashStationId);
      assert.equal(migrated.x, -75);
      assert.equal(migrated.z, -35);
      assert.equal(migrated.slotId, 'restaurant-entrance-cash');
    } else assert.equal(migrated.cashierId, original.cashierId);
  }

  const again = new Game({ levelDefinition: current });

  assert(again.load(loaded.serialize()));
  assert.deepEqual(again.state.cashPickups, loaded.state.cashPickups);
  assert.equal(again.state.money, 73);
  assert.deepEqual(again.state.restaurant, oldRestaurant);
  const damaged = JSON.parse(save);

  damaged.state.stations = damaged.state.stations.filter(
    /** 第二章旧档缺现金台之外还缺厨房时必须拒绝，不能借迁移放宽损坏存档。 */
    (entry) => entry.id !== current.restaurant.kitchenStationId,
  );

  assert.equal(new Game({ levelDefinition: current }).load(damaged), false);
});

/** 第一章尚无餐馆动态状态时，新入口现金台应与全部第二章设施一起安全补齐。 */
test('第一章旧档可补入包含集中现金台的新餐馆设施，未开桌时现金台仍锁定', () => {
  const { definition } = fixture({ tableCount: 0, maxCustomers: 0 });
  const current = withCentralRestaurantCash(definition);
  const oldDefinition = structuredClone(definition);

  delete oldDefinition.restaurant;
  oldDefinition.stations = [oldDefinition.stations[1]];
  oldDefinition.stages = [{ ...oldDefinition.stages[0], stations: ['fixture-tomato'] }];
  oldDefinition.jobs = [];
  oldDefinition.startingMoney = 29;
  const old = new Game({ levelDefinition: oldDefinition });

  old.state.player.inventory = ['tomato', 'egg'];
  const loaded = new Game({ levelDefinition: current });

  assert(loaded.load(old.serialize()));
  assert.equal(loaded.state.stations.length, current.stations.length);
  assert.equal(loaded.station(current.restaurant.cashStationId).active, false);
  assert.equal(loaded.state.money, 29);
  assert.deepEqual(loaded.state.player.inventory, ['tomato', 'egg']);
  assert.equal(loaded.state.cashPickups.length, 0);
  assert.deepEqual(loaded.state.unlockedStages, old.state.unlockedStages);
});

/** 顾客付款必须真实走到入口，途中存档只保存待付款，清桌可与回门付款并行。 */
test('顾客离桌后走到入口才交金币，途中重载不提前记账或重复发钱', () => {
  const { definition, tables } = fixture({ tableCount: 1, maxCustomers: 1 });
  const current = withCentralRestaurantCash(definition);
  const events = [];

  const game = new Game({
    levelDefinition: current,
    /** 仅观察正式付款事件，不在事件回调补币或修改顾客阶段。 */
    onEvent: (event) => events.push(event),
  });

  cook(game, 1);
  serve(game, tables[0]);

  const paying = game.state.customers.find(
    /** 真实吃完且离桌后，顾客应带着待付款前往入口。 */
    (customer) => customer.phase === 'restaurant-pay',
  );

  assert(paying);
  assert.equal(paying.pendingRestaurantPayment, 20);
  assert.equal(paying.restaurantPaymentCreated, false);
  assert.equal(game.state.restaurant.tables[0].phase, 'dirty');
  assert.equal(game.state.restaurant.served, 0);
  assert.equal(game.state.checkoutRevenue, 0);
  assert.equal(game.state.money, 0);
  assert.equal(game.state.cashPickups.length, 0);

  assert.equal(
    events.filter(
      /** 尚未走到交币点，不能把餐后离桌事件当作已经付款。 */
      (event) => event.type === 'restaurant-finished',
    ).length,
    0,
  );

  stand(game, tables[0].cleanPoint);

  until(
    game,
    /** 桌子可以先清理接待下一单，不必等上一位顾客走回门口。 */
    () => game.state.restaurant.firstCleaned,
    3,
  );

  assert.equal(
    game.state.customers.find(
      /** 同一顾客在清桌期间仍在真实走向远处交币点。 */
      (customer) => customer.id === paying.id,
    ).phase,
    'restaurant-pay',
  );

  assert.equal(game.state.cashPickups.length, 0);
  const loadedEvents = [];

  const loaded = new Game({
    levelDefinition: current,
    /** 恢复后仍只监听一次真实交币，不通过回调弥补或删除现金。 */
    onEvent: (event) => loadedEvents.push(event),
  });

  assert(loaded.load(game.serialize()));
  assert.equal(loaded.state.customers[0].phase, 'restaurant-pay');
  assert.equal(loaded.state.customers[0].pendingRestaurantPayment, 20);
  const cashier = loaded.station(current.restaurant.cashStationId);

  cashier.active = false;
  stand(loaded, { x: 75, z: -60 });
  tick(loaded, 8);

  assert.equal(
    loaded.state.customers[0].phase,
    'restaurant-pay',
    '现金台暂未启用时不能吞钱或让顾客直接离开',
  );

  assert.equal(loaded.state.customers[0].pendingRestaurantPayment, 20);
  assert.equal(loaded.state.checkoutRevenue, 0);
  assert.equal(loaded.state.cashPickups.length, 0);
  cashier.active = true;

  until(
    loaded,
    /** 必须由顾客真实走到作者交币点，再生成一笔餐费。 */
    () => loaded.state.restaurant.served === 1,
    40,
  );

  const deposited = loaded.state.customers.find(
    /** 交币完成的角色尚在出口路上，便于核对提交位置和幂等标志。 */
    (customer) => customer.id === paying.id,
  );

  assert(deposited);
  assert.equal(deposited.phase, 'restaurant-exit');
  assert.equal(deposited.restaurantPaymentCreated, true);
  assert.equal(deposited.pendingRestaurantPayment, 0);

  assert(
    Math.hypot(deposited.x + 70, deposited.z + 35) <= 0.35,
    '实际到达customerSlots[0]，而非玩家领币点',
  );

  assert.equal(loaded.state.checkoutRevenue, 20);
  assert.equal(loaded.state.money, 0, '顾客交币不直接进入玩家钱包');
  assert.equal(loaded.state.cashPickups.length, 20);

  assert.equal(
    loadedEvents.filter(
      /** 走到入口只提交一次正式付款事件。 */
      (event) => event.type === 'restaurant-finished',
    ).length,
    1,
  );

  const coinIds = loaded.state.cashPickups.map(
    /** 保存这批真实金币编号，重载离店阶段不能再生成一批。 */
    (coin) => coin.id,
  );

  const reloaded = new Game({ levelDefinition: current });

  assert(reloaded.load(loaded.serialize()));
  tick(reloaded, 40);
  assert.equal(reloaded.state.restaurant.served, 1);
  assert.equal(reloaded.state.checkoutRevenue, 20);
  assert.equal(reloaded.state.money, 0);

  assert.deepEqual(
    reloaded.state.cashPickups.map(
      /** 已付款离场状态只继续走路，现金编号与数量保持原样。 */
      (coin) => coin.id,
    ),
    coinIds,
  );
});

/** 集中收币上线前已经离桌付钱的旧顾客只继续离场，不能按新路线再交一遍餐费。 */
test('旧存档已在离店阶段且没有新付款标志，升级集中现金台后不补发餐费', () => {
  const { definition, game, tables } = fixture({ tableCount: 1, maxCustomers: 1 });

  cook(game, 1);
  serve(game, tables[0]);

  const leaving = game.state.customers.find(
    /** 在离桌同一时刻保留历史离店顾客，模拟新交币字段出现前的真实存档。 */
    (customer) => customer.phase === 'restaurant-exit',
  );

  assert(leaving);
  delete leaving.pendingRestaurantPayment;
  delete leaving.restaurantPaymentCreated;

  const oldIds = game.state.cashPickups.map(
    /** 原桌已经产生过这二十枚金币，升级只能合池而不能追加一批。 */
    (coin) => coin.id,
  );

  const loaded = new Game({ levelDefinition: withCentralRestaurantCash(definition) });

  assert(loaded.load(game.serialize()));
  tick(loaded, 40);
  assert.equal(loaded.state.restaurant.served, 1);
  assert.equal(loaded.state.checkoutRevenue, 20);
  assert.equal(loaded.state.money, 0);

  assert.deepEqual(
    loaded.state.cashPickups.map(
      /** 旧离场角色没有待付单，不因新现金台启用而生成第二笔收入。 */
      (coin) => coin.id,
    ),
    oldIds,
  );
});

/** 收割命中到挥刀结束之间必须留田完成动作，背运途中不再挂着旧挥割状态或重复采收。 */
test('原料工命中后留田完成整次挥刀，背运及旧档恢复均清除挥割且实物守恒', () => {
  const { definition } = fixture({ maxCustomers: 0 });

  definition.startingMoney = 1;
  const game = new Game({ levelDefinition: definition });

  assert(game.hire('fixture-porter'));
  const worker = game.state.workers[0];
  const kitchen = game.station('fixture-kitchen');

  until(
    game,
    /** 员工必须先真实走到田里开刀，不能直接构造一个处于挥割阶段的角色。 */
    () => !!worker.mowing,
    20,
  );

  until(
    game,
    /** 第一批番茄来自刀刃命中，不能以开刀动画或角色容量当作已采收数量。 */
    () => worker.inventory.includes('tomato'),
    1,
  );

  const swing = structuredClone(worker.mowing);
  const hitPoint = { x: worker.x, z: worker.z };

  const amount = worker.inventory.filter(
    /** 保留本刀真实命中片数，员工接近田边时未必一刀拿满三件。 */
    (product) => product === 'tomato',
  ).length;

  const hitSave = JSON.parse(game.serialize());

  assert(swing?.hit);
  assert(game.state.time < swing.endAt, '命中发生在完整挥刀结束之前');
  assert(amount > 0);

  while (game.state.time + 0.05 < swing.endAt - 1e-8) {
    game.update(0.05);
    assert.deepEqual({ x: worker.x, z: worker.z }, hitPoint, '挥刀未结束不能背着新货先走');
    assert(worker.mowing);
    assert.equal(worker.moving, false);
    assert.equal(worker.working, true);
    assert.equal(game.state.stats.harvested, amount);
  }

  game.update(0.05);
  assert(game.state.time + 1e-8 >= swing.endAt);
  assert.equal(worker.mowing, null, '完整挥刀结束后清掉动画阶段才开始背运');

  for (let frame = 0; frame < 800 && kitchen.inputs.tomato < amount; frame++) {
    game.update(0.05);
    assert.equal(worker.mowing, null, '从田到厨房的路上不能沿用挥割或原地背货姿态');

    assert.equal(
      kitchen.inputs.tomato +
        worker.inventory.filter(
          /** 每次投料只从真实背包减一，台内原料加一，路上总量不能增加或丢失。 */
          (product) => product === 'tomato',
        ).length,
      amount,
    );

    assert.equal(game.state.stats.harvested, amount, '一刀只提交一次命中');
  }

  assert.equal(kitchen.inputs.tomato, amount);
  assert.equal(worker.inventory.includes('tomato'), false);
  const staleWorker = hitSave.state.workers[0];

  // 模拟旧版已背货离田、挥割字段仍悬挂的历史存档，不改命中标志和已采收的实物。
  staleWorker.x = kitchen.inputPoint.x;
  staleWorker.z = kitchen.inputPoint.z;
  hitSave.state.time = swing.endAt + 1;
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(hitSave));
  const restored = loaded.state.workers[0];
  const restoredKitchen = loaded.station('fixture-kitchen');

  loaded.update(0.05);
  assert.equal(restored.mowing, null, '旧档已经离田时取消悬挂挥刀，再按实际携货正常交付');

  until(
    loaded,
    /** 旧档背包里的同一批番茄必须真实进入厨房，不能通过清空旧动作把货丢掉。 */
    () => restoredKitchen.inputs.tomato === amount,
    4,
  );

  assert.equal(restored.inventory.includes('tomato'), false);
  assert.equal(restored.mowing, null);
  assert.equal(loaded.state.stats.harvested, amount, '旧档恢复不得重放已命中的这一刀');
});
