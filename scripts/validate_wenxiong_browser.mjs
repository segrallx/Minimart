// 在独立浏览器存档中验收本地完整 HTML 包，经营动作仍由真实寻路、采集、交付和付款推进。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { WenxiongFlowDriver } from '../gameplay/wenxiong-flow-driver.ts';

const require = createRequire(import.meta.url);

const dependency =
  process.env.MINIMART_PLAYWRIGHT ||
  path.join(
    homedir(),
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
  );

const { chromium } = require(dependency);
const url = process.env.MINIMART_TEST_URL || 'http://127.0.0.1:8769/?scene=wenxiong1';

const output =
  process.env.MINIMART_TEST_OUTPUT ||
  new URL('../fidelity-audit/editor/', import.meta.url).pathname;

await fs.mkdir(output, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

const page = await context.newPage();
const errors = [];
const network = [];

page.on(
  'pageerror',
  /** 收集真实运行异常，不能只以加载进度消失判断成功。 */
  (error) => errors.push(error.message),
);

page.on(
  'console',
  /** 保留游戏或资源系统报告的错误，普通图形兼容警告不升级为失败。 */
  (message) => {
    if (message.type() === 'error') errors.push(message.text());
  },
);

page.on(
  'response',
  /** 全部脚本及资源必须可访问，避免只打开了 HTML 首页。 */
  (response) => {
    if (response.status() >= 400)
      network.push({
        status: response.status(),
        url: response.url(),
      });
  },
);

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  await page.waitForFunction(
    /** 等待当前场景和资源真正就绪。 */
    () => window.__mm?.ready,
    null,
    { timeout: 60000 },
  );

  const initial = await page.evaluate(
    /** 检查构建包采用已保存的简单依赖和作者点位，辅助标记不进入游玩画面。 */
    () => {
      const component = window.__mm;
      const game = component.simulation;

      return {
        scene: component.sceneInfo.id,
        money: game.state.money,
        jobs: game.levelDefinition.jobs,
        openingOrders: game.levelDefinition.customerDemand.openingOrders,
        activationSlots: game.levelDefinition.customerActivationSlots,
        customerSpawnMinDistance: game.config.customerSpawnMinDistance,
        customerMinDistance: game.config.customerMinDistance,
        customerExitRadius: game.config.customerExitRadius,
        maxCustomers: game.config.maxCustomers,
        stages: game.levelDefinition.stages.map(
          /** 直接记录实际经营层的前置，不能只看基础 JSON。 */
          (stage) => ({
            id: stage.id,
            requires: stage.requires,
            cost: stage.cost,
            x: stage.x,
            z: stage.z,
          }),
        ),
        hiddenMarkers: component.levelAuthoring.editorOnlyNodes.every(
          /** 原生作者节点仍保留，只有其专属显示标记隐藏。 */
          (node) => !node.activeInHierarchy,
        ),
        shelfPoints: game.station('Shelf02_Tomato').customerSlots,
        queuePoints: game.station('CashierDesk2').queueSlots,
        player: { x: game.state.player.x, z: game.state.player.z },
      };
    },
  );

  assert.equal(initial.scene, 'wenxiong1');
  assert.equal(initial.money, 20);
  assert.equal(initial.customerSpawnMinDistance, 4.2);

  assert.deepEqual(
    initial.jobs.map(/** 四岗位按穿插顺序保留各自分区身份。 */ (job) => job.id),
    ['cashier', 'shelver', 'cashierRight', 'shelverRight'],
  );

  assert.equal(initial.openingOrders.length, 10);

  for (const order of initial.openingOrders) {
    assert.deepEqual(order.types, [1]);
    assert.deepEqual(order.required, [2]);
  }

  assert.deepEqual(
    initial.activationSlots.map(
      /** 首架三客错峰、二田补至四客；右区双客等待完整供应链。 */ (slot) => slot.stage,
    ),
    ['tomatoShelf', 'secondHarvest', 'milkSource', 'tomatoShelf', 'tomatoShelf', 'milkSource'],
  );

  assert.equal(initial.hiddenMarkers, true);
  assert.equal(initial.customerMinDistance, 4.2);
  assert.equal(initial.customerExitRadius, 4.2);
  assert.equal(initial.maxCustomers, 6);
  assert.equal(initial.shelfPoints.length, 3);
  assert.equal(initial.queuePoints.length, 3);

  const paidSequence = [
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

  for (const [index, key] of paidSequence.entries()) {
    const definition = key.startsWith('job:')
      ? initial.jobs.find(
          /** 招聘使用独立前缀，避免误读同名建设。 */ (job) => job.id === key.slice(4),
        )
      : initial.stages.find(/** 读取真实构建中的建设前置。 */ (stage) => stage.id === key);

    assert.equal(definition.requires[0], index ? paidSequence[index - 1] : 'base');
  }

  const touch = await context.newCDPSession(page);

  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 100, y: 650 }],
  });

  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 180, y: 650 }],
  });

  await page.waitForTimeout(350);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  const movement = await page.evaluate(
    /** 使用正常触控后的实际玩家位置验证输入，没有用传送替代移动。 */
    () => ({ x: window.__mm.simulation.state.player.x, z: window.__mm.simulation.state.player.z }),
  );

  assert(Math.hypot(movement.x - initial.player.x, movement.z - initial.player.z) > 0.5);
  await page.screenshot({ path: path.join(output, 'local-html-mobile.png') });

  const sizes = [];

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(200);

    const size = await page.evaluate(
      /** 同时核对物理画布和相机比例，避免外壳拉伸掩盖旋转失真。 */
      () => ({
        width: innerWidth,
        height: innerHeight,
        canvas: [document.querySelector('canvas').width, document.querySelector('canvas').height],
        aspect: window.__mm.camera.camera.aspect,
      }),
    );

    assert.deepEqual(size.canvas, [viewport.width * 2, viewport.height * 2]);
    assert(Math.abs(size.aspect - viewport.width / viewport.height) < 0.001);
    sizes.push(size);
  }

  await page.setViewportSize({ width: 1280, height: 720 });

  await page.evaluate(
    /** 仅在独立 QA 内加速同一模拟；不增加资金、库存或直接开放设施。 */
    (driverSource) => {
      const component = window.__mm;
      const game = component.simulation;

      component.enabled = false;
      window.__localDriver = new ((0, eval)(`(${driverSource})`))();
      window.__localSales = [];
      window.__localOpening = {};
      window.__localMinDistance = Infinity;
      window.__localPadEvents = [];
      const original = game.onEvent;

      game.onEvent =
        /** 继续执行原有事件，再记录实际购买、排队及所属柜台。 */
        (event) => {
          original(event);

          if (event.type === 'sale')
            window.__localSales.push({
              group: event.from.customerGroupId,
              cashier: event.to.id,
            });

          if (['unlock', 'hire'].includes(event.type))
            window.__localPadEvents.push({
              key: event.type === 'hire' ? `job:${event.jobId}` : event.stageId,
              time: event.time,
            });
        };
    },
    WenxiongFlowDriver.toString(),
  );

  let result;
  let restored = false;
  let openingFrameCaptured = false;

  for (let batch = 0; batch < 240; batch++) {
    result = await page.evaluate(
      /** 顾客、生产和收银持续使用游戏状态机，仅批量推进正常时间步。 */
      () => {
        const component = window.__mm;
        const game = component.simulation;
        const driver = window.__localDriver;

        for (let step = 0; step < 250 && !driver.done; step++) {
          driver.update(game, 0.05);
          game.update(0.05);

          for (let index = 0; index < game.state.customers.length; index++) {
            const customer = game.state.customers[index];

            for (const other of game.state.customers.slice(index + 1)) {
              const distance = Math.hypot(customer.x - other.x, customer.z - other.z);

              window.__localMinDistance = Math.min(window.__localMinDistance, distance);

              if (distance < game.config.customerMinDistance - 1e-6)
                throw new Error(`顾客重叠：${customer.id}/${other.id} 净距${distance}`);
            }
          }

          for (const customer of game.state.customers)
            if (customer.authoredDemandId?.startsWith('opening-'))
              window.__localOpening[customer.authoredDemandIndex] ||= structuredClone(
                customer.demand,
              );

          const paidPads = [...game.unlocks, ...game.jobs].filter(
            /** 建设和四次招聘共用串行付款队列，每次仅有一个收费目标。 */
            (pad) => pad.visible && !pad.complete,
          );

          if (paidPads.length > 1) throw new Error('建设或招聘同时显露多块收费地贴');

          if (
            game.state.workers.length > 4 ||
            new Set(game.state.hired).size !== game.state.hired.length
          )
            throw new Error('岗位被重复招聘或重复产生员工');
        }

        component.sceneView.sync(game.state, game);
        component.cameraRig.update(game.state.player, component.zoom, true);
        component.hud.update(game.state, game);
        component.lateUpdate();

        return {
          done: driver.done,
          time: game.state.time,
          money: game.state.money,
          served: game.state.served,
          customerCount: game.state.customers.length,
          unlocked: [...game.state.unlockedStages],
          hired: [...game.state.hired],
          workers: game.state.workers.map(
            /** 每个付费岗位必须对应真实员工。 */ (worker) => ({
              jobId: worker.jobId,
              role: worker.role,
            }),
          ),
          tasks: game.deliveryTasks.map(
            /** 以实际消耗商品得到的提交数量作为通关证据。 */
            (task) => ({ id: task.id, delivered: task.delivered }),
          ),
          history: driver.history.slice(-3),
          minimumDistance: window.__localMinDistance,
          padEvents: window.__localPadEvents,
        };
      },
    );

    if (
      !openingFrameCaptured &&
      result.customerCount >= 3 &&
      !result.unlocked.includes('secondHarvest')
    ) {
      await page.screenshot({ path: path.join(output, 'local-html-opening-three.png') });
      openingFrameCaptured = true;
    }

    if (!restored && result.unlocked.includes('milk')) {
      const reload = await page.evaluate(
        /** 中途使用同一正式序列化入口读回，继续验证新布局与经营进度共存。 */
        () => {
          const game = window.__mm.simulation;
          const before = game.state.money;
          const ok = game.load(JSON.parse(game.serialize()));

          window.__localDriver.mission = null;

          return { ok, before, after: game.state.money };
        },
      );

      assert(reload.ok);
      assert.equal(reload.before, reload.after);
      restored = true;
    }

    if (result.done) break;
  }

  assert(result.done, JSON.stringify(result));
  assert(restored);
  assert.deepEqual(result.hired, ['cashier', 'shelver', 'cashierRight', 'shelverRight']);
  assert.equal(result.workers.length, 4);

  assert.deepEqual(
    result.tasks.map(
      /** 三种提交均需实际交满，不以 UI 完成状态替代商品计数。 */
      (task) => task.delivered,
    ),
    [5, 5, 5],
  );

  const sales = await page.evaluate(
    /** 读取真实收银完成记录，验证顾客没有越区结算。 */
    () => window.__localSales,
  );

  const openingOrders = await page.evaluate(
    /** 读取十份实际分配过的订单，配置正确不能代替运行时真实消费。 */
    () => window.__localOpening,
  );

  assert.deepEqual(
    Object.keys(openingOrders).map(Number),
    Array.from(
      { length: 10 },
      /** 开局前缀必须恰好消费零到九，读档不能重新开始。 */ (_, index) => index,
    ),
  );

  for (const demand of Object.values(openingOrders))
    assert.deepEqual(demand, [{ product: 'tomato', quantity: 2 }]);

  assert(sales.some(/** 左区必须实际发生交易。 */ (sale) => sale.cashier === 'CashierDesk2'));
  assert(sales.some(/** 右区必须实际发生交易。 */ (sale) => sale.cashier === 'CashierDesk'));

  for (const sale of sales)
    assert.equal(sale.cashier, sale.group === 'right' ? 'CashierDesk' : 'CashierDesk2');

  await page.screenshot({ path: path.join(output, 'local-html-completed.png') });
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);

  const report = {
    at: new Date().toISOString(),
    url,
    initial,
    movement,
    sizes,
    result,
    restored,
    sales: sales.length,
    openingOrders,
    errors,
    network,
  };

  await fs.writeFile(
    path.join(output, 'local-html-validation.json'),
    JSON.stringify(report, null, 2),
  );

  console.log(
    JSON.stringify({ passed: true, time: result.time, sales: sales.length, errors, network }),
  );
} finally {
  await context.close();
  await browser.close();
}
