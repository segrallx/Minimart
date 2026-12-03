import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createDefaultLevelDefinition } from './Game.ts';
import {
  buildBalanceDefaults,
  effectivePlayerCapacity,
  effectivePlayerSpeed,
  validateBalanceDefinition,
} from '../cocos-first/assets/scripts/BalanceRules.ts';
import { normalizeOwnerUpgrades } from '../cocos-first/assets/scripts/UpgradeRules.ts';

/** 仅创建玩家能力覆盖，不注入测试库存或提前解锁正常设施。 */
function createGame(player) {
  const definition = createDefaultLevelDefinition();

  definition.balance = { player };

  return new Game({ levelDefinition: definition });
}

/** 通过稳定身份读取当前升级选项，不依赖菜单展示顺序。 */
function option(game, id) {
  return game.upgrades.find(/** 匹配独立玩家升级轨道。 */ (entry) => entry.id === id);
}

test(
  'base capacity survives normalization and legacy increments use the authored base',
  /** 基础背包修改必须同时覆盖开局、购买和读档，旧费用保持不变。 */ () => {
    const game = createGame({ baseCapacity: 8, baseSpeed: 31 });

    normalizeOwnerUpgrades(game);
    assert.equal(game.state.player.capacity, 8);
    assert.equal(effectivePlayerSpeed(game), 31);
    assert.equal(option(game, 'capacity').cost, 15);
    game.state.money = 100;
    assert.equal(game.upgrade('capacity'), true);
    assert.equal(game.state.player.capacity, 9);
    assert.equal(option(game, 'capacity').cost, 50);
    const restored = createGame({ baseCapacity: 8, baseSpeed: 31 });

    assert.equal(restored.load(game.serialize()), true);
    assert.equal(restored.state.player.capacity, 9);
    assert.equal(restored.state.upgrades.capacity, 1);
    assert.equal(effectivePlayerSpeed(restored), 31);
  },
);

test(
  'player tracks enforce build, hire, any-branch and rank gates before charging',
  /** 运行时购买必须重新核对每级条件，锁定升级不得扣钱或跳过前级。 */ () => {
    const game = createGame({
      capacity: {
        enabled: true,
        levels: [
          { value: 5, cost: 17, requires: ['tomatoShelf'] },
          {
            value: 9,
            cost: 29,
            requires: ['job:shelfA'],
            requiresAny: ['tomato1', 'tomato2'],
            minRank: 2,
          },
        ],
      },
    });

    game.state.money = 100;
    assert.equal(option(game, 'capacity').available, false);
    assert.equal(game.upgrade('capacity'), false);
    assert.equal(game.state.money, 100);
    game.state.unlockedStages.push('tomatoShelf');
    assert.equal(game.upgrade('capacity'), true);
    assert.equal(game.state.player.capacity, 5);
    assert.equal(game.state.money, 83);
    assert.equal(game.upgrade('capacity'), false);
    game.state.hired.push('shelfA');
    game.state.unlockedStages.push('tomato2');
    assert.equal(game.upgrade('capacity'), false);
    game.state.playerLevelXP = 1;
    assert.equal(game.upgrade('capacity'), true);
    assert.equal(game.state.player.capacity, 9);
    assert.equal(game.state.money, 54);
    assert.equal(option(game, 'capacity').complete, true);
    assert.equal(game.upgrade('capacity'), false);
    assert.equal(game.state.money, 54);
  },
);

test(
  'task prerequisites gate upgrades and speed purchases affect both movement paths',
  /** 任务前置使用真实交付系统；速度升级同时进入摇杆和点地移动并跨存档保留。 */ () => {
    const definition = createDefaultLevelDefinition();

    definition.deliveryTasks = [
      { id: 'fruit', name: '交番茄', product: 'tomato', amount: 2, x: 0, z: 0, requires: [] },
    ];

    definition.balance = {
      player: {
        baseSpeed: 12,
        speed: { enabled: true, levels: [{ value: 24, cost: 11, requires: ['task:fruit'] }] },
      },
    };

    const game = new Game({ levelDefinition: definition });

    game.state.money = 20;
    assert.equal(game.upgrade('speed'), false);
    game.state.deliveryTaskProgress.fruit = 2;
    assert.equal(game.upgrade('speed'), true);
    assert.equal(effectivePlayerSpeed(game), 24);
    const calls = [];

    game._move =
      /** 记录摇杆位移，避免导航障碍干扰速度断言。 */
      (actor, x, z) => calls.push({ x, z });

    game.playerInteractions.movePlayer(0.1, { x: 1, z: 0 });
    assert.deepEqual(calls, [{ x: 2.4000000000000004, z: 0 }]);
    let pathSpeed = null;

    game._playerPath = [{ x: 1, z: 0 }];

    game._walk =
      /** 捕获点地路径移动实际采用的最终速度。 */
      (actor, dt, speed) => {
        pathSpeed = speed;
      };

    game.playerInteractions.movePlayer(0.1, {});
    assert.equal(pathSpeed, 24);
    const restored = new Game({ levelDefinition: definition });

    assert.equal(restored.load(game.serialize()), true);
    assert.equal(restored.state.upgrades.speed, 1);
    assert.equal(effectivePlayerSpeed(restored), 24);
  },
);

test(
  'disabled tracks remove purchasing while bounded saved levels retain owned effects',
  /** 关闭售卖开关不能清除已购能力，缩短等级表则使用当前合法上限。 */ () => {
    const player = {
      capacity: {
        enabled: true,
        levels: [
          { value: 8, cost: 2, requires: [] },
          { value: 12, cost: 3, requires: [] },
        ],
      },
      speed: { enabled: false, levels: [] },
    };

    const game = createGame(player);

    game.state.money = 100;
    assert.equal(game.upgrade('capacity'), true);
    assert.equal(game.upgrade('capacity'), true);
    const save = game.serialize();

    const restored = createGame({
      capacity: { enabled: false, levels: [{ value: 9, cost: 2, requires: [] }] },
    });

    assert.equal(restored.load(save), true);
    assert.equal(option(restored, 'capacity'), undefined);
    assert.equal(restored.upgrade('capacity'), false);
    assert.equal(restored.state.upgrades.capacity, 1);
    assert.equal(effectivePlayerCapacity(restored), 9);
    assert.equal(option(restored, 'speed'), undefined);
  },
);

test(
  'balance validation rejects malformed effects, prices, references and impossible branches',
  /** 校验在启动前捕获非数值、倒退能力和不可能的前置，不让面板保存坏配置。 */ () => {
    const level = createDefaultLevelDefinition();

    const invalid = {
      simulation: { customerInterval: 3, maxCustomers: -1 },
      productPrices: { nonexistent: 10, tomato: -1 },
      player: {
        capacity: {
          enabled: true,
          levels: [
            { value: 2.5, cost: -1, requires: ['missing'], minRank: 0 },
            { value: 2, cost: 1, requires: [] },
          ],
        },
      },
    };

    const errors = validateBalanceDefinition(invalid, level);

    assert.ok(
      errors.some(/** 废弃入场参数不能静默接受。 */ (error) => error.includes('customerInterval')),
    );

    assert.ok(errors.some(/** 商品引用必须存在。 */ (error) => error.includes('不存在的商品')));

    assert.ok(
      errors.some(/** 手持目标值禁止小数与倒退。 */ (error) => error.includes('目标值必须递增')),
    );

    assert.ok(errors.some(/** 付款价格禁止负数。 */ (error) => error.includes('价格必须')));

    assert.ok(
      errors.some(/** 无效门槛身份必须明确提示。 */ (error) => error.includes('不存在的建设')),
    );

    level.stages.find(
      /** 人为构造不可达闭环，只测试纯校验器。 */ (stage) => stage.id === 'tomatoShelf',
    ).requires = ['tomato1'];

    const cycle = {
      player: {
        speed: { enabled: true, levels: [{ value: 30, cost: 1, requires: ['tomatoShelf'] }] },
      },
    };

    assert.ok(
      validateBalanceDefinition(cycle, level).some(
        /** 循环阻断的建设不能作为可完成升级前置。 */
        (error) => error.includes('循环或无法完成'),
      ),
    );
  },
);

test(
  'inherited defaults are detached and retain the original shop upgrade rules',
  /** 面板默认模板不可污染运行配置，定时来客与人口模式各自校验合法间隔。 */ () => {
    const level = createDefaultLevelDefinition();
    const defaults = buildBalanceDefaults(level);

    assert.deepEqual(
      defaults.player.capacity.levels.map(
        /** 核对原背包费用只从唯一规则来源派生。 */ (step) => step.cost,
      ),
      [15, 50, 250, 999],
    );

    assert.deepEqual(
      defaults.player.capacity.levels.map(/** 核对原版四级绝对容量。 */ (step) => step.value),
      [4, 5, 6, 7],
    );

    assert.equal(defaults.player.speed.enabled, false);
    assert.equal(defaults.simulation.customerInterval, undefined);
    assert.deepEqual(validateBalanceDefinition(defaults, level), []);
    defaults.player.capacity.levels[0].cost = 5000;
    assert.equal(buildBalanceDefaults(level).player.capacity.levels[0].cost, 15);

    assert.ok(
      validateBalanceDefinition(
        {
          customerArrival: {
            mode: 'timed',
            interval: 0,
            replacementDelay: 0,
            firstDelay: 0,
          },
        },
        level,
      ).length > 0,
    );
  },
);

test(
  'currency values must be whole numbers and unknown balance fields fail explicitly',
  /** 所有现金结算使用整数，未知字段必须在保存前报错而不是看似保存成功。 */ () => {
    const level = createDefaultLevelDefinition();

    const bad = {
      invalid: 1,
      startingMoney: 0.5,
      productPrices: { tomato: 1.5 },
      player: {
        typo: 3,
        capacity: {
          enabled: true,
          typo: 4,
          levels: [{ value: 4, cost: 2.5, requires: [], typo: 5 }],
        },
      },
    };

    const errors = validateBalanceDefinition(bad, level);

    assert.equal(
      errors.filter(/** 三类现金数据均禁止小数。 */ (error) => error.includes('安全整数')).length,
      3,
    );

    assert.equal(
      errors.filter(
        /** 根、玩家、轨道和步骤分别拒绝未知字段。 */ (error) => error.includes('不支持的字段'),
      ).length,
      4,
    );

    assert.throws(
      /** 运行入口同样拒绝非法价格。 */
      () =>
        new Game({ levelDefinition: { ...level, balance: { productPrices: { tomato: 0.25 } } } }),
      /商品售价必须为非负安全整数/,
    );
  },
);

test(
  'authored prices create the exact cash payout and starting money is granted only on reset',
  /** 新价格进入真实收银纸钞，本金独立记账且继续旧档不重复发放。 */ () => {
    const level = createDefaultLevelDefinition();

    level.initialCash = [];
    level.initialUnlockedStages = ['cashierA', 'tomatoShelf', 'tomato1'];

    level.balance = {
      startingMoney: 25,
      productPrices: { tomato: 4 },
      simulation: { maxCustomers: 0 },
    };

    const game = new Game({ levelDefinition: level });

    assert.equal(game.state.money, 25);
    assert.equal(game.state.stats.startingMoney, 25);
    assert.equal(game.state.earned, 0);
    assert.equal(game.product('tomato').price, 4);
    assert.equal(new Game().product('tomato').price, 1);
    const cashier = game.station('cashierA');
    const point = cashier.queueSlots[0];

    const customer = {
      id: 'balance-price-customer',
      x: point.x,
      z: point.z,
      basket: ['tomato'],
      phase: 'queue',
      path: [],
      yaw: 0,
    };

    game.state.customers.push(customer);
    cashier.queue.push(customer.id);
    assert.equal(game._pay(cashier), true);

    for (let frame = 0; frame < 100 && cashier.checkout; frame++) game.update(0.05);

    assert.equal(game.state.checkoutRevenue, 4);

    assert.equal(
      game.state.cashPickups.reduce(
        /** 实际纸钞金额必须等于商品售价，不因取整丢失作者数值。 */
        (sum, cash) => sum + cash.value,
        0,
      ),
      4,
    );

    game.state.money = 7;
    const restored = new Game({ levelDefinition: level });

    assert.equal(restored.load(game.serialize()), true);
    assert.equal(restored.state.money, 7);
    assert.equal(restored.state.stats.startingMoney, 25);
    assert.equal(restored.product('tomato').price, 4);
    restored.reset();
    assert.equal(restored.state.money, 25);
    assert.equal(restored.state.checkoutRevenue, 0);
    assert.equal(restored.state.earned, 0);
  },
);
