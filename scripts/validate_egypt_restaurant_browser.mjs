import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { YiquanFlowDriver } from '../gameplay/yiquan-flow-driver.ts';
import { EgyptVideoFlowDriver } from '../gameplay/egypt-video-flow-driver.ts';
import { EgyptRestaurantFlowDriver } from '../gameplay/egypt-restaurant-flow-driver.ts';

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const output = new URL('../temp/egypt-restaurant/browser/', import.meta.url);
const url = new URL(process.env.MINIMART_TEST_URL || 'http://127.0.0.1:7457/');

if (!url.searchParams.has('scene'))
  url.searchParams.set('scene', '47fc49fd-c89c-4ddb-8d07-a415f1a7395e');

url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('run', 'restaurant-browser-' + Date.now());
const report = { passed: false, url: url.href, errors: [], network: [], screenshots: [] };

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  hasTouch: true,
});

const page = await context.newPage();

page.on(
  'pageerror',
  /** 真浏览器异常单独记录，渲染出画面不能掩盖逻辑错误。 */
  (error) => report.errors.push(error.stack || String(error)),
);

page.on(
  'console',
  /** 保留Cocos资源与着色器错误，确保完整浏览器运行没有隐藏失败。 */
  (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  },
);

page.on(
  'response',
  /** 收集全部失败资源，只有自动站点图标不属于游戏包体验收。 */
  (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ url: response.url(), status: response.status() });
  },
);

page.on(
  'requestfailed',
  /** 连接中断没有HTTP响应，也要保留实际资源地址，不能被空network数组掩盖。 */
  (request) =>
    report.network.push({
      url: request.url(),
      error: request.failure()?.errorText,
    }),
);

await fs.mkdir(output, { recursive: true });

/** 同时等待真实游戏、作者场景和玩家渲染实例，不把空页面当启动完成。 */
async function ready() {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (report.errors.length) throw new Error('浏览器启动错误：' + report.errors[0]);

    const loaded = await page.evaluate(
      /** 只接受第二章所在的视频独立关卡，启动错误在下一轮立即上报。 */
      () =>
        window.__mm?.ready &&
        window.__mm.sceneInfo.id === 'unity-egypt1201-video' &&
        window.__mm.sceneView.actorRenderer.actors.has('player'),
    );

    if (loaded) return;

    await page.waitForTimeout(1000);
  }

  throw new Error('餐馆浏览器启动超过120秒');
}

/** 先同步真实WebGL和世界气泡，再截取本轮浏览器画面，餐区摄影只改变镜头。 */
async function screenshot(name, restaurantOverview = false) {
  await page.evaluate(
    /** 使用现有相机接口摄影，不移动玩家或写经营状态。 */
    async (overview) => {
      const c = window.__mm;
      const g = c.simulation;

      c.sceneView.sync(g.state, g);
      c.unlockCamera.clear();

      const target = overview ? { x: -40, z: 5, y: 0 } : g.state.player;

      c.cameraRig.update(target, overview ? 65 : c.zoom, false);
      c.cameraRig.camera.camera.update(true);
      c.hud.update(g.state, g);
      c.lateUpdate();

      await new Promise(
        /** 等待两帧，让真实画布提交和DOM世界投影都完成。 */
        (resolve) =>
          requestAnimationFrame(
            /** 第一帧刷新相机缓存，第二帧截取稳定画面。 */
            () => {
              c.cameraRig.camera.camera.update(true);
              c.lateUpdate();
              requestAnimationFrame(resolve);
            },
          ),
      );
    },
    restaurantOverview,
  );

  await page.screenshot({ path: new URL(name, output).pathname });
  report.screenshots.push(name);
}

/** 只读整个保存作者层级，记录地图模型确实按阶段显隐且不是运行时空配置。 */
async function authoredState() {
  return page.evaluate(
    /** 保留节点层级激活状态和组件身份，验证原生作者节点真实存在。 */
    () => {
      const c = window.__mm;
      const root = c.levelAuthoring.node;
      const components = root.getComponentsInChildren('RestaurantAuthoring');
      const meshes = [];

      /** 不跳过隐藏对象，冷启动才能验证未来资源真正不可见。 */
      const visit = (node) => {
        if (/餐馆|鸡窝|番茄|加工|餐桌|门洞|西.*门/.test(node.name))
          meshes.push({
            name: node.name,
            active: node.active,
            activeInHierarchy: node.activeInHierarchy,
            children: node.children.length,
            renderers: node.getComponentsInChildren('cc.MeshRenderer').length,
          });

        for (const child of node.children) visit(child);
      };

      visit(root);
      const author = components[0];

      /** 同时记录各设施与桌面动态对象，区分作者完整存在和运行真实显隐。 */
      const nodes = (entries) =>
        (entries || []).filter(Boolean).map(
          /** 网格所属原生节点的层级激活值直接反映本次场景是否仍然可见。 */
          (node) => ({
            name: node.name,
            active: node.active,
            activeInHierarchy: node.activeInHierarchy,
            position: [node.worldPosition.x, node.worldPosition.y, node.worldPosition.z],
          }),
        );

      return {
        authorCount: components.length,
        stages: [...c.simulation.state.unlockedStages],
        customers: c.simulation.state.customers
          .filter(
            /** 拍到逃单或外带时同步保存顾客的真实支付生命周期。 */
            (customer) => customer.restaurant,
          )
          .map(
            /** 角色位置、餐盘和金额来自模拟权威状态，不从标签文字反推。 */
            (customer) => ({
              id: customer.id,
              phase: customer.phase,
              x: customer.x,
              z: customer.z,
              takeaway: customer.restaurantTakeaway,
              escaped: customer.restaurantEscaped,
              pending: customer.pendingRestaurantPayment,
              paid: customer.restaurantPaymentCreated,
              basket: [...customer.basket],
              speed: customer.speed,
              baseSpeed: customer.restaurantBaseSpeed,
            }),
          ),
        visibleLabels: [...c.labelNodes.values()]
          .filter(
            /** 只记录当前真实可见的气泡，不把已隐藏缓存算作同屏提示。 */
            (entry) => entry.visible,
          )
          .map(
            /** DOM文字与角色快照一同保留，逃单不能显示成满意离店。 */
            (entry) => entry.el.textContent,
          ),
        facilities: nodes([
          author?.kitchenNode,
          author?.fieldNode,
          ...(author?.coopNodes || []),
          ...(author?.tableNodes || []),
        ]),
        meals: nodes(author?.mealNodes),
        trash: nodes(author?.trashNodes),
        entrance: nodes([author?.entranceNode, author?.spawnPoint, author?.exitPoint]),
        cash: nodes([author?.cashNode]),
        bin: nodes([author?.trashBinNode]),
        operationCues: nodes(author?.interactionCues),
        meshes,
      };
    },
  );
}

/** 只在验收读取真实DOM矩形，核对最终相机下顾客气泡确实没有盖住固定六处操作牌。 */
async function labelOverlaps() {
  return page.evaluate(
    /** 使用浏览器实际排版尺寸，独立于运行时避让算法的估算矩形。 */
    () => {
      const fixed = [];
      const customers = [];

      for (const [key, entry] of window.__mm.labelNodes) {
        if (!entry.visible || getComputedStyle(entry.el).display === 'none') continue;

        const rect = entry.el.getBoundingClientRect();

        if (!rect.width || !rect.height) continue;

        const item = {
          key,
          text: entry.el.textContent,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        };

        if (key.startsWith('interaction-cue:restaurant-')) fixed.push(item);

        if (key.startsWith('restaurant-customer:')) customers.push(item);
      }

      const overlaps = [];

      for (const customer of customers) {
        for (const sign of fixed) {
          const width = Math.min(customer.right, sign.right) - Math.max(customer.left, sign.left);
          const height = Math.min(customer.bottom, sign.bottom) - Math.max(customer.top, sign.top);

          if (width > 0.5 && height > 0.5)
            overlaps.push({ customer: customer.key, sign: sign.key, width, height });
        }
      }

      return { fixed, customers, overlaps };
    },
  );
}

try {
  await page.goto(url.href);
  await ready();

  await page.evaluate(
    /** 固定自然流程的模拟步长，关闭组件墙钟但保留正式事件和渲染订阅。 */
    (source) => {
      const c = window.__mm;

      c.enabled = false;
      c.inputController.cancel(false);
      c.unlockCamera.clear();
      c.simulation.reset();
      window.__restaurantDriver = (0, eval)(source);
      window.__restaurantCaptures = {};
      window.__restaurantTablePhases = [];
      c.sceneView.sync(c.simulation.state, c.simulation);
    },
    `(()=>{${YiquanFlowDriver.toString()};${EgyptVideoFlowDriver.toString()};` +
      `${EgyptRestaurantFlowDriver.toString()};return new EgyptRestaurantFlowDriver();})()`,
  );

  report.initialAuthoring = await authoredState();
  assert.equal(report.initialAuthoring.authorCount, 1, '须载入唯一持久餐馆作者组件');
  assert.equal(report.initialAuthoring.facilities.length, 9, '应保存田、厨房、三窝和四桌');

  assert(
    report.initialAuthoring.facilities.every(
      /** 第一章开局必须隐藏全部第二章经营模型，Editor中的可编辑存在不能变成提前开放。 */
      (entry) => !entry.activeInHierarchy,
    ),
    '第二章未解锁前全部设施必须真实隐藏',
  );

  report.geometry = await page.evaluate(
    /** 从正式编译定义读取真实工作区、桌距与生产上限，不用截图估算逻辑尺寸。 */
    () => {
      const g = window.__mm.simulation;
      const definition = g.levelDefinition.restaurant;
      const kitchen = g.station(definition.kitchenStationId);
      const areas = g.levelDefinition.interactionAreas[kitchen.id];

      return {
        cookSeconds: definition.cookSeconds,
        capacity: kitchen.capacity,
        width: kitchen.width,
        depth: kitchen.depth,
        tables: definition.tables.map(
          /** 桌子实际作者设施中心决定15×16分隔，不以座位点代替中心。 */
          (table) => ({ x: g.station(table.stationId).x, z: g.station(table.stationId).z }),
        ),
        zones: [...areas.input, ...areas.output].map(
          /** 三个输入/领取Mat分别求完整多边形范围，不能只比较站位中心。 */
          (area) => ({
            id: area.contactId,
            x1: Math.min(...area.corners.map(/** 区域左边界。 */ (point) => point.x)),
            x2: Math.max(...area.corners.map(/** 区域右边界。 */ (point) => point.x)),
            z1: Math.min(...area.corners.map(/** 区域下边界。 */ (point) => point.z)),
            z2: Math.max(...area.corners.map(/** 区域上边界。 */ (point) => point.z)),
          }),
        ),
      };
    },
  );

  assert.equal(report.geometry.cookSeconds, 12);
  assert.equal(report.geometry.capacity, 4);
  assert(Math.abs(report.geometry.width - 8.4) < 0.001);
  assert(Math.abs(report.geometry.depth - 3.5) < 0.001);

  const tableXs = [
    ...new Set(
      report.geometry.tables.map(
        /** 读取左右两列实际桌中心。 */
        (table) => table.x,
      ),
    ),
  ].sort(/** 横向数值排序。 */ (a, b) => a - b);

  const tableZs = [
    ...new Set(
      report.geometry.tables.map(
        /** 读取前后两排实际桌中心。 */
        (table) => table.z,
      ),
    ),
  ].sort(/** 纵向数值排序。 */ (a, b) => a - b);

  assert.equal(tableXs.length, 2);
  assert.equal(tableZs.length, 2);
  assert(Math.abs(tableXs[1] - tableXs[0] - 15) < 0.001);
  assert(Math.abs(tableZs[1] - tableZs[0] - 16) < 0.001);
  assert.equal(report.geometry.zones.length, 3);

  for (let first = 0; first < report.geometry.zones.length; first++) {
    const a = report.geometry.zones[first];

    assert(Math.abs(a.x2 - a.x1 - 3) < 0.001 && Math.abs(a.z2 - a.z1 - 3) < 0.001);

    for (const b of report.geometry.zones.slice(first + 1))
      assert(
        a.x2 <= b.x1 || b.x2 <= a.x1 || a.z2 <= b.z1 || b.z2 <= a.z1,
        '三个投料/领取区域不得重叠：' + a.id + '/' + b.id,
      );
  }

  await screenshot('01-initial-hidden.png', true);
  let result;

  for (let batch = 0; batch < 500; batch++) {
    result = await page.evaluate(
      /** 同一自然driver控制本地游戏，每帧仍由Game执行真实走路、库存和顾客状态变更。 */
      () => {
        const c = window.__mm;
        const g = c.simulation;
        const driver = window.__restaurantDriver;
        const captures = window.__restaurantCaptures;
        let capture = null;

        for (let frame = 0; frame < 120 && !driver.done; frame++) {
          driver.update(g, 0.05);
          g.update(0.05);
          c.sceneView.sync(g.state, g);
          const restaurant = g.state.restaurant;
          const kitchen = g.station(g.levelDefinition.restaurant.kitchenStationId);

          const candidates = [
            ['02-expanded', g.state.unlockedStages.includes('video-expansion')],
            ['03-backpack-tomato', g.state.player.inventory.includes('tomato')],
            ['04-backpack-egg', g.state.player.inventory.includes('egg')],
            ['05-cooking', kitchen?.processing],
            [
              '06-eating',
              restaurant?.tables.some(
                /** 以餐桌真实吃饭状态截图，不用库存有餐盘替代。 */
                (table) => table.phase === 'eating',
              ),
            ],
            [
              '07-dirty',
              restaurant?.tables.some(
                /** 第一轮真实离桌产生的垃圾必须留在原生桌面。 */
                (table) => table.phase === 'dirty',
              ),
            ],
            ['08-angry', driver.observedAngry],
            ['09-manual-cleaned', driver.firstManualCycle],
            [
              '12-takeaway',
              g.state.customers.some(
                /** 外带餐盘和待付款状态必须现场存在，不能只靠计数器补拍。 */
                (customer) => customer.restaurantTakeaway && customer.phase === 'restaurant-pay',
              ),
            ],
            [
              '13-escape',
              g.state.customers.some(
                /** 逃单是在真实付款点抽取并加速离场的角色。 */
                (customer) => customer.restaurantEscaped && customer.phase === 'restaurant-exit',
              ),
            ],
            [
              '14-discard',
              c.sceneView.interactionRenderer.transfers.some(
                /** 短弧只在真实逐件扣包后存在，截图要抓住实际飞行。 */
                (transfer) =>
                  transfer.kind === 'discard' &&
                  transfer.node.activeInHierarchy &&
                  transfer.progress > 0.15 &&
                  transfer.progress < 0.85,
              ),
            ],
          ];

          for (const [name, condition] of candidates) {
            if (!condition || captures[name]) continue;

            captures[name] = g.state.time;
            capture = name;

            break;
          }

          if (capture) break;
        }

        c.cameraRig.update(g.state.player, c.zoom, false);
        c.cameraRig.camera.camera.update(true);
        c.hud.update(g.state, g);
        c.lateUpdate();

        return {
          done: driver.done,
          time: g.state.time,
          mission: driver.mission,
          capture,
          money: g.state.money,
          restaurant: g.state.restaurant,
          milestones: driver.milestones,
        };
      },
    );

    if (result.capture) {
      report.captureStates ||= {};
      report.captureStates[result.capture] = await authoredState();

      await screenshot(
        result.capture + '.png',
        !['03-backpack-tomato', '04-backpack-egg', '05-cooking', '14-discard'].includes(
          result.capture,
        ),
      );

      if (['12-takeaway', '13-escape', '14-discard'].includes(result.capture)) {
        report.domOverlaps ||= {};
        report.domOverlaps[result.capture] = await labelOverlaps();

        assert.equal(
          report.domOverlaps[result.capture].fixed.length,
          6,
          '餐馆截图中固定六牌应真实可见',
        );

        assert.deepEqual(
          report.domOverlaps[result.capture].overlaps,
          [],
          '真实DOM矩形中顾客气泡不得遮挡固定操作牌',
        );
      }
    }

    if (result.done) break;
  }

  assert(result?.done, '真实浏览器自然流程必须完成餐馆全部建设与独立招聘');

  report.flow = await page.evaluate(
    /** 只读真实流程和完整事件，保留失败时可追溯的操作轨迹。 */
    () => ({
      milestones: window.__restaurantDriver.milestones,
      events: window.__restaurantDriver.events,
      history: window.__restaurantDriver.history,
      captures: window.__restaurantCaptures,
      firstChapter: window.__restaurantDriver.firstChapter.milestones,
      firstChapterEvents: window.__restaurantDriver.firstChapter.events,
      takeawayPaid: window.__restaurantDriver.takeawayPaid,
      discard: {
        count: window.__restaurantDriver.discarded,
        before: window.__restaurantDriver.discardBefore,
        after: window.__restaurantDriver.discardAfter,
        pauseBefore: window.__restaurantDriver.discardPauseBefore,
        pauseAfter: window.__restaurantDriver.discardPauseAfter,
      },
      unpaidLedger: window.__mm.simulation.state.restaurant.unpaidLedger,
      escapedCount: window.__mm.simulation.state.restaurant.escapedCount,
      definition: window.__mm.simulation.levelDefinition.restaurant,
    }),
  );

  assert(report.flow.captures['07-dirty'], '必须截图真实脏桌');
  assert(report.flow.captures['08-angry'], '必须验证脏桌阻塞后的等位愤怒');
  assert(report.flow.captures['09-manual-cleaned'], '必须验证手动清桌完成');

  assert(
    report.flow.captures['12-takeaway'] && report.flow.takeawayPaid,
    '外带顾客必须真实端餐走向入口并支付6金币',
  );

  assert(
    report.flow.captures['13-escape'] && report.flow.unpaidLedger.length >= 1,
    '真实默认随机必须出现逃单角色并留下未付账目',
  );

  assert(
    report.flow.captures['14-discard'] && report.flow.discard.count >= 3,
    '必须捕获逐件扣包后进入垃圾桶的真实短弧',
  );

  assert.equal(
    report.flow.discard.before.inventory.length - report.flow.discard.after.inventory.length,
    report.flow.discard.count +
      Object.values(report.flow.discard.after.lostProducts).reduce(
        /** 计入同一窗口老货物自然掉落，不能冒充垃圾桶丢弃。 */
        (sum, amount) => sum + amount,
        0,
      ) -
      Object.values(report.flow.discard.before.lostProducts).reduce(
        /** 历史掉落不计入本次垃圾操作。 */
        (sum, amount) => sum + amount,
        0,
      ),
    '逐件垃圾动画与真实扣包必须数量守恒',
  );

  assert.deepEqual(
    report.flow.discard.pauseAfter.inventory,
    report.flow.discard.pauseBefore.inventory,
    '离开垃圾桶输入区后背包必须停止减少',
  );

  assert(
    report.captureStates['13-escape'].visibleLabels.some(
      /** 确认真实可见红色逃单角色气泡，而不是happy通用离店表情。 */
      (text) => text.includes('逃单'),
    ),
  );

  assert.equal(
    report.flow.discard.after.money - report.flow.discard.before.money,
    report.flow.discard.after.earned -
      report.flow.discard.before.earned -
      (report.flow.discard.after.wages - report.flow.discard.before.wages) -
      (report.flow.discard.after.lostMoney - report.flow.discard.before.lostMoney),
    '计入同期拾币、工资和背负损失后，丢弃不能扣钱包金币',
  );

  assert.equal(
    report.flow.discard.after.cash - report.flow.discard.before.cash,
    report.flow.discard.after.revenue -
      report.flow.discard.before.revenue -
      (report.flow.discard.after.earned - report.flow.discard.before.earned) -
      (report.flow.discard.after.stolen - report.flow.discard.before.stolen) +
      (report.flow.discard.after.dropped - report.flow.discard.before.dropped),
    '垃圾桶不得改变扣除同期正常营业后的现金池',
  );

  assert(
    report.captureStates['07-dirty'].trash.some(
      /** 脏桌须有真实桌面垃圾，而不仅是模拟phase改变。 */
      (entry) => entry.activeInHierarchy,
    ),
    '顾客离桌后桌上垃圾模型必须真实显示',
  );

  assert(
    report.captureStates['06-eating'].meals.some(
      /** 吃饭时餐盘必须在桌面实际可见，不用顾客气泡代替食物。 */
      (entry) => entry.activeInHierarchy,
    ),
    '送餐后桌上必须真实出现大餐',
  );

  report.expandedAuthoring = await authoredState();
  assert.equal(report.expandedAuthoring.operationCues.length, 6, '六处原生操作区都必须持久保存');

  assert(
    report.expandedAuthoring.operationCues.every(
      /** 六个标记应在本章开放后真实显示，不是仅在作者数组中登记。 */
      (entry) => entry.activeInHierarchy,
    ),
  );

  await screenshot('10-four-tables-three-jobs.png', true);

  report.continuation = await page.evaluate(
    /** 先零输入观察实际罢工，再只用普通寻路收款和发薪验证三岗恢复生产。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const driver = window.__restaurantDriver;
      const idleEventStart = driver.events.length;

      g.cancelMove();

      for (let frame = 0; frame < 2400; frame++) {
        g.update(0.05);

        if (frame % 4 === 0) c.sceneView.sync(g.state, g);
      }

      const resting = g.state.workers
        .filter(
          /** 记录餐厅实际罢工员工，禁止用已招聘代表永远自动工作。 */
          (worker) => worker.id.startsWith('worker-restaurant-') && worker.fatigue?.resting,
        )
        .map(
          /** 五循环和二十币仍读取正式岗位状态，不修改配置来缩短验收。 */
          (worker) => ({
            id: worker.id,
            cycles: worker.fatigue.cycles,
            wage: worker.fatigue.wage,
            paid: worker.fatigue.paid,
            totalCycles: worker.fatigue.totalCycles,
          }),
        );

      for (let frame = 0; frame < 100; frame++) g.update(0.05);

      const stable = resting.every(
        /** 再观察五秒确认休息期间没有继续完成工作循环。 */
        (worker) =>
          g.state.workers.find(
            /** 通过原岗位标识核对真实循环总数。 */
            (entry) => entry.id === worker.id,
          ).fatigue.totalCycles === worker.totalCycles,
      );

      const idleEvents = driver.events.slice(idleEventStart);
      const before = g.state.restaurant.served;
      const eventStart = driver.events.length;
      const historyStart = driver.history.length;

      driver.mission = null;

      for (let frame = 0; frame < 9600; frame++) {
        driver.maintain(g, 0.05);
        g.update(0.05);

        if (frame % 4 === 0) c.sceneView.sync(g.state, g);
      }

      return {
        seconds: 480,
        playerCommands: driver.history.length - historyStart,
        zeroInput: { seconds: 125, playerCommands: 0, resting, stable, events: idleEvents },
        servedBefore: before,
        servedAfter: g.state.restaurant.served,
        events: driver.events.slice(eventStart),
      };
    },
  );

  assert(report.continuation.zeroInput.resting.length > 0, '停手后必须观察到餐厅五循环罢工');
  assert(report.continuation.zeroInput.stable, '罢工员工不得继续完成循环');

  assert(
    report.continuation.zeroInput.resting.every(
      /** 观察窗口必须使用用户确定的正式五循环、二十币工资。 */
      (worker) => worker.cycles === 5 && worker.wage === 20,
    ),
  );

  assert(
    report.continuation.servedAfter >= report.continuation.servedBefore + 3,
    '浏览器中玩家真实走近发薪后三岗必须恢复至少三单',
  );

  assert(
    report.continuation.events.some(
      /** 恢复经营必须有真实投币事件，不能靠测试注资或重置疲劳。 */
      (event) => event.type === 'worker-wage-payment',
    ) &&
      report.continuation.events.some(
        /** 实际收齐金币后要看到解除疲劳的正式事件。 */
        (event) => event.type === 'worker-fatigue-resumed',
      ),
  );

  assert(
    report.continuation.events.some(
      /** 厨师必须在真实员工工作位重新开单。 */
      (event) =>
        event.type === 'restaurant-cook-start' && event.operatorId === 'worker-restaurant-chef',
    ),
  );

  for (const product of ['tomato', 'egg'])
    assert(
      report.continuation.events.some(
        /** 两路原料都必须由搬运员在发薪后的持续经营中实际投料。 */
        (event) =>
          event.type === 'input' &&
          event.from === 'worker-restaurant-porter' &&
          event.product === product,
      ),
    );

  assert(
    report.continuation.events.some(
      /** 服务员必须真实送餐和清桌，恢复一单不能代替循环验证。 */
      (event) => event.type === 'restaurant-served' && event.from === 'worker-restaurant-waiter',
    ) &&
      report.continuation.events.some(
        /** 清理采用独立完成事件，避免只有已有餐盘送完就算闭环。 */
        (event) =>
          event.type === 'restaurant-cleaned' && event.operatorId === 'worker-restaurant-waiter',
      ),
  );

  report.viewports = [];

  for (const size of [
    { width: 1280, height: 800 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(200);
    await screenshot(`11-viewport-${size.width}x${size.height}.png`, true);

    const viewport = await page.evaluate(
      /** 同时读取真实画布、CSS显示范围、DPR和相机aspect，不只看CSS是否铺开。 */
      () => {
        const canvas = document.querySelector('canvas');
        const rect = canvas.getBoundingClientRect();

        return {
          width: innerWidth,
          height: innerHeight,
          dpr: devicePixelRatio,
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          rectWidth: rect.width,
          rectHeight: rect.height,
          aspect: window.__mm.camera.camera.aspect,
        };
      },
    );

    assert(Math.abs(viewport.aspect - viewport.canvasWidth / viewport.canvasHeight) < 0.01);
    assert(Math.abs(viewport.canvasWidth - viewport.rectWidth * viewport.dpr) <= 2);
    assert(Math.abs(viewport.canvasHeight - viewport.rectHeight * viewport.dpr) <= 2);
    report.viewports.push(viewport);
  }

  report.persistence = await page.evaluate(
    /** 真浏览器调用正式序列化和load入口，原料、脏桌与未领取金币须原样保存。 */
    () => {
      const g = window.__mm.simulation;

      /** 仅提取会发生吞料或重复发钱的权威数据，不包含允许重新寻路的临时路径。 */
      const snapshot = () => {
        const kitchen = g.station(g.levelDefinition.restaurant.kitchenStationId);

        return {
          money: g.state.money,
          checkoutRevenue: g.state.checkoutRevenue,
          restaurant: JSON.parse(JSON.stringify(g.state.restaurant)),
          inventory: [...g.state.player.inventory],
          restaurantCustomers: g.state.customers
            .filter(
              /** 读档保留实际外带餐盘和待付款、已付款、逃单标记。 */
              (customer) => customer.restaurant,
            )
            .map(
              /** 只比对经营权威字段，恢复路径允许根据保存作者布局重新计算。 */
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
          cash: JSON.parse(JSON.stringify(g.state.cashPickups)),
          kitchen: {
            stock: kitchen.stock,
            inputs: JSON.parse(JSON.stringify(kitchen.inputs)),
            processing: kitchen.processing,
            processingProgress: kitchen.processingProgress,
          },
        };
      };

      const before = snapshot();
      const loaded = g.load(JSON.parse(g.serialize()));
      const after = snapshot();

      return { loaded, before, after };
    },
  );

  assert(report.persistence.loaded);
  assert.deepEqual(report.persistence.after, report.persistence.before);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;

  await page.screenshot({ path: new URL('failure.png', output).pathname }).catch(
    /** 页面崩溃时保留原失败原因，不能让补拍失败覆盖首个错误。 */
    () => {},
  );
} finally {
  await fs.writeFile(new URL('verification.json', output), JSON.stringify(report, null, 2));
  let timer;

  const closed = await Promise.race([
    browser.close().then(/** 正常关闭后允许脚本自行退出。 */ () => true),
    new Promise(
      /** 浏览器已退出但关闭协议悬挂时，不阻塞已写盘的验收结果。 */ (resolve) => {
        timer = setTimeout(
          /** 只结束当前验收等待，不操作其他浏览器。 */ () => resolve(false),
          15000,
        );
      },
    ),
  ]);

  clearTimeout(timer);
  report.browserCleanup = closed ? 'closed' : 'close-protocol-timeout';
  await fs.writeFile(new URL('verification.json', output), JSON.stringify(report, null, 2));
}

console.log(
  JSON.stringify({
    passed: report.passed,
    failure: report.failure,
    errors: report.errors,
    network: report.network,
    screenshots: report.screenshots,
    milestones: report.flow?.milestones,
    continuation: report.continuation && {
      servedBefore: report.continuation.servedBefore,
      servedAfter: report.continuation.servedAfter,
    },
  }),
);

// 功能失败保留非零结果，只清理当前验收进程的残余协议句柄。
if (report.browserCleanup === 'close-protocol-timeout') process.exit(process.exitCode || 0);
