import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';

/** 读取文兄关真实定义，验证分区客流与对应柜台，而不是另造一套运行数据。 */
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

/** 首采集点走真实建设入口，其余阶段用显式夹具准备，商品仍由测试单独提供。 */
function openThrough(game, stageId) {
  assert(
    game.levelDefinition.stages.some(
      /** 准备目标必须真实存在，避免数据阶段改名后悄悄开放整关。 */
      (stage) => stage.id === stageId,
    ),
  );

  for (const stage of game.levelDefinition.stages) {
    if (game.state.unlockedStages.includes(stage.id)) {
      if (stage.id === stageId) break;

      continue;
    }

    for (const required of stage.requires)
      if (required.startsWith('job:') && !game.state.hired.includes(required.slice(4)))
        assert.equal(game._applyHire(required.slice(4)), true, '分组夹具同步准备串行招聘前置');

    if (stage.id === 'firstHarvest') assert.equal(game.unlock(stage.id), true);
    else assert.equal(game._openStage(stage.id), true, `夹具必须真实开放阶段${stage.id}`);

    if (stage.id === stageId) break;
  }
}

/** 从本区真实人口槽创建一位已开始选购的顾客，保留真实入口位置和分组字段。 */
function shopper(game, groupId) {
  const slot = game.levelDefinition.customerActivationSlots.find(
    /** 不从位置猜分区，使用关卡作者保存的人口槽归属。 */
    (entry) => entry.customerGroupId === groupId,
  );

  const customer = game._spawnCustomer(slot);

  customer.phase = 'browse';
  game._assignDemand(customer);

  return customer;
}

test(
  'region population uses its own door and only activates the right guests after right supply opens',
  /** 核对解锁前不出现右客，首次与补员均保留人口槽和各自入口。 */
  () => {
    const game = new Game({ levelDefinition: definition() });

    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 0, '没有生产来源时不生成空订单顾客');
    assert.equal(game.station('Plant_Tomato').active, false);
    assert.equal(game.state.money, 20, '初始本金足够逐个建设十元首产出和十元首货架');
    assert.equal(game.unlock('firstHarvest'), true);
    assert.equal(game.state.money, 10);
    game._updateCustomerPopulation();
    assert.equal(game.state.customers.length, 0, '只有产出点但尚未建首架时不应生成顾客');
    assert.equal(game.station('Shelf02_Tomato').active, false);
    assert.equal(game.unlock('tomatoShelf'), true);
    assert.equal(game.state.money, 0, '依次建设首产出和首架正好花完开局本金');
    game._updateCustomerPopulation();

    assert.equal(
      game.state.customers.length,
      1,
      '首架只立即出现一位，翻倍的第二名额等待入口净距释放',
    );

    assert(
      game.state.customers.every(
        /** 开局左区营业不应提前产生右区顾客。 */ (customer) => customer.customerGroupId === 'left',
      ),
    );

    const leaving = game.state.customers[0];
    const slotId = leaving.populationSlot;

    const left = game.levelDefinition.customerGroups.find(
      /** 按稳定客群键读取本门补员位置。 */ (group) => group.id === 'left',
    );

    leaving.phase = 'exit';
    leaving.x = left.spawnPoint.x + 10;
    leaving.z = left.spawnPoint.z;
    game._updateCustomerPopulation();

    const replacement = game.state.customers.find(
      /** 同槽新顾客应能在旧顾客尚未走完离场动画时进入。 */
      (customer) => customer.id !== leaving.id && customer.populationSlot === slotId,
    );

    assert.equal(replacement.customerGroupId, 'left');
    assert.equal(replacement.x, left.spawnPoint.x);
    assert.equal(replacement.z, left.spawnPoint.z);
    assert.deepEqual(game._exitPoint(replacement), left.exitPoint);

    openThrough(game, 'secondHarvest');

    for (let frame = 0; frame < 150; frame++) game.update(0.05);

    assert.equal(
      game.state.customers.filter(
        /** 第二棉田扩展到四位左区顾客，入口拥挤时按间距规则稍后补位。 */
        (customer) => customer.phase !== 'exit' && !customer.remove,
      ).length,
      4,
    );

    openThrough(game, 'area2');
    game._updateCustomerPopulation();
    assert.equal(game.station('CashierDesk').active, true, '右区场地开放时带对应收银台');

    assert(
      !game.state.customers.some(
        /** 右区已有场地和柜台，但缺少完整产销链时仍不得产生右区顾客。 */
        (customer) => customer.customerGroupId === 'right',
      ),
    );

    openThrough(game, 'milk');
    game._updateCustomerPopulation();

    assert(
      !game.state.customers.some(
        /** 先建树脂架但还没有产出源，不能生成购物空单。 */
        (customer) => customer.customerGroupId === 'right',
      ),
    );

    openThrough(game, 'milkSource');
    game._updateCustomerPopulation();

    const right = game.state.customers.find(
      /** 右区完成可营业供应链后才激活自己的入口客流。 */
      (customer) => customer.customerGroupId === 'right',
    );

    assert(right);
    assert.equal(right.cashierStationId, 'CashierDesk');
    assert.deepEqual(game._exitPoint(right), game.levelDefinition.customerGroups[1].exitPoint);
  },
);

test(
  'early group orders stay local and never request unbuilt goods',
  /** 核对两区开业后各买本区已建商品，尚未建造的黄油和奶酪不进入需求。 */
  () => {
    const game = new Game({
      levelDefinition: definition(),
      config: { customerSpawnMinDistance: 0 },
    });

    openThrough(game, 'milkSource');

    for (const groupId of ['left', 'right']) {
      const group = game.levelDefinition.customerGroups.find(
        /** 读取当前验证客群允许销售的商品。 */ (entry) => entry.id === groupId,
      );

      for (let index = 0; index < 80; index++) {
        const customer = shopper(game, groupId);

        assert(customer.demand.length > 0);
        assert.equal(customer.mixedShopping, false);

        assert(
          customer.demand.every(
            /** 每个需求类型都必须属于出生区且已存在完整供货链。 */
            (line) =>
              group.products.includes(line.product) &&
              !['butter', 'mozzarella'].includes(line.product),
          ),
        );

        game.state.customers = [];
      }
    }
  },
);

test(
  'later mixed shoppers buy from both sides and always queue at their own cashier',
  /** 核对跨区比例、两侧需求和固定结账台，队满也不得转去另一侧空柜台。 */
  () => {
    const game = new Game({
      levelDefinition: definition(),
      config: { customerSpawnMinDistance: 0 },
    });

    openThrough(game, 'mozzarella');

    for (const groupId of ['left', 'right']) {
      const group = game.levelDefinition.customerGroups.find(
        /** 两侧各自使用独立的混合商品配置。 */ (entry) => entry.id === groupId,
      );

      let mixed = 0;

      for (let index = 0; index < 200; index++) {
        const customer = shopper(game, groupId);

        if (customer.mixedShopping) {
          mixed++;

          assert(
            customer.demand.some(
              /** 混合订单至少包含出生区的一种商品。 */ (line) =>
                group.products.includes(line.product),
            ),
          );

          assert(
            customer.demand.some(
              /** 混合订单至少包含另一侧的一种商品。 */ (line) =>
                group.mixedProducts.includes(line.product),
            ),
          );
        }

        customer.basket = customer.demand.flatMap(
          /** 显式准备购物已完成的状态，只检验收银路由，不替代自然供货验证。 */
          (line) => Array(line.quantity).fill(line.product),
        );

        const own = game.station(group.cashierStationId);

        const other = game.state.stations.find(
          /** 将另一台设得更近，验证不会绕过固定收银绑定。 */
          (station) => station.kind === 'cashier' && station.id !== own.id,
        );

        customer.x = other.x;
        customer.z = other.z;
        own.queue = [];
        other.queue = [];
        game._queue(customer);
        assert.equal(customer.cashier, own.id);
        assert.equal(customer.phase, 'queue');

        own.queue = own.queueSlots.map(
          /** 用占位顾客填满本区队列，验证等待行为而非跨区逃逸。 */ (_slot, i) => `occupied-${i}`,
        );

        customer.cashier = null;
        game._queue(customer);
        assert.equal(customer.phase, 'checkout-wait');
        assert.equal(customer.cashier, null);
        assert.equal(other.queue.length, 0);
        own.queue = [];
        game.state.customers = [];
      }

      assert(mixed >= 25 && mixed <= 75, `${groupId} mixed count ${mixed}/200`);
    }
  },
);

test(
  'four regional jobs are interleaved in the single construction chain and keep their own facilities',
  /** 显式资金夹具只验证解锁顺序和岗位归属，不把岗位并行放出或让员工跨区服务。 */
  () => {
    const level = definition();
    const game = new Game({ levelDefinition: level });

    game.state.money = 100000;

    const order = [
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

    for (const expected of order) {
      const visible = [
        ...game.unlocks
          .filter(
            /** 未完成建设必须沿当前唯一前置链逐项开放。 */ (pad) => pad.available && !pad.unlocked,
          )
          .map(/** 设施阶段使用自身标识。 */ (pad) => pad.id),
        ...game.jobs
          .filter(
            /** 招聘与建设交替出现，不能一次显示多个可招聘岗位。 */ (job) =>
              job.available && !job.hired,
          )
          .map(/** 岗位标识加前缀以与建设阶段区分。 */ (job) => `job:${job.id}`),
      ];

      assert.deepEqual(visible, [expected]);

      assert.equal(
        expected.startsWith('job:') ? game.hire(expected.slice(4)) : game.unlock(expected),
        true,
      );
    }

    assert.deepEqual(game.state.hired, ['cashier', 'shelver', 'cashierRight', 'shelverRight']);

    const worker = /** 通过稳定岗位标识取得实际已雇员工。 */ (id) =>
      game.state.workers.find(
        /** 员工角色名不是分区身份，岗位标识才是绑定来源。 */ (entry) => entry.jobId === id,
      );

    assert.equal(worker('cashier').cashierStationId, 'CashierDesk2');
    assert.equal(worker('cashierRight').cashierStationId, 'CashierDesk');
    assert.deepEqual(worker('shelver').products, ['tomato', 'sauce']);

    assert.deepEqual(worker('shelver').sourceStations, [
      'Plant_Tomato',
      'Plant_Tomato2',
      'Machine_Blender',
    ]);

    assert.deepEqual(worker('shelver').targetStations, ['Shelf02_Tomato', 'Shelf01_TomatoSauce']);
    assert.deepEqual(worker('shelverRight').products, ['milk', 'butter', 'mozzarella']);

    assert.deepEqual(worker('shelverRight').sourceStations, [
      'Animal_Cow',
      'Machine_ButterChurner',
      'Machine_Mozzarella',
    ]);

    assert.deepEqual(worker('shelverRight').targetStations, [
      'Shelf05_Fridge',
      'Fridge02_Butter',
      'Shelf03_Mozzarella',
    ]);
  },
);

test(
  'saved group identity and door/cashier bindings survive reload and follow updated group layout',
  /** 核对读档保留混合购物身份，并让编辑后的出口和柜台绑定优先于旧存档。 */
  () => {
    const source = definition();
    const game = new Game({ levelDefinition: source });

    openThrough(game, 'mozzarella');
    const customer = shopper(game, 'left');

    game._queue(customer);
    const save = game.serialize();
    const restored = new Game({ levelDefinition: source });

    assert.equal(restored.load(save), true);

    const loaded = restored.state.customers.find(
      /** 通过真实角色身份读取已恢复顾客。 */ (entry) => entry.id === customer.id,
    );

    assert.equal(loaded.customerGroupId, 'left');
    assert.equal(loaded.cashierStationId, 'CashierDesk2');
    assert.equal(loaded.mixedShopping, customer.mixedShopping);

    source.customerGroups[0].cashierStationId = 'CashierDesk';
    source.customerGroups[0].exitPoint = { x: 3, z: 37 };
    const edited = new Game({ levelDefinition: source });

    assert.equal(edited.load(save), true);

    const updated = edited.state.customers.find(
      /** 已存在角色的动态购物进度保留，路由读取作者当前配置。 */
      (entry) => entry.id === customer.id,
    );

    assert.equal(updated.cashierStationId, 'CashierDesk');
    assert.equal(updated.phase, 'checkout-wait');
    assert(!edited.station('CashierDesk2').queue.includes(updated.id));
    assert.deepEqual(edited._exitPoint(updated), { x: 3, z: 37 });
  },
);
