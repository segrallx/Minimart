import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './Game.ts';

/** 沿用餐馆扩展夹具的一桌与三岗，显式五轮诊断阈值只检验完整业务闭环。 */
function fixture(maxCustomers = 0) {
  const table = {
    id: 'fatigue-table',
    stationId: 'fatigue-table',
    seatPoint: { x: -4.5, z: 22 },
    servicePoint: { x: 0, z: 18.5 },
    cleanPoint: { x: 0, z: 18.5 },
    cashPoint: { x: 0, y: 0.5, z: 22 },
  };

  const stations = [
    station('fatigue-kitchen', 'machine', 'meal', 20, 0, {
      usePoint: { x: 20, z: 5 },
      staffPoint: { x: 20, z: 5 },
      inputPoint: { x: 14, z: 0 },
      outputPoint: { x: 20, z: -5 },
      recipe: { tomato: 1, egg: 1 },
      inputs: { tomato: 0, egg: 0 },
      inputCapacity: 30,
      capacity: 12,
      duration: 1,
    }),
    station('fatigue-tomato', 'plant', 'tomato', 35, 20, {
      stock: 3,
      capacity: 3,
      mowToInventory: true,
      mowReach: 6,
      mowRegrowSeconds: 8,
      cropPatches: [
        { id: 'tomato-a', x: 35, z: 20, readyAt: 0 },
        { id: 'tomato-b', x: 34, z: 20, readyAt: 0 },
        { id: 'tomato-c', x: 36, z: 20, readyAt: 0 },
      ],
    }),
    station('fatigue-coop', 'plant', 'egg', 35, -20, { regrowDuration: 1, capacity: 6 }),
    station(table.stationId, 'shelf', null, 0, 22, { capacity: 0, usePoint: table.servicePoint }),
  ];

  const definition = {
    id: 'restaurant-real-fatigue-test',
    datasetRoot: 'restaurant-fatigue-unit',
    continuousOperation: true,
    startingMoney: 21,
    workerFatigue: { cyclesPerPayment: 5 },
    carryDecay: false,
    thief: false,
    playerSpawn: { x: 65, z: -55 },
    initialCash: [],
    initialUnlockedStages: ['fatigue-open'],
    stages: [
      {
        id: 'fatigue-open',
        name: '餐馆测试',
        cost: 1,
        x: 70,
        z: 60,
        requires: [],
        stations: stations.map(/** 真实启用被测设施，不改下一帧库存或餐桌阶段。 */ (s) => s.id),
      },
    ],
    jobs: ['chef', 'porter', 'waiter'].map(
      /** 三种岗位都通过共享招聘入口建立独立员工。 */ (role, index) => ({
        id: `fatigue-${role}`,
        name: role,
        role,
        cost: 1,
        requires: ['fatigue-open'],
        x: 65,
        z: 55 - index * 8,
        spawnPoint: role === 'chef' ? { x: 20, z: 5 } : { x: 10, z: 12 },
        sourceStations: ['fatigue-tomato', 'fatigue-coop', 'fatigue-kitchen'],
        targetStations: ['fatigue-kitchen', table.stationId],
      }),
    ),
    stations,
    customerSpawns: [{ x: -55, z: 0 }],
    customerExits: [{ x: -65, z: 0 }],
    customerActivationSlots: [],
    facilityTransforms: {},
    interactionAreas: {
      'fatigue-tomato': {
        dataset: 'restaurant-fatigue-unit',
        root: { x: 35, z: 20 },
        input: [],
        output: [
          {
            contactId: 'restaurant-fatigue:tomato',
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
    navigation: { bounds: { minX: -80, maxX: 80, minZ: -65, maxZ: 65 }, obstacles: [] },
    productCatalog: {
      tomato: { name: '番茄', color: '#ef4739', price: 1 },
      egg: { name: '鸡蛋', color: '#fff1d6', price: 2 },
      meal: { name: '大餐', color: '#e7a13b', price: 20 },
    },
    simulation: { capacity: 60, maxCustomers: 0, radius: 0.5 },
    restaurant: {
      requiresStage: 'fatigue-open',
      kitchenStationId: 'fatigue-kitchen',
      tomatoFieldId: 'fatigue-tomato',
      eggStationIds: ['fatigue-coop'],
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
      escapeChance: 0,
    },
  };

  const game = new Game({ levelDefinition: definition });

  return { game, table };
}

/** 与已有餐馆夹具相同的完整设施默认字段，不依赖旧店同名设施。 */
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

/** 原料和成品仅在测试起点提供有限数量，工作轮次必须由正式员工真正完成。 */
function hire(game, role) {
  assert(game.hire(`fatigue-${role}`));

  return game.state.workers.find(
    /** 稳定岗位ID避免假造另一个角色冒充员工。 */ (w) => w.jobId === `fatigue-${role}`,
  );
}

/** 正常小步推进到业务边界，不写入周期计数或直接强制休息。 */
function until(game, predicate, frames = 6000) {
  for (let frame = 0; frame < frames && !predicate(); frame++) game.update(0.05);

  assert(predicate(), '餐馆真实任务应在有限更新内达到检查点');
}

/** 休息期间检查原地及实际业务量，不能只停动画仍继续做菜、投料或服务。 */
function remainsStopped(game, worker, amount) {
  const point = { x: worker.x, z: worker.z };
  const before = amount();

  for (let frame = 0; frame < 100; frame++) game.update(0.05);

  assert.equal(worker.fatigue.totalCycles, 5);
  assert.equal(worker.fatigue.resting, true);
  assert.deepEqual({ x: worker.x, z: worker.z }, point);
  assert.equal(amount(), before);
  assert.deepEqual(worker.path, []);
  assert.equal(worker.target, null);
}

/** 工资只用正式逐枚付款与到账更新，暂停餐馆业务以隔离玩家接替厨师造成的新菜。 */
function payWage(game, worker) {
  game.teleport(worker.x, worker.z);
  game.state.player.y = worker.y || 0;
  assert.equal(game.state.money, 20, '唯一先前支出是一金币招聘费');

  for (let frame = 0; frame < 100 && worker.fatigue.paid < 20; frame++) {
    game.state.time += 0.05;
    game.workerFatigueSystem.update(0.05);
  }

  assert.equal(worker.fatigue.paid, 20);
  assert.equal(worker.fatigue.resting, true, '二十枚已扣仍需等待末枚抵达');
  assert(worker.fatigue.arrived < 20);

  for (let frame = 0; frame < 20 && worker.fatigue.resting; frame++) {
    game.state.time += 0.05;
    game.workerFatigueSystem.update(0.05);
  }

  assert.equal(game.state.money, 0);
  assert.equal(game.state.stats.workerWages, 20);
  assert.equal(worker.fatigue.resting, false);
  assert.equal(worker.fatigue.cycles, 0);
  assert.equal(worker.fatigue.arrived, 20);
  game.teleport(65, -55);
}

/** 四加四配方须同时满足，缺任何一件都不能开单或预扣另一侧原料。 */
test('四番茄四鸡蛋必须齐备才开单且每份仅扣一次', () => {
  const { game } = fixture();
  const kitchen = game.station('fatigue-kitchen');

  kitchen.recipe = { tomato: 4, egg: 4 };
  kitchen.inputs = { tomato: 3, egg: 4 };
  const worker = hire(game, 'chef');

  for (let frame = 0; frame < 100; frame++) game.update(0.05);

  assert.equal(kitchen.stock, 0);
  assert.equal(kitchen.processing, false);
  assert.deepEqual(kitchen.inputs, { tomato: 3, egg: 4 });
  kitchen.inputs = { tomato: 4, egg: 3 };

  for (let frame = 0; frame < 100; frame++) game.update(0.05);

  assert.equal(kitchen.stock, 0);
  assert.deepEqual(kitchen.inputs, { tomato: 4, egg: 3 });
  kitchen.inputs = { tomato: 4, egg: 4 };
  until(game, /** 真实开工的同一帧应同时扣掉两侧四件。 */ () => kitchen.processing);
  assert.deepEqual(kitchen.inputs, { tomato: 0, egg: 0 });
  until(game, /** 原料已扣后仍需完成工作时长，不能提前产菜。 */ () => kitchen.stock === 1);
  assert.deepEqual(kitchen.inputs, { tomato: 0, egg: 0 });
  assert.equal(worker.fatigue.totalCycles, 1);
});

/** 正式四件配方的原料工只带四颗番茄，并在最后一颗入厨后才完成整批疲劳循环。 */
test('四件配方原料工真实挥割四颗一趟且不超采，最后一件交货才计轮次', () => {
  const { game } = fixture();
  const kitchen = game.station('fatigue-kitchen');
  const field = game.station('fatigue-tomato');

  kitchen.recipe = { tomato: 4, egg: 4 };
  field.capacity = field.stock = 5;

  field.cropPatches.push(
    { id: 'tomato-d', x: 35, z: 21, readyAt: 0 },
    { id: 'tomato-e', x: 35, z: 19, readyAt: 0 },
  );

  const worker = hire(game, 'porter');
  const picked = [];
  const inputs = [];

  game.onEvent = /** 逐件记录真实挥割与投料，不修改员工位置、背包或轮次。 */ (event) => {
    if (event.type === 'pickup' && event.to?.id === worker.id) picked.push(event.product);

    if (event.type === 'input' && event.from?.id === worker.id)
      inputs.push({ remaining: worker.inventory.length, cycles: worker.fatigue.totalCycles });
  };

  until(
    game,
    /** 第一趟四件必须全部真实送到厨房后才记一轮。 */ () => worker.fatigue?.totalCycles === 1,
  );

  assert.equal(worker.capacity, 4);
  assert.deepEqual(picked, ['tomato', 'tomato', 'tomato', 'tomato']);
  assert.equal(kitchen.inputs.tomato, 4);
  assert.deepEqual(worker.inventory, []);

  assert.deepEqual(
    inputs.map(/** 按交货顺序检查整批边界。 */ (entry) => entry.remaining),
    [3, 2, 1, 0],
  );

  assert(
    inputs.every(
      /** input回调发生时整批尚未收尾，不能提前计循环。 */ (entry) => entry.cycles === 0,
    ),
  );
});

/** 不足四片时可交半批，厨房剩三格时只割三颗，避免卡住或超出实际输入容量。 */
test('四件配方半批和厨房余量不足时仍真实交货且保持数量守恒', () => {
  for (const [initialTomato, available, expected] of [
    [0, 2, 2],
    [27, 5, 3],
  ]) {
    const { game } = fixture();
    const kitchen = game.station('fatigue-kitchen');
    const field = game.station('fatigue-tomato');

    kitchen.recipe = { tomato: 4, egg: 4 };
    kitchen.inputs = { tomato: initialTomato, egg: 30 };
    field.capacity = field.stock = available;

    field.cropPatches = Array.from(
      { length: available },
      /** 成熟片聚在同一挥割范围，仅改变有限起始产物，不绕过正式采收。 */ (_, index) => ({
        id: `partial-tomato-${index}`,
        x: 34 + index * 0.4,
        z: 20,
        readyAt: 0,
      }),
    );

    const worker = hire(game, 'porter');

    until(
      game,
      /** 两种有限库存边界都必须最终完整交完已有一批。 */ () => worker.fatigue?.totalCycles === 1,
    );

    assert.equal(kitchen.inputs.tomato, initialTomato + expected);
    assert.deepEqual(worker.inventory, []);
    assert.equal(game.state.stats.harvested, expected);
  }
});

/** 厨师五份真实双料成品完成才休息，二十工资到账后再做第六份。 */
test('chef五份真菜停工，20金币到账后继续制作', () => {
  const { game } = fixture();
  const kitchen = game.station('fatigue-kitchen');

  kitchen.inputs = { tomato: 12, egg: 12 };
  const worker = hire(game, 'chef');

  until(game, /** 员工必须真实完成五次做菜。 */ () => worker.fatigue?.resting);
  assert.equal(kitchen.stock, 5);
  assert.deepEqual(kitchen.inputs, { tomato: 7, egg: 7 });
  assert.equal(worker.fatigue.totalCycles, 5);
  remainsStopped(game, worker, /** 停工后产量不能继续增加。 */ () => kitchen.stock);
  payWage(game, worker);
  until(game, /** 领薪后第六份仍要消耗配方并完成加工。 */ () => worker.fatigue.totalCycles === 6);
  assert.equal(kitchen.stock, 6);
  assert.deepEqual(kitchen.inputs, { tomato: 6, egg: 6 });
  assert.equal(worker.fatigue.cycles, 1);
});

/** 服务员正常接客、送餐和清理共计五轮后休息，领薪后能继续处理脏桌。 */
test('waiter真实送餐清桌五轮停工，付清20后继续服务', () => {
  const { game } = fixture(1);
  const kitchen = game.station('fatigue-kitchen');

  kitchen.stock = 6;
  const worker = hire(game, 'waiter');
  const tasks = [];

  game.onEvent = /** 仅已完成的送餐或清桌事件构成一个循环。 */ (e) => {
    if (e.type === 'restaurant-served' || e.type === 'restaurant-cleaned') tasks.push(e.type);
  };

  until(game, /** 五次真实任务之后应在最后工作处停工。 */ () => worker.fatigue?.resting);
  assert.equal(tasks.length, 5);
  assert(tasks.includes('restaurant-served') && tasks.includes('restaurant-cleaned'));
  assert.deepEqual(worker.inventory, []);
  assert.equal(worker.restaurantTask, null);
  remainsStopped(game, worker, /** 停工不能继续偷偷送餐或清桌。 */ () => tasks.length);
  payWage(game, worker);
  until(game, /** 到账后完成第六个真实服务任务。 */ () => worker.fatigue.totalCycles === 6);
  assert.equal(tasks.length, 6);
  assert.equal(worker.fatigue.cycles, 1);
});

/** 原料工真实采收与背运，交付第一件不能算整批，第五趟后原地空包等待工资。 */
test('porter五整批原料投递才停工，20工资后恢复下一批', () => {
  const { game } = fixture();
  const kitchen = game.station('fatigue-kitchen');
  const worker = hire(game, 'porter');
  const inputs = [];

  game.onEvent = /** 同步记录实际input提交时的批次边界，逐件消耗不能提前计一轮。 */ (e) => {
    if (e.type === 'input' && e.from.id === worker.id)
      inputs.push({ remaining: worker.inventory.length, cycles: worker.fatigue.cycles });
  };

  until(game, /** 必须真采真运完五批才能休息。 */ () => worker.fatigue?.resting);
  assert.equal(worker.fatigue.totalCycles, 5);
  assert(inputs.length > 5, '真实每批多件，不能退化成一件算一趟');
  assert.deepEqual(worker.inventory, []);
  assert.equal(kitchen.inputs.tomato + kitchen.inputs.egg, inputs.length);

  for (const sample of inputs)
    if (sample.remaining) assert(sample.cycles < 5, '第五趟半包时不应提前休息');

  remainsStopped(
    game,
    worker,
    /** 停工后厨房原料不能继续增加。 */ () => kitchen.inputs.tomato + kitchen.inputs.egg,
  );

  const before = inputs.length;

  payWage(game, worker);
  until(game, /** 到账后第六批必须实际完整投完。 */ () => worker.fatigue.totalCycles === 6);
  assert(inputs.length > before);
  assert.deepEqual(worker.inventory, []);
  assert.equal(worker.fatigue.cycles, 1);
});

/** produced通知内保存必须已经包含厨师第五轮，否则读档会多做一份才疲劳。 */
test('chef产菜事件回调存档已计第五轮且不重复生产', () => {
  const { game } = fixture();
  const kitchen = game.station('fatigue-kitchen');

  kitchen.inputs = { tomato: 12, egg: 12 };
  const worker = hire(game, 'chef');
  let saved;

  game.onEvent = /** 事件内截取产量与第五轮状态，覆盖最严格的同步存档边界。 */ (e) => {
    if (e.type === 'produced' && kitchen.stock === 5) saved = game.serialize();
  };

  until(game, /** 完整第五份菜实际完成后再读取快照。 */ () => !!saved);
  const loaded = fixture().game;

  assert(loaded.load(saved));

  const restored = loaded.state.workers.find(
    /** 同一个厨师保留独立疲劳账本。 */ (w) => w.id === worker.id,
  );

  assert.equal(restored.fatigue.totalCycles, 5);
  assert.equal(restored.fatigue.resting, true);

  for (let frame = 0; frame < 80; frame++) loaded.update(0.05);

  assert.equal(loaded.station(kitchen.id).stock, 5);
  assert.equal(restored.fatigue.totalCycles, 5);
});

/** 送餐和清理通知都应先提交周期及释放预约，恢复不能漏记或把同桌永久锁给旧员工。 */
test('waiter送餐与清理回调存档已计周期并释放桌位预约', () => {
  const { game, table } = fixture(1);

  game.station('fatigue-kitchen').stock = 6;
  const worker = hire(game, 'waiter');
  const saved = new Map();

  game.onEvent = /** 分别保存第一次真实送餐和清理的完成瞬间。 */ (e) => {
    if (['restaurant-served', 'restaurant-cleaned'].includes(e.type) && !saved.has(e.type))
      saved.set(e.type, game.serialize());
  };

  until(game, /** 两种业务完成事件都应由自然餐馆流程产生。 */ () => saved.size === 2);

  for (const [type, snapshot] of saved) {
    const loaded = fixture(1).game;

    assert(loaded.load(snapshot));

    const restored = loaded.state.workers.find(
      /** 根据原员工身份检查已提交周期。 */ (w) => w.id === worker.id,
    );

    const expected = type === 'restaurant-served' ? 1 : 2;

    assert.equal(restored.fatigue.totalCycles, expected);
    assert.equal(restored.restaurantTask, null, '完成事件前必须清除旧serve/clean预约');
    loaded.update(0.05);
    assert.equal(restored.fatigue.totalCycles, expected, '恢复不能重复计同一送餐或清桌');
    const state = loaded.restaurantSystem.state.tables[0];

    state.phase = 'waiting';
    const other = { ...restored, id: 'other-waiter', inventory: [], restaurantTask: null };

    loaded.state.workers.push(other);

    assert.equal(
      loaded.restaurantSystem.waitingTable(other)?.id,
      table.id,
      '已完成任务的旧员工不能继续预约同桌挡住另一位服务员',
    );
  }
});

/** 最后一份原料input在完整批次收尾前发出，待计标志必须让读档只补一次第五批。 */
test('porter末件input回调存档恢复补记第五整批且不重复投料', () => {
  const { game } = fixture();
  const worker = hire(game, 'porter');
  let saved;

  game.onEvent = /** 只捕获第五趟最后一个真实配方原料的提交边界。 */ (e) => {
    if (
      e.type === 'input' &&
      e.from.id === worker.id &&
      !worker.inventory.length &&
      worker.fatigue.cycles === 4
    )
      saved = game.serialize();
  };

  until(game, /** 前五趟必须全部真实完成，不能用手改疲劳计数。 */ () => worker.fatigue?.resting);
  assert(saved);

  const snapshot = JSON.parse(saved).state.workers.find(
    /** 快照应正处于末件投完待补记的状态。 */ (w) => w.id === worker.id,
  );

  assert.equal(snapshot.fatigue.cycles, 4);
  assert.equal(snapshot.fatigue.pendingCycleCompletion, true);
  const loaded = fixture().game;

  assert(loaded.load(saved));

  const restored = loaded.state.workers.find(
    /** 恢复后继续使用原批次和同一个员工账本。 */ (w) => w.id === worker.id,
  );

  const events = [];

  loaded.onEvent = /** 读档补记不应额外搬出一件原料或重复报完成。 */ (e) => events.push(e.type);
  loaded.update(0.05);
  assert.equal(restored.fatigue.totalCycles, 5);
  assert.equal(restored.fatigue.resting, true);
  assert.equal(restored.fatigue.pendingCycleCompletion, false);
  assert.deepEqual(restored.inventory, []);

  for (let frame = 0; frame < 80; frame++) loaded.update(0.05);

  assert.equal(
    events.filter(/** 保存帧的input交易不能重播。 */ (type) => type === 'input').length,
    0,
  );

  assert.equal(
    events.filter(/** 同一个待计批次只补记一次。 */ (type) => type === 'worker-cycle-complete')
      .length,
    1,
  );

  assert.equal(restored.fatigue.totalCycles, 5);
});
