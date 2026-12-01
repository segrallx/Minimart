import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, PRODUCTS } from './Game.ts';

/** 使用最小真实模拟关卡隔离提交规则，保留同位置货架以检测交货与补货竞争。 */
function definition() {
  return {
    id: 'delivery-task-regression',
    datasetRoot: 'delivery-fixture',
    productCatalog: PRODUCTS,
    stages: [
      { id: 'base', name: '基础营业', cost: 0, x: 20, z: 20, requires: [], stations: ['shelf'] },
      {
        id: 'secondHarvest',
        name: '第二采集点',
        cost: 0,
        x: 25,
        z: 20,
        requires: ['task:supply'],
        stations: [],
      },
      {
        id: 'milk',
        name: '牛奶',
        cost: 0,
        x: 30,
        z: 20,
        requires: ['secondHarvest'],
        stations: [],
      },
    ],
    jobs: [],
    stations: [
      {
        id: 'shelf',
        kind: 'shelf',
        name: '相邻番茄架',
        product: 'tomato',
        x: 0,
        z: 0,
        width: 0,
        depth: 0,
        usePoint: { x: 0, z: 0 },
        customerSlots: [],
        stock: 0,
        capacity: 10,
      },
    ],
    initialUnlockedStages: ['base'],
    playerSpawn: { x: -30, z: 0 },
    initialCash: [],
    customerSpawns: [{ x: -30, z: -30 }],
    customerExits: [{ x: -30, z: -30 }],
    customerActivationSlots: [],
    navigation: { bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }, obstacles: [] },
    completionStageId: 'milk',
    deliveryTasks: [
      {
        id: 'supply',
        name: '补给',
        product: 'tomato',
        amount: 3,
        x: 0,
        z: 0,
        radius: 4,
        requires: ['base'],
        unlocks: ['secondHarvest'],
        reward: 2,
      },
      {
        id: 'milkOffering',
        name: '牛奶提交',
        product: 'milk',
        amount: 2,
        x: 50,
        z: 0,
        radius: 4,
        requires: ['milk'],
        reward: 20,
        requiredForCompletion: true,
      },
      {
        id: 'sauceOffering',
        name: '酱提交',
        product: 'sauce',
        amount: 2,
        x: 65,
        z: 0,
        radius: 4,
        requires: ['milk'],
        reward: 20,
        requiredForCompletion: true,
      },
    ],
  };
}

/** 固定为十分之一秒推进，测试通过公开更新入口执行真实接触和交货周期。 */
function tick(game, frames = 3, input = {}) {
  for (let frame = 0; frame < frames; frame++) game.update(0.1, input);
}

/** 在隔离客流的真实 Game 上建立每次独立的新局，不跳过交付动作本身。 */
function fixture(level = definition()) {
  return new Game({
    levelDefinition: level,
    config: { maxCustomers: 0, interactionInterval: 0.3 },
  });
}

test(
  'delivery requires proximity, correct items, unlocked prerequisites and elapsed interval',
  /** 错误商品、锁定区域和远距离都不能扣货；驻留周期只在有效提交接触时累计。 */ () => {
    const game = fixture();

    game.state.player.inventory = ['tomato', 'milk', 'sauce'];
    tick(game, 10);
    assert.deepEqual(game.state.player.inventory, ['tomato', 'milk', 'sauce']);
    assert.equal(game.deliveryTasks[0].delivered, 0);
    game.teleport(50, 0);
    tick(game, 10);
    assert.equal(game.deliveryTasks[1].delivered, 0);
    assert.equal(game.state.player.inventory.length, 3);
    game.teleport(0, 0);
    game.state.player.inventory = ['milk', 'sauce'];
    tick(game, 10);
    assert.equal(game.deliveryTasks[0].delivered, 0);
    game.state.player.inventory.push('tomato');
    tick(game, 2);
    assert.equal(game.deliveryTasks[0].delivered, 0);
    tick(game, 1);
    assert.equal(game.deliveryTasks[0].delivered, 1);
    assert.deepEqual(game.state.player.inventory, ['milk', 'sauce']);
  },
);

test(
  'full inventory delivers before adjacent shelf, task opens stage and pays exactly once',
  /** 满包仍可提交，提交优先于同位置货架；足量后只开一次阶段且没有重复奖励。 */ () => {
    const game = fixture();

    assert.equal(game.unlock('secondHarvest'), false);
    game.teleport(0, 0);
    game.state.player.inventory = ['tomato', 'tomato', 'tomato', 'tomato', 'tomato'];
    game.state.player.capacity = 5;
    tick(game, 9);
    assert.equal(game.deliveryTasks[0].delivered, 3);
    assert(game.state.unlockedStages.includes('secondHarvest'));
    assert.equal(game.station('shelf').stock, 0);
    assert.equal(game.state.money, 2);
    assert.equal(game.state.player.inventory.length, 2);
    game.teleport(-30, 0);
    tick(game, 20);
    assert.equal(game.state.money, 2);
    assert.deepEqual(game.state.deliveryTaskRewards, ['supply']);
  },
);

test(
  'locked controls, pause and leaving the task reset or freeze item delivery correctly',
  /** 镜头锁控和暂停均不扣物，离开后重新进入需要完整驻留周期。 */ () => {
    const game = fixture();

    game.teleport(0, 0);
    game.state.player.inventory = ['tomato', 'tomato'];
    tick(game, 2);
    tick(game, 10, { controlsLocked: true });
    assert.equal(game.deliveryTasks[0].delivered, 0);
    game.state.paused = true;
    tick(game, 10);
    assert.equal(game.deliveryTasks[0].delivered, 0);
    game.state.paused = false;
    game.teleport(-30, 0);
    tick(game, 1);
    game.teleport(0, 0);
    tick(game, 2);
    assert.equal(game.deliveryTasks[0].delivered, 0);
    tick(game, 1);
    assert.equal(game.deliveryTasks[0].delivered, 1);
  },
);

test(
  'progress survives reload while edited task coordinates replace old save locations',
  /** 存档只保留任务进度，编辑器移动提交点后旧坐标不能继续扣物。 */ () => {
    const game = fixture();

    game.teleport(0, 0);
    game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
    tick(game, 3);
    const save = game.serialize();
    const changed = definition();

    changed.deliveryTasks[0].x = 80;
    changed.stations[0].usePoint = { x: -50, z: 0 };
    const restored = fixture(changed);

    assert(restored.load(save));
    assert.equal(restored.deliveryTasks[0].delivered, 1);
    tick(restored, 12);
    assert.equal(restored.deliveryTasks[0].delivered, 1);
    restored.teleport(80, 0);
    tick(restored, 6);
    assert.equal(restored.deliveryTasks[0].delivered, 3);
    assert.equal(restored.state.money, 2);
    const again = fixture(changed);

    assert(again.load(restored.serialize()));
    tick(again, 12);
    assert.equal(again.state.money, 2);
    assert.equal(again.deliveryTasks[0].delivered, 3);
  },
);

test(
  'only all required categories complete the level, never opening the last building',
  /** 建设终点不再提前通关，两个独立品类都必须真实交足；完成后重复更新不再次发奖。 */ () => {
    const game = fixture();

    game.teleport(0, 0);
    game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
    tick(game, 9);
    assert(game.unlock('milk'));
    assert.equal(game.state.completed, false);
    game.teleport(50, 0);
    game.state.player.inventory = ['milk', 'milk', 'milk'];
    tick(game, 6);
    assert.equal(game.state.completed, false);
    assert.equal(game.state.money, 22);
    assert.equal(game.state.player.inventory.length, 1);
    game.teleport(65, 0);
    game.state.player.inventory = ['sauce', 'sauce'];
    tick(game, 6);
    assert.equal(game.state.completed, true);
    assert.equal(game.state.money, 42);
    tick(game, 30);
    assert.equal(game.state.money, 42);
    const restored = fixture();

    assert(restored.load(game.serialize()));
    assert.equal(restored.state.completed, true);
    assert.equal(restored.state.money, 42);
  },
);

test(
  'delivery definitions reject unknown products, missing dependencies and unlock cycles',
  /** 任务与建设一起检查依赖，错误配置必须在开局前报出而不能形成无法完成的存档。 */ () => {
    const product = definition();

    product.deliveryTasks[0].product = 'missing';

    assert.throws(
      /** 用真实构造入口拒绝未知商品。 */ () => fixture(product),
      /Invalid delivery task/,
    );

    const prerequisite = definition();

    prerequisite.deliveryTasks[0].requires = ['missing'];

    assert.throws(
      /** 用真实构造入口拒绝缺失前置。 */ () => fixture(prerequisite),
      /Unknown delivery prerequisite/,
    );

    const cycle = definition();

    cycle.deliveryTasks[0].requires = ['secondHarvest'];
    assert.throws(/** 用真实构造入口拒绝任务与建设互锁。 */ () => fixture(cycle), /Cyclic/);
    const saved = fixture();
    const damaged = JSON.parse(saved.serialize());

    damaged.state.deliveryTaskProgress = { supply: -1 };
    assert.equal(saved.load(damaged), false);
  },
);

test(
  'legacy levels without tasks retain the original building completion behavior',
  /** 没有实物任务时保持原阶段终点通关，不让新关机制改变旧关卡规则。 */ () => {
    const level = definition();

    delete level.deliveryTasks;
    level.stages[1].requires = ['base'];
    const game = fixture(level);

    assert.equal(game.deliveryTasks.length, 0);
    assert(game.unlock('secondHarvest'));
    assert(game.unlock('milk'));
    assert.equal(game.state.completed, true);
  },
);
