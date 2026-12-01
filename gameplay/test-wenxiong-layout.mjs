import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
  'Wenxiong opening income advances pads in short loops while staggered guests remain separated',
  /** 不注资的真实经营须覆盖首轮与后续推进，不能只增加人口配置而仍让玩家长时间等钱。 */
  () => {
    const root = new URL('../', import.meta.url);
    const output = new URL('temp/wenxiong-plan/pacing-regression.json', root);

    execFileSync(process.execPath, ['scripts/measure_wenxiong_pacing.mjs', '', output.pathname], {
      cwd: root,
      timeout: 60000,
    });

    const report = JSON.parse(readFileSync(output));

    const areaIndex = report.events.findIndex(
      /** 前区节奏以跨区开放为止，跨区搬运和提交另记录实际边界。 */ (event) =>
        event.key === 'area2',
    );

    assert.equal(report.completed, true);
    assert(report.minimumDistance >= 4.2 - 1e-6);
    assert(report.simulationSeconds < 600);
    assert(report.arrivals[1].time - report.arrivals[0].time >= 0.25);
    assert(report.arrivals[2].time > report.arrivals[1].time);

    const secondField = report.events.find(
      /** 首次真实采集与收银保留实际耗时，不用免费货币把它强压到十秒。 */
      (event) => event.key === 'secondHarvest',
    );

    assert(secondField.interval <= 28);
    assert(areaIndex >= 0);

    for (const event of report.events.slice(3, areaIndex + 1)) {
      assert(event.interval >= 4 && event.interval <= 18, JSON.stringify(event));
    }
  },
);

const PAID_SEQUENCE = [
  'firstHarvest',
  'tomatoShelf',
  'secondHarvest',
  'job:cashier',
  'sauceMachine',
  'sauce',
  'job:shelver',
  'area2',
  'milk',
  'milkSource',
  'job:cashierRight',
  'butterMachine',
  'butter',
  'job:shelverRight',
  'mozzarellaMachine',
  'mozzarella',
];

/** 合并真实建设和招聘可见列表，确保串行规则覆盖两种收费目标。 */
function visiblePaidTargets(game) {
  return [
    ...game.unlocks
      .filter(/** 建设完成后不再参加下一目标统计。 */ (pad) => pad.visible && !pad.complete)
      .map(/** 建设键不加岗位前缀。 */ (pad) => pad.id),
    ...game.jobs
      .filter(/** 招聘完成后不再收费。 */ (pad) => pad.visible && !pad.complete)
      .map(/** 与建设同名时仍保留岗位独立身份。 */ (pad) => `job:${pad.id}`),
  ];
}

/** 单元夹具通过正式付费接口完成目标，资金在测试中显式提供，不冒充自然经营。 */
function payTarget(game, key) {
  assert.equal(key.startsWith('job:') ? game.hire(key.slice(4)) : game.unlock(key), true, key);
}

test(
  'Wenxiong interleaves four zone jobs with buildings and keeps resin shelf before source',
  /** 两区各一收银一补货，招聘穿插建设且只保存必要的直接前置及旧档岗位门槛。 */
  () => {
    const level = definition();

    assert.deepEqual(
      level.stages.map(/** 主建设身份不因穿插招聘而改变。 */ (stage) => stage.id),
      ['base', ...PAID_SEQUENCE.filter(/** 只保留主建设阶段。 */ (key) => !key.startsWith('job:'))],
    );

    for (const stage of level.stages) {
      const index = PAID_SEQUENCE.indexOf(stage.id);

      assert.deepEqual(
        stage.requires,
        stage.id === 'base' ? [] : [index ? PAID_SEQUENCE[index - 1] : 'base'],
      );
    }

    assert.deepEqual(
      level.jobs.map(
        /** 核对每次招聘的价格与前置，避免连着跳出多个岗位。 */ (job) => [
          job.id,
          job.cost,
          job.requires,
        ],
      ),
      [
        ['cashier', 20, ['secondHarvest']],
        ['shelver', 20, ['sauce', 'job:cashier']],
        ['cashierRight', 20, ['milkSource', 'job:shelver']],
        ['shelverRight', 20, ['butter', 'job:cashierRight']],
      ],
    );

    assert.deepEqual(level.retiredJobIds, []);

    assert.deepEqual(
      level.deliveryTasks.map(
        /** 提交只等待本商品完整供应链。 */ (task) => [task.id, task.requires],
      ),
      [
        ['milkOffering', ['milkSource']],
        ['butterOffering', ['butter']],
        ['mozzarellaOffering', ['mozzarella']],
      ],
    );
  },
);

test(
  'Wenxiong charges one building or job at a time with the revised opening economy',
  /** 一次只显示一个付费目标，二十本金覆盖首田首架，招聘总额八十且没有连续招聘。 */
  () => {
    const game = new Game({ levelDefinition: definition() });

    assert.deepEqual(game.state.unlockedStages, ['base']);
    assert.equal(game.state.money, 20);
    game.state.money = 1000;

    for (const [index, key] of PAID_SEQUENCE.entries()) {
      assert.deepEqual(visiblePaidTargets(game), [key]);

      if (key.startsWith('job:')) assert.equal(PAID_SEQUENCE[index - 1].startsWith('job:'), false);

      payTarget(game, key);
    }

    assert.deepEqual(visiblePaidTargets(game), []);
    assert.equal(game.state.money, 730);
    assert.equal(game.state.stats.upgradeSpent, 270);
    assert.equal(game.state.hired.length, 4);
    assert.equal(game.state.workers.length, 4);

    assert.equal(
      game.levelDefinition.stages.reduce(
        /** 合计当前批准的建设费用。 */ (sum, stage) => sum + stage.cost,
        0,
      ),
      190,
    );

    assert.equal(
      game.levelDefinition.jobs.reduce(/** 四岗位各收费一次。 */ (sum, job) => sum + job.cost, 0),
      80,
    );

    assert.deepEqual(
      ['firstHarvest', 'tomatoShelf', 'sauceMachine'].map(
        /** 三项开局费用采用明确反馈。 */ (id) =>
          game.levelDefinition.stages.find(/** 按稳定建设身份取配置。 */ (stage) => stage.id === id)
            .cost,
      ),
      [10, 10, 20],
    );
  },
);

test(
  'Wenxiong keeps the compact board layout and readable pads ahead of each construction',
  /** 对真实源网格审计完整付款脉冲、建成后站位和既有设施间距，棉田图案保持原版大小。 */
  () => {
    const root = new URL('../', import.meta.url);

    execFileSync(process.execPath, ['scripts/check_wenxiong_pad_layout.mjs'], { cwd: root });

    const audit = JSON.parse(
      readFileSync(new URL('temp/wenxiong-plan/pad-clearance-audit.json', root)),
    );

    assert.deepEqual(audit.issues, []);
    assert.equal(audit.orderedPrefixesChecked, 17);
    assert.deepEqual(audit.orderedTargets, PAID_SEQUENCE);
    assert.deepEqual(audit.storeBounds, { minX: -67.17, maxX: 81.42, minZ: -35.8, maxZ: 30.54 });

    for (const pad of audit.pads) {
      if (pad.postBuildStandingClearance !== null)
        assert.ok(pad.postBuildStandingClearance >= 3, pad.id);

      assert.equal(pad.worldScale, 1, pad.id);
      assert.ok(pad.borderClearance >= 2.5, pad.id);
      assert.ok(pad.modelClearance >= 2.5 - 1e-6, pad.id);
    }

    const second = audit.pads.find(
      /** 第二棵与已成熟第一棵仍须完整分开。 */ (pad) => pad.id === 'secondHarvest',
    );

    assert.equal(second.constructionTarget, 'cotton-region');
    assert.ok(second.bounds.minX < -49, '棉田地贴位于标区，不能继续挤在东侧种植边栏');
    assert.ok(second.modelClearance >= 2.5 && second.modelClearance < 3);

    for (const alignment of audit.northernAlignmentChecks)
      assert.ok(Math.abs(alignment.actualNorth - 28.79) < 1e-6);

    for (const alignment of audit.southernAlignmentChecks)
      assert.ok(Math.abs(alignment.actualSouth + 30.05) < 1e-6);

    const level = definition();

    const station = /** 按稳定设施身份读取位置，不依赖列表先后。 */ (id) =>
      level.stations.find(/** 精确查找当前商品线的设施。 */ (item) => item.id === id);

    assert.ok(station('Shelf03_Mozzarella').x < station('Machine_Mozzarella').x);
    assert.ok(station('Fridge02_Butter').x < station('Shelf05_Fridge').x);
    assert.ok(station('Machine_ButterChurner').x < station('Animal_Cow').x);
    assert.ok(station('Machine_Mozzarella').z > station('Shelf05_Fridge').z);
    assert.ok(station('Shelf05_Fridge').z > station('Animal_Cow').z);
  },
);

test(
  'Wenxiong both checkouts face their door and preserve the opposite player service side',
  /** 两台均旋转180度后，队列位于门侧，玩家工作点在另一侧且实际收银动作可命中。 */
  () => {
    const game = new Game({ levelDefinition: definition() });

    game.state.money = 1000;

    for (const key of PAID_SEQUENCE) payTarget(game, key);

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

    game.state.money = 1000;

    for (const key of PAID_SEQUENCE) payTarget(game, key);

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
  'Wenxiong every interleaved paid prefix keeps exactly the next target after save and load',
  /** 用真实建设和招聘付费形成十七个合法前缀，验证读档仍保持唯一下一目标和独立提交。 */
  () => {
    const level = definition();

    for (let count = 0; count <= PAID_SEQUENCE.length; count++) {
      const game = new Game({ levelDefinition: level });

      game.state.money = 1000;

      for (const key of PAID_SEQUENCE.slice(0, count)) payTarget(game, key);

      const completed = new Set(game.state.unlockedStages);
      const next = count < PAID_SEQUENCE.length ? [PAID_SEQUENCE[count]] : [];

      assert.deepEqual(visiblePaidTargets(game), next);

      assert.deepEqual(
        game.state.hired,
        PAID_SEQUENCE.slice(0, count)
          .filter(/** 只有已实际付费岗位计入招聘。 */ (key) => key.startsWith('job:'))
          .map(/** 状态保存岗位原始身份。 */ (key) => key.slice(4)),
      );

      assert.deepEqual(
        game.deliveryTaskSystem.tasks
          .filter(/** 目标有完整货源后才能提交，不强制先完成别的任务。 */ (task) => task.available)
          .map(/** 对比真实运行可用目标。 */ (task) => task.id),
        level.deliveryTasks
          .filter(/** 配置门槛对应已付费主线阶段。 */ (task) => completed.has(task.requires[0]))
          .map(/** 保留每个提交任务身份。 */ (task) => task.id),
      );

      assert.deepEqual(game.state.deliveryTaskProgress, {});
      const restored = new Game({ levelDefinition: level });

      assert.equal(restored.load(game.serialize()), true);
      assert.deepEqual(visiblePaidTargets(restored), next);
      assert.deepEqual(restored.state.hired, game.state.hired);
      assert.equal(restored.state.workers.length, game.state.workers.length);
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

    // 场景1：旧开局档剔除 rightCashier，并一次性补足本版首田首架二十本金。
    const freshLegacy = new Game({ levelDefinition: level });

    assert.equal(freshLegacy.load(makeLegacySave(['base', 'rightCashier'], 0)), true);
    assert.deepEqual(freshLegacy.state.unlockedStages, ['base']);
    assert.equal(freshLegacy.state.money, 20);
    assert.equal(freshLegacy.state.stats.startingMoney, 20);

    // 再次保存并读档不得重复发钱。
    const reloadedFresh = new Game({ levelDefinition: level });

    assert.equal(reloadedFresh.load(freshLegacy.serialize()), true);
    assert.equal(reloadedFresh.state.money, 20);
    assert.equal(reloadedFresh.state.stats.startingMoney, 20);

    // 场景2：旧档已有首田但缺首架，按当前十金币首架价格补足经营缺口。
    const postFirstHarvest = new Game({ levelDefinition: level });

    assert.equal(
      postFirstHarvest.load(makeLegacySave(['base', 'firstHarvest', 'rightCashier'], 0)),
      true,
    );

    assert.deepEqual(postFirstHarvest.state.unlockedStages, ['base', 'firstHarvest']);
    assert.equal(postFirstHarvest.state.money, 10);
    assert.equal(postFirstHarvest.unlock('tomatoShelf'), true);
    assert.equal(postFirstHarvest.station('Shelf02_Tomato').active, true);

    // 场景3：断层旧档有第二田却缺首架，仍按当前首架价格修补缺口。
    const preSplitMid = new Game({ levelDefinition: level });

    assert.equal(
      preSplitMid.load(
        makeLegacySave(['base', 'firstHarvest', 'secondHarvest', 'rightCashier'], 0),
      ),
      true,
    );

    assert.equal(preSplitMid.state.money, 10);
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

    game.state.money = 1000;

    for (const key of PAID_SEQUENCE) payTarget(game, key);

    // 此处只测排队路径，已付费员工暂不参与该独立夹具的结账循环。
    game.state.workers = [];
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
  'Wenxiong both zone cashiers work independently after all four interleaved jobs are hired',
  /** 四岗位各付费一次后，两区收银员按所属台独立结账，左右补货岗位也保持真实人员。 */
  () => {
    const game = new Game({ levelDefinition: definition(), config: { maxCustomers: 0 } });
    const sales = [];

    game.onEvent = /** 记录两台真实收银事件，不能仅以顾客消失判断成交。 */ (event) => {
      if (event.type === 'sale') sales.push(event);
    };

    game.state.money = 1000;

    for (const key of PAID_SEQUENCE) payTarget(game, key);

    assert.equal(game.state.workers.length, 4);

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

    game.teleport(-60, -33);

    for (let step = 0; step < 600; step++) {
      game.update(0.05);

      if (sales.length >= 2) break;
    }

    for (let step = 0; step < 30; step++) game.update(0.05);

    assert.equal(sales.length, 2, '两区收银员应分别完成真实收银');

    assert.ok(sales.some(/** 左区顾客在左台完成真实交易。 */ (s) => s.to.id === 'CashierDesk2'));

    assert.ok(sales.some(/** 右区顾客在右台完成真实交易。 */ (s) => s.to.id === 'CashierDesk'));

    assert.equal(game.state.hired.length, 4);
    assert.equal(game.state.workers.length, 4);
  },
);
