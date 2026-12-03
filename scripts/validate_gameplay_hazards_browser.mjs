// 在真实浏览器分段验收工资、背负衰减与小偷；诊断存档与自然经营分别记录。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { YiquanFlowDriver } from '../gameplay/yiquan-flow-driver.ts';
import { EgyptVideoFlowDriver } from '../gameplay/egypt-video-flow-driver.ts';

if (!process.env.MINIMART_TEST_URL) throw new Error('请明确提供已构建新版的MINIMART_TEST_URL');

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const url = new URL(process.env.MINIMART_TEST_URL);

if (!url.searchParams.has('scene')) url.searchParams.set('scene', 'unity-egypt1201-video');

url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('run', 'gameplay-hazards-' + Date.now());
const profile = process.env.MINIMART_HAZARDS_PROFILE || 'desktop';

assert(
  ['desktop', 'portrait'].includes(profile),
  'MINIMART_HAZARDS_PROFILE仅支持desktop或portrait',
);

const browserProfile =
  profile === 'portrait'
    ? {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      }
    : { viewport: { width: 1280, height: 800 } };

const output = process.env.MINIMART_HAZARDS_OUTPUT_DIR
  ? pathToFileURL(path.resolve(process.env.MINIMART_HAZARDS_OUTPUT_DIR) + path.sep)
  : new URL(
      '../temp/gameplay-hazards/' + (profile === 'portrait' ? 'browser-portrait/' : 'browser/'),
      import.meta.url,
    );

const report = {
  passed: false,
  profile,
  browserProfile,
  url: url.href,
  errors: [],
  network: [],
  screenshots: [],
  coverage: {
    natural: '正常取布、割棉、首轮收入、招聘、工作五轮、靠近并逐币支付工资',
    decay: '真实取得开局布卷及首单金币后普通走离，停留触发真实年龄警告和丢失',
    thiefFixture: '恢复同一自然地币存档分别验逃走及抓回，仅提前出现时刻，不造币或传送小偷',
    photography: '必要时镜头看向当前员工、小偷或实际烟雾事件位置，不传送人物摆拍',
  },
};

await fs.mkdir(output, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const context = await browser.newContext(browserProfile);
const page = await context.newPage();

page.on(
  'pageerror',
  /** 真实页面异常即使未影响截图也必须使验收失败。 */ (error) => {
    report.errors.push(error.stack || String(error));
  },
);

page.on(
  'console',
  /** 保留运行时控制台错误，不用画面存在掩盖机制异常。 */ (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  },
);

page.on(
  'response',
  /** 除可选图标外，不允许新机制所需资源加载失败。 */ (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ status: response.status(), url: response.url() });
  },
);

/** 老包或未接作者组件直接拒绝，等待人物真实渲染后再交由固定步验收。 */
async function ready() {
  await page.waitForFunction(
    /** 同时确认模拟入口和人物实例，不把启动空帧当作完成。 */ () =>
      window.__mm?.ready && window.__mm.sceneView.actorRenderer.actors.has('player'),
    null,
    { timeout: 90000 },
  );

  return page.evaluate(
    /** 只暂停主组件自动推进，后续仍调用正式Game.update与SceneView.sync。 */ () => {
      const c = window.__mm;

      c.enabled = false;
      c.inputController.cancel(false);
      c.unlockCamera.clear();
      const g = c.simulation;
      const author = c.levelAuthoring.getGameplayHazardsAuthoring?.();

      if (
        c.sceneInfo.id !== 'unity-egypt1201-video' ||
        !author ||
        !g.workerFatigueSystem?.definition ||
        !g.carryDecaySystem?.definition ||
        !g.thiefSystem?.definition
      )
        throw new Error('运行包未接齐危险机制作者配置和三个真实系统');

      return {
        saveKey: c.saveKey,
        viewport: {
          width: innerWidth,
          height: innerHeight,
          dpr: devicePixelRatio,
          canvasWidth: document.querySelector('canvas').width,
          canvasHeight: document.querySelector('canvas').height,
          aspect: c.camera.camera.aspect,
        },
        definitions: {
          workerFatigue: g.levelDefinition.workerFatigue,
          carryDecay: g.levelDefinition.carryDecay,
          thief: g.levelDefinition.thief,
        },
        authoredDefinitions: author.getDefinitions(g.levelDefinition),
        supplyPoint: g.station('u11').inputPoint,
      };
    },
  );
}

/** 安装正常行走及只读事件记录，事件先交原渲染器，测试不替换生产行为。 */
async function install(reset) {
  await page.evaluate(
    /** 每个新局清空本段观测，已有存档段保留真实年龄、工资与小偷记录。 */
    ({ reset, source }) => {
      const c = window.__mm;
      const g = c.simulation;

      if (reset) g.reset();

      const driver = (0, eval)(source);

      driver.attach(g);
      const original = g.onEvent;
      const probe = { events: [], driver, wageWorkerId: null };

      window.__hazardProbe = probe;

      g.onEvent =
        /** 只记录本轮相关原事件及交易ID，保留工资源/目标快照与小偷真实地币身份。 */
        (event) => {
          original.call(g, event);

          if (
            event.type.startsWith('worker-') ||
            event.type.startsWith('thief-') ||
            event.type === 'carry-decay-drop' ||
            event.type === 'coin-collected' ||
            event.type === 'pickup' ||
            event.type === 'ritual-coffin'
          )
            probe.events.push(JSON.parse(JSON.stringify(event)));
        };

      /** 只发普通寻路命令，同一目标不逐帧重置路线。 */
      probe.move = (point) => {
        if (!point || Math.hypot(g.state.player.x - point.x, g.state.player.z - point.z) <= 0.2)
          return;

        const target = g.state.player.target;

        if (!target || Math.hypot(target.x - point.x, target.z - point.z) > 0.2)
          g.moveTo(point.x, point.z);
      };

      /** 按段选择普通行动，等待段不注入锁控、不暂停工资或其他系统。 */
      probe.step = (mode = 'idle') => {
        if (mode === 'natural') driver.update(g, 0.05);

        if (mode === 'salary') {
          const worker = g.state.workers.find(
            /** 工资只付指定已休息员工，不因招聘数组顺序变化付给另一人。 */
            (entry) => entry.id === probe.wageWorkerId,
          );

          if (worker?.fatigue?.resting) {
            const remaining = Math.max(0, worker.fatigue.wage - worker.fatigue.paid);
            const altar = g.station(g.levelDefinition.ritual.altarStationId);

            probe.move(g.state.money >= remaining ? worker : altar.cashApproachPoint);
          }
        }

        if (mode === 'approach-thief' || mode === 'catch-thief') probe.move(g.state.thieves[0]);

        if (mode === 'collect-drop') {
          const coin = g.state.cashPickups.find(
            /** 只追真实小偷掉币，不能通过站祭台收新收入伪装拾回。 */
            (entry) => entry.source === 'thief-drop',
          );

          probe.move(coin);
        }

        g.update(0.05);
        c.sceneView.sync(g.state, g);
        c.cameraRig.update(g.state.player, c.zoom, false);
        c.cameraRig.camera.camera.update(true);
        c.hud.update(g.state, g);
        c.lateUpdate();
      };

      /** 实测原生Actor、工资飞币、衰减实物及烟雾，不将事件数量当成视觉出现。 */
      probe.read = () => {
        const player = c.sceneView.actorRenderer.actors.get('player');
        const thief = g.state.thieves?.[0];
        const actor = thief && c.sceneView.actorRenderer.actors.get(String(thief.id));
        const decay = c.sceneView.carryDecayRenderer;
        const puffs = c.sceneView.puffRenderer;

        return {
          time: g.state.time,
          money: g.state.money,
          inventory: [...g.state.player.inventory],
          player: { x: g.state.player.x, y: g.state.player.y || 0, z: g.state.player.z },
          workers: g.state.workers.map(
            /** 保留每人的独立工资与完整周期，不把全员周期汇总成一次休息。 */
            (worker) => ({
              id: worker.id,
              x: worker.x,
              z: worker.z,
              fatigue: worker.fatigue && JSON.parse(JSON.stringify(worker.fatigue)),
            }),
          ),
          wages: g.state.stats.workerWages || 0,
          carryState: g.state.carryDecay && JSON.parse(JSON.stringify(g.state.carryDecay)),
          warning: g.carryDecaySystem.warning,
          productVisuals: player.carry.children.map(
            /** 标志与激活状态分别保存，颜色闪烁还会在警告截图中目视核查。 */
            (node) => ({
              name: node.name,
              warning: !!node.decayWarning,
              active: node.activeInHierarchy,
            }),
          ),
          cashVisuals: player.walletCoins.children.map(
            /** 钱包警告仅覆盖过期币，不能让整个人物一起闪。 */
            (node) => ({ warning: !!node.decayWarning, active: node.activeInHierarchy }),
          ),
          decayEffects: (decay?.effects || []).map(
            /** 读取实际掉落实例与生命周期阶段，消失后不得生成可拾取现金。 */
            (effect) => ({
              id: effect.id,
              phase: effect.phase,
              active: effect.node?.activeInHierarchy,
            }),
          ),
          wageFlights: c.sceneView.interactionRenderer.transfers
            .filter(
              /** 员工工资必须飞向身体，不能错误飞入员工钱包或地贴。 */
              (transfer) => transfer.goldCurrency && transfer.destination.kind === 'body',
            )
            .map(
              /** 只读实际飞币节点和目标身份，支付金额以系统事件另行核对。 */
              (transfer) => ({
                id: transfer.id,
                active: transfer.node.activeInHierarchy,
                destination: transfer.destination,
              }),
            ),
          labels: [...c.labelNodes.entries()]
            .filter(/** 隐藏DOM不能证明话泡曾显示。 */ ([, entry]) => entry.visible)
            .map(
              /** 保存稳定key和可见文本。 */ ([key, entry]) => ({
                key,
                text: entry.el.textContent,
              }),
            ),
          thief: thief && JSON.parse(JSON.stringify(thief)),
          thiefCounters: g.state.thief && JSON.parse(JSON.stringify(g.state.thief)),
          thiefReadiness: {
            stages: [...g.state.unlockedStages],
            hired: [...g.state.hired],
            definition: g.thiefSystem.definition,
            targetId: g.thiefSystem.targetCashier?.()?.id,
            candidates: g.state.cashPickups.slice(0, 3).map(
              /** 故障时区分已开前置与真实可偷钱源，不把地币总额当作成熟可取。 */
              (coin) => ({
                cashierId: coin.cashierId,
                age: coin.age,
                source: coin.source,
                value: coin.value,
                stationExists: !!g.station(coin.cashierId),
              }),
            ),
          },
          thiefVisual: actor && {
            role: actor.entityRole,
            active: actor.node.activeInHierarchy,
            money: (actor.walletCoinValues || []).reduce(
              /** 小偷背负真实金额，不能只画一个固定20币堆。 */ (sum, value) => sum + value,
              0,
            ),
            position: {
              x: actor.node.worldPosition.x,
              y: actor.node.worldPosition.y,
              z: actor.node.worldPosition.z,
            },
          },
          droppedCoins: g.state.cashPickups
            .filter(
              /** 追逐地币与祭台现金分账，掉落不能成为新的营业收入。 */
              (coin) => coin.source === 'thief-drop',
            )
            .map(/** 保留每枚业务ID与真实位置。 */ (coin) => ({ ...coin })),
          smokeBombs: puffs.smokeBombs?.length || 0,
          grayPuffs: puffs.puffs.filter(/** 仅统计小偷专用灰烟。 */ (puff) => puff.gray).length,
        };
      };

      c.sceneView.sync(g.state, g);
    },
    {
      reset,
      source:
        `(()=>{${YiquanFlowDriver.toString()};${EgyptVideoFlowDriver.toString()};` +
        'return new EgyptVideoFlowDriver();})()',
    },
  );
}

/** 有界等待真实条件，每段超时保留当前状态和最近事件而非无限空转。 */
async function until(predicate, mode = 'idle', seconds = 60) {
  return page.evaluate(
    /** 条件函数只读本段观测，不写库存、钱包或演员位置。 */
    ({ source, mode, frames }) => {
      const probe = window.__hazardProbe;
      const condition = (0, eval)('(' + source + ')');

      for (let frame = 0; frame <= frames; frame++) {
        const state = probe.read();

        if (condition(probe, state)) return state;

        probe.step(mode);
      }

      throw new Error(
        JSON.stringify({
          message: '危险机制浏览器段超时',
          mode,
          state: probe.read(),
          events: probe.events.slice(-8).map(
            /** 错误输出只保留关键业务标识，完整原事件已有阶段报告。 */
            (event) => ({
              type: event.type,
              time: event.time,
              id: event.workerId || event.thiefId,
            }),
          ),
        }),
      );
    },
    { source: predicate.toString(), mode, frames: Math.ceil(seconds / 0.05) },
  );
}

/** 固定时长只用于边界验证，动作与消费仍由正式更新链产生。 */
async function advance(seconds, mode = 'idle') {
  return page.evaluate(
    /** 小步推进以保留逐币付款及闪烁阶段，不用大dt跳过表现。 */ ({ frames, mode }) => {
      for (let frame = 0; frame < frames; frame++) window.__hazardProbe.step(mode);

      return window.__hazardProbe.read();
    },
    { frames: Math.round(seconds / 0.05), mode },
  );
}

/** 摄影只改相机目标，人物继续保留真实位置与可见模型。 */
async function screenshot(name, subject = 'player') {
  await page.evaluate(
    /** 完成两帧WebGL提交后截图，不用生成图或旧帧代替真实表现。 */
    (subject) =>
      new Promise(
        /** 根据本次段落选择真实员工或小偷作为镜头目标。 */ (resolve) => {
          const c = window.__mm;
          const g = c.simulation;

          const worker = g.state.workers.find(
            /** 工资截图指向当前指定员工，不移动该员工。 */
            (entry) => entry.id === window.__hazardProbe.wageWorkerId,
          );

          const point =
            typeof subject === 'object'
              ? subject
              : subject === 'thief'
                ? g.state.thieves[0]
                : subject === 'worker'
                  ? worker
                  : g.state.player;

          c.cameraRig.update(point || g.state.player, c.zoom, false);
          c.cameraRig.camera.camera.update(true);
          c.lateUpdate();

          requestAnimationFrame(
            /** 第二帧保证摄像机与DOM投影均完成。 */ () => requestAnimationFrame(resolve),
          );
        },
      ),
    subject,
  );

  await page.screenshot({ path: new URL(name, output).pathname });
  report.screenshots.push(name);
}

/** 每一分偷款只存在于背负、真实落地、拾回或逃走中的一个去向。 */
function assertThiefConservation(state) {
  const counter = state.thiefCounters;

  const ground = state.droppedCoins.reduce(
    /** 地币按面额计数，不依赖可见网格压缩了几层。 */ (sum, coin) => sum + coin.value,
    0,
  );

  assert.equal(
    counter.stolen,
    counter.recovered + counter.escapedLoss + ground + (state.thief?.money || 0),
  );
}

/** 两个追逐分支均恢复同一份自然存档，只提前调度，不改金币或小偷坐标。 */
async function loadThiefFixture(serialized) {
  await page.evaluate(
    /** 诊断不等待完整随机周期，其余自然经营账目保持原样。 */ (serialized) => {
      const c = window.__mm;
      const data = JSON.parse(serialized);

      data.state.thief.nextSpawnAt = data.state.time + 8;

      if (!c.simulation.load(data)) throw new Error('自然经营存档无法恢复小偷诊断');

      c.sceneView.sync(c.simulation.state, c.simulation);
    },
    serialized,
  );

  await install(false);

  await page.evaluate(
    /** 普通走到旁观位，避免站领币点立即打断首轮偷取。 */ () =>
      window.__hazardProbe.move({ x: 8, z: 2 }),
  );
}

try {
  await page.goto(url.href);
  report.protocol = await ready();
  const viewport = report.protocol.viewport;

  assert.equal(viewport.width, browserProfile.viewport.width);
  assert.equal(viewport.height, browserProfile.viewport.height);
  assert(Math.abs(viewport.aspect - viewport.width / viewport.height) < 0.01);
  assert(Math.abs(viewport.canvasWidth - viewport.width * viewport.dpr) <= 1);
  assert(Math.abs(viewport.canvasHeight - viewport.height * viewport.dpr) <= 1);
  assert.equal(report.protocol.definitions.workerFatigue.cyclesPerPayment, 5);
  assert.equal(report.protocol.definitions.workerFatigue.wage, 20);
  assert.equal(report.protocol.definitions.carryDecay.holdSeconds, 30);
  assert.equal(report.protocol.definitions.thief.maxLoot, 20);
  await install(true);

  report.firstRest = await until(
    /** 自然经营先观察员工真实完成五次工作，而非测试直接设置resting。 */
    (_probe, state) =>
      state.workers.some(
        /** 以独立员工的正式停工标志结束自然段。 */ (worker) => worker.fatigue?.resting,
      ),
    'natural',
    240,
  );

  const resting = report.firstRest.workers.find(
    /** 只跟踪第一位真实停工员工，其他员工仍可照常生产。 */
    (worker) => worker.fatigue?.resting,
  );

  assert.equal(resting.fatigue.cycles, 5);

  await page.evaluate(
    /** 停止前一个自然任务，接近休息员工仍采用普通寻路与驻留。 */ (id) => {
      window.__hazardProbe.wageWorkerId = id;
      window.__mm.simulation.cancelMove();
    },
    resting.id,
  );

  report.request = await until(
    /** 话泡应实际进入可见DOM，不用事件文字假装有表现。 */
    (_probe, state) =>
      state.labels.some(
        /** 仅工资话泡才符合近身讨薪反馈。 */ (label) =>
          label.key.startsWith('worker-wage:') && label.text.includes('给我金币。。。'),
      ),
    'salary',
    30,
  );

  await screenshot('worker-requests-wage.png', 'worker');

  report.payment = await until(
    /** 必须看到真实金币飞向员工身体，单纯扣钱包不算工资表现完成。 */
    (_probe, state) =>
      state.wageFlights.some(/** 飞行副本必须处于真实激活层级。 */ (flight) => flight.active),
    'salary',
    20,
  );

  report.paymentVisible = await advance(0.15, 'salary');
  await screenshot('wage-coins-fly-to-worker.png', 'worker');

  report.lastCoinInFlight = await until(
    /** 付满20但尚未到账时仍要停工，不能让飞行完成回调重复扣钱或提前复工。 */
    (_probe, state) =>
      state.workers.some(
        /** 付满未到账阶段必须仍保留停工状态。 */ (worker) =>
          worker.fatigue?.resting && worker.fatigue.paid === 20 && worker.fatigue.arrived < 20,
      ),
    'salary',
    20,
  );

  report.resumed = await until(
    /** 最后一枚到账的正式事件才是复工依据。 */
    (probe) =>
      probe.events.some(
        /** 只接受当前员工的正式复工事件。 */ (event) =>
          event.type === 'worker-fatigue-resumed' && event.workerId === probe.wageWorkerId,
      ),
    'salary',
    5,
  );

  const wageEvents = await page.evaluate(
    /** 仅取当前员工本轮工资，其他人的收入与支付不可混入。 */ () =>
      window.__hazardProbe.events.filter(
        /** 排除其它员工与其它类型交易。 */ (event) =>
          event.type === 'worker-wage-payment' &&
          event.workerId === window.__hazardProbe.wageWorkerId,
      ),
  );

  assert.equal(wageEvents.length, 20);

  assert.equal(
    new Set(wageEvents.map(/** 每枚工资必须有独立持久ID。 */ (event) => event.paymentId)).size,
    20,
  );

  assert.equal(
    wageEvents.reduce(/** 实际扣款须精确20。 */ (sum, event) => sum + event.amount, 0),
    20,
  );

  await screenshot('worker-resumed-after-twenty.png', 'worker');

  // 留存自然经营状态，后面的小偷诊断只提前派发时刻，不另造地面金币。
  await page.evaluate(
    /** 让自然路线重新规划，继续获取正式营业的落地款。 */ () => {
      window.__hazardProbe.driver.mission = null;
      window.__hazardProbe.driver.done = false;
    },
  );

  report.theftPrerequisite = await until(
    /** 合法存档必须已有原生地币且没有旧小偷在途，避免清空演员导致账目凭空丢失。 */
    (_probe, state) =>
      !state.thief &&
      window.__mm.simulation.state.cashPickups
        .filter(
          /** 只用自然营业未领取的钱，不复用小偷落币。 */ (coin) => coin.source !== 'thief-drop',
        )
        .reduce(/** 按真实面额核对至少二十元。 */ (sum, coin) => sum + coin.value, 0) >= 20,
    'natural',
    180,
  );

  const theftSnapshot = await page.evaluate(
    /** 保存自然积累的全部钱和物料；小偷场景稍后只改下一次出现时间。 */ () =>
      window.__mm.simulation.serialize(),
  );

  await install(true);

  await until(
    /** 真实走到织布出口取走首批布，不往背包直接填货。 */
    (_probe, state) => state.inventory.includes('cloth'),
    'natural',
    20,
  );

  await page.evaluate(
    /** 拿到后普通走离取货点，走路不会重置物品年龄。 */ () =>
      window.__hazardProbe.move({ x: 27, z: 2 }),
  );

  report.productWarning = await until(
    /** 只标记真实变老的cloth槽，不能只看系统计时字段。 */
    (_probe, state) =>
      state.productVisuals.some(
        /** 取一个当前真实可见的过期槽来截图。 */ (slot) => slot.warning && slot.active,
      ),
    'idle',
    40,
  );

  await screenshot('old-cloth-blink-warning.png');
  report.productBlink = [];

  for (let index = 0; index < 10; index++) {
    const sample = await advance(0.05);

    report.productBlink.push(
      sample.productVisuals
        .filter(/** 同一过期物品只比较真实激活帧。 */ (slot) => slot.warning)
        .map(/** 记录真实显隐，而非只检查warning标志。 */ (slot) => slot.active),
    );
  }

  assert.equal(new Set(report.productBlink.flat()).size, 2, '过期货物应有真实可见和隐藏闪烁帧');

  report.productDrop = await until(
    /** 33秒后从真实背包移除一份，并创建有生命周期的掉落实例。 */
    (probe, state) =>
      probe.events.some(
        /** 记录布料真实损失事件。 */ (event) =>
          event.type === 'carry-decay-drop' && event.product === 'cloth',
      ) &&
      state.decayEffects.some(/** 已扣除物品对应的掉落实例仍可见。 */ (effect) => effect.active),
    'idle',
    6,
  );

  report.productFalling = await advance(0.2);
  await screenshot('old-cloth-falls-and-vanishes.png');

  const firstProductDrop = await page.evaluate(
    /** 保存本段第一份丢失的真实时间与身份，后续不追补多份。 */ () =>
      window.__hazardProbe.events.find(
        /** 记录布料真实损失事件。 */ (event) =>
          event.type === 'carry-decay-drop' && event.product === 'cloth',
      ),
  );

  assert(firstProductDrop.age >= 33 - 1e-6);
  report.productVanish = await advance(1.05);

  assert(
    !report.productVanish.decayEffects.some(
      /** 衰减物品消失，不变成能捡回来的永久掉落。 */ (effect) =>
        effect.id === firstProductDrop.dropId,
    ),
  );

  await install(true);

  await until(
    /** 用正常首轮营业取得20金币，不向钱包注资来伪造金币年龄。 */
    (_probe, state) => state.money >= 20,
    'natural',
    60,
  );

  await page.evaluate(
    /** 普通走离收款点，后续不会因继续拾取新币掩盖旧批次衰减。 */ () => {
      window.__mm.simulation.cancelMove();
      window.__hazardProbe.move({ x: 27, z: 2 });
    },
  );

  report.cashWarning = await until(
    /** 钱包仅实际过期槽闪烁，和货物警告独立。 */
    (_probe, state) =>
      state.cashVisuals.some(
        /** 当前闪烁亮帧必须仍有真实钱包金币。 */ (slot) => slot.warning && slot.active,
      ),
    'idle',
    40,
  );

  await screenshot('old-wallet-coins-blink-warning.png');

  report.cashDrop = await until(
    /** 真实丢失金币会扣钱包并发出可见掉落，不能仅隐藏一个网格。 */
    (probe, state) =>
      probe.events.some(
        /** 钱包衰减须产生真实丢币事件。 */ (event) =>
          event.type === 'carry-decay-drop' && event.product === 'cash',
      ) && state.carryState.lostMoney > 0,
    'idle',
    6,
  );

  report.cashFalling = await advance(0.2);
  await screenshot('old-wallet-coin-drops.png');
  assert(report.cashDrop.money < report.cashWarning.money);

  await loadThiefFixture(theftSnapshot);

  report.thiefEntry = await until(
    /** 真实渲染角色必须从作者门口出现，不能在钱堆处凭空生成。 */
    (_probe, state) => state.thief?.phase === 'enter' && state.thiefVisual?.active,
    'idle',
    15,
  );

  assert.equal(report.thiefEntry.thiefVisual.role, 'thief');
  await screenshot('thief-enters-from-authored-gate.png', 'thief');

  report.twentyStolen = await until(
    /** 把真实地币逐枚背走并形成20币背负，再进入巡游。 */
    (_probe, state) => state.thief?.phase === 'wander' && state.thief.money === 20,
    'idle',
    30,
  );

  assert.equal(report.twentyStolen.thiefVisual.money, 20);
  assertThiefConservation(report.twentyStolen);
  await screenshot('thief-carries-twenty-real-coins.png', 'thief');

  report.surprised = await until(
    /** 普通走近触发吃惊，停在感知圈后取消路线，留出完整未抓到的逃跑分支。 */
    (_probe, state) => state.thief?.phase === 'surprised',
    'approach-thief',
    20,
  );

  await page.evaluate(
    /** 达到感知圈立即停步，不能继续走到抓捕半径内。 */ () => window.__mm.simulation.cancelMove(),
  );

  await screenshot('thief-surprised-by-nearby-player.png', 'thief');

  report.fleeDrop = await until(
    /** 逃跑路上必须产生真正可拾取的独立金币，不使用衰减消失效果代替。 */
    (_probe, state) => state.thief?.phase === 'flee' && state.droppedCoins.length > 0,
    'idle',
    3,
  );

  await screenshot('thief-drops-recoverable-coins.png', 'thief');

  report.escaped = await until(
    /** 十秒没抓住才烟雾带走余额，不能从进场时刻提前计时。 */
    (probe, state) =>
      !state.thief &&
      probe.events.some(
        /** 必须记录带走余款的正式逃走结果。 */ (event) =>
          event.type === 'thief-disappeared' && event.reason === 'escaped',
      ),
    'idle',
    12,
  );

  assert(report.escaped.smokeBombs > 0);
  assertThiefConservation(report.escaped);

  const escapeEvents = await page.evaluate(
    /** 保存真实逃跑结束时刻与余额损失，而不是只看角色隐藏。 */ () => window.__hazardProbe.events,
  );

  const disappeared = escapeEvents.find(
    /** 本段只存在一位小偷，使用稳定业务ID筛选消失事件。 */
    (event) => event.type === 'thief-disappeared' && event.reason === 'escaped',
  );

  assert(Math.abs(disappeared.time - report.fleeDrop.thief.fleeStartedAt - 10) <= 0.051);
  assert.equal(disappeared.smoke, true);
  await screenshot('thief-throws-gray-smoke-bomb.png', disappeared.from);
  report.smokeCloud = await advance(0.3);
  assert(report.smokeCloud.grayPuffs >= 12);
  await screenshot('thief-disappears-in-gray-smoke.png', disappeared.from);

  await page.evaluate(
    /** 只统计本逃走分支之后的新拾回款，不把自然阶段历史回收算进来。 */ () => {
      window.__hazardProbe.recoveryBaseline = window.__mm.simulation.state.thief.recovered;
    },
  );

  report.recovered = await until(
    /** 用普通走路接近真实落币，拾回来自thief-drop而非收取新一轮祭台现金。 */
    (probe, state) => state.thiefCounters.recovered > probe.recoveryBaseline,
    'collect-drop',
    25,
  );

  assertThiefConservation(report.recovered);
  await screenshot('player-recovers-dropped-thief-coin.png');
  await advance(2);
  await loadThiefFixture(theftSnapshot);

  report.catchBefore = await until(
    /** 第二分支依然从门口真实走入偷满20，不把小偷直接放在玩家脚边。 */
    (_probe, state) => state.thief?.phase === 'wander' && state.thief.money === 20,
    'idle',
    40,
  );

  report.caught = await until(
    /** 普通持续追赶，在十秒内进入抓捕范围才能触发真实抓到事件。 */
    (probe, state) =>
      !state.thief &&
      probe.events.some(
        /** 本段只接受抓到结果，烟雾逃走不算成功。 */ (event) => event.type === 'thief-caught',
      ),
    'catch-thief',
    20,
  );

  assert.equal(report.caught.smokeBombs, 0, '抓到时不能错误触发烟雾弹');
  assert.equal(report.caught.grayPuffs, 0);
  assert.equal(report.caught.thiefCounters.caught, report.catchBefore.thiefCounters.caught + 1);

  assert.equal(
    report.caught.thiefCounters.escapedLoss,
    report.catchBefore.thiefCounters.escapedLoss,
  );

  assertThiefConservation(report.caught);
  await screenshot('thief-caught-and-loot-dropped.png');

  await page.evaluate(
    /** 只统计被抓小偷本轮的20枚回收，不混入存档中的历史累计。 */ (baseline) => {
      window.__hazardProbe.recoveryBaseline = baseline;
    },
    report.catchBefore.thiefCounters.recovered,
  );

  report.caughtRecovered = await until(
    /** 被抓后所有剩余金额均成为真实地币，逐枚拾取才能增加回收账目。 */
    (probe, state) => state.thiefCounters.recovered >= probe.recoveryBaseline + 20,
    'collect-drop',
    15,
  );

  assertThiefConservation(report.caughtRecovered);
  await screenshot('caught-loot-twenty-recovered.png');
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;
} finally {
  await fs.writeFile(
    new URL('combined-browser-verification.json', output),
    JSON.stringify(report, null, 2),
  );

  let timer;

  const closed = await Promise.race([
    browser.close().then(/** 关闭正常完成时让Node自行退出。 */ () => true),
    new Promise(
      /** Chrome关闭协议不应让已保存的验收结果无限挂起。 */ (resolve) => {
        timer = setTimeout(/** 只结束本验收脚本，不关闭其他会话。 */ () => resolve(false), 15000);
      },
    ),
  ]);

  clearTimeout(timer);
  report.browserCleanup = closed ? 'closed' : 'close-protocol-timeout';

  await fs.writeFile(
    new URL('combined-browser-verification.json', output),
    JSON.stringify(report, null, 2),
  );
}

console.log(
  JSON.stringify({ passed: report.passed, failure: report.failure, output: output.pathname }),
);

// 仅清理当前Node进程，功能失败保留非零退出码，不影响其他浏览器或Editor。
if (report.browserCleanup === 'close-protocol-timeout') process.exit(process.exitCode || 0);
