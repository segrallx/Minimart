import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 用独立首店设施构造近距离入口，只在夹具显式打开出生间距，避免依赖文兄布局坐标。 */
function populationDefinition(spacing = 3) {
  const level = createDefaultLevelDefinition();

  level.simulation = {
    maxCustomers: 2,
    ...(spacing === undefined ? {} : { customerSpawnMinDistance: spacing }),
  };

  level.customerDemand = {
    mode: 'procedural',
    orders: [{ id: 'fallback', types: [1], required: [1] }],
    productTypes: { 1: 'tomato' },
    openingOrders: [
      { id: 'opening-0', types: [1], required: [2] },
      { id: 'opening-1', types: [1], required: [2] },
    ],
  };

  level.customerGroups = [
    {
      id: 'left',
      products: ['tomato'],
      cashierStationId: 'cashierA',
      requires: ['tomato1'],
      spawnPoint: { x: -10, z: 20 },
    },
  ];

  level.customerActivationSlots = [
    { id: 'slot-1', stage: 'tomato1', customerGroupId: 'left', initialPosition: { x: -10, z: 20 } },
    {
      id: 'slot-2',
      stage: 'tomato1',
      customerGroupId: 'left',
      initialPosition: { x: -10, z: 21.2 },
    },
  ];

  return level;
}

/** 开放真正的首树首架，客流仍由正常人口更新决定，测试不直接插入新顾客。 */
function populationGame(level = populationDefinition()) {
  const game = new Game({ levelDefinition: level });

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) game._openStage(id);

  return game;
}

/** 模拟一位旧版跨区补货员，所有设施身份来自原首店且保留真实岗位序列化结构。 */
function workerDefinition(narrowed = false) {
  const level = createDefaultLevelDefinition();

  const job = level.jobs.find(
    /** 使用原有员工岗位，以验证旧档同一ID职责收窄后的处理。 */ (entry) => entry.id === 'shelfA',
  );

  job.products = narrowed ? ['tomato'] : ['tomato', 'egg'];
  job.sourceStations = narrowed ? ['tomato1'] : ['tomato1', 'tomato2', 'chicken1'];
  job.targetStations = narrowed ? ['tomatoShelf'] : ['tomatoShelf', 'eggShelf'];

  return level;
}

/** 显式建设夹具只准备员工测试设施，不替代自然经营验收。 */
function workerGame(level = workerDefinition()) {
  const game = new Game({ levelDefinition: level });

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1', 'tomato2', 'eggShelf', 'chicken1'])
    game._openStage(id);

  return game;
}

test(
  'explicit spawn spacing defers an occupied activation without spending IDs or opening orders',
  /** 相距1.2的两个入口不能同帧生人，空位释放后继续初次激活且订单前缀只消费真实顾客。 */
  () => {
    const game = populationGame();

    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 1);
    assert.deepEqual(game.state.customerActivatedSlots, ['slot-1']);
    assert.equal(game._nextId, 2);
    assert.equal(game.state.openingDemandIndex, undefined);
    game._assignDemand(game.state.customers[0]);
    game._updateCustomerPopulation();
    assert.equal(game.state.openingDemandIndex, 1);
    assert.equal(game._nextId, 2);
    assert.equal(game.state.customers.length, 1);
    game.state.customers[0].x += 10;
    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 2);
    assert.deepEqual(game.state.customerActivatedSlots, ['slot-1', 'slot-2']);
    assert.equal(game._nextId, 3);
    assert.equal(game.state.customers[1].phase, 'entering');
    assert.equal(game.state.openingDemandIndex, 1);
    game._assignDemand(game.state.customers[1]);
    assert.equal(game.state.openingDemandIndex, 2);
  },
);

test(
  'ungrouped optional spacing cannot bypass a blocked first activation through random replacement',
  /** 未分区策划关若显式启用规则，失败的首次入口也必须保留名额等待，不能偷换到随机出生口。 */
  () => {
    const level = populationDefinition();

    delete level.customerGroups;
    const game = populationGame(level);

    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 1);
    assert.deepEqual(game.state.customerActivatedSlots, ['slot-1']);
    assert.equal(game._nextId, 2);
    game.state.customers[0].x += 10;
    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 2);
    assert.deepEqual(game.state.customerActivatedSlots, ['slot-1', 'slot-2']);
  },
);

test(
  'exiting guests block replacement at the same door until they actually leave its clearance',
  /** 离店状态不占人口名额却仍占物理空间，入口未清空时不允许新客叠在身上。 */
  () => {
    const level = populationDefinition();

    level.customerActivationSlots.splice(1);
    const game = populationGame(level);

    game._updateCustomerPopulation();
    const leaving = game.state.customers[0];

    game._assignDemand(leaving);
    leaving.phase = 'exit';
    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 1);
    assert.equal(game.state.openingDemandIndex, 1);
    assert.equal(game._nextId, 2);
    leaving.x += 3;
    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 2);
    assert.equal(game.state.customers[1].populationSlot, 'slot-1');
    assert.equal(game.state.customers[1].phase, 'browse');
    assert.equal(game.state.openingDemandIndex, 2);
    assert.equal(game._nextId, 3);
  },
);

test(
  'omitted or zero spacing retains the existing immediate multi-slot population behavior',
  /** 默认原关不因为新策划关的入口规则改变补位；负数距离由定义校验拒绝。 */
  () => {
    for (const spacing of [undefined, 0]) {
      const level = populationDefinition(0);

      if (spacing === undefined) delete level.simulation.customerSpawnMinDistance;

      const game = populationGame(level);

      game._updateCustomerPopulation();
      assert.equal(game.state.customers.length, 2);
      assert.deepEqual(game.state.customerActivatedSlots, ['slot-1', 'slot-2']);
    }

    assert.throws(
      /** 错误配置不能悄悄关闭间距限制。 */ () => populationGame(populationDefinition(-1)),
      /Invalid customer spawn spacing/,
    );
  },
);

test(
  'changed worker bindings return out-of-scope goods and clear stale cross-region tasks only once',
  /** 原全店补货员收窄到番茄职责后不能续送鸡蛋，真实携货回玩家且不退款或重复生成。 */
  () => {
    const old = workerGame();

    assert.equal(old._applyHire('shelfA'), true);
    const worker = old.state.workers[0];

    worker.inventory = ['egg'];
    worker.delivery = { id: 'eggShelf', point: old.station('eggShelf').usePoint };

    worker.task = {
      phase: 'deliver',
      dest: 'eggShelf',
      product: 'egg',
      point: old.station('eggShelf').usePoint,
    };

    const restored = workerGame(workerDefinition(true));

    assert.equal(restored.load(old.serialize()), true);
    assert.deepEqual(restored.state.workers[0].inventory, []);
    assert.equal(restored.state.workers[0].task, null);
    assert.equal(restored.state.workers[0].delivery, null);
    assert.deepEqual(restored.state.player.inventory, ['egg']);
    assert.deepEqual(restored.state.hired, ['shelfA']);
    assert.equal(restored.state.money, old.state.money);
    const again = workerGame(workerDefinition(true));

    assert.equal(again.load(restored.serialize()), true);
    assert.deepEqual(again.state.player.inventory, ['egg']);
    assert.equal(again.state.money, old.state.money);
  },
);

test(
  'valid tasks survive narrowed bindings while disallowed sources are replaced by current ones',
  /** 仍属于新岗位的原任务保持进度，只有已不允许的货源被清理并从当前范围重新选取。 */
  () => {
    for (const source of ['tomato1', 'tomato2']) {
      const old = workerGame();

      assert.equal(old._applyHire('shelfA'), true);
      old.station('tomato1').stock = 3;
      old.station('tomato2').stock = 3;
      const worker = old.state.workers[0];

      worker.task = {
        phase: 'fetch',
        source,
        dest: 'tomatoShelf',
        product: 'tomato',
        point: old.station(source).usePoint,
        delivery: old.station('tomatoShelf').usePoint,
      };

      const restored = workerGame(workerDefinition(true));

      assert.equal(restored.load(old.serialize()), true);
      const updated = restored.state.workers[0];

      assert.deepEqual(updated.sourceStations, ['tomato1']);
      assert.deepEqual(updated.targetStations, ['tomatoShelf']);

      if (source === 'tomato1') {
        assert.equal(updated.task.phase, 'fetch');
        assert.equal(updated.task.source, source);
        assert.equal(updated.task.dest, 'tomatoShelf');
      } else {
        assert.equal(updated.task, null);
        assert.equal(restored._workerTask(updated).source, 'tomato1');
      }
    }
  },
);

test(
  'legal carried goods get a new allowed destination instead of continuing the removed delivery',
  /** 商品仍归本岗但旧目标越界时续送合法已建目标，不丢货、不再跨区送旧目的地。 */
  () => {
    const old = workerGame();

    assert.equal(old._applyHire('shelfA'), true);
    const worker = old.state.workers[0];

    worker.inventory = ['tomato'];
    worker.delivery = { id: 'eggShelf', point: old.station('eggShelf').usePoint };

    worker.task = {
      phase: 'deliver',
      dest: 'eggShelf',
      product: 'tomato',
      point: old.station('eggShelf').usePoint,
    };

    const restored = workerGame(workerDefinition(true));

    assert.equal(restored.load(old.serialize()), true);
    const updated = restored.state.workers[0];

    assert.deepEqual(updated.inventory, ['tomato']);
    assert.deepEqual(restored.state.player.inventory, []);
    assert.equal(updated.task, null);
    assert.equal(updated.delivery.id, 'tomatoShelf');
    assert.equal(restored._workerTask(updated).dest, 'tomatoShelf');
  },
);

test(
  'unchanged bindings retain existing task state and deleted constraints do not inherit old lists',
  /** 同职责读档不新增任务中断；作者删掉限制时也不能继承旧的设施与商品白名单。 */
  () => {
    const old = workerGame();

    assert.equal(old._applyHire('shelfA'), true);

    old.state.workers[0].task = {
      phase: 'deliver',
      dest: 'eggShelf',
      product: 'egg',
      point: old.station('eggShelf').usePoint,
    };

    const same = workerGame();

    assert.equal(same.load(old.serialize()), true);
    assert.equal(same.state.workers[0].task.dest, 'eggShelf');
    const unrestricted = workerDefinition();

    const job = unrestricted.jobs.find(
      /** 当前作者显式删掉所有白名单，恢复全店职责回退。 */ (entry) => entry.id === 'shelfA',
    );

    for (const key of ['products', 'stations', 'sourceStations', 'targetStations']) delete job[key];

    const restored = workerGame(unrestricted);

    assert.equal(restored.load(old.serialize()), true);

    for (const key of ['products', 'stations', 'sourceStations', 'targetStations'])
      assert.equal(restored.state.workers[0][key], undefined);

    assert.equal(restored.state.workers[0].task.dest, 'eggShelf');
  },
);
