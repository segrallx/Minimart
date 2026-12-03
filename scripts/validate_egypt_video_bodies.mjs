// 专项验证尸体真实库存、车辆入库、稳定消费及途中读档；旧包缺少协议时直接失败。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { YiquanFlowDriver } from '../gameplay/yiquan-flow-driver.ts';
import { EgyptVideoFlowDriver } from '../gameplay/egypt-video-flow-driver.ts';

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const output = new URL('../temp/egypt-video/bodies/', import.meta.url);
const url = new URL(process.env.MINIMART_TEST_URL || 'http://localhost:7457/');

if (!url.searchParams.has('scene'))
  url.searchParams.set('scene', '47fc49fd-c89c-4ddb-8d07-a415f1a7395e');

url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('run', 'body-supply-browser-' + Date.now());

const report = {
  passed: false,
  url: url.href,
  errors: [],
  network: [],
  screenshots: [],
  coverage: {
    natural: '正常开局、取布、割棉、招聘与长期经营，不注资或补库存',
    emptyFixture: '自然经营完成后载入守恒的空仓诊断存档，仅用于停工与恢复边界',
    photography: '仅将相机对准原生尸体仓库锚点，不传送或摆拍玩家',
  },
};

await fs.mkdir(output, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();

page.on(
  'pageerror',
  /** 记录本次真实页面异常，不能仅凭计数通过。 */ (error) => {
    report.errors.push(error.stack || String(error));
  },
);

page.on(
  'console',
  /** 控制台错误与浏览器异常采用相同失败出口。 */ (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  },
);

page.on(
  'response',
  /** 忽略可选图标，其余资源错误必须保留。 */ (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ status: response.status(), url: response.url() });
  },
);

/** 确认是真正的新增供给协议与持久车辆引用，避免误用旧release获得假阳性。 */
async function ready() {
  await page.waitForFunction(
    /** 等角色和作者场景就绪后立即检查版本能力，不把空画布当成可玩关卡。 */ () =>
      window.__mm?.ready && window.__mm.sceneView.actorRenderer.actors.has('player'),
    null,
    { timeout: 90000 },
  );

  return page.evaluate(
    /** 游戏时钟交由专项验收逐帧推进，仍保留真实经营与原生表现同步。 */ () => {
      const c = window.__mm;

      c.enabled = false;
      c.inputController.cancel(false);
      c.unlockCamera.clear();
      const g = c.simulation;
      const author = c.levelAuthoring.getRitualAuthoring();

      if (
        c.sceneInfo.id !== 'unity-egypt1201-video' ||
        !g.levelDefinition.ritual?.bodySupply ||
        !g.state.ritual?.bodyDelivery ||
        !author.bodyDeliveryCart ||
        !author.bodyDeliveryCargo ||
        author.queuedBodyModels.length !== 3
      )
        throw new Error('当前运行包缺少真实尸体库存/车辆作者协议，拒绝把旧包当新功能验收');

      return {
        scene: c.sceneInfo.id,
        saveKey: c.saveKey,
        bodySupply: g.levelDefinition.ritual.bodySupply,
        route: g.levelDefinition.ritual.bodyDeliveryRoute,
        bodyDeliverySeconds: g.ritualSystem.bodyDeliverySeconds,
      };
    },
  );
}

/** 在页面安装只读观测与正常行走驱动，事件链保留原订阅及完整配送业务ID。 */
async function install(reset) {
  await page.evaluate(
    /** 仅reset分支开始自然开局；重载分支保留真实恢复状态和全部累计库存。 */
    ({ source, reset }) => {
      const c = window.__mm;
      const g = c.simulation;

      if (reset) g.reset();

      if (!g.ritualSystem.state?.bodyDelivery) throw new Error('新局未初始化真实尸体配送状态');

      const driver = (0, eval)(source);

      driver.attach(g);
      const original = g.onEvent;
      const probe = { driver, events: [], samples: [], mode: reset ? 'natural' : 'autonomous' };

      window.__bodyProbe = probe;

      g.onEvent =
        /** 原表现照常接收事件，额外记录新配送字段，不使用会丢字段的driver精简日志。 */
        (event) => {
          original.call(g, event);

          if (event.type.startsWith('ritual-'))
            probe.events.push({
              type: event.type,
              time: event.time,
              serviceId: event.serviceId,
              deliveryId: event.deliveryId,
              amount: event.amount,
              queuedBodies: event.queuedBodies,
              bodyDelivered: event.bodyDelivered,
              bodyConsumed: event.bodyConsumed,
            });
        };

      /** 所有观测同时读取经营状态与已保存原生模型，不从配置数字伪造车辆位置。 */
      probe.sample = () => {
        const state = g.ritualSystem.state;
        const author = c.levelAuthoring.getRitualAuthoring();
        const cart = author.bodyDeliveryCart;
        const position = cart.worldPosition;

        const sample = {
          time: g.state.time,
          phase: state.phase,
          queued: state.queuedBodies,
          delivered: state.bodyDelivered,
          consumed: state.bodyConsumed,
          preloaded: state.bodyPreloadedAvailable,
          delivery: { ...state.bodyDelivery },
          cartVisible: cart.activeInHierarchy,
          cargoVisible: author.bodyDeliveryCargo.activeInHierarchy,
          cartPosition: [position.x, position.y, position.z],
          visibleQueue: author.queuedBodyModels.filter(
            /** 只统计实际激活层级中的原生人形，隐藏祖先下的active子节点不算可见。 */
            (node) => node.activeInHierarchy,
          ).length,
          supply: g.station(g.levelDefinition.ritual.supplyStationId).stock,
          pendingCash: g.ritualSystem.pendingCash,
          completed: state.completed,
          dispatched: state.dispatched,
          hired: [...g.state.hired],
        };

        probe.samples.push(sample);

        return sample;
      };

      /** 正常经营只发普通移动命令，三岗就绪后站在真实领钱点避免MAX干扰供给速率。 */
      probe.step = () => {
        if (probe.mode === 'natural' && !driver.done) driver.update(g, 0.05);

        if (probe.mode === 'autonomous' || (probe.mode === 'natural' && driver.done)) {
          const altar = g.station(g.levelDefinition.ritual.altarStationId);
          const target = altar.cashApproachPoint || altar.cashPoint;

          if (Math.hypot(g.state.player.x - target.x, g.state.player.z - target.z) > 0.3)
            if (!g.state.player.target) g.moveTo(target.x, target.z);
        }

        g.update(0.05);
        c.sceneView.sync(g.state, g);
        probe.sample();
      };

      /** 同步默认游戏相机和真实HUD，仅在截图时提交绘制，不推进额外经营时间。 */
      probe.render = () => {
        const point = g.levelDefinition.ritual.inboundPoint;

        c.allMap = false;
        c.cameraRig.update(point, c.zoom, false);
        c.cameraRig.camera.camera.update(true);
        c.hud.update(g.state, g);
        c.lateUpdate();
      };

      c.sceneView.sync(g.state, g);
      probe.render();
      probe.sample();
    },
    {
      source:
        `(()=>{${YiquanFlowDriver.toString()};${EgyptVideoFlowDriver.toString()};` +
        'return new EgyptVideoFlowDriver();})()',
      reset,
    },
  );
}

/** 图片来自当前真实帧；等待两帧只让WebGL提交，不手工合成车辆或仓库。 */
async function screenshot(name) {
  await page.evaluate(
    /** 检查截图时原生模型与相机均采用本次观测状态。 */ () =>
      new Promise(
        /** 两帧后截图，避免CPU批量推进后尚未提交新的WebGL画面。 */ (resolve) => {
          window.__bodyProbe.render();

          requestAnimationFrame(
            /** 第二个浏览器帧完成后交回截图调用。 */ () => requestAnimationFrame(resolve),
          );
        },
      ),
  );

  await page.screenshot({ path: new URL(name, output).pathname });
  report.screenshots.push(name);
}

/** 逐帧检查库存守恒和可见实物，吞尸体、重复到货、显示固定三具都会独立失败。 */
function assertSamples(samples, initialTotal, capacity) {
  assert(samples.length > 0);

  for (const sample of samples) {
    assert(Number.isInteger(sample.queued) && sample.queued >= 0 && sample.queued <= capacity);

    assert.equal(
      sample.queued + Number(sample.preloaded) + sample.consumed,
      initialTotal + sample.delivered,
      '库存、预载对象与累计消费必须守恒，t=' + sample.time,
    );

    assert.equal(sample.visibleQueue, sample.queued, '可见队列必须对应实际仓库库存');
    assert.equal(sample.cartVisible, sample.delivery.active, '车辆显隐必须对应真实在途状态');
    assert.equal(sample.cargoVisible, sample.delivery.active, '车上实物不得在未配送时残留');
  }
}

/** 每次到货只允许同一配送ID记一次，途中重载也不能补发相同载荷。 */
function assertUniqueArrivals(events) {
  const arrivals = events.filter(
    /** 完成入库才算到货，发车和服务开单都不能计入此集合。 */
    (event) => event.type === 'ritual-body-arrived',
  );

  assert(arrivals.length > 0, '必须实际观察到到货事件');

  assert.equal(
    new Set(arrivals.map(/** 业务ID跨存档保持稳定。 */ (event) => event.deliveryId)).size,
    arrivals.length,
    '同一配送ID不得重复到货',
  );

  for (const event of arrivals) assert.equal(event.amount, 1);
}

/** 关闭协议偶尔在Chrome退出后仍等待，限定清理时间而不改写真实功能验收结果。 */
async function closeBrowser() {
  let timer;

  try {
    return await Promise.race([
      browser.close().then(/** 正常关闭后允许Node自行退出。 */ () => true),
      new Promise(
        /** 此计时器只约束自动浏览器清理，不推进任何游戏时间。 */ (resolve) => {
          timer = setTimeout(
            /** 清理超时只结束本验收进程，不触碰其它Chrome会话。 */ () => resolve(false),
            15000,
          );
        },
      ),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

try {
  await page.goto(url.href);
  report.protocol = await ready();
  assert.equal(report.protocol.bodySupply.capacity, 3);
  assert.equal(report.protocol.bodySupply.initial, 2);
  assert(Math.abs(report.protocol.bodyDeliverySeconds - 5.2) < 1e-6);
  assert(report.protocol.route.length >= 2);
  await install(true);
  await screenshot('initial-two-bodies-plus-preloaded.png');

  report.departure = await page.evaluate(
    /** 自然经营中截取同一车辆的中途姿态，单次大步跳到到货不能通过此检查。 */ () => {
      const probe = window.__bodyProbe;

      for (let frame = 0; frame < 400; frame++) {
        probe.step();
        const sample = probe.samples.at(-1);

        if (sample.delivery.active && sample.delivery.progress > 0.25) return sample;
      }

      throw new Error('正常开局未出现可见中途车辆');
    },
  );

  await screenshot('first-cart-in-transit.png');

  report.natural = await page.evaluate(
    /** 从正常开局持续供料到三岗运行，再追加至少30次实际配送；不注资、不补布、不造尸体。 */ () => {
      const probe = window.__bodyProbe;
      const g = window.__mm.simulation;
      let autonomousAt = null;

      for (let frame = 0; frame < 18000; frame++) {
        probe.step();

        if (probe.driver.done && autonomousAt === null) autonomousAt = g.state.ritual.bodyDelivered;

        if (autonomousAt !== null && g.state.ritual.bodyDelivered >= autonomousAt + 30)
          return {
            autonomousAt,
            samples: probe.samples,
            events: probe.events,
            last: probe.samples.at(-1),
            milestones: probe.driver.milestones,
          };
      }

      throw new Error('自然经营未形成足够长的三岗尸体消费与配送循环');
    },
  );

  assertSamples(report.natural.samples, 3, 3);
  assertUniqueArrivals(report.natural.events);

  const departures = new Map(
    report.natural.events
      .filter(
        /** 发车起点必须来自真实业务事件，不能从到货次数倒推。 */
        (event) => event.type === 'ritual-body-depart',
      )
      .map(
        /** 每趟车独立记录起点，途中摄影不会重置配送时间。 */
        (event) => [event.deliveryId, event.time],
      ),
  );

  const deliveryDurations = report.natural.events
    .filter(
      /** 只有完成入库的车辆进入配送耗时统计。 */
      (event) => event.type === 'ritual-body-arrived',
    )
    .map(
      /** 发车与入库时刻相减，不能用getter常量代替实测时长。 */ (event) => {
        assert(departures.has(event.deliveryId));

        return event.time - departures.get(event.deliveryId);
      },
    );

  for (const duration of deliveryDurations)
    assert(Math.abs(duration - report.protocol.bodyDeliverySeconds) <= 0.051);

  const sortedDeliveries = [...deliveryDurations].sort(
    /** 汇总真实配送分布，完整原事件保留供复查。 */ (a, b) => a - b,
  );

  report.deliveryRate = {
    trips: deliveryDurations.length,
    median: sortedDeliveries[Math.floor(sortedDeliveries.length / 2)],
    minimum: Math.min(...deliveryDurations),
    maximum: Math.max(...deliveryDurations),
  };

  const moving = report.natural.samples.filter(
    /** 仅比较本轮首车，保证位置差来自同一已保存模型。 */
    (sample) =>
      sample.delivery.active && sample.delivery.sequence === report.departure.delivery.sequence,
  );

  assert(moving.length >= 2);

  assert(
    Math.hypot(
      ...moving[0].cartPosition.map(
        /** 对比真实世界位置，不用进度字段代替车辆确实移动的证据。 */
        (coordinate, axis) => coordinate - moving.at(-1).cartPosition[axis],
      ),
    ) > 1,
    '同一车辆须有可见的连续世界位移',
  );

  assert(
    report.natural.samples.some(
      /** 开单必须真实减少队列，而不是永远显示配置中的初始两具。 */
      (sample, index, entries) => index > 0 && sample.queued < entries[index - 1].queued,
    ),
  );

  const starts = report.natural.events.filter(
    /** 只取追加的稳定经营阶段，首单快速包裹与玩家最初操作等待不混入常规节拍。 */
    (event) => event.type === 'ritual-start' && event.time >= report.natural.last.time - 120,
  );

  const intervals = starts
    .slice(1)
    .map(
      /** 连续真实开单事件的时间差就是实际消费节拍。 */ (event, index) =>
        event.time - starts[index].time,
    );

  assert(intervals.length >= 15, '持续经营阶段须至少覆盖十五个消费间隔');

  const sorted = [...intervals].sort(
    /** 中位数抵抗偶发员工移动等待，但不能掩盖整体停滞。 */ (a, b) => a - b,
  );

  const median = sorted[Math.floor(sorted.length / 2)];

  assert(Math.min(...intervals) >= 5.15, '常规加工不得快于完整5.2秒阶段而复制消费');
  assert(median <= 5.5, '有料三岗阶段的消费应持续匹配5.2秒补给，不应长期空等');
  report.rate = { intervals, median, configuredDeliverySeconds: 5.2 };
  await screenshot('sustained-body-supply.png');

  report.beforeReload = await page.evaluate(
    /** 只在车辆中途保存正式独立试玩槽，随后真正重载页面，不能只复制状态对象冒充读档。 */ () => {
      const c = window.__mm;
      const probe = window.__bodyProbe;

      for (let frame = 0; frame < 400; frame++) {
        probe.step();
        const state = c.simulation.state.ritual;

        if (
          state.bodyDelivery.active &&
          state.bodyDelivery.progress > 0.3 &&
          state.bodyDelivery.progress < 0.6
        ) {
          c.save();

          return { saveKey: c.saveKey, sample: probe.samples.at(-1), events: probe.events };
        }
      }

      throw new Error('未捕获可保存的中途配送');
    },
  );

  await screenshot('saved-cart-midway.png');
  await page.reload();
  const restoredProtocol = await ready();

  assert.equal(restoredProtocol.saveKey, report.beforeReload.saveKey);
  await install(false);

  report.afterReload = await page.evaluate(
    /** 保存进度尚有两秒以上路程，冷启动少量真实帧不能重发、跳回起点或提前到货。 */ () =>
      window.__bodyProbe.samples.at(-1),
  );

  const saved = report.beforeReload.sample;
  const restored = report.afterReload;

  assert.equal(restored.delivery.active, true);
  assert.equal(restored.delivery.sequence, saved.delivery.sequence);
  assert.equal(restored.delivered, saved.delivered);
  assert(restored.delivery.progress >= saved.delivery.progress - 1e-6);
  assert(restored.delivery.progress - saved.delivery.progress < 0.2, '读档不能瞬移完成在途配送');
  assertSamples([restored], 3, 3);

  report.resumed = await page.evaluate(
    /** 真实恢复车辆到达后立即截断，下一车不能掩盖上一车的重复入库。 */ (delivered) => {
      const probe = window.__bodyProbe;

      for (let frame = 0; frame < 160; frame++) {
        probe.step();
        const sample = probe.samples.at(-1);

        if (sample.delivered > delivered)
          return { sample, samples: probe.samples, events: probe.events };
      }

      throw new Error('保存途中的车辆恢复后没有到达');
    },
    saved.delivered,
  );

  assert.equal(report.resumed.sample.delivered, saved.delivered + 1);
  assertSamples(report.resumed.samples, 3, 3);
  assertUniqueArrivals([...report.beforeReload.events, ...report.resumed.events]);
  await screenshot('restored-cart-arrived-once.png');

  report.emptyFixture = await page.evaluate(
    /** 仅此诊断载入守恒空仓：保留自然获得的布、现金与员工，绝不把夹具混入自然节拍。 */ () => {
      const c = window.__mm;
      const g = c.simulation;
      const probe = window.__bodyProbe;
      const snapshot = JSON.parse(g.serialize());
      const state = snapshot.state.ritual;

      if (state.bodyConsumed < 3 || g.station(g.levelDefinition.ritual.supplyStationId).stock < 2)
        throw new Error('自然经营未提供有效空仓诊断前提');

      state.phase = 'idle';
      state.timer = 0;
      state.serviceId = null;
      state.operatorId = null;
      state.materialConsumed = false;
      state.rewardCreated = false;
      state.queuedBodies = 0;
      state.bodyPreloadedAvailable = false;
      state.bodyDelivered = state.bodyConsumed - 3;

      state.bodyDelivery = {
        active: false,
        elapsed: 0,
        progress: 0,
        sequence: state.bodyDelivery.sequence,
      };

      if (!g.load(snapshot)) throw new Error('守恒空仓诊断存档被拒绝');

      probe.mode = 'fixture';
      probe.samples = [];
      probe.events = [];
      c.sceneView.sync(g.state, g);
      const before = probe.sample();

      for (let frame = 0; frame < 100; frame++) probe.step();

      const waiting = probe.samples.at(-1);

      for (let frame = 0; frame < 40 && g.state.ritual.bodyConsumed === before.consumed; frame++)
        probe.step();

      return {
        before,
        waiting,
        resumed: probe.samples.at(-1),
        samples: probe.samples,
        events: probe.events,
      };
    },
  );

  assert.equal(report.emptyFixture.before.queued, 0);
  assert.equal(report.emptyFixture.waiting.phase, 'idle');
  assert.equal(report.emptyFixture.waiting.consumed, report.emptyFixture.before.consumed);

  assert.equal(
    report.emptyFixture.events.filter(
      /** 诊断等待结束后的真实到货可以开单，之前即使有布和员工也必须停工。 */
      (event) => event.type === 'ritual-start' && event.time <= report.emptyFixture.waiting.time,
    ).length,
    0,
    '空仓等待期间不得开始祭祀',
  );

  assert(
    report.emptyFixture.waiting.supply >= report.emptyFixture.before.supply,
    '空仓等待不得扣布，运输员工仍可继续补入真实布料',
  );

  assert.equal(report.emptyFixture.waiting.completed, report.emptyFixture.before.completed);
  assert(report.emptyFixture.resumed.delivered > report.emptyFixture.before.delivered);
  assert.equal(report.emptyFixture.resumed.consumed, report.emptyFixture.before.consumed + 1);
  assertSamples(report.emptyFixture.samples, 3, 3);
  await screenshot('empty-stock-restored-by-real-cart.png');
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;
} finally {
  await fs.writeFile(new URL('browser-verification.json', output), JSON.stringify(report, null, 2));
  report.browserCleanup = (await closeBrowser()) ? 'closed' : 'close-protocol-timeout';
  await fs.writeFile(new URL('browser-verification.json', output), JSON.stringify(report, null, 2));
}

console.log(
  JSON.stringify({ passed: report.passed, failure: report.failure, output: output.pathname }),
);

// 关闭协议超时只退出当前脚本，功能断言失败仍沿用原非零退出码。
if (report.browserCleanup === 'close-protocol-timeout') process.exit(process.exitCode || 0);
