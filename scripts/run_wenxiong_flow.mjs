import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../gameplay/Game.ts';
import { WenxiongFlowDriver } from '../gameplay/wenxiong-flow-driver.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'temp/wenxiong-plan');

const definition = JSON.parse(
  await fs.readFile(
    path.join(root, 'cocos-first/assets/resources/mm/wenxiong1/level-definition.json'),
    'utf8',
  ),
);

const events = [];
const stageSnapshots = [];
const observedStages = new Set();

/** 保留实际收银结果的稳定快照，不让后续顾客状态修改覆盖验收证据。 */
function observe(event) {
  if (event.type === 'sale') {
    events.push({
      type: event.type,
      time: event.time,
      amount: event.amount,
      customerId: event.from.id,
      group: event.from.customerGroupId,
      mixed: !!event.from.mixedShopping,
      cashier: event.to.id,
      demand: JSON.parse(JSON.stringify(event.from.demand)),
    });
  } else if (['unlock', 'hire', 'delivery-task-complete', 'complete'].includes(event.type)) {
    events.push(event);
  }
}

let game = new Game({ levelDefinition: definition, onEvent: observe });

const driver = new WenxiongFlowDriver();

const startsWithHarvestPad = definition.stages.some(
  /** 新版首采集点需玩家驻留免费地贴后才启用。 */ (stage) => stage.id === 'firstHarvest',
);

if (startsWithHarvestPad) {
  assert.deepEqual(
    game.state.stations
      .filter(
        /** 新档只能使用番茄架与左收银台，生产必须经过实际建设地贴。 */ (station) => station.active,
      )
      .map(/** 只检查设施身份，不依赖静态数组序列。 */ (station) => station.id)
      .sort(),
    definition.stages.some(
      /** 新版首架独立建设，初始只保留玩家明确要求的左收银台。 */ (stage) =>
        stage.id === 'tomatoShelf',
    )
      ? ['CashierDesk2']
      : ['CashierDesk2', 'Shelf02_Tomato'],
  );
}

let restored = false;
let failure = null;

try {
  for (let frame = 0; frame < 300000 && !driver.done; frame++) {
    driver.update(game, 0.05);
    game.update(0.05);

    for (const stage of game.state.unlockedStages) {
      if (observedStages.has(stage)) continue;

      observedStages.add(stage);

      const active = game.state.stations
        .filter(
          /** 记录每个实际建设完成时刻的设施状态，检查大区解锁没有顺带开设备。 */
          (station) => station.active,
        )
        .map(
          /** 保存稳定设施身份，随后继续生产不改变阶段快照。 */
          (station) => station.id,
        );

      stageSnapshots.push({ stage, time: game.state.time, active });

      if (
        definition.stages.some(
          /** 新版右区大解锁直接带右收银台，其余设备逐项建造。 */ (entry) =>
            entry.id === 'milkSource',
        )
      ) {
        const right = active.filter(
          /** 右区生产、销售和收银均以明确定义设施身份核对。 */
          (id) =>
            [
              'CashierDesk',
              'Animal_Cow',
              'Shelf05_Fridge',
              'Machine_ButterChurner',
              'Fridge02_Butter',
              'Machine_Mozzarella',
              'Shelf03_Mozzarella',
            ].includes(id),
        );

        if (stage === 'area2')
          assert.deepEqual(right, ['CashierDesk'], '区域2解锁直接启用右收银台，不顺带开生产设备');

        if (stage === 'milkSource')
          assert.equal(
            game.state.customers.some(
              /** 没有奶架时右区不可产生无法购买的顾客。 */ (customer) =>
                customer.customerGroupId === 'right',
            ),
            false,
          );
      }
    }

    if (!restored && game.state.unlockedStages.includes('milk') && !game.state.player.moving) {
      const before = game.serialize();
      const saved = JSON.parse(before);
      const resumed = new Game({ levelDefinition: definition, onEvent: observe });

      assert.equal(resumed.load(saved), true);
      assert.equal(resumed.state.money, game.state.money);
      assert.deepEqual(resumed.state.unlockedStages, game.state.unlockedStages);
      assert.deepEqual(resumed.state.player.inventory, game.state.player.inventory);

      for (const task of definition.deliveryTasks) {
        assert.equal(
          resumed.state.deliveryTaskProgress[task.id] || 0,
          game.state.deliveryTaskProgress[task.id] || 0,
        );
      }

      game = resumed;
      driver.mission = null;
      restored = true;
      driver.log(game, 'restore-verified');
    }
  }

  assert.equal(driver.done, true, '应通过自然经营和三类实物提交完成本关');
  assert.deepEqual(game.state.hired, [], '自然经营路线不应误踩招聘地贴');
  assert.equal(game.state.stats.upgradeSpent, 250, '拆开建设后仍只支付批准的主线总额');

  assert.deepEqual(
    game.state.unlockedStages,
    ['base', ...driver.priority],
    '建设必须按唯一主线逐步开放',
  );

  assert.equal(restored, true, '应在右区经营阶段验证读档后续玩');

  if (
    definition.stages.some(
      /** 新版逐台建设需要验证三个销售点开放前的真实产出。 */ (stage) => stage.id === 'milkSource',
    )
  ) {
    assert.deepEqual(
      [...driver.probedWithoutShelf].sort(),
      definition.stages.some(
        /** 左区同样拆分生产与货架时，一并检查首采集及酱机的真实取货。 */ (stage) =>
          stage.id === 'sauceMachine',
      )
        ? ['butter', 'milk', 'mozzarella', 'sauce', 'tomato']
        : ['butter', 'milk', 'mozzarella'],
    );
  }

  const sales = events.filter(
    /** 仅使用真实收银事件检查两区客流结果。 */ (event) => event.type === 'sale',
  );

  for (const group of definition.customerGroups) {
    const ownSales = sales.filter(
      /** 各组必须至少有一名实际付款顾客。 */ (sale) => sale.group === group.id,
    );

    assert.ok(ownSales.length > 0, `客群 ${group.id} 应完成真实收银`);

    assert.ok(
      ownSales.every(
        /** 顾客无论跨区购物与否，都应去出生组绑定柜台。 */ (sale) =>
          sale.cashier === group.cashierStationId,
      ),
    );
  }

  assert.ok(
    sales.some(
      /** 至少一位跨区顾客两类实际购物数量均大于零。 */ (sale) =>
        sale.mixed &&
        sale.demand.length > 1 &&
        sale.demand.every(
          /** 缺货放弃的零数量订单不能冒充买到两侧商品。 */ (line) => line.quantity > 0,
        ),
    ),
  );

  assert.deepEqual(
    game.deliveryTasks.map(/** 终点全部真实交满五件对应商品。 */ (task) => task.delivered),
    [5, 5, 5],
  );

  assert.equal(
    game.state.money + game.state.stats.upgradeSpent,
    (game.state.stats.startingMoney || 0) +
      game.state.stats.coinCollected +
      (game.state.stats.deliveryReward || 0),
  );

  assert.equal(
    game.state.checkoutRevenue,
    game.state.stats.coinCollected +
      game.state.cashPickups.reduce(
        /** 柜台未领取纸钞仍计入已结算收入。 */ (sum, cash) => sum + cash.value,
        0,
      ),
  );
} catch (error) {
  failure = String(error);
}

const report = {
  capturedAt: new Date().toISOString(),
  scope: 'local-only',
  deployment: '未发布DP5；本次仅验证本机Creator对应的关卡数据与真实经营流程',
  completed: driver.done,
  failure,
  restored,
  simulationSeconds: game.state.time,
  served: game.state.served,
  money: game.state.money,
  checkoutRevenue: game.state.checkoutRevenue,
  stats: game.state.stats,
  stages: game.state.unlockedStages,
  hired: game.state.hired,
  tasks: game.deliveryTasks,
  lastMission: driver.mission,
  stageSnapshots,
  preShelfProduction: [...driver.probedWithoutShelf],
  history: driver.history,
  events,
};

await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, 'natural-flow.json'), JSON.stringify(report, null, 2));

console.log(
  JSON.stringify(
    { ...report, history: report.history.length, events: report.events.length },
    null,
    2,
  ),
);

if (failure) process.exitCode = 1;
