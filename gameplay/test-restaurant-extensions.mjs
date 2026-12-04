import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';

/** 扩展功能用一桌和两个真实候位点开局，避免依赖作者场景或写入顾客阶段。 */
function fixture({
  escapeChance = 0,
  maxCustomers = 3,
  wall = false,
  trashBins = [],
  expanded = true,
} = {}) {
  const table = {
    id: 'extension-table',
    stationId: 'extension-table',
    seatPoint: { x: -4.5, z: 22 },
    servicePoint: { x: 0, z: 18.5 },
    cleanPoint: { x: 0, z: 18.5 },
    cashPoint: { x: 0, y: 0.5, z: 22 },
  };

  const cashPoint = { x: -35, y: 0.5, z: -20 };

  const stations = [
    station('extension-kitchen', 'machine', 'meal', 20, 0, {
      usePoint: { x: 20, z: 5 },
      staffPoint: { x: 20, z: 5 },
      inputPoint: { x: 14, z: 0 },
      outputPoint: { x: 20, z: -5 },
      recipe: { tomato: 1, egg: 1 },
      inputs: { tomato: 0, egg: 0 },
      inputCapacity: 12,
      capacity: 4,
      duration: 1,
    }),
    station('extension-tomato', 'plant', 'tomato', 35, 20, {
      stock: 3,
      capacity: 3,
      mowToInventory: true,
      mowReach: 6,
      mowRegrowSeconds: 8,
      cropPatches: [
        { id: 'extension-tomato-a', x: 35, z: 20, readyAt: 0 },
        { id: 'extension-tomato-b', x: 34, z: 20, readyAt: 0 },
        { id: 'extension-tomato-c', x: 36, z: 20, readyAt: 0 },
      ],
    }),
    station('extension-coop', 'plant', 'egg', 35, -20, {
      regrowDuration: 1,
      capacity: 6,
    }),
    station(table.stationId, 'shelf', null, 0, 22, {
      capacity: 0,
      usePoint: table.servicePoint,
    }),
    station('extension-cash', 'cashier', null, cashPoint.x, cashPoint.z, {
      capacity: 0,
      queue: [],
      queueSlots: [],
      customerSlots: [{ x: -35, z: -24 }],
      checkout: null,
      usePoint: { x: -31, z: -20 },
      cashOutputSlots: [{ ...cashPoint, id: 'extension-cash-slot' }],
      cashPickupArea: [
        { x: -32, z: -21 },
        { x: -30, z: -21 },
        { x: -30, z: -19 },
        { x: -32, z: -19 },
      ],
    }),
  ];

  const definition = {
    id: 'restaurant-extension-test',
    datasetRoot: 'restaurant-extension-unit',
    continuousOperation: true,
    startingMoney: 3,
    playerSpawn: { x: 65, z: -55 },
    initialCash: [],
    initialUnlockedStages: expanded ? ['extension-open'] : [],
    stages: [
      {
        id: 'extension-open',
        name: '扩展测试餐馆',
        cost: 1,
        x: 70,
        z: 60,
        requires: [],
        stations: stations.map(
          /** 本夹具只核验餐馆动作，不通过解锁进度人为创建顾客或商品。 */
          (entry) => entry.id,
        ),
      },
    ],
    jobs: ['chef', 'porter', 'waiter'].map(
      /** 三岗位各自付费创建，疲劳测试不能通过普通角色冒充员工。 */
      (role, index) => ({
        id: `extension-${role}`,
        name: role,
        role,
        cost: 1,
        requires: ['extension-open'],
        x: 65,
        z: 55 - index * 8,
        spawnPoint: role === 'chef' ? { x: 20, z: 5 } : { x: 10, z: 12 },
        sourceStations: ['extension-tomato', 'extension-coop', 'extension-kitchen'],
        targetStations: ['extension-kitchen', table.stationId],
      }),
    ),
    stations,
    customerSpawns: [{ x: -55, z: 0 }],
    customerExits: [{ x: -65, z: 0 }],
    customerActivationSlots: [],
    facilityTransforms: {},
    interactionAreas: {
      'extension-tomato': {
        dataset: 'restaurant-extension-unit',
        root: { x: 35, z: 20 },
        input: [],
        output: [
          {
            contactId: 'extension-tomato-harvest',
            product: 'tomato',
            corners: [
              { x: 31, z: 16 },
              { x: 39, z: 16 },
              { x: 39, z: 24 },
              { x: 31, z: 24 },
            ],
          },
        ],
      },
    },
    navigation: {
      bounds: { minX: -80, maxX: 80, minZ: -65, maxZ: 65 },
      obstacles: wall ? [{ id: 'takeaway-wall', x1: -47.2, x2: -46.8, z1: 5, z2: 11 }] : [],
    },
    productCatalog: {
      tomato: { name: '番茄', color: '#ef4739', price: 1 },
      egg: { name: '鸡蛋', color: '#fff1d6', price: 2 },
      meal: { name: '大餐', color: '#e7a13b', price: 20 },
    },
    simulation: { capacity: 60, maxCustomers: 0, radius: 0.5 },
    restaurant: {
      requiresStage: 'extension-open',
      kitchenStationId: 'extension-kitchen',
      cashStationId: 'extension-cash',
      tomatoFieldId: 'extension-tomato',
      eggStationIds: ['extension-coop'],
      product: 'meal',
      tables: [table],
      spawnPoint: { x: -55, z: 0 },
      exitPoint: { x: -65, z: 0 },
      waitingPoints: [
        { x: -46, z: 8 },
        { x: -40, z: 8 },
      ],
      cookSeconds: 1,
      eatSeconds: 1,
      cleanSeconds: 1,
      waitSeconds: 100,
      spawnSeconds: 1,
      maxCustomers,
      mealPrice: 20,
      escapeChance,
      escapeSpeedMultiplier: 2.2,
      trashBins,
      trashBin: {
        point: { x: -15, z: 30 },
        area: [
          { x: -12, z: 28.5 },
          { x: -9, z: 28.5 },
          { x: -9, z: 31.5 },
          { x: -12, z: 31.5 },
        ],
        dropPoint: { x: -15, y: 1.4, z: 30 },
      },
    },
  };

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 只观察真实业务事件，不在回调中篡改顾客或资金。 */
    onEvent: (event) => events.push(event),
  });

  return { game, definition, events, table };
}

/** 显式建立设施初态，避免夹具隐式复用另一关的原料、出货或交互数据。 */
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

/** 每次推进正式Game而非私有阶段函数，保证寻路、交互和业务时钟按实际顺序执行。 */
function tick(game, seconds) {
  for (let time = 0; time < seconds - 1e-8; time += 0.05) game.update(0.05);
}

/** 等待业务事实成立，失败时保留完整角色与经营快照以便定位真实故障。 */
function until(game, predicate, seconds = 60) {
  for (let time = 0; time < seconds && !predicate(); time += 0.05) game.update(0.05);

  assert(
    predicate(),
    JSON.stringify({
      restaurant: game.state.restaurant,
      customers: game.state.customers,
      workers: game.state.workers,
      kitchen: game.station('extension-kitchen'),
    }),
  );
}

/** 单项交互允许把玩家定位到站位，仍需正式Update消费原料、送餐和付款。 */
function stand(game, point) {
  game.teleport(point.x, point.z);
}

/** 用明确有限的原料真实制作餐品，不把成品或顾客阶段直接写入状态。 */
function cook(game, count = 1) {
  const kitchen = game.station('extension-kitchen');

  kitchen.inputs.tomato = count;
  kitchen.inputs.egg = count;
  stand(game, kitchen.staffPoint);

  until(
    game,
    /** 只有产出真实成品才算做完，processing标志本身不能替代物品。 */
    () => kitchen.stock === count,
    count * 2 + 2,
  );

  stand(game, { x: 65, z: -55 });
}

/** 玩家必须在正式出餐位取走已有成品，外带和堂食均不能凭空生成餐品。 */
function takeMeal(game) {
  const before = game.state.player.inventory.length;

  stand(game, game.station('extension-kitchen').outputPoint);

  until(
    game,
    /** 接受外带的物品必须已存在于玩家背包。 */
    () => game.state.player.inventory.length === before + 1,
    3,
  );

  stand(game, { x: 65, z: -55 });
}

/** 首客真实入座后送餐，吃完只会转为待付款，是否付款或逃单由到入口后的规则决定。 */
function dine(game, table) {
  until(
    game,
    /** 必须先有实际顾客到桌边等餐，不能直接指定餐桌或顾客阶段。 */
    () => game.state.restaurant.tables[0].phase === 'waiting',
  );

  takeMeal(game);
  stand(game, table.servicePoint);

  until(
    game,
    /** 正式送餐会从玩家背包扣除大餐并进入吃饭。 */
    () => game.state.restaurant.tables[0].phase === 'eating',
    3,
  );

  stand(game, { x: 65, z: -55 });

  until(
    game,
    /** 真正吃完才释放脏桌和产生尚未提交的应付金额。 */
    () => game.state.restaurant.tables[0].phase === 'dirty',
    3,
  );
}

/** 等位外带只消费一份真实餐盘，离桌与垃圾完全不变，且按三分之一价格在入口实际交币。 */
test('等位客接受真餐外带，按六金币结算且不入座不产垃圾不触发堂食逃单', () => {
  const { game, definition, table } = fixture({ escapeChance: 1, maxCustomers: 2 });

  cook(game);
  takeMeal(game);

  until(
    game,
    /** 首桌被真正入座顾客占用，后来的顾客才构成可外带的等位者。 */
    () =>
      game.state.customers.some(
        /** 外带只能交给尚未预约或坐桌的候位顾客。 */
        (customer) => customer.phase === 'restaurant-wait',
      ) && game.state.restaurant.tables[0].phase === 'waiting',
  );

  const waiting = game.state.customers.find(
    /** 固定本次待服务顾客，避免后续补位者混入付款断言。 */
    (customer) => customer.phase === 'restaurant-wait',
  );

  stand(game, waiting);

  until(
    game,
    /** 真正扣掉餐盘并标记外带才代表接受，不按靠近或对话判定成交。 */
    () => waiting.restaurantTakeaway === true,
    2,
  );

  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(waiting.phase, 'restaurant-pay');
  assert.equal(waiting.pendingRestaurantPayment, 6);
  assert(waiting.restaurantTableId == null);
  assert.notEqual(game.state.restaurant.tables[0].customerId, waiting.id);
  assert.equal(game.state.restaurant.tables[0].phase, 'waiting');
  assert.equal(game.state.restaurant.tables[0].id, table.id);
  assert.equal(game.state.cashPickups.length, 0);
  assert.equal(game.state.checkoutRevenue, 0);
  stand(game, { x: 65, z: -55 });
  const resumed = new Game({ levelDefinition: definition });

  assert(resumed.load(game.serialize()));

  until(
    resumed,
    /** 仍需走到统一现金点后才产生六金币，途中重载不能提前记收入。 */
    () => resumed.state.cashPickups.length === 6,
  );

  assert.equal(resumed.state.checkoutRevenue, 6);
  assert.equal(resumed.state.money, 3);
  assert.equal(resumed.state.restaurant.tables[0].phase, 'waiting');
  assert.equal((resumed.state.restaurant.unpaidLedger || []).length, 0);

  const customer = resumed.state.customers.find(
    /** 已接受外带的客人即使逃单概率为一也必须按约支付六金币。 */
    (entry) => entry.id === waiting.id,
  );

  assert(customer);
  assert.notEqual(customer.restaurantEscaped, true);
  assert.equal(customer.phase, 'restaurant-exit');
});

/** 短距离不能代替连通性，隔着真实墙体不允许交餐，绕到候位客同侧后才接受。 */
test('没有餐盘不触发外带，隔墙近身不能交餐，同侧候位客才收下真实餐品', () => {
  const { game } = fixture({ wall: true, maxCustomers: 2 });

  until(
    game,
    /** 先让候位客真实走到墙右侧作者候位点。 */
    () =>
      game.state.customers.some(
        /** 候位者必须实际就位，不能把途中走过墙端误当成隔墙交付。 */
        (customer) =>
          customer.phase === 'restaurant-wait' &&
          Math.hypot(customer.x + 46, customer.z - 8) < 0.35,
      ),
  );

  const waiting = game.state.customers.find(
    /** 用原顾客身份核对空手、隔墙和同侧三次接触的结果。 */
    (customer) => customer.phase === 'restaurant-wait',
  );

  stand(game, waiting);
  tick(game, 0.5);
  assert.notEqual(waiting.restaurantTakeaway, true);
  cook(game);
  takeMeal(game);
  stand(game, { x: -47.8, z: 8 });
  tick(game, 0.5);
  assert(game.state.player.inventory.includes('meal'));
  assert.equal(waiting.phase, 'restaurant-wait');
  assert.notEqual(waiting.restaurantTakeaway, true);
  stand(game, waiting);

  until(
    game,
    /** 没有墙阻隔且餐品真实在背包时才完成交付。 */
    () => waiting.restaurantTakeaway === true,
    2,
  );

  assert(!game.state.player.inventory.includes('meal'));
});

/** 堂食逃单只能在现金点决定，保留一次欠款账目，带倍率离开且重载绝不补发金币。 */
test('堂食到入口才决定逃单，欠账随存档保留并且不发钱不重复记账', () => {
  const { game, definition, table } = fixture({ escapeChance: 1, maxCustomers: 1 });

  cook(game);
  dine(game, table);

  const paying = game.state.customers.find(
    /** 此时已经吃完但尚未走到入口，逃单决定不应预先写入。 */
    (customer) => customer.phase === 'restaurant-pay',
  );

  assert(paying);
  assert.notEqual(paying.restaurantEscaped, true);
  assert.equal((game.state.restaurant.unpaidLedger || []).length, 0);
  assert.equal(game.state.cashPickups.length, 0);
  assert.equal(game.state.checkoutRevenue, 0);
  const resumed = new Game({ levelDefinition: definition });

  assert(resumed.load(game.serialize()));

  until(
    resumed,
    /** 只等待系统在入口实际决定逃单，不手动指定概率结果或顾客阶段。 */
    () =>
      resumed.state.customers.some(
        /** 逃单标志必须绑定真实顾客，并成为后续读档幂等依据。 */
        (customer) => customer.restaurantEscaped === true,
      ),
  );

  const escaped = resumed.state.customers.find(
    /** 找到刚转入加速离场的顾客，保留其付款点与欠款信息。 */
    (customer) => customer.restaurantEscaped === true,
  );

  assert.equal(escaped.id, paying.id);
  assert.equal(escaped.phase, 'restaurant-exit');
  assert.equal(escaped.pendingRestaurantPayment, 20);
  assert.equal(escaped.restaurantPaymentCreated, false);
  assert(Math.hypot(escaped.x + 35, escaped.z + 24) <= 0.35);
  assert.equal(resumed.state.checkoutRevenue, 0);
  assert.equal(resumed.state.restaurant.served, 0);
  assert.equal(resumed.state.cashPickups.length, 0);
  assert.equal(resumed.state.restaurant.unpaidLedger.length, 1);
  assert.equal(resumed.state.restaurant.unpaidLedger[0].customerId, paying.id);
  assert.equal(resumed.state.restaurant.unpaidLedger[0].amount, 20);
  assert(Number.isFinite(resumed.state.restaurant.unpaidLedger[0].time));
  const expectedLedger = structuredClone(resumed.state.restaurant.unpaidLedger);
  const reloaded = new Game({ levelDefinition: definition });

  assert(reloaded.load(resumed.serialize()));
  const regular = fixture({ escapeChance: 0, maxCustomers: 1 });

  cook(regular.game);
  dine(regular.game, regular.table);

  until(
    regular.game,
    /** 对照客在同一付款点正常交钱后，同样沿原出口路径离场。 */
    () => regular.game.state.restaurant.served === 1,
  );

  const normalExit = regular.game.state.customers.find(
    /** 只比较相同入口交币后第一段真实移动，不拿入场或候位速度作替代。 */
    (customer) => customer.phase === 'restaurant-exit',
  );

  const fastExit = reloaded.state.customers.find(
    /** 逃单标志在存档恢复后仍须驱动真实加速移动。 */
    (customer) => customer.id === paying.id,
  );

  const fastStart = { x: fastExit.x, z: fastExit.z };
  const normalStart = { x: normalExit.x, z: normalExit.z };

  tick(reloaded, 0.2);
  tick(regular.game, 0.2);
  const fastDistance = Math.hypot(fastExit.x - fastStart.x, fastExit.z - fastStart.z);
  const normalDistance = Math.hypot(normalExit.x - normalStart.x, normalExit.z - normalStart.z);

  assert(normalDistance > 0);

  assert(
    fastDistance > normalDistance * 2 && fastDistance < normalDistance * 2.4,
    '逃单角色应以约二点二倍正常速度沿原出口路径离开',
  );

  tick(reloaded, 40);
  assert.equal(reloaded.state.cashPickups.length, 0);
  assert.equal(reloaded.state.checkoutRevenue, 0);
  assert.equal(reloaded.state.restaurant.served, 0);
  assert.deepEqual(reloaded.state.restaurant.unpaidLedger, expectedLedger);
  assert.equal(reloaded.state.money, 3);
});

/** 不逃单的普通堂食仍按全价交币，保持新概率分支对正常收入的隔离。 */
test('逃单概率为零的堂食到入口交付全额二十金币', () => {
  const { game, table } = fixture({ escapeChance: 0, maxCustomers: 1 });

  cook(game);
  dine(game, table);

  until(
    game,
    /** 没有逃单时应发生一次正式付款，并保留原餐价而非外带折扣。 */
    () => game.state.restaurant.served === 1,
  );

  assert.equal(game.state.checkoutRevenue, 20);
  assert.equal(game.state.cashPickups.length, 20);
  assert.equal((game.state.restaurant.unpaidLedger || []).length, 0);
});

/** 垃圾桶只在作者输入多边形内每零点二秒丢一件玩家商品，钱币与员工物品保持原样。 */
test('垃圾桶区域逐件丢商品，离区停止，钱包现金堆和员工携货不受影响', () => {
  const { game, events } = fixture({ maxCustomers: 0 });

  game.state.money = 37;
  game.state.player.inventory = ['tomato', 'egg', 'meal', 'coin'];
  assert(game.hire('extension-porter'));
  const worker = game.state.workers[0];

  worker.inventory = ['tomato'];

  Object.assign(game.workerFatigueSystem, {
    /** 固定员工休息以隔离垃圾桶检查，不能让正常投料改变携货数量。 */
    isResting: () => true,
    /** 垃圾桶不是员工循环，测试中不应记录任何工作任务。 */
    recordCycle: () => {},
  });

  game._spawnCash(7, game.station('extension-cash'));

  const ids = game.state.cashPickups.map(
    /** 现金堆不属于垃圾桶输入，逐枚编号也应保持不变。 */
    (coin) => coin.id,
  );

  stand(game, { x: -8.5, z: 30 });
  tick(game, 1);
  assert.equal(game.state.player.inventory.length, 4, '多边形外不能按附近距离远程丢物');
  stand(game, { x: -10.5, z: 30 });
  tick(game, 0.15);
  assert.equal(game.state.player.inventory.length, 4);
  tick(game, 0.05);
  assert.equal(game.state.player.inventory.length, 3);
  tick(game, 0.2);
  assert.equal(game.state.player.inventory.length, 2);
  stand(game, { x: -8.5, z: 30 });
  tick(game, 1);
  assert.equal(game.state.player.inventory.length, 2, '离开区域停止逐件丢弃');
  stand(game, { x: -10.5, z: 30 });
  tick(game, 0.2);
  assert.deepEqual(game.state.player.inventory, ['coin'], '货币物件即使留在背包也不能丢进垃圾桶');
  assert.equal(game.state.money, 36, '唯一支出为已经明确执行的招聘费');
  assert.deepEqual(worker.inventory, ['tomato']);

  assert.deepEqual(
    game.state.cashPickups.map(
      /** 钱币数量与身份仍与开始前一致，不能按垃圾动画顺手回收或删除。 */
      (coin) => coin.id,
    ),
    ids,
  );

  const discards = events.filter(
    /** 每丢一个真实商品应有独立表现事件，不能只修改总计数字。 */
    (event) => event.type === 'restaurant-discard',
  );

  assert.equal(discards.length, 3);

  assert.deepEqual(
    new Set(
      discards.map(
        /** 三种商品各丢一次，事件携带真实商品身份供模型飞入垃圾桶。 */
        (event) => event.product,
      ),
    ),
    new Set(['tomato', 'egg', 'meal']),
  );

  assert(
    discards.every(
      /** 表现终点必须使用保存的桶口位置，而不是输入站位或地图原点。 */
      (event) => event.to.x === -15 && event.to.z === 30,
    ),
  );
});

/** 可选疲劳门面既阻止休息员工开工，也按真实加工、整批投料和送餐清理统计循环。 */
test('厨师原料工服务员休息时全部停工，恢复后按真实完成任务记录循环', () => {
  const { game, events } = fixture({ maxCustomers: 1 });
  const records = [];
  const cycles = [];
  let resting = true;

  assert(game.hire('extension-chef'));
  assert(game.hire('extension-porter'));
  assert(game.hire('extension-waiter'));

  Object.assign(game.workerFatigueSystem, {
    /** 用同一门面模拟共享疲劳状态，休息不能只停动画却继续产出或搬运。 */
    isResting: () => resting,
    /** 同步截取完成瞬间的库存与事件数，逐件搬运、送餐与清理不能漏记或重复。 */
    recordCycle: (worker) => {
      records.push(worker.role);

      cycles.push({
        role: worker.role,
        inventory: [...worker.inventory],
        produced: game.state.stats.produced,
        inputs: events.filter(
          /** 只统计原料工真正交进厨房的原料件数。 */
          (event) => event.type === 'input' && event.from?.id === worker.id,
        ).length,
        pickups: events.filter(
          /** 挥刀命中片数决定实际批量，不能把容量上限当作每刀必得数量。 */
          (event) => event.type === 'pickup' && event.to?.id === worker.id,
        ).length,
        waiterTasks: events.filter(
          /** 送餐与清理完成事件分别对应一次服务员循环。 */
          (event) => event.type === 'restaurant-served' || event.type === 'restaurant-cleaned',
        ).length,
      });
    },
  });

  const kitchen = game.station('extension-kitchen');

  kitchen.inputs = { tomato: 2, egg: 2 };

  const positions = game.state.workers.map(
    /** 保存三位员工初始位置，休息期间不得继续走向职责目标。 */
    (worker) => ({ x: worker.x, z: worker.z }),
  );

  tick(game, 5);
  assert.equal(kitchen.stock, 0);
  assert.equal(kitchen.processing, false);
  assert.deepEqual(kitchen.inputs, { tomato: 2, egg: 2 });
  assert.equal(game.state.stats.harvested, 0);
  assert.deepEqual(records, []);

  assert.deepEqual(
    game.state.workers.map(
      /** 三岗位都必须在休息门槛处早退，不能仅厨师遵守休息。 */
      (worker) => ({ x: worker.x, z: worker.z }),
    ),
    positions,
  );

  resting = false;

  until(
    game,
    /** 完成一轮堂食、清桌及整批供料后，三个岗位才都应登记真实循环。 */
    () =>
      game.state.restaurant.firstCleaned &&
      game.state.restaurant.served >= 1 &&
      records.includes('chef') &&
      records.includes('porter') &&
      records.filter(
        /** 服务员送餐与清理分别构成一个已经完成的任务循环。 */
        (role) => role === 'waiter',
      ).length >= 2,
    120,
  );

  assert(game.state.restaurant.served >= 1);
  assert(game.state.stats.harvested > 0);

  const chefCycles = cycles.filter(
    /** 厨师每次真正产出一份成品只记一次疲劳循环。 */
    (entry) => entry.role === 'chef',
  );

  assert.equal(chefCycles.length, game.state.stats.produced);

  assert.deepEqual(
    chefCycles.map(
      /** 记录发生时产量应连续递增，开工和暂停不能提前算一个完成循环。 */
      (entry) => entry.produced,
    ),
    chefCycles.map(
      /** 每份餐的完成序号从一开始，不能漏记或一餐重复记录。 */
      (_, index) => index + 1,
    ),
  );

  const porterCycles = cycles.filter(
    /** 原料工只有整批交付完毕才进入下一轮。 */
    (entry) => entry.role === 'porter',
  );

  assert(porterCycles.length > 0);

  assert(
    porterCycles.every(
      /** 搬运第一件或途中还背货时都不能计为完整一批。 */
      (entry) => entry.inventory.length === 0,
    ),
  );

  assert(porterCycles[0].inputs > 1, '首批实际收割多件，不能按交付第一件就计循环');

  assert(
    porterCycles.every(
      /** 每个完成边界处真实取到的全部原料都已交入厨房，不能提前记整批循环。 */
      (entry) => entry.inputs === entry.pickups,
    ),
  );

  const waiterCycles = cycles.filter(
    /** 送餐与清理都属于完成任务，两个动作各自记一轮。 */
    (entry) => entry.role === 'waiter',
  );

  const completedWaiterTasks = events.filter(
    /** 本夹具玩家始终远离餐桌，两个完成事件都由真实服务员产生。 */
    (event) => event.type === 'restaurant-served' || event.type === 'restaurant-cleaned',
  ).length;

  assert.equal(waiterCycles.length, completedWaiterTasks, '送餐与清理每次各记一轮，不能漏算清理');

  assert.deepEqual(
    waiterCycles.map(
      /** 疲劳先于表现完成事件提交，事件内存档才不会漏掉本次轮次。 */
      (entry) => entry.waiterTasks,
    ),
    waiterCycles.map(
      /** 当前任务事件尚未发出，之前已经完成的事件数从零连续递增。 */
      (_, index) => index,
    ),
  );
});

/** 独立垃圾桶夹具只定义真实多边形，各章开放条件仍由正式规则判断。 */
function extraBin(id, x, requiresStage) {
  return {
    id,
    point: { x, y: 0, z: 0 },
    dropPoint: { x: x - 3.5, y: 2.4, z: 0 },
    area: [
      { x: x - 1.5, y: 0, z: -1.5 },
      { x: x + 1.5, y: 0, z: -1.5 },
      { x: x + 1.5, y: 0, z: 1.5 },
      { x: x - 1.5, y: 0, z: 1.5 },
    ],
    ...(requiresStage ? { requiresStage } : {}),
  };
}

/** 第一章桶无需餐馆扩张，另一章未开放的桶则不工作；切桶不能继承别处积累的计时。 */
test('附加垃圾桶独立阶段、切桶和连续重入正确且空背包不积攒丢弃额度', () => {
  const { game, events } = fixture({
    maxCustomers: 0,
    expanded: false,
    trashBins: [extraBin('opening', -10), extraBin('later', 10, 'extension-open')],
  });

  game.state.player.inventory = ['cotton', 'cloth'];
  stand(game, { x: 10, z: 0 });
  tick(game, 1);
  assert.equal(game.state.player.inventory.length, 2);
  stand(game, { x: -10, z: 0 });
  tick(game, 0.15);
  assert.equal(game.state.player.inventory.length, 2);
  stand(game, { x: -7, z: 0 });
  tick(game, 0.05);
  stand(game, { x: -10, z: 0 });
  tick(game, 0.15);
  assert.equal(game.state.player.inventory.length, 2, '重入后重新连续计满0.2秒');
  tick(game, 0.05);
  assert.deepEqual(game.state.player.inventory, ['cotton']);
  tick(game, 0.2);
  assert.deepEqual(game.state.player.inventory, []);
  tick(game, 2);
  game.state.player.inventory.push('egg');
  tick(game, 0.05);
  assert.deepEqual(game.state.player.inventory, ['egg'], '空包停留不能攒额度瞬间丢掉新货');
  tick(game, 0.15);
  assert.deepEqual(game.state.player.inventory, []);

  assert.equal(
    events.filter(/** 新桶统一走原丢弃事件。 */ (event) => event.type === 'restaurant-discard')
      .length,
    3,
  );

  game.state.unlockedStages.push('extension-open');
  game.state.player.inventory.push('tomato');
  tick(game, 0.15);
  stand(game, { x: 10, z: 0 });
  tick(game, 0.05);
  assert.deepEqual(game.state.player.inventory, ['tomato'], '跨桶切换也必须重计驻留');
  tick(game, 0.15);
  assert.deepEqual(game.state.player.inventory, []);
});

/** 钱包、各种旧货币物件及元数据货币都不能丢，高台与地面同投影时不能跨层丢弃。 */
test('垃圾桶保留所有货币、阻止隔层误触，手动清包同样保留货币物件', () => {
  const { game } = fixture({ maxCustomers: 0, trashBins: [extraBin('opening', -10)] });
  const coins = ['coin', 'COINS', 'Cash', 'money', 'gold', 'voucher', 'token'];

  game.products.voucher = { name: '券', price: 1, color: '#fff', isCurrency: true };
  game.products.token = { name: '币', price: 1, color: '#fff', currency: true };
  game.state.money = 37;
  game.state.player.inventory = [...coins, 'cotton', 'cloth'];
  stand(game, { x: -10, z: 0 });
  game.state.player.y = 2.5;
  assert.equal(game.restaurantSystem.interact(1), false);
  assert.equal(game.state.player.inventory.length, coins.length + 2);
  game.state.player.y = 0;
  tick(game, 0.4);
  assert.deepEqual(game.state.player.inventory, coins);
  assert.equal(game.state.money, 37);
  tick(game, 0.05);
  assert.equal(game.interaction.blocked, true);
  game.state.player.inventory.push('tomato', 'egg');
  assert.equal(game.discardInventory('gold'), 0);
  assert.equal(game.discardInventory('tomato'), 1);
  assert.equal(game.discardInventory(), 1);
  assert.deepEqual(game.state.player.inventory, coins);
  assert.equal(game.state.money, 37);
});

/** 用正式关配置及真实取餐入口取得仅有两卷启动布，不靠增加库存或余额验证保护。 */
function openingTrashFixture() {
  const definition = JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 只记录正式丢弃或开工事件，不能在保护失败后替测试补回布料。 */
    onEvent: (event) => events.push(event),
  });

  const loom = game.station('u140');

  assert.equal(game.state.money, 0);
  assert.equal(loom.stock, 2);
  assert.equal(game.state.unlockedStages.includes('build-142'), false);
  stand(game, loom.outputPoint);

  until(
    game,
    /** 两卷都须由正式拾取动作进入背包，垃圾桶保护不能凭空生成新布。 */
    () => game.state.player.inventory.length === 2,
    3,
  );

  assert.deepEqual(game.state.player.inventory, ['cloth', 'cloth']);
  assert.equal(loom.stock, 0);

  return { game, definition, events, bin: definition.restaurant.trashBins[0] };
}

/** 正常进入开局角落桶不会损失有限启动布，离开、重入和存档恢复也不得补货或吞料。 */
test('正式首章开田前垃圾桶保留真实两卷启动布并明确提示', () => {
  const { game, definition, events, bin } = openingTrashFixture();

  stand(game, bin.point);
  tick(game, 2);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'cloth']);
  assert.equal(game.station('u140').stock, 0);
  assert.equal(game.state.money, 0);
  assert.equal(game.interaction.blocked, true);
  assert.equal(game.interaction.progress, 0);
  assert.equal(game.interaction.name, '先开棉田，保留启动布');
  stand(game, { x: bin.point.x + 4, z: bin.point.z });
  tick(game, 0.1);
  stand(game, bin.point);
  tick(game, 0.4);
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  tick(loaded, 0.4);
  assert.deepEqual(loaded.state.player.inventory, ['cloth', 'cloth']);
  assert.equal(loaded.state.money, 0);
  assert.equal(loaded.interaction.name, '先开棉田，保留启动布');

  assert.equal(
    events.filter(
      /** 被保护的布没有真实丢弃，不能发出误导的垃圾表现事件。 */ (event) =>
        event.type === 'restaurant-discard',
    ).length,
    0,
  );
});

/** 混合旧档可能带其他货物；保护布不阻挡正常清理，金币及已有损失账目保持原样。 */
test('正式首章开田前混合背包只丢其他货物，保留启动布与货币', () => {
  const { game, events, bin } = openingTrashFixture();

  game.state.player.inventory.splice(1, 0, 'cotton', 'coin', 'egg');
  game.state.player.inventory.push('gold');
  game._emit('pickup', '诊断旧档混合货物');
  game.carryDecaySystem.state.lostProducts.cloth = 3;
  const lost = structuredClone(game.carryDecaySystem.state.lostProducts);

  stand(game, bin.point);
  tick(game, 0.4);
  tick(game, 0.05);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'coin', 'cloth', 'gold']);
  assert.equal(game.state.money, 0);
  assert.equal(game.station('u140').stock, 0);
  assert.deepEqual(game.carryDecaySystem.state.lostProducts, lost);
  assert.equal(game.interaction.name, '先开棉田，保留启动布');

  const discarded = events.filter(
    /** 只统计桶实际移除的商品，其他业务事件不能当作垃圾桶损失。 */
    (event) => event.type === 'restaurant-discard',
  );

  assert.deepEqual(
    discarded.map(/** 保留从包尾向前的既有逐件顺序。 */ (event) => event.product),
    ['egg', 'cotton'],
  );

  tick(game, 2);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'coin', 'cloth', 'gold']);
});

/** 首单真实祭祀赚得二十金币并开田后，留包中的布重新成为可丢商品，不永久豁免。 */
test('正式首章真实首单收入开田后垃圾桶恢复正常丢布', () => {
  const { game, definition, events, bin } = openingTrashFixture();
  const supply = game.station(definition.ritual.supplyStationId);
  const altar = game.station(definition.ritual.altarStationId);

  stand(game, supply.inputPoint);
  until(game, /** 正式投料将启动布交到祭台供布库存。 */ () => supply.stock === 2, 3);
  stand(game, altar.staffPoint);

  until(
    game,
    /** 首单实际完成才产生可收取的二十枚金币。 */ () => game.ritualSystem.state.completed === 1,
    5,
  );

  stand(game, altar.cashApproachPoint);
  until(game, /** 从地面真实拾币，不能直接给钱绕过有限开局。 */ () => game.state.money === 20, 5);
  assert(game.unlock('build-142'));
  assert.equal(game.state.money, 0);
  assert.equal(game.state.unlockedStages.includes('build-142'), true);

  // 此处只构造一卷开田后正常库存，前面的解锁必须经过真实首单和收币。
  game.state.player.inventory.push('cloth', 'coin');
  game._emit('pickup', '诊断开田后普通布料');
  stand(game, bin.point);
  tick(game, 0.2);
  tick(game, 0.05);
  assert.deepEqual(game.state.player.inventory, ['coin']);
  assert.equal(game.state.money, 0);
  assert.equal(game.interaction.name, '丢弃物品（保留金币）');
  game.state.player.inventory.push('cloth');
  game._emit('pickup', '诊断开田后的菜单丢布');
  assert.equal(game.discardInventory('cloth'), 1);
  assert.deepEqual(game.state.player.inventory, ['coin']);

  assert.equal(
    events.filter(
      /** 仅开田后的普通布料实际被垃圾桶扣除一次。 */ (event) =>
        event.type === 'restaurant-discard' && event.product === 'cloth',
    ).length,
    1,
  );
});

/** 菜单清空背包和指定商品丢弃必须共享保护，不能从另一正常输入绕过垃圾桶防软锁。 */
test('正式首章开田前菜单清包和指定布均保留启动布，其他货物仍能清理', () => {
  const { game } = openingTrashFixture();

  game.state.player.inventory.splice(1, 0, 'egg', 'coin', 'tomato');
  game._emit('pickup', '诊断菜单混合背包');
  assert.equal(game.discardInventory('cloth'), 0);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'egg', 'coin', 'tomato', 'cloth']);
  assert.equal(game.discardInventory(), 2);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'coin', 'cloth']);
  assert.equal(game.discardInventory(), 0);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'coin', 'cloth']);
  assert.equal(game.state.money, 0);
  assert.equal(game.station('u140').stock, 0);
  assert.deepEqual(game.carryDecaySystem.state.lostProducts, {});
});
