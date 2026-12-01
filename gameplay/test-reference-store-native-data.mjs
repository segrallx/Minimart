import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from '../cocos-first/assets/scripts/Game.ts';

/** 读取正式关卡 JSON，确保回归覆盖实际发布数据而非另写的模拟场景。 */
function resource(number, name) {
  return JSON.parse(
    readFileSync(
      new URL(`../cocos-first/assets/resources/mm/store${number}/${name}.json`, import.meta.url),
      'utf8',
    ),
  );
}

/** 比较原始 Transform 世界坐标，容忍序列化与矩阵运算的极小浮点误差。 */
function near(actual, expected) {
  assert(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`);
}

for (const [number, queueIds, type] of [
  ['03', [9125, 8298, 10312, 13607, 9025, 14178], 1],
  ['13', [13697, 14186, 12590, 9215, 13837, 8641], 107],
]) {
  test(
    `${number} 原始人口出生和退出点容纳原导航半径，首客能实际入店购物排队`,
    /** 从原店外出生点推进整个顾客流程，防止仅验证手动摆到柜台的夹具而漏掉越界空路径。 */
    () => {
      const definition = resource(number, 'level-definition');
      const game = new Game({ levelDefinition: definition });
      const radius = game.config.customerNavigationRadius;

      assert.equal(radius, 3);

      for (const point of [
        ...definition.customerSpawns,
        ...definition.customerExits,
        ...definition.customerActivationSlots.map(
          /** 首次激活与后续补员使用不同出生点，两类均不能被边界截断。 */
          (slot) => slot.initialPosition,
        ),
      ])
        assert(game.isWalkable(point.x, point.z, radius), JSON.stringify(point));

      const product = number === '13' ? 'zucchini' : 'tomato';

      const firstSupply = game.state.stations.filter(
        /** 只开放本关原始首条供应链，保持其他商品与设施真实锁定。 */
        (station) => station.product === product || station.kind === 'cashier',
      );

      for (
        let attempt = 0;
        attempt < 120 &&
        !firstSupply.some(
          /** 原首个种植设施开放后即可激活第一位原顾客。 */
          (station) => station.kind === 'plant' && station.active,
        );
        attempt++
      ) {
        const pad = game.unlocks.find(
          /** 按真实前置选择当前可建设目标，不直接写入已解锁列表。 */
          (entry) => entry.available && !entry.unlocked,
        );

        if (pad) {
          // 明确的测试资金与库存夹具，仅用于验证行走和排队，不写回生产配置。
          game.state.money += pad.remaining;
          assert(game.unlock(pad.id));
        }

        game.update(0.05);
      }

      const shelf = firstSupply.find(
        /** 首商品只有本店已开放的原货架能接受本测试备货。 */
        (station) => station.kind === 'shelf' && station.active,
      );

      const cashier = firstSupply.find(
        /** 收银流程必须使用与原排队槽同一台柜台。 */
        (station) => station.kind === 'cashier',
      );

      assert(shelf?.active && cashier?.active);
      shelf.stock = shelf.capacity;

      let customer;

      for (let frame = 0; frame < 7200 && !customer; frame++) {
        game.update(1 / 60);
        customer = game._cashierReady(cashier);
      }

      assert(customer, '原首客须从店外真实位置自行走到零号队列槽');
      assert.equal(!!customer.angry, false);
      assert.equal(customer.queueSlot, 0);
      assert.equal(customer.queueSlotId, queueIds[0]);
    },
  );

  test(
    `${number} 原排队顺序、注视点和订单不会回退为组件文件顺序或三单番茄`,
    /** 原 Awake 给子树遍历下标赋 slotIndex，首位顾客必须走真实贴近柜台的零号槽。 */
    () => {
      const definition = resource(number, 'level-definition');

      const cashier = definition.stations.find(
        /** 通过真实设施类型选择本关柜台，避免依赖首店 ID。 */
        (station) => station.kind === 'cashier',
      );

      assert.deepEqual(
        cashier.queueSlots.map(
          /** 比对 APK Transform 身份，比按站名或到柜台距离猜顺序更严格。 */
          (slot) => slot.id,
        ),
        queueIds,
      );

      assert.deepEqual(
        cashier.queueSlots.map(
          /** 显式保存原 Awake 的运行下标，禁止沿用场景文件里全部为零的预制字段。 */
          (slot) => slot.slotIndex,
        ),
        [0, 1, 2, 3, 4, 5],
      );

      assert.equal(cashier.customerPoint.id, queueIds[0]);
      near(Math.hypot(cashier.queueSlots[0].x - cashier.x, cashier.queueSlots[0].z - cashier.z), 6);
      assert.equal(cashier.lookAtPoints.length, cashier.queueSlots.length);

      for (const [index, slot] of cashier.queueSlots.entries()) {
        const look = cashier.lookAtPoints[index];

        assert(look.id && look.name === 'LookAtTransform');
        near(Math.hypot(look.x - slot.x, look.z - slot.z), 4);
      }

      assert.equal(definition.customerDemand.mode, 'procedural');
      assert.equal(definition.customerDemand.basicDemandUpToIndex, 0);
      assert.equal(definition.customerDemand.startProceduralFromIndex, 0);
      assert.equal(definition.customerDemand.startCodeProceduralFromIndex, 5);

      assert.deepEqual(
        definition.customerDemand.orders.map(
          /** 原脚本单作为程序单空候选回退，保留该店真实首商品与件数。 */
          (order) => [order.types, order.required],
        ),
        [
          [[type], [1]],
          [[type], [1]],
          [[type], [2]],
          [[type], [2]],
          [[type], [3]],
        ],
      );

      for (const shelf of definition.stations.filter(
        /** 同时验证货架原站位顺序与各自明确的原注视点数量。 */
        (station) => station.kind === 'shelf',
      )) {
        assert.equal(shelf.customerSlots.length, shelf.lookAtPoints.length);
        assert.equal(shelf.stock, 0, '正式资源不能注入测试库存');
      }
    },
  );

  test(
    `${number} 顾客实际预约原零号收银槽，并且远槽不能提前开始结账`,
    /** 夹具只开放原柜台并建立带商品顾客，使用真实排队和就位校验执行行为回归。 */
    () => {
      const definition = resource(number, 'level-definition');
      const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

      const cashier = game.state.stations.find(
        /** 查找与原模型绑定的柜台，不创建测试替代收银设施。 */
        (station) => station.kind === 'cashier',
      );

      cashier.active = true;

      const customer = {
        id: 'queue-native-fixture',
        x: cashier.queueSlots[2].x,
        z: cashier.queueSlots[2].z,
        basket: [number === '13' ? 'zucchini' : 'tomato'],
        phase: 'browse',
        path: [],
        yaw: 0,
      };

      game.state.customers = [customer];
      game._queue(customer);
      assert.equal(customer.cashier, cashier.id);
      assert.equal(customer.queueSlot, 0);
      near(customer.target.x, cashier.queueSlots[0].x);
      near(customer.target.z, cashier.queueSlots[0].z);
      assert.equal(!!game._cashierReady(cashier), false);
      customer.x = cashier.queueSlots[0].x;
      customer.z = cashier.queueSlots[0].z;
      assert.equal(game._cashierReady(cashier), customer);
      assert(game._pay(cashier));
      assert.equal(cashier.checkout.customerId, customer.id);
    },
  );
}

test(
  '参考关卡采用原商品售价配额、三原料配方和原退出道路坐标',
  /** 直接防止本地试玩售价、统一配额、测试库存或被边界截断的出口重新进入生产资源。 */
  () => {
    const portrait = resource('03', 'level-definition');
    const cross = resource('13', 'level-definition');

    assert.deepEqual(
      [portrait.productCatalog.orange.price, portrait.productCatalog.orangeJuice.price],
      [1, 3],
    );

    for (const [product, price, quota] of [
      ['tomato', 1, 6],
      ['sauce', 3, 4],
      ['cheese', 1, 5],
      ['zucchini', 1, 6],
      ['olive', 1, 6],
      ['oliveOil', 3, 4],
      ['ratatouille', 4, 4],
    ]) {
      assert.equal(cross.productCatalog[product].price, price, product);
      assert.equal(cross.productCatalog[product].demandQuota, quota, product);
    }

    const oven = cross.stations.find(
      /** 三料烤箱保持当前店的真实产物与原料，不使用首店或大店的双料机器配置。 */
      (station) => station.id === 'restored-Machine_Oven_Ratatouille',
    );

    assert.deepEqual(oven.recipe, { zucchini: 1, tomato: 1, olive: 1 });
    assert.equal(oven.duration, 7);
    const anchors = resource('13', 'world-ui-anchors');

    assert.deepEqual(Object.keys(anchors.inputs[oven.id]).sort(), ['olive', 'tomato', 'zucchini']);
    assert(anchors.maxSlots.player.sourcePath.startsWith('PLAYER/Player_Chef/'));
    assert.equal(Object.keys(anchors.jobs).length, cross.jobs.length);

    for (const job of cross.jobs) {
      const anchor = anchors.jobs[job.id];

      assert.equal(anchor.sourceAsset, 'sharedassets4.assets');
      assert.equal(anchor.sourceTransformId, 71);
      assert.equal(anchor.slotKind, 'requirementTextSlot');
      near(anchor.x, job.x + 0.800000011920929);
      near(anchor.y, (job.y || 0) + 8);
      near(anchor.z, job.z - 2);
    }

    const exits = [138.57476229829064, 157.07481140222143, 152.07496224013516, 164.87488219213634];

    for (const [index, exit] of cross.customerExits.entries()) near(exit.z, exits[index]);

    assert(cross.navigation.bounds.maxZ > Math.max(...exits));
  },
);

test(
  '两个原版开局保留真实付费解锁和人口激活，零跨店钱包不预开设施或赠送库存',
  /** 真实 Game 从原第一建设点启动，显式补测试费用后仅打开柜台，防止回退全开放试玩。 */
  () => {
    for (const [number, firstId, cost, stages, jobs, customers] of [
      ['03', 'Mat_Activate_CashierDesk', 140, 30, 5, 7],
      ['13', 'build-CashierDesk', 3200, 27, 6, 5],
    ]) {
      const definition = resource(number, 'level-definition');
      const game = new Game({ levelDefinition: definition });

      assert.equal(definition.stages.length, stages);
      assert.equal(definition.jobs.length, jobs);
      assert.equal(definition.customerActivationSlots.length, customers);
      assert.equal(definition.simulation.maxCustomers, null);
      assert.equal(game.state.money, 0);
      assert.equal(game.state.initialCash.length, 0);
      assert.equal(game.state.customers.length, 0);

      assert.equal(
        game.state.stations.filter(
          /** 原新局所有设施均由原付费链激活，不能只在 Editor 隐藏而经营层仍预开。 */
          (station) => station.active || station.unlocked,
        ).length,
        0,
      );

      const available = game.unlocks.filter(
        /** 仅原收银建设节点可作为开局，其他横向分支必须等待其实际前置。 */
        (stage) => stage.available,
      );

      assert.deepEqual(
        available.map(
          /** 对照原版首地贴的稳定身份与费用，不把后期店独立钱包差额改成廉价建设。 */
          (stage) => [stage.id, stage.cost],
        ),
        [[firstId, cost]],
      );

      assert.equal(game.unlock(firstId), false);
      game.state.money = cost;
      assert(game.unlock(firstId));
      assert.equal(game.state.money, 0);

      assert.deepEqual(
        game.state.stations
          .filter(
            /** 第一次付费只激活这张店自己的收银设施，不能连带开放货架和生产线。 */
            (station) => station.active,
          )
          .map(
            /** 按原设施类型比较，避免依赖本地还原名称。 */
            (station) => station.kind,
          ),
        ['cashier'],
      );

      assert.equal(game.state.customers.length, 0);

      for (const slot of definition.customerActivationSlots)
        assert(
          definition.stages.some(
            /** 每个人口名额都必须追溯到当前店真实激活阶段，出生入口数量不决定人口。 */
            (stage) => stage.id === slot.stage,
          ),
        );
    }
  },
);
