import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Game } from '../gameplay/Game.ts';
import { EgyptRestaurantFlowDriver } from '../gameplay/egypt-restaurant-flow-driver.ts';

const output = new URL('../temp/egypt-restaurant/', import.meta.url);

const definition = JSON.parse(
  await fs.readFile(
    process.argv[2] ||
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    'utf8',
  ),
);

const game = new Game({ levelDefinition: definition });
const driver = new EgyptRestaurantFlowDriver();
const report = { passed: false, failure: null, naturalCommandsOnly: true };

/** 提取真实库存、桌状态和落地钱款，保存恢复不得吞料、复制收益或抹掉垃圾。 */
function snapshot(current) {
  const state = current.state;

  return {
    money: state.money,
    earned: state.earned,
    checkoutRevenue: state.checkoutRevenue,
    restaurant: structuredClone(state.restaurant),
    ritual: structuredClone(state.ritual),
    restaurantCustomers: state.customers
      .filter(
        /** 待支付、已支付和逃单中的角色保留自己的状态，读档不得凭空补单。 */
        (customer) => customer.restaurant,
      )
      .map(
        /** 路径可重规划，支付幂等标记与真实外带餐盘不可丢失。 */
        (customer) => ({
          id: customer.id,
          phase: customer.phase,
          basket: [...customer.basket],
          takeaway: customer.restaurantTakeaway,
          escaped: customer.restaurantEscaped,
          pending: customer.pendingRestaurantPayment,
          paid: customer.restaurantPaymentCreated,
          decided: customer.restaurantEscapeDecided,
        }),
      ),
    playerInventory: [...state.player.inventory],
    carryDecay: structuredClone(state.carryDecay),
    thief: structuredClone(state.thief),
    workers: state.workers.map(
      /** 员工实际背负内容必须原样恢复，任务路径允许按作者布局重新规划。 */
      (worker) => ({
        id: worker.id,
        inventory: [...worker.inventory],
        fatigue: structuredClone(worker.fatigue),
      }),
    ),
    stations: state.stations.map(
      /** 双输入和已扣料加工中的进度分别保存，不能读档后免费再做一份。 */
      (station) => ({
        id: station.id,
        active: station.active,
        stock: station.stock,
        inputs: station.inputs && structuredClone(station.inputs),
        processing: station.processing,
        processingProgress: station.processingProgress,
      }),
    ),
    cash: state.cashPickups.map(
      /** 不只核对钱包，未领取的各桌金币也属于收益守恒。 */
      (coin) => ({ id: coin.id, cashierId: coin.cashierId, value: coin.value }),
    ),
    unlockedStages: [...state.unlockedStages],
    hired: [...state.hired],
  };
}

try {
  for (let frame = 0; frame < 24000 && !driver.done; frame++) {
    driver.update(game, 0.05);
    game.update(0.05);
  }

  assert(driver.done, '从原开局到餐馆全建设招聘应在1200模拟秒内完成');
  assert(driver.firstManualCycle, '必须手动完成真实做饭、送餐、脏桌和清理');
  assert(driver.observedAngry, '脏桌未清必须导致无座顾客等位超时愤怒离开');
  assert(driver.milestones.manualTomato !== undefined, '必须真实挥割并背起番茄');
  assert(driver.milestones.manualEgg !== undefined, '必须真实领取鸡窝自然产出的蛋');
  assert(driver.takeawayPaid, '必须真实交出外带大餐并在入口收到6金币');
  assert(game.state.restaurant.escapedCount >= 1, '真实默认随机必须观察到堂食逃单');
  assert(game.state.restaurant.unpaidLedger.length >= 1, '逃单必须保留未付账目');
  assert(driver.discarded >= 3 && driver.discardHarvested, '必须新割至少3番茄并真实逐件丢弃');

  assert.equal(
    driver.discardAfter.money - driver.discardBefore.money,
    driver.discardAfter.earned -
      driver.discardBefore.earned -
      (driver.discardAfter.wages - driver.discardBefore.wages) -
      (driver.discardAfter.lostMoney - driver.discardBefore.lostMoney),
    '扣除同期拾币、真实工资和背负损失后，丢弃不得改变玩家钱包',
  );

  assert.equal(
    driver.discardBefore.inventory.length - driver.discardAfter.inventory.length,
    driver.discarded +
      Object.values(driver.discardAfter.lostProducts).reduce(
        /** 老物品可能同期掉落消失，必须另外计损失而非算垃圾桶扣包。 */
        (sum, amount) => sum + amount,
        0,
      ) -
      Object.values(driver.discardBefore.lostProducts).reduce(
        /** 只扣本次丢弃窗口内新发生的损失，保留此前老包掉落历史。 */
        (sum, amount) => sum + amount,
        0,
      ),
    '垃圾桶实际扣包件数必须与逐件丢弃事件守恒',
  );

  assert(driver.discardPauseDone, '必须离开输入区并验证不再继续丢弃');
  assert.deepEqual(driver.discardPauseAfter.inventory, driver.discardPauseBefore.inventory);

  assert.equal(
    driver.discardAfter.cash - driver.discardBefore.cash,
    driver.discardAfter.revenue -
      driver.discardBefore.revenue -
      (driver.discardAfter.earned - driver.discardBefore.earned) -
      (driver.discardAfter.stolen - driver.discardBefore.stolen) +
      (driver.discardAfter.dropped - driver.discardBefore.dropped),
    '扣除同期真实经营收入和拾款后，垃圾桶不得改变现金池',
  );

  const cashStation = game.station(definition.restaurant.cashStationId);
  const paymentPoint = cashStation.customerSlots[0] || cashStation.usePoint;

  const payments = driver.events.filter(
    /** 只统计顾客真正交币的完成事件，离桌事件不算提前收入。 */
    (event) => event.type === 'restaurant-finished',
  );

  for (const payment of payments)
    assert(
      Math.hypot(payment.position.x - paymentPoint.x, payment.position.z - paymentPoint.z) <= 0.4,
      '餐费必须由顾客真实走到入口再支付',
    );

  report.takeaway = payments.find(
    /** 外带的6币订单必须有真实外带标记，不把堂食降价当外带。 */
    (payment) => payment.customer?.takeaway && payment.amount === 6,
  );

  assert(report.takeaway && report.takeaway.customer.basket.includes('meal'));
  assert(!report.takeaway.customer.escaped && report.takeaway.customer.paid);

  const escapedIds = new Set(
    game.state.restaurant.unpaidLedger.map(
      /** 每笔未付账目对应唯一真实逃单顾客，不能在离场后补为已付订单。 */
      (entry) => entry.customerId,
    ),
  );

  assert(
    !payments.some(
      /** 默认随机逃单者必须没有任何收入完成事件。 */
      (payment) => escapedIds.has(payment.customerId),
    ),
    '逃单顾客不得产生已付收入',
  );

  report.discard = {
    before: driver.discardBefore,
    after: driver.discardAfter,
    count: driver.discarded,
    pauseBefore: driver.discardPauseBefore,
    pauseAfter: driver.discardPauseAfter,
  };

  report.naturalCompletedAt = game.state.time;

  const beforeReload = snapshot(game);
  const restored = new Game({ levelDefinition: definition });

  assert(restored.load(JSON.parse(game.serialize())), '当前独立存档必须成功加载');
  const afterReload = snapshot(restored);

  assert.deepEqual(afterReload, beforeReload, '读档必须保留库存、脏桌、背包和未领取金币');
  report.persistence = { before: beforeReload, after: afterReload };

  const before = {
    served: game.state.restaurant.served,
    produced: game.state.stats.produced,
    checkoutRevenue: game.state.checkoutRevenue,
    cash: game.state.cashPickups.reduce(
      /** 员工继续服务产生的钱先留在对应餐桌，不预记玩家钱包。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
  };

  const idleEventStart = driver.events.length;

  game.cancelMove();

  for (let frame = 0; frame < 2400; frame++) game.update(0.05);

  const resting = game.state.workers
    .filter(
      /** 零输入观察必须实际看到餐厅员工疲劳，不能继续声称无限自治。 */
      (worker) => worker.id.startsWith('worker-restaurant-') && worker.fatigue?.resting,
    )
    .map(
      /** 只记录循环、欠薪和位置；在途工资与完整疲劳账本由存档检查覆盖。 */
      (worker) => ({ id: worker.id, cycles: worker.fatigue.cycles, paid: worker.fatigue.paid }),
    );

  assert(resting.length > 0, '停止操作120秒后至少一个餐馆员工必须按五循环罢工');

  assert(
    resting.every(
      /** 工资配置必须保持真实5循环与20币，不为QA降低门槛。 */
      (worker) =>
        worker.cycles === 5 &&
        game.state.workers.find(
          /** 用岗位唯一标识核对配置，避免把其它章节工资混入。 */
          (entry) => entry.id === worker.id,
        ).fatigue.wage === 20,
    ),
  );

  const restCycles = resting.map(
    /** 再观察五秒以确认已经罢工的员工不继续累计工作。 */
    (worker) => ({
      id: worker.id,
      cycles: game.state.workers.find(
        /** 读取原对象真实累计循环，不根据事件数量推测。 */
        (entry) => entry.id === worker.id,
      ).fatigue.totalCycles,
    }),
  );

  for (let frame = 0; frame < 100; frame++) game.update(0.05);

  for (const worker of restCycles)
    assert.equal(
      game.state.workers.find(
        /** 不发移动命令时，已罢工员工应停在原循环总数。 */
        (entry) => entry.id === worker.id,
      ).fatigue.totalCycles,
      worker.cycles,
    );

  const idleEvents = driver.events.slice(idleEventStart);
  const maintainedBefore = game.state.restaurant.served;
  const eventStart = driver.events.length;
  const historyStart = driver.history.length;

  driver.mission = null;

  for (let frame = 0; frame < 9600; frame++) {
    driver.maintain(game, 0.05);
    game.update(0.05);
  }

  const events = driver.events.slice(eventStart);

  const after = {
    served: game.state.restaurant.served,
    produced: game.state.stats.produced,
    checkoutRevenue: game.state.checkoutRevenue,
    cash: game.state.cashPickups.reduce(
      /** 累计本轮真实落地现金，包含仍在经营的第一章。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
  };

  report.continuation = {
    seconds: 480,
    before,
    after,
    servedBefore: maintainedBefore,
    servedAfter: after.served,
    zeroInput: { seconds: 125, playerCommands: 0, resting, events: idleEvents },
    playerCommands: driver.history.length - historyStart,
    events,
  };

  assert(after.served >= maintainedBefore + 3, '玩家真实走近付薪后餐馆三岗应恢复至少三单');

  assert(
    events.some(
      /** 发薪与恢复必须来自正式事件，不能只看继续出餐的结果。 */
      (event) => event.type === 'worker-wage-payment',
    ) &&
      events.some(
        /** 实际收齐20枚金币后员工应解除疲劳。 */
        (event) => event.type === 'worker-fatigue-resumed',
      ),
    '续验必须真实付薪并恢复工作',
  );

  assert(
    events.some(
      /** 必须观察真实大餐完成，不能把已有成品被送完误作持续生产。 */
      (event) => event.type === 'produced' && event.product === definition.restaurant.product,
    ),
    '厨师必须持续制作大餐',
  );

  for (const product of ['tomato', 'egg'])
    assert(
      events.some(
        /** 两种原料都须由本岗真实送入，不能只证明其中一种已经到货。 */
        (event) =>
          event.type === 'input' &&
          event.from === 'worker-restaurant-porter' &&
          event.product === product,
      ),
      '原料搬运员必须持续送达厨房：' + product,
    );

  assert(
    events.some(
      /** 实际厨师应在工作位开单，玩家停手不能仍由玩家远程触发。 */
      (event) =>
        event.type === 'restaurant-cook-start' && event.operatorId === 'worker-restaurant-chef',
    ),
    '厨师必须实际在厨房工作位开单',
  );

  assert(
    events.some(
      /** 服务员既要把真实餐盘送达，也要释放吃完后的脏桌。 */
      (event) => event.type === 'restaurant-served' && event.from === 'worker-restaurant-waiter',
    ) &&
      events.some(
        /** 独立清理事件确认没有依靠玩家站桌边或自动消失的垃圾完成周转。 */
        (event) =>
          event.type === 'restaurant-cleaned' && event.operatorId === 'worker-restaurant-waiter',
      ),
    '服务员必须持续送餐并清理餐桌',
  );

  const tables = definition.restaurant.tables;

  for (const table of tables) {
    assert(game.station(table.stationId).active, '四桌必须逐个真实开放');

    assert(
      game.findPath(definition.restaurant.spawnPoint, table.seatPoint).length > 0,
      '西侧门洞到每桌应有连续路径：' + table.id,
    );

    assert(
      game.findPath(table.seatPoint, definition.restaurant.exitPoint).length > 0,
      '每桌到同一西侧门楼离场侧应有连续路径：' + table.id,
    );
  }

  report.entrance = {
    spawnPoint: definition.restaurant.spawnPoint,
    exitPoint: definition.restaurant.exitPoint,
    waitingPoints: definition.restaurant.waitingPoints,
    checkedTablePaths: tables.length,
  };

  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;
}

report.milestones = driver.milestones;
report.firstChapter = driver.firstChapter.milestones;
report.firstChapterEvents = driver.firstChapter.events;
report.events = driver.events;
report.history = driver.history;
report.mission = driver.mission;
report.state = game.state;
await fs.mkdir(output, { recursive: true });
await fs.writeFile(new URL('natural-flow.json', output), JSON.stringify(report, null, 2));

if (report.passed) await fs.writeFile(new URL('natural-save.json', output), game.serialize());

console.log(
  JSON.stringify({
    passed: report.passed,
    failure: report.failure,
    naturalCompletedAt: report.naturalCompletedAt,
    milestones: report.milestones,
    mission: report.mission,
    continuation: report.continuation && {
      seconds: report.continuation.seconds,
      before: report.continuation.before,
      after: report.continuation.after,
    },
  }),
);
