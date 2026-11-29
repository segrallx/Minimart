import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, PRODUCTS, createDefaultLevelDefinition } from './Game.ts';

/** 构造包含额外商品的测试关卡；价格是测试值，不代表任何 APK 参数。 */
function catalogLevel() {
  const definition = createDefaultLevelDefinition();

  definition.productCatalog = {
    ...PRODUCTS,
    carrot: { name: '测试胡萝卜', color: '#ee9933', price: 7 },
  };

  return definition;
}

test(
  'per-level products preserve defaults and drive checkout and persistence',
  /** 验证新商品实际进入结账金额与存档校验，且不会污染另一局的旧商品目录。 */ () => {
    const game = new Game({ levelDefinition: catalogLevel(), config: { maxCustomers: 0 } });
    const old = new Game({ config: { maxCustomers: 0 } });
    const cashier = game.station('cashierA');

    cashier.active = true;
    const slot = cashier.queueSlots[0];

    game.state.customers.push({
      ...slot,
      id: 'catalog-customer',
      yaw: 0,
      phase: 'queue',
      basket: ['carrot', 'carrot'],
      desired: 2,
      demand: [{ product: 'carrot', quantity: 2 }],
      path: [],
      target: null,
    });

    cashier.queue = ['catalog-customer'];
    assert.equal(game._pay(cashier), true);
    assert.equal(cashier.checkout.total, 14);
    game.state.player.inventory = ['carrot'];
    const restored = new Game({ levelDefinition: catalogLevel() });

    assert.equal(restored.load(game.serialize()), true);
    assert.deepEqual(restored.state.player.inventory, ['carrot']);

    assert.throws(
      /** 查询旧关卡中不存在的商品必须明确失败，不能借用其他店铺的定价。 */ () =>
        old.product('carrot'),
      /Unknown product carrot/,
    );

    game.product('tomato').price = 9;
    assert.equal(old.product('tomato').price, 1);
  },
);

test(
  'catalog validation rejects missing or unverified prices and invalid regrowth',
  /** 验证缺失单价与非正再生周期在开局前被拒绝，避免营业时才传播无效数据。 */ () => {
    const badPrice = catalogLevel();

    delete badPrice.productCatalog.carrot.price;

    assert.throws(
      /** 缺少定价的商品不能进入模拟。 */ () => new Game({ levelDefinition: badPrice }),
    );

    const badPlant = catalogLevel();

    badPlant.stations[0].regrowDuration = 0;

    assert.throws(
      /** 零再生周期不是有效设施配置。 */ () => new Game({ levelDefinition: badPlant }),
    );
  },
);

test(
  'plant regrowth and cashier assignment use explicit facility bindings',
  /** 验证设施独立再生周期及岗位到任意柜台标识的绑定，避免依赖旧名称。 */ () => {
    const level = catalogLevel();
    const plant = level.stations.find(/** 定位用于周期测试的采集点。 */ (s) => s.id === 'tomato1');

    plant.product = 'carrot';
    plant.regrowDuration = 0.2;

    level.jobs.push({
      id: 'new-cashier-job',
      name: '测试收银员',
      role: 'cashier',
      cost: 0,
      requires: [],
      x: 0,
      z: 0,
      cashierStationId: 'cashierB',
    });

    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });
    const runtimePlant = game.station('tomato1');

    runtimePlant.active = true;
    game._updateProduction(0.19);
    assert.equal(runtimePlant.stock, 0);
    game._updateProduction(0.01);
    assert.equal(runtimePlant.stock, 1);
    assert.equal(game._applyHire('new-cashier-job'), true);
    const worker = game.state.workers[0];

    assert.equal(worker.x, game.station('cashierB').usePoint.x);
    assert.equal(worker.z, game.station('cashierB').usePoint.z);
    game._updateWorkers(0.1);
    assert.equal(worker.jobId, 'new-cashier-job');
  },
);

test(
  'section and target lists constrain employee sourcing without changing old unscoped jobs',
  /** 验证员工不会跨已配置分区取货，也不会给相同商品的未分配货架补货。 */ () => {
    const game = new Game({ config: { maxCustomers: 0 } });
    const source = game.station('tomato1');
    const shelf = game.station('tomatoShelf');

    source.active = shelf.active = true;
    source.stock = 3;
    source.sectionId = 'north';
    shelf.sectionId = 'south';

    const worker = {
      x: 0,
      z: 0,
      inventory: [],
      role: 'shelf',
      products: ['tomato'],
      sectionId: 'south',
      stations: ['tomatoShelf'],
      capacity: 3,
    };

    assert.equal(game._workerTask(worker), null);
    source.sectionId = 'south';
    assert.equal(game._workerTask(worker)?.dest, shelf.id);
    worker.stations = ['other-shelf'];
    assert.equal(game._workerTask(worker), null);
    worker.stations = [shelf.id];
    delete worker.products;
    worker.sourceStations = [source.id];
    source.sectionId = 'north';
    assert.equal(game._workerTask(worker)?.dest, shelf.id);
  },
);

test(
  'activation alternatives are OR while additional checks remain AND',
  /** 验证或分支存在可达旁路时允许开局，但额外门槛未满足仍不能建设。 */ () => {
    const level = createDefaultLevelDefinition();

    level.stages = [
      { id: 'root', name: '起点', x: 0, z: 0, cost: 0, stations: [], requires: [] },
      { id: 'gate', name: '附加门槛', x: 0, z: 0, cost: 0, stations: [], requires: [] },
      {
        id: 'choice',
        name: '或分支',
        x: 0,
        z: 0,
        cost: 0,
        stations: [],
        requires: ['gate'],
        requiresAny: ['cycle', 'root'],
      },
      { id: 'cycle', name: '旁路回边', x: 0, z: 0, cost: 0, stations: [], requires: ['choice'] },
    ];

    level.jobs = [];
    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

    assert.equal(game.unlock('choice'), false);
    assert.equal(game.unlock('root'), true);
    assert.equal(game.unlock('choice'), false);
    assert.equal(game.unlock('gate'), true);
    assert.equal(game.unlock('choice'), true);
    assert.equal(game.unlock('cycle'), true);
    level.stages[0].requires = ['choice'];

    assert.throws(
      /** 去掉唯一起步来源后，或环必须在开局校验时拒绝。 */ () =>
        new Game({ levelDefinition: level }),
      /Cyclic|unreachable/,
    );
  },
);

test(
  'per-level factory owners use their actual stage price and static production duration',
  /** 验证任意设施标识、不同名地贴和原时长可升级，初始化容量不误用牛舍原始六格值。 */ () => {
    const level = catalogLevel();

    const station = {
      ...level.stations.find(
        /** 复用有完整交互槽的工厂结构作为独立拥有者。 */ (s) => s.id === 'blender',
      ),
      id: 'new-churner',
      duration: 4.300000190734863,
      capacity: 6,
      inputCapacity: 6,
    };

    level.stations.push(station);

    level.stages.push({
      id: 'new-owner-pad',
      name: '测试工厂',
      x: 0,
      z: 0,
      cost: 7,
      stations: [station.id],
      requires: [],
    });

    level.initialUnlockedStages = ['new-owner-pad'];

    level.upgradeRules = {
      factories: [{ stationId: station.id, stageId: 'new-owner-pad' }],
      workers: [],
      playerPrices: [15, 50, 250, 999],
    };

    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });
    const runtime = game.station(station.id);

    const option = game.upgrades.find(
      /** 新拥有者应生成独立升级标识，不能误落到旧六座工厂之一。 */ (u) =>
        u.id === 'factory:new-churner:stack',
    );

    assert.equal(runtime.capacity, 4);
    assert.equal(option.cost, Math.ceil(Math.fround(Math.fround(7) * Math.fround(1.6))));
    game.state.money = 100;
    assert.equal(game.upgrade(option.id), true);
    assert.equal(runtime.capacity, 6);
    runtime.processing = true;
    runtime.processingProgress = 0.5;
    const elapsed = runtime.duration * runtime.processingProgress;

    assert.equal(game.upgrade('factory:new-churner:speed'), true);
    assert.equal(runtime.duration, Math.fround(station.duration / Math.fround(1.2)));
    assert(Math.abs(runtime.duration * runtime.processingProgress - elapsed) < 1e-6);
  },
);

test(
  'section locked pads remain visible while rejecting payment until the tile unlocks',
  /** 验证分区锁只禁收钱，真实地块开启后才满足最大扩张门槛，首分区首级保留原特判。 */ () => {
    const level = createDefaultLevelDefinition();

    level.jobs = [];

    level.stages = [
      { id: 'tile-source', name: '地块', x: 0, z: 0, cost: 0, stations: [], requires: [] },
      {
        id: 'locked-pad',
        name: '锁地贴',
        x: 0,
        z: 0,
        cost: 2,
        stations: [],
        requires: [],
        sectionGate: { sectionId: 2, expansionId: 3 },
      },
      {
        id: 'first-produce',
        name: '首分区',
        x: 0,
        z: 0,
        cost: 0,
        stations: [],
        requires: [],
        sectionGate: { sectionId: 1, expansionId: 1 },
      },
    ];

    level.sectionTiles = [
      {
        id: 'tile',
        sectionId: 2,
        expansionId: 3,
        initiallyUnlocked: false,
        unlockedBy: ['tile-source'],
      },
    ];

    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

    game.state.money = 10;
    assert.equal(game.expansions[1].visible, true);
    assert.equal(game.expansions[1].lockedBySection, true);
    assert.equal(game.unlock('locked-pad'), false);
    assert.equal(game.state.money, 10);
    assert.equal(game.unlock('first-produce'), true);
    assert.equal(game.unlock('tile-source'), true);
    assert.equal(game.expansions[1].available, false);

    for (let tick = 0; tick < 10; tick++) game.update(0.1);

    assert.equal(game.expansions[1].available, true);
    assert.equal(game.unlock('locked-pad'), true);
    assert.equal(game.state.money, 8);
  },
);

test(
  'native procedural demand uses supply unlocks, quotas, fallback and payment-only release',
  /** 验证程序单不走旧六十一单序列，零库存仍可选，失败六次自救并只在付钱时释放配额。 */ () => {
    const level = createDefaultLevelDefinition();
    const types = { wheat: 0, tomato: 1, flour: 2, sauce: 3, bread: 6, egg: 10, milk: 12 };

    level.productCatalog = Object.fromEntries(
      Object.entries(PRODUCTS).map(
        /** 测试目录显式提供原类型与配额，以验证程序单不依赖旧静态商品常量。 */ ([id, product]) => [
          id,
          { ...product, objectType: types[id], demandQuota: 1 },
        ],
      ),
    );

    level.customerDemand = {
      mode: 'procedural',
      orders: [{ id: 'fallback', types: [1], required: [1] }],
      productTypes: { 0: 'wheat', 1: 'tomato' },
    };

    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });
    const fallback = { id: 'fallback-customer', basket: [], demand: null };

    game.customerAI.assignDemand(fallback);
    assert.deepEqual(fallback.demand, [{ product: 'tomato', quantity: 1 }]);
    game.customerAI.completeDemand(fallback);
    assert.equal(game.state.proceduralDemandCounts.tomato, -1);

    for (const id of ['wheat1', 'wheatShelf', 'tomato1', 'tomatoShelf'])
      game.station(id).active = true;

    game._random = /** 固定抽取两类与最大数量，隔离配额分支而非测试随机波动。 */ () => 0.999;
    game.state.proceduralDemandCounts.tomato = 1;

    for (let index = 0; index < 6; index++) {
      const customer = { id: `quota-${index}`, basket: [], demand: null };

      game.customerAI.assignDemand(customer);
      assert.deepEqual(customer.demand, [{ product: 'wheat', quantity: 2 }]);
    }

    assert.equal(game.state.proceduralDemandFailures.tomato, 6);
    const rescued = { id: 'rescued', basket: [], demand: null };

    game.customerAI.assignDemand(rescued);

    assert.deepEqual(rescued.demand, [
      { product: 'tomato', quantity: 2 },
      { product: 'wheat', quantity: 2 },
    ]);

    assert.equal(game.state.proceduralDemandCounts.tomato, 1);
    game.customerAI.completeDemand(rescued);
    game.customerAI.completeDemand(rescued);
    assert.equal(game.state.proceduralDemandCounts.tomato, 0);

    const original = game.station('tomatoShelf');
    const stocked = { ...structuredClone(original), id: 'another-tomato-shelf', stock: 5 };

    game.state.stations.push(stocked);

    const ordered = {
      id: 'ordered',
      x: 5,
      z: -45,
      basket: [],
      path: [],
      demand: [
        { product: 'tomato', quantity: 1 },
        { product: 'wheat', quantity: 1 },
      ],
    };

    game.customerAI.selectShelf(ordered);
    assert.equal(ordered.shelf, stocked.id);
    assert.equal(ordered.currentProduct, 'tomato');
  },
);

test(
  'delivery truck preserves native free cycle timing, capacities and full-roadside pause',
  /** 验证首轮二十秒包含初等与出车，固定回程后逐件卸货，路边满仓停卸且不扣第二批费用。 */ () => {
    const level = catalogLevel();

    level.productCatalog.cola = { name: '测试可乐', color: '#994433', price: 6 };

    level.stations.push({
      id: 'cola-truck',
      name: '测试配送车',
      kind: 'delivery',
      product: 'cola',
      active: false,
      unlocked: false,
      stock: 0,
      capacity: 0,
      width: 4,
      depth: 4,
      x: 0,
      z: 0,
      usePoint: { x: 0, z: 0 },
      duration: 20,
      demandSource: true,
    });

    level.stages.push({
      id: 'truck-pad',
      name: '测试车地贴',
      x: 0,
      z: 0,
      cost: 580,
      stations: ['cola-truck'],
      requires: [],
    });

    level.initialUnlockedStages = ['truck-pad'];

    level.upgradeRules = {
      factories: [{ stationId: 'cola-truck', stageId: 'truck-pad' }],
      workers: [],
    };

    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });
    const truck = game.station('cola-truck');

    const advance = /** 以固定一百毫秒推进纯生产，验证阶段边界而不绕过配送状态机。 */ (seconds) => {
      for (let tick = 0; tick < Math.round(seconds * 10); tick++) game._updateProduction(0.1);
    };

    assert.equal(truck.capacity, 4);
    assert.equal(truck.deliveryLoadCapacity, 8);
    advance(20);
    assert.equal(truck.stock, 0);
    assert.equal(truck.deliveryPhase, 'return');
    advance(2.5);
    assert.equal(truck.stock, 0);
    advance(0.2);
    assert.equal(truck.stock, 1);
    advance(0.6);
    assert.equal(truck.stock, 4);
    assert.equal(truck.deliveryLoad, 4);
    advance(5);
    assert.equal(truck.deliveryLoad, 4);

    while (truck.deliveryLoad) {
      game._act(game.state.player, { kind: 'output', s: truck });
      game.discardInventory();
      advance(0.2);
    }

    assert.equal(truck.deliveryPhase, 'departure');
    assert.equal(game.state.money, 0);
    assert.equal(game.state.stats.produced, 8);
    const restored = new Game({ levelDefinition: level });

    assert.equal(restored.load(game.serialize()), true);
    assert.equal(restored.station('cola-truck').deliveryPhase, 'departure');
    assert.equal(restored.station('cola-truck').deliveryLoad, 0);
  },
);

test(
  'native mart completion and construction percentage remain independent',
  /** 验证原终点完成事件可先于建设百分之百发生，随后仍能普通经营并完成剩余招聘。 */ () => {
    const level = createDefaultLevelDefinition();

    level.stages = [
      { id: 'next-mart', name: '下一店', x: 0, z: 0, cost: 0, stations: [], requires: [] },
      { id: 'remaining', name: '未完成设施', x: 0, z: 0, cost: 0, stations: [], requires: [] },
    ];

    level.jobs = [
      {
        id: 'helper',
        name: '员工',
        role: 'shelf',
        x: 0,
        z: 0,
        cost: 0,
        requires: [],
        products: ['tomato'],
        targetStations: [],
      },
    ];

    level.completionStageId = 'next-mart';
    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

    assert.equal(game.unlock('next-mart'), true);
    assert.equal(game.state.completed, true);

    assert.deepEqual(game.constructionCompletion, {
      completedCount: 1,
      total: 3,
      ratio: 1 / 3,
      completed: false,
    });

    assert.equal(game.unlock('remaining'), true);
    assert.equal(game.hire('helper'), true);

    assert.deepEqual(game.constructionCompletion, {
      completedCount: 3,
      total: 3,
      ratio: 1,
      completed: true,
    });

    level.completionAllPads = true;
    const custom = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

    custom.unlock('next-mart');
    assert.equal(custom.state.completed, false);
    custom.unlock('remaining');
    custom.hire('helper');
    assert.equal(custom.state.completed, true);
  },
);

test(
  'authored navigation boxes preserve offsets and follow facility transforms',
  /** 验证偏移车身盒不会变成中心三十米实墙，编辑设施时原盒四角一并转换。 */ () => {
    const level = createDefaultLevelDefinition();

    const base = level.stations.find(
      /** 选择无交易站位的生产设施测试精确偏移盒。 */ (s) => s.id === 'blender',
    );

    base.navigationObstacles = [{ x1: 40, z1: 40, x2: 42, z2: 42 }];
    base.width = 35;
    base.depth = 35;
    level.initialUnlockedStages = ['blender'];

    level.facilityTransforms.blender = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, -5, 1];

    const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

    const obstacle = game.obstacles.find(
      /** 只应使用原偏移盒，不能再生成 width/depth 中心近似盒。 */ (item) =>
        item.id === 'blender:obstacle:0',
    );

    assert.deepEqual(obstacle, { id: 'blender:obstacle:0', x1: 50, z1: 45, x2: 52, z2: 47 });

    assert.equal(
      game.obstacles.some(/** 原中心近似盒应被显式盒替换。 */ (item) => item.id === 'blender'),
      false,
    );
  },
);

test(
  'worker and customer navigation use their own baked agent radii',
  /** 验证玩家员工可通过原小半径通道，而顾客仍按独立三米烘焙半径寻路与投影。 */ () => {
    const level = createDefaultLevelDefinition();

    level.navigation = {
      bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 20 },
      obstacles: [
        { id: 'upper', x1: -1, x2: 1, z1: 2, z2: 20 },
        { id: 'lower', x1: -1, x2: 1, z1: -20, z2: -2 },
      ],
    };

    const game = new Game({
      levelDefinition: level,
      config: { radius: 0.75, customerNavigationRadius: 3, maxCustomers: 0 },
    });

    const worker = { x: -10, z: 0 };
    const customer = { x: -10, z: 0, navigationRadius: 3 };
    const goal = { x: 10, z: 0 };

    assert.equal(game._clearLine(worker, goal), true);
    assert.equal(game._clearLine(customer, goal), false);
    assert.equal(game.findPath(worker, goal).length, 1);
    assert.equal(game.findPath(customer, goal).length, 0);

    const spawned = game._spawnCustomer({
      id: 'native-radius-slot',
      stage: 'tomatoShelf',
      initialPosition: { x: -10, z: 0 },
    });

    assert.equal(spawned.navigationRadius, 3);
  },
);
