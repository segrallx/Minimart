import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../gameplay/Game.ts';
import { YiquanFlowDriver } from '../gameplay/yiquan-flow-driver.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'temp/yiquan-plan');

const definitionPath =
  process.env.MINIMART_YIQUAN_DEFINITION ||
  path.join(root, 'cocos-first/assets/resources/mm/yiquan1/level-definition.json');

const definition = JSON.parse(await fs.readFile(definitionPath, 'utf8'));

const includeJobs = process.argv.includes('--jobs');
const driver = new YiquanFlowDriver({ includeJobs });
const snapshots = [];
let game = new Game({ levelDefinition: definition });
let restored = false;
let failure = null;
let lastStageCount = game.state.unlockedStages.length;

try {
  assert.equal(definition.datasetRoot, 'mm/yiquan1');
  assert.equal(game.state.money, definition.startingMoney);
  assert.deepEqual(game.state.unlockedStages, ['base']);

  for (let frame = 0; frame < 200000 && !driver.done; frame++) {
    driver.update(game, 0.05);
    game.update(0.05);

    if (lastStageCount !== game.state.unlockedStages.length) {
      lastStageCount = game.state.unlockedStages.length;

      assert.equal(
        game.isWalkable(game.state.player.x, game.state.player.z),
        true,
        `建设 ${game.state.unlockedStages.at(-1)} 后玩家不能位于新设施碰撞内`,
      );

      const snapshot = {
        time: game.state.time,
        stages: [...game.state.unlockedStages],
        money: game.state.money,
        served: game.state.served,
        player: { x: game.state.player.x, z: game.state.player.z },
        playerWalkable: true,
      };

      snapshots.push(snapshot);
      console.log(JSON.stringify(snapshot));
    }

    if (
      !restored &&
      game.state.unlockedStages.includes('resinShelf') &&
      !game.state.player.moving
    ) {
      const before = JSON.parse(game.serialize());
      const resumed = new Game({ levelDefinition: definition });

      assert.equal(resumed.load(before), true);
      assert.equal(resumed.state.money, game.state.money);
      assert.deepEqual(resumed.state.unlockedStages, game.state.unlockedStages);
      assert.deepEqual(resumed.state.player.inventory, game.state.player.inventory);
      game = resumed;
      driver.mission = null;
      restored = true;
      driver.log(game, 'restore-verified');
    }
  }

  assert.equal(driver.done, true, '一权关应通过真实采集、加工、补货、收银和建设完成');
  assert.equal(restored, true, '上区经营阶段应验证读档后继续运行');

  assert.deepEqual([...driver.soldProducts].sort(), [
    'butter',
    'flour',
    'milk',
    'mozzarella',
    'sauce',
  ]);

  assert.deepEqual(
    [...game.state.hired].sort(),
    includeJobs
      ? definition.jobs.map(/** 显式招聘验收应真正支付每个独立岗位。 */ (job) => job.id).sort()
      : [],
    '普通运输和收银路线不得误踩招聘点',
  );

  const expectedCost =
    definition.stages.reduce(
      /** 本关全部付费建设与扩产按实际正式价格累计。 */ (sum, stage) => sum + stage.cost,
      0,
    ) +
    (includeJobs
      ? definition.jobs.reduce(
          /** 只有显式选择招聘时才把招聘支出加入验收预算。 */ (sum, job) => sum + job.cost,
          0,
        )
      : 0);

  assert.equal(game.state.stats.upgradeSpent, expectedCost, '不能在途经可选地贴时零碎扣款');

  for (const group of definition.customerGroups) {
    const sales = driver.sales.filter(
      /** 每个客群都必须真正完成本区结算。 */ (sale) => sale.group === group.id,
    );

    assert.ok(sales.length > 0, `客群 ${group.id} 应有实际收银记录`);

    assert.ok(
      sales.every(
        /** 购物路线变化不能把整单结算导向另一台。 */ (sale) =>
          sale.cashier === group.cashierStationId,
      ),
    );
  }

  assert.equal(
    game.state.money + game.state.stats.upgradeSpent,
    game.state.stats.startingMoney +
      game.state.stats.coinCollected +
      (game.state.stats.initialCashCollected || 0) +
      (game.state.stats.deliveryReward || 0),
    '钱包与真实经营收入、建设支出必须守恒',
  );
} catch (error) {
  failure = String(error);
}

const report = {
  capturedAt: new Date().toISOString(),
  scope: '自然经营纯模拟；实际浏览器与Creator作者结果由各自验收补充',
  definitionSource: path.relative(root, definitionPath),
  completed: driver.done,
  failure,
  restored,
  simulationSeconds: game.state.time,
  served: game.state.served,
  money: game.state.money,
  stages: game.state.unlockedStages,
  hired: game.state.hired,
  jobPayments: game.state.jobPaid,
  stats: game.state.stats,
  stockedProducts: [...driver.stockedProducts],
  soldProducts: [...driver.soldProducts],
  sales: driver.sales,
  lastMission: driver.mission,
  snapshots,
  history: driver.history,
};

await fs.mkdir(output, { recursive: true });

await fs.writeFile(
  path.join(output, includeJobs ? 'natural-flow-jobs.json' : 'natural-flow.json'),
  JSON.stringify(report, null, 2),
);

console.log(
  JSON.stringify(
    { ...report, sales: report.sales.length, history: report.history.length },
    null,
    2,
  ),
);

if (failure) process.exitCode = 1;
