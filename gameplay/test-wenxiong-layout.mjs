import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';

/** 读取实际作者基础定义，让回归约束覆盖发布关卡而非自造镜像数据。 */
function definition() {
  return JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/wenxiong1/level-definition.json',
        import.meta.url,
      ),
    ),
  );
}

test(
  'Wenxiong keeps only the immediate main predecessor and three small operating branches',
  /** 原始首店式主线只保存必要直接前置，招聘与提交任务在对应经营阶段少量并行。 */
  () => {
    const level = definition();

    const main = [
      'base',
      'firstHarvest',
      'tomatoShelf',
      'secondHarvest',
      'sauceMachine',
      'sauce',
      'area2',
      'milkSource',
      'milk',
      'butterMachine',
      'butter',
      'mozzarellaMachine',
      'mozzarella',
    ];

    assert.deepEqual(
      level.stages.map(
        /** 主线身份和先后顺序必须与已确认的建设链一致。 */
        (stage) => stage.id,
      ),
      main,
    );

    for (const [index, stage] of level.stages.entries())
      assert.deepEqual(
        stage.requires,
        index ? [main[index - 1]] : [],
        `${stage.id} 只依赖直接上一项，不累计所有历史节点`,
      );

    assert.deepEqual(
      level.jobs.map(
        /** 可选招聘只从对应营业里程碑分出，不互锁或额外等待任务。 */
        (job) => [job.id, job.requires],
      ),
      [
        ['cashier', ['sauce']],
        ['cashierRight', ['milk']],
        ['shelver', ['butter']],
      ],
    );

    assert.deepEqual(
      level.deliveryTasks.map(
        /** 三个提交目标各跟随本商品货架，不构造额外主线门槛。 */
        (task) => [task.id, task.requires],
      ),
      [
        ['milkOffering', ['milk']],
        ['butterOffering', ['butter']],
        ['mozzarellaOffering', ['mozzarella']],
      ],
    );
  },
);

test(
  'Wenxiong reveals main construction pads one by one and opens zone hiring during operation',
  /** 主线每次只显露下一块付费建设地贴，左右区招聘在对应区域营业后独立开放。 */
  () => {
    const game = new Game({ levelDefinition: definition() });

    assert.deepEqual(game.state.unlockedStages, ['base']);
    assert.equal(game.state.money, 10);

    const main = game.levelDefinition.stages.filter(
      /** 初始台属于已保存开局，其余十二项必须逐个付费建成。 */
      (stage) => !game.state.unlockedStages.includes(stage.id),
    );

    assert.equal(main.length, 12);

    const jobMilestones = {
      sauce: ['cashier'],
      milk: ['cashier', 'cashierRight'],
      butter: ['cashier', 'cashierRight', 'shelver'],
    };

    let expectedJobs = [];

    for (const stage of main) {
      const visibleBuilds = game.unlocks.filter(
        /** 只计算尚未完成的可见主建设地贴，确保任何时刻主线只有一个目标。 */ (pad) =>
          pad.visible && !pad.complete,
      );

      assert.deepEqual(
        visibleBuilds.map(/** 用稳定键核对下一个唯一建设目标。 */ (pad) => pad.id),
        [stage.id],
      );

      assert.ok(stage.cost > 0, `${stage.id} 不得出现可见的零元建设`);
      assert.ok(stage.stations.length <= 1, `${stage.id} 不得一次代建生产和销售设施`);

      const visibleJobs = game.jobs
        .filter(/** 核对当前里程碑已开放的可选招聘岗位。 */ (pad) => pad.visible && !pad.complete)
        .map(/** 按稳定岗位键比较，不依赖显示名称。 */ (pad) => pad.id);

      assert.deepEqual(visibleJobs, expectedJobs);

      game._openStage(stage.id);

      if (jobMilestones[stage.id]) expectedJobs = jobMilestones[stage.id];
    }

    assert.deepEqual(
      game.jobs
        .filter(
          /** 主线建成时三个岗位均可在正常营业中按需招聘。 */ (pad) => pad.visible && !pad.complete,
        )
        .map(/** 提取已开放岗位标识。 */ (pad) => pad.id),
      ['cashier', 'cashierRight', 'shelver'],
    );

    assert.equal(
      game.unlocks.filter(
        /** 全建设完成后不再遗留收费地贴。 */ (pad) => pad.visible && !pad.complete,
      ).length,
      0,
    );

    assert.equal(
      game.levelDefinition.stages.reduce(
        /** 主线拆分不应改变已批准总建设费用。 */ (sum, stage) => sum + stage.cost,
        0,
      ),
      250,
    );
  },
);

test(
  'Wenxiong both checkouts face their door and preserve the opposite player service side',
  /** 两台均旋转180度后，队列位于门侧，玩家工作点在另一侧且实际收银动作可命中。 */
  () => {
    const game = new Game({ levelDefinition: definition() });

    for (const stage of game.levelDefinition.stages) game._openStage(stage.id);

    for (const group of game.levelDefinition.customerGroups) {
      const cashier = game.station(group.cashierStationId);
      const door = group.spawnPoint;

      assert.ok(door.z > cashier.z, `${group.id} 门在收银台逻辑正Z侧`);
      assert.ok(cashier.queueSlots[0].z > cashier.z, `${group.id} 队首应朝向门侧`);
      assert.ok(cashier.usePoint.z < cashier.z, `${group.id} 玩家工作点在队列相反侧`);
      assert.ok(game.isWalkable(cashier.usePoint.x, cashier.usePoint.z));
      assert.ok(game.findPath(game.state.player, cashier.usePoint).length > 0);

      assert.ok(
        game._actions({ ...game.state.player, ...cashier.usePoint }).some(
          /** 原对象未导出独立服务Mat时仍须命中实际使用的工作点交互规则。 */
          (action) => action.s.id === cashier.id && action.kind === 'cashier',
        ),
      );

      for (const slot of cashier.queueSlots) {
        assert.ok(slot.z > cashier.z, `${cashier.id}/${slot.id} 不应翻回玩家工作侧`);

        assert.ok(
          game.findPath(door, slot).length > 0,
          `${cashier.id}/${slot.id} 应能从对应门进入`,
        );
      }
    }
  },
);

test(
  'Wenxiong shelves accept real stock actions from their reachable display-front visible Mat side',
  /** 五座货架保持原展示朝向，玩家补货点与顾客取货槽均在展示面可见色 Mat 前沿且可达。 */
  () => {
    const game = new Game({ levelDefinition: definition() });

    for (const stage of game.levelDefinition.stages) game._openStage(stage.id);

    const shelves = game.state.stations.filter(
      /** 五条实际商品销售线都必须核验，不只检查首个番茄架。 */ (station) =>
        station.kind === 'shelf',
    );

    assert.equal(shelves.length, 5);

    for (const shelf of shelves) {
      const point = shelf.usePoint;

      const group = game.levelDefinition.customerGroups.find(
        /** 按商品所属客群读取对应入口，避免用另一区门代替本区门侧。 */
        (entry) => entry.products.includes(shelf.product),
      );

      assert.ok(point.z < shelf.z, `${shelf.id} 玩家补货点须留在商品展示面（逻辑 -Z）`);
      assert.ok(game.isWalkable(point.x, point.z), `${shelf.id} 补货点不得藏入边墙或相邻模型`);

      assert.ok(
        game.findPath(group.spawnPoint, point).length > 0,
        `${shelf.id} 可从对应门寻路到达`,
      );

      assert.equal(shelf.customerSlots.length, 3, `${shelf.id} 须保持三个展示前沿顾客槽`);

      for (const slot of shelf.customerSlots) {
        assert.ok(slot.z < shelf.z, `${shelf.id} 顾客站位须在展示面前方`);
        assert.ok(game.isWalkable(slot.x, slot.z, 1), `${shelf.id} 顾客站位须可行走`);
      }

      const actor = { ...game.state.player, ...point, inventory: [shelf.product] };

      const action = game._actions(actor).find(
        /** 实际动作由原交互系统选择，不能仅依据配置点距就假定能补货。 */
        (entry) => entry.s.id === shelf.id && entry.kind === 'stock' && entry.can,
      );

      assert.ok(action, `${shelf.id} 展示面色 Mat 工作点应命中实际补货触发区`);
      const before = shelf.stock;

      game._act(actor, action);
      assert.equal(shelf.stock, before + 1);
      assert.deepEqual(actor.inventory, []);
    }
  },
);

test(
  'Wenxiong valid main prefixes keep one next construction while hiring and offering remain optional',
  /** 只验证正常建设顺序可到达的前缀，不用任意断层旧档逼迫生产图保留传递冗余边。 */
  () => {
    const level = definition();

    for (let count = 1; count <= level.stages.length; count++) {
      const game = new Game({ levelDefinition: level });

      for (const stage of level.stages.slice(1, count)) game._openStage(stage.id);

      const completed = new Set(game.state.unlockedStages);
      const expectedNext = count < level.stages.length ? [level.stages[count].id] : [];

      const visible = game.unlocks
        .filter(
          /** 已完成的主线项不参与下一步目标统计。 */
          (pad) => pad.visible && !pad.complete,
        )
        .map(
          /** 比较真实解锁系统的下一个主目标。 */
          (pad) => pad.id,
        );

      assert.deepEqual(visible, expectedNext);

      const expectedJobs = level.jobs
        .filter(
          /** 招聘只看自己的营业里程碑，不要求之前岗位已招聘。 */
          (job) => completed.has(job.requires[0]),
        )
        .map(
          /** 用原岗位标识比较可用分支。 */
          (job) => job.id,
        );

      assert.deepEqual(
        game.jobs
          .filter(
            /** 当前阶段的可选岗位允许与唯一主建设同时存在。 */
            (job) => job.visible && !job.complete,
          )
          .map(
            /** 提取实际已开放招聘，不替测试直接计算结果。 */
            (job) => job.id,
          ),
        expectedJobs,
      );

      assert.deepEqual(
        game.deliveryTaskSystem.tasks
          .filter(
            /** 实物提交在对应货架建成后可做，不要求其他提交先完成。 */
            (task) => task.available,
          )
          .map(
            /** 每个提交任务保留独立完成标识。 */
            (task) => task.id,
          ),
        level.deliveryTasks
          .filter(
            /** 任务同样只依赖本商品里程碑。 */
            (task) => completed.has(task.requires[0]),
          )
          .map(
            /** 配置中的目标身份用于核对真实系统可用列表。 */
            (task) => task.id,
          ),
      );

      assert.deepEqual(game.state.hired, []);
      assert.deepEqual(game.state.deliveryTaskProgress, {});

      const restored = new Game({ levelDefinition: level });

      assert.equal(restored.load(game.serialize()), true);

      assert.deepEqual(
        restored.unlocks
          .filter(
            /** 保存并恢复正常顺序进度后仍保持同一个下一步。 */
            (pad) => pad.visible && !pad.complete,
          )
          .map(
            /** 只核对真实读取后的可见目标。 */
            (pad) => pad.id,
          ),
        expectedNext,
      );
    }
  },
);

test(
  'Wenxiong legacy saves migrate retired rightCashier and backfill starting capital idempotently once',
  /** 旧零元档、缺首架档及含已退役 rightCashier 档均能正常恢复且不会经济死锁，重复读档不再赠钱。 */
  () => {
    const level = definition();

    /** 构造指定历史解锁组合的旧版零元存档，不含 startingMoney 字段以复现旧构建状态。 */
    function makeLegacySave(unlockedStages, money = 0) {
      const base = new Game({ levelDefinition: level });
      const parsed = JSON.parse(base.serialize());

      parsed.state.money = money;
      parsed.state.unlockedStages = [...unlockedStages];
      parsed.state.stage = unlockedStages.length;
      delete parsed.state.stats.startingMoney;

      return parsed;
    }

    // 场景1：旧 8768 开局档（含 rightCashier，余额为 0）-> 剔除 rightCashier 并一次性补足 10 元。
    const freshLegacy = new Game({ levelDefinition: level });

    assert.equal(freshLegacy.load(makeLegacySave(['base', 'rightCashier'], 0)), true);
    assert.deepEqual(freshLegacy.state.unlockedStages, ['base']);
    assert.equal(freshLegacy.state.money, 10);
    assert.equal(freshLegacy.state.stats.startingMoney, 10);

    // 再次保存并读档不得重复发钱。
    const reloadedFresh = new Game({ levelDefinition: level });

    assert.equal(reloadedFresh.load(freshLegacy.serialize()), true);
    assert.equal(reloadedFresh.state.money, 10);
    assert.equal(reloadedFresh.state.stats.startingMoney, 10);

    // 场景2：旧档已完成免费 firstHarvest，余额 0，缺少 tomatoShelf -> 补足 5 元解除死锁。
    const postFirstHarvest = new Game({ levelDefinition: level });

    assert.equal(
      postFirstHarvest.load(makeLegacySave(['base', 'firstHarvest', 'rightCashier'], 0)),
      true,
    );

    assert.deepEqual(postFirstHarvest.state.unlockedStages, ['base', 'firstHarvest']);
    assert.equal(postFirstHarvest.state.money, 5);
    assert.equal(postFirstHarvest.unlock('tomatoShelf'), true);
    assert.equal(postFirstHarvest.station('Shelf02_Tomato').active, true);

    // 场景3：拆分前中后期旧档（有 secondHarvest 缺 tomatoShelf，余额 0）-> 补 5 元修补缺口。
    const preSplitMid = new Game({ levelDefinition: level });

    assert.equal(
      preSplitMid.load(
        makeLegacySave(['base', 'firstHarvest', 'secondHarvest', 'rightCashier'], 0),
      ),
      true,
    );

    assert.equal(preSplitMid.state.money, 5);
    assert.equal(preSplitMid.unlock('tomatoShelf'), true);

    // 场景4：已拥有首田和首架的旧档余额为 0，仍可正常卖货，不额外赠钱。
    const alreadyOperating = new Game({ levelDefinition: level });

    assert.equal(
      alreadyOperating.load(
        makeLegacySave(['base', 'firstHarvest', 'tomatoShelf', 'rightCashier'], 0),
      ),
      true,
    );

    assert.equal(alreadyOperating.state.money, 0);
    assert.equal(alreadyOperating.state.stats.startingMoney, 0);
  },
);

test(
  'Wenxiong left checkout routes shoppers via right-side queueEntryPoint before advancing to slot 0',
  /** 左台顾客先到右侧队尾入口再向西推进，未真正到达队首前不得提前触发收银，读档后保持一致。 */
  () => {
    const game = new Game({ levelDefinition: definition(), config: { maxCustomers: 0 } });

    for (const stage of game.levelDefinition.stages) game._openStage(stage.id);

    const desk = game.station('CashierDesk2');

    assert.ok(desk.queueEntryPoint, 'CashierDesk2 须声明右侧队尾入口');
    assert.ok(desk.queueEntryPoint.x > desk.queueSlots.at(-1).x, '入口应位于队列最东侧之外');

    const buyer = game._spawnCustomer(game.levelDefinition.customerActivationSlots[0]);

    buyer.phase = 'browse';
    buyer.x = game.station('Shelf02_Tomato').customerSlots[0].x;
    buyer.z = game.station('Shelf02_Tomato').customerSlots[0].z;
    buyer.basket = ['tomato'];
    buyer.demand = [{ product: 'tomato', quantity: 1 }];
    buyer.desired = 1;
    game._queue(buyer);

    assert.equal(buyer.cashier, 'CashierDesk2');
    assert.equal(buyer.queueEntryReachedFor, null);

    assert.ok(
      Math.hypot(buyer.target.x - desk.queueEntryPoint.x, buyer.target.z - desk.queueEntryPoint.z) <
        1e-6,
      '首次入队须先走向右侧队尾入口',
    );

    assert.equal(Boolean(game._cashierReady(desk)), false, '在途前往队尾入口时不得触发收银');

    let reachedEntry = false;
    let reachedSlot0 = false;

    for (let step = 0; step < 300; step++) {
      game.update(0.05);

      if (buyer.queueEntryReachedFor === 'CashierDesk2') reachedEntry = true;

      if (reachedEntry && game._cashierReady(desk)) {
        reachedSlot0 = true;
        break;
      }
    }

    assert.equal(reachedEntry, true, '顾客应先经过右侧队尾入口');
    assert.equal(reachedSlot0, true, '经过入口后应继续向西走到队首并就绪');
    assert.ok(Math.hypot(buyer.x - desk.queueSlots[0].x, buyer.z - desk.queueSlots[0].z) <= 0.35);
  },
);

test(
  'Wenxiong independent left and right cashiers check out both zones simultaneously',
  /** 左区与右区收银员各自从所属门口出生、独立就位，同时自动结账并分别落钞，不互相串台。 */
  () => {
    const game = new Game({ levelDefinition: definition(), config: { maxCustomers: 0 } });
    const sales = [];

    game.onEvent = /** 记录两台真实收银事件，验证两侧独立同时自动完成结账。 */ (event) => {
      if (event.type === 'sale') sales.push(event);
    };

    for (const stage of game.levelDefinition.stages) game._openStage(stage.id);

    game.state.money = 100;
    assert.equal(game.hire('cashier'), true);
    assert.equal(game.hire('cashierRight'), true);

    const leftWorker = game.state.workers.find(
      /** 查找左区收银员。 */ (w) => w.jobId === 'cashier',
    );

    const rightWorker = game.state.workers.find(
      /** 查找右区收银员。 */ (w) => w.jobId === 'cashierRight',
    );

    assert.ok(leftWorker.x < -10, '左收银员应从左门出生');
    assert.ok(rightWorker.x > -10, '右收银员应从右门出生');

    const leftDesk = game.station('CashierDesk2');
    const rightDesk = game.station('CashierDesk');

    const leftBuyer = game._spawnCustomer(game.levelDefinition.customerActivationSlots[0]);
    const rightBuyer = game._spawnCustomer(game.levelDefinition.customerActivationSlots[2]);

    for (const [buyer, desk, product] of [
      [leftBuyer, leftDesk, 'tomato'],
      [rightBuyer, rightDesk, 'milk'],
    ]) {
      buyer.phase = 'queue';
      buyer.cashier = desk.id;
      buyer.basket = [product];
      buyer.demand = [{ product, quantity: 1 }];
      buyer.desired = 1;
      buyer.x = desk.queueSlots[0].x;
      buyer.z = desk.queueSlots[0].z;
      buyer.queueEntryReachedFor = desk.id;
      buyer.path = [];
      desk.queue = [buyer.id];
    }

    game.teleport(-60, -35);

    for (let step = 0; step < 300; step++) {
      game.update(0.05);

      if (sales.length >= 2) break;
    }

    for (let step = 0; step < 30; step++) game.update(0.05);

    assert.equal(sales.length, 2, '左右两区收银员均须独立完成真实收银');

    assert.ok(
      sales.some(/** 左区收银员必须在左台完成真实交易。 */ (s) => s.to.id === 'CashierDesk2'),
    );

    assert.ok(
      sales.some(/** 右区收银员必须在右台完成真实交易。 */ (s) => s.to.id === 'CashierDesk'),
    );

    assert.ok(
      game.state.cashPickups.some(
        /** 左台交易须生成归属于左台的落地现金。 */ (c) => c.cashierId === 'CashierDesk2',
      ),
    );

    assert.ok(
      game.state.cashPickups.some(
        /** 右台交易须生成归属于右台的落地现金。 */ (c) => c.cashierId === 'CashierDesk',
      ),
    );
  },
);
