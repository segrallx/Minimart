import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 用原首店设施建立隔离的分区夹具，避免依赖正在编辑的文兄关费用和节点数量。 */
function definition(withOpening = true) {
  const level = createDefaultLevelDefinition();

  level.customerDemand = {
    mode: 'procedural',
    orders: [{ id: 'fallback', types: [1], required: [1] }],
    productTypes: { 1: 'tomato', 3: 'sauce' },
    ...(withOpening
      ? {
          openingOrders: Array.from(
            { length: 10 },
            /** 每位开局顾客独立保存两番茄订单，序号便于断言只消费一次。 */ (_, index) => ({
              id: `opening-${index}`,
              types: [1],
              required: [2],
            }),
          ),
        }
      : {}),
  };

  level.customerGroups = [
    { id: 'left', products: ['tomato'], cashierStationId: 'cashierA', requires: ['tomato1'] },
  ];

  level.customerActivationSlots = [
    { id: 'left1', stage: 'tomato1', customerGroupId: 'left', initialPosition: { x: -10, z: 10 } },
  ];

  return level;
}

/** 显式开放夹具所需的真实设施；订单仍经过运行中的顾客分配入口。 */
function gameFor(level = definition()) {
  const game = new Game({ levelDefinition: level });

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) game._openStage(id);

  return game;
}

/** 同时创建顾客以验证计数基于订单分配，而非后续成交数或人口补位次数。 */
function customer(game) {
  const slot = game.levelDefinition.customerActivationSlots[0];

  return game.customerAI.spawnCustomer(slot, true);
}

/** 用同一首树首架结构重现旧五元版和新十元版，隔离其他关卡的免费纸钞与作者改动。 */
function capitalDefinition(startingMoney, cost) {
  const level = definition(false);

  const cashier = level.stages.find(
    /** 保留同一设施身份作为零成本已建营业柜台。 */ (stage) => stage.id === 'cashierA',
  );

  const tree = level.stages.find(
    /** 找到首田以复现生产先于首架的开局。 */ (stage) => stage.id === 'tomato1',
  );

  const shelf = level.stages.find(
    /** 首货架完成后才具备收款闭环，迁移到此为止。 */ (stage) => stage.id === 'tomatoShelf',
  );

  cashier.cost = 0;
  tree.cost = shelf.cost = cost;
  tree.requires = ['cashierA'];
  shelf.requires = ['tomato1'];

  level.stages = [
    cashier,
    tree,
    shelf,
    ...level.stages.filter(
      /** 其余阶段保留原先身份和依赖，只把开局三项移动至开头。 */
      (stage) => !['cashierA', 'tomato1', 'tomatoShelf'].includes(stage.id),
    ),
  ];

  level.initialUnlockedStages = ['cashierA'];
  level.startingMoney = startingMoney;
  level.initialCash = [];

  return level;
}

test(
  'opening order prefix gives exactly ten simultaneous customers two tomatoes and keeps their cashier',
  /** 十位顾客尚未成交也必须消费完前缀，第十一位恢复正常随机订单。 */
  () => {
    const game = gameFor();

    game._random = /** 固定正常订单数量为一，清楚区分前缀与随机需求。 */ () => 0;

    for (let index = 0; index < 10; index++) {
      const shopper = customer(game);

      assert.deepEqual(shopper.demand, [{ product: 'tomato', quantity: 2 }]);
      assert.equal(shopper.authoredDemandId, `opening-${index}`);
      assert.equal(shopper.customerGroupId, 'left');
      assert.equal(shopper.cashierStationId, 'cashierA');
      assert.equal(shopper.desired, 2);
      assert.equal(shopper.proceduralDemandReleased, true);
      game._assignDemand(shopper);
      assert.equal(game.state.openingDemandIndex, index + 1);
    }

    assert.equal(game.state.served, 0);
    const next = customer(game);

    assert.deepEqual(next.demand, [{ product: 'tomato', quantity: 1 }]);
    assert.equal(next.authoredDemandId, null);
    assert.equal(game.state.openingDemandIndex, 10);
    assert.equal(game.state.proceduralDemandCounts, undefined);
  },
);

test(
  'opening order progress survives mid-prefix saves and resets only for a new run',
  /** 保存后只继续剩余三位，重开则重新消费开局十单，不依赖成交索引。 */
  () => {
    const game = gameFor();

    for (let index = 0; index < 7; index++) customer(game);

    const restored = gameFor();

    assert.equal(restored.load(game.serialize()), true);
    assert.equal(restored.state.openingDemandIndex, 7);

    for (let index = 7; index < 10; index++)
      assert.equal(customer(restored).authoredDemandId, `opening-${index}`);

    assert.equal(customer(restored).authoredDemandId, null);
    restored.reset();
    assert.equal(restored.state.openingDemandIndex, undefined);

    for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) restored._openStage(id);

    assert.equal(customer(restored).authoredDemandId, 'opening-0');
  },
);

test(
  'legacy saves infer consumed opening slots once without replaying early orders or changing money',
  /** 老档已成交及当前持单顾客共同推进前缀，二次读档沿用明确序号。 */
  () => {
    const oldGame = gameFor(definition(false));

    oldGame.state.served = 8;
    oldGame.state.currentDemandIndex = 8;
    customer(oldGame);
    customer(oldGame);
    const before = oldGame.state.money;
    const restored = gameFor();

    assert.equal(restored.load(oldGame.serialize()), true);
    assert.equal(restored.state.openingDemandIndex, 10);
    assert.equal(restored.state.money, before);
    assert.equal(customer(restored).authoredDemandId, null);
    const again = gameFor();

    assert.equal(again.load(restored.serialize()), true);
    assert.equal(again.state.openingDemandIndex, 10);
    assert.equal(again.state.money, before);
  },
);

test(
  'partially consumed legacy prefixes resume once and count previously departed customers',
  /** 已离场但未成交顾客仍消耗历史名额，显式序号落盘后不按在店人数重新累计。 */
  () => {
    const old = gameFor(definition(false));

    for (let index = 0; index < 6; index++) customer(old);

    old.state.customers = [];
    const restored = gameFor();

    assert.equal(restored.load(old.serialize()), true);
    assert.equal(restored.state.openingDemandIndex, 6);
    assert.equal(customer(restored).authoredDemandId, 'opening-6');
    const again = gameFor();

    assert.equal(again.load(restored.serialize()), true);
    assert.equal(again.state.openingDemandIndex, 7);
    assert.equal(customer(again).authoredDemandId, 'opening-7');
  },
);

test(
  'without opening orders grouped and original demand behavior has no opening counter',
  /** 未配置新字段的分区和普通首店继续原有算法，不改变既有订单序列。 */
  () => {
    const grouped = gameFor(definition(false));

    grouped._random = /** 固定分区随机，验证默认仍是一番茄。 */ () => 0;
    assert.deepEqual(customer(grouped).demand, [{ product: 'tomato', quantity: 1 }]);
    assert.equal(grouped.state.openingDemandIndex, undefined);
    const classic = new Game();
    const shopper = classic._spawnCustomer();

    assert.equal(shopper.authoredDemandIndex, 0);
    assert.deepEqual(shopper.demand, [{ product: 'tomato', quantity: 1 }]);
    assert.equal(classic.state.openingDemandIndex, undefined);
  },
);

test(
  'retired jobs migrate hired workers and payments idempotently while preserving goods and other jobs',
  /** 退休岗位不使整档作废；只清理指定引用，携货交回玩家且不退款或重发本金。 */
  () => {
    const old = gameFor(definition(false));

    assert.equal(old._applyHire('shelfA'), true);
    assert.equal(old._applyHire('farmerA'), true);

    old.state.workers.find(
      /** 选取即将退役的补货员以准备真实已携带商品。 */ (worker) => worker.jobId === 'shelfA',
    ).inventory = ['tomato', 'tomato'];

    old.state.player.inventory = ['tomato', 'tomato', 'tomato'];
    old.state.jobPaid = { shelfA: 17, farmerA: 9 };

    old.state.padCashInFlight = [
      { id: 'shelfA', isJob: true, amount: 1, arrivesAt: 100 },
      { id: 'farmerA', isJob: true, amount: 2, arrivesAt: 100 },
    ];

    const level = definition(false);

    level.jobs = level.jobs.filter(
      /** 当前定义仅移除指定岗位，其他旧岗位继续有效。 */ (job) => job.id !== 'shelfA',
    );

    for (const pad of [...level.stages, ...level.jobs])
      pad.requires = pad.requires.filter(
        /** 当前设计同步移除退休岗位前置，避免制造无法完成的建设依赖。 */
        (required) => required !== 'job:shelfA',
      );

    level.retiredJobIds = ['shelfA'];
    const restored = gameFor(level);
    const money = old.state.money;
    const spent = old.state.stats.upgradeSpent;

    assert.equal(restored.load(old.serialize()), true);
    assert.deepEqual(restored.state.hired, ['farmerA']);

    assert.deepEqual(
      restored.state.workers.map(/** 检查AI和渲染使用的员工集合。 */ (worker) => worker.jobId),
      ['farmerA'],
    );

    assert.equal(restored.state.player.inventory.length, 5);
    assert.deepEqual(restored.state.jobPaid, { farmerA: 9 });
    assert.equal(restored.state.progressionCompletedAt['job:shelfA'], undefined);
    assert.equal(restored.state.progressionCompletedAt['job:farmerA'], 0);
    assert.deepEqual(restored.state.padCashInFlight, [old.state.padCashInFlight[1]]);
    assert.equal(restored.state.money, money);
    assert.equal(restored.state.stats.upgradeSpent, spent);
    const again = gameFor(level);

    assert.equal(again.load(restored.serialize()), true);
    assert.equal(again.state.player.inventory.length, 5);
    assert.equal(again.state.money, money);
    assert.deepEqual(again.state.hired, ['farmerA']);
  },
);

test(
  'invalid opening counters and undeclared removed jobs still reject malformed saves',
  /** 新兼容机制不能放宽未知岗位或非法序号校验，作者订单数量仍须有效。 */
  () => {
    const game = gameFor();
    const invalid = JSON.parse(game.serialize());

    invalid.state.openingDemandIndex = -1;
    assert.equal(game.load(invalid), false);
    delete invalid.state.openingDemandIndex;
    invalid.state.hired.push('unknown');
    assert.equal(game.load(invalid), false);
    const badOrder = definition();

    badOrder.customerDemand.openingOrders[0].required = [0];

    assert.throws(
      /** 从统一解析入口拒绝无法完成的零数量开局订单。 */ () =>
        new Game({ levelDefinition: badOrder }),
      /Invalid customer demand product/,
    );
  },
);

test(
  'higher opening costs top up only the actual pre-opening legacy shortfall once',
  /** 十元旧本金升到二十元时只救首架前的缺口，已营业、新档和重复加载均不多赠款。 */
  () => {
    for (const builtTree of [false, true]) {
      const old = new Game({ levelDefinition: capitalDefinition(10, 5) });

      if (builtTree) assert.equal(old.unlock('tomato1'), true);

      const oldMoney = old.state.money;
      const restored = new Game({ levelDefinition: capitalDefinition(20, 10) });

      assert.equal(restored.load(old.serialize()), true);
      assert.equal(restored.state.money, builtTree ? 10 : 20);
      assert.equal(restored.state.stats.startingMoney, builtTree ? 15 : 20);
      assert.equal(restored.state.money - oldMoney, builtTree ? 5 : 10);
      const again = new Game({ levelDefinition: capitalDefinition(20, 10) });

      assert.equal(again.load(restored.serialize()), true);
      assert.equal(again.state.money, restored.state.money);
      assert.equal(again.state.stats.startingMoney, restored.state.stats.startingMoney);
    }

    const operating = new Game({ levelDefinition: capitalDefinition(10, 5) });

    assert.equal(operating.unlock('tomato1'), true);
    assert.equal(operating.unlock('tomatoShelf'), true);
    const restored = new Game({ levelDefinition: capitalDefinition(20, 10) });

    assert.equal(restored.load(operating.serialize()), true);
    assert.equal(restored.state.money, 0);
    assert.equal(restored.state.stats.startingMoney, 10);
    const fresh = new Game({ levelDefinition: capitalDefinition(20, 10) });

    assert.equal(restored.load(fresh.serialize()), true);
    assert.equal(restored.state.money, 20);
    assert.equal(restored.state.stats.startingMoney, 20);
  },
);

test(
  'legacy capital top-up subtracts paid, in-flight and collectible cash without changing expenditure',
  /** 已付三元和在途一元先扣除，再用钱包与可拾纸钞抵剩余缺口；资金守恒且二次读档幂等。 */
  () => {
    for (const collectible of [0, 2]) {
      const old = new Game({ levelDefinition: capitalDefinition(10, 5) });

      assert.equal(old.unlock('tomato1'), true);
      old.state.money = 1;
      old.state.expansionPaid = { tomatoShelf: 3 };

      old.state.padCashInFlight = [{ id: 'tomatoShelf', isJob: false, amount: 1, arrivesAt: 100 }];

      if (collectible)
        old.state.cashPickups.push({ id: 'existing-cash', x: 0, z: 0, value: collectible });

      const spent = old.state.stats.upgradeSpent;
      const restored = new Game({ levelDefinition: capitalDefinition(20, 10) });

      assert.equal(restored.load(old.serialize()), true);
      assert.equal(restored.state.money, 6 - collectible);
      assert.equal(restored.state.stats.startingMoney, 15 - collectible);
      assert.equal(restored.state.stats.upgradeSpent, spent);
      assert.deepEqual(restored.state.expansionPaid, old.state.expansionPaid);
      assert.deepEqual(restored.state.padCashInFlight, old.state.padCashInFlight);
      const again = new Game({ levelDefinition: capitalDefinition(20, 10) });

      assert.equal(again.load(restored.serialize()), true);
      assert.equal(again.state.money, restored.state.money);
      assert.equal(again.state.stats.startingMoney, restored.state.stats.startingMoney);
    }
  },
);
