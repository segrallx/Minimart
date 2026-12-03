import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const origin = process.env.MINIMART_TRIAL_ORIGIN || 'http://127.0.0.1:8499';
const output = new URL('../temp/egypt-restaurant/trial/', import.meta.url);
const officialKey = 'mm-unity-egypt1201-video-v1';
const oldKey = 'mm-unity-egypt1201-v1';
const previousTrialKey = officialKey + ':unlock-editor:restaurant:chapter2-trial-v1';
const sentinel = 'official-save-untouched-' + Date.now();
const report = { passed: false, errors: [], network: [], url: origin + '/restaurant-trial.html' };

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

await context.addInitScript(
  /** 只在全新测试浏览器放入正式档哨兵，后续刷新不能掩盖意外覆盖。 */
  ({ keys, value }) => {
    for (const key of keys)
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  },
  { keys: [officialKey, oldKey, previousTrialKey], value: sentinel },
);

const page = await context.newPage();

page.on(
  'pageerror',
  /** 试玩跳转和正式游戏启动产生的异常都必须暴露。 */
  (error) => report.errors.push(error.stack || String(error)),
);

page.on(
  'console',
  /** 不能用成功跳转掩盖资源加载或存档恢复错误。 */
  (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  },
);

page.on(
  'response',
  /** 独立试玩HTML和真实经营存档也属于完整静态运行包。 */
  (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ status: response.status(), url: response.url() });
  },
);

page.on(
  'requestfailed',
  /** 套接字失败时没有HTTP状态码，仍记录真实资源URL供本地服务定位。 */
  (request) =>
    report.network.push({
      url: request.url(),
      error: request.failure()?.errorText,
    }),
);

await fs.mkdir(output, { recursive: true });

/** 等待跳转完成并冻结墙钟，首次读档状态与刷新结果才能按同一口径比较。 */
async function ready() {
  await page.waitForURL(/run=chapter2-trial-v2/, { waitUntil: 'domcontentloaded', timeout: 30000 });

  for (let attempt = 0; attempt < 120; attempt++) {
    if (report.errors.length) throw new Error(report.errors[0]);

    const loaded = await page.evaluate(
      /** 正常游戏ready之后才停组件自动时钟，不改模拟库存、钱款或建设。 */
      () => {
        if (!window.__mm?.ready) return false;

        window.__mm.enabled = false;

        return true;
      },
    );

    if (loaded) return;

    await page.waitForTimeout(1000);
  }

  throw new Error('独立餐馆试玩启动超过120秒');
}

/** 提取首次开业档及正式存档哨兵，验证试玩入口仅使用自己的独立键。 */
async function snapshot() {
  return page.evaluate(
    /** 当前画面采用实际保存的作者场景，业务状态从同一个Game读取。 */
    ({ keys }) => {
      const c = window.__mm;
      const g = c.simulation;
      const definition = g.levelDefinition.restaurant;

      return {
        saveKey: c.saveKey,
        official: keys.map(
          /** 分别核对原1201和视频正式存档，不能只保证其中一个未写。 */
          (key) => localStorage.getItem(key),
        ),
        time: g.state.time,
        money: g.state.money,
        player: { x: g.state.player.x, z: g.state.player.z },
        inventory: [...g.state.player.inventory],
        stages: [...g.state.unlockedStages],
        hired: [...g.state.hired],
        tables: definition.tables.map(
          /** 实际开放的桌数须为一桌，不能把未来作者模型存在算已开放。 */
          (table) => ({ id: table.id, active: g.station(table.stationId).active }),
        ),
        restaurant: JSON.parse(JSON.stringify(g.state.restaurant)),
        fieldActive: g.station(definition.tomatoFieldId).active,
        productionFacilities: [
          definition.tomatoFieldId,
          definition.kitchenStationId,
          ...definition.eggStationIds,
        ].map(
          /** 扩张仅开放场地，田、鸡窝和加工桌都仍需付费。 */
          (id) => ({ id, active: g.station(id).active }),
        ),
        tomatoCount: g.state.player.inventory.filter(
          /** 锁田不能采集，真实付款后才允许出现番茄。 */
          (product) => product === 'tomato',
        ).length,
        fieldPad: g.unlocks.find(
          /** 地贴价格取当前真实阶段，不能沿用旧版本的免费开业起点。 */
          (pad) =>
            g.levelDefinition.stages
              .find(
                /** 设施引用决定田地建设阶段，避免写死阶段显示名。 */
                (stage) => stage.id === pad.id,
              )
              ?.stations.includes(definition.tomatoFieldId),
        ),
      };
    },
    { keys: [officialKey, oldKey, previousTrialKey] },
  );
}

/** 真正渲染试玩起点并保存截图，不对图片作后处理来伪造设施或员工状态。 */
async function screenshot(name) {
  await page.evaluate(
    /** 餐馆摄影只调整相机位置，玩家和正常经营存档均保持不变。 */
    async () => {
      const c = window.__mm;
      const g = c.simulation;

      c.sceneView.sync(g.state, g);
      c.unlockCamera.clear();
      c.cameraRig.update({ x: -40, z: 5, y: 0 }, 65, false);
      c.cameraRig.camera.camera.update(true);
      c.hud.update(g.state, g);
      c.lateUpdate();

      await new Promise(
        /** 两帧后取真实画布，保证餐馆作者节点和UI都已投影。 */
        (resolve) =>
          requestAnimationFrame(
            /** 第二帧只等待浏览器提交，不额外推进经营时间。 */
            () => requestAnimationFrame(resolve),
          ),
      );
    },
  );

  await page.screenshot({ path: new URL(name, output).pathname });
}

try {
  await page.goto(report.url);
  await ready();
  report.initial = await snapshot();
  assert(report.initial.saveKey.includes('chapter2-trial-v2'), '试玩必须使用独立存档键');

  assert.equal(
    report.initial.tables.filter(
      /** 第二章起点不预建任何餐桌，全部由玩家按实价建设。 */
      (table) => table.active,
    ).length,
    0,
  );

  for (const id of ['restaurant-chef', 'restaurant-porter', 'restaurant-waiter'])
    assert(!report.initial.hired.includes(id), '试玩不能预先赠送餐馆员工：' + id);

  assert(!report.initial.fieldActive, 'v2试玩起点番茄田必须锁定');

  assert(
    report.initial.productionFacilities.every(
      /** 首次v2试玩不可赠送供应链设施，保留用户正常建设过程。 */
      (station) => !station.active,
    ),
  );

  assert.equal(report.initial.fieldPad.cost, 80, '田地必须显示真实80金币建设价格');
  assert.equal(report.initial.tomatoCount, 0, '试玩不能提前赠送番茄');
  assert.deepEqual(report.initial.official, [sentinel, sentinel, sentinel]);
  await screenshot('trial-first-locked.png');

  report.move = await page.evaluate(
    /** 先证实锁田不能割，再正常领第一章收入并付80解锁，最后实割番茄后保存。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const definition = g.levelDefinition.restaurant;
      const field = g.station(definition.tomatoFieldId);
      const altar = g.station(g.levelDefinition.ritual.altarStationId);
      const before = { x: g.state.player.x, z: g.state.player.z };

      /** 普通寻路到达真实业务站位，遇到断路立即保留诊断，不投射或传送人物。 */
      const move = (point) => {
        if (!g.moveTo(point.x, point.z))
          throw new Error('试玩自然目标无路径：' + JSON.stringify(point));

        for (let frame = 0; frame < 1200; frame++) {
          g.update(0.05);

          if (Math.hypot(g.state.player.x - point.x, g.state.player.z - point.z) < 0.35) return;
        }

        throw new Error('试玩真实走位超时：' + JSON.stringify(point));
      };

      move(field.outputPoint);

      for (let frame = 0; frame < 40; frame++) g.update(0.05);

      const lockedTomatoes = g.state.player.inventory.filter(
        /** 锁田区域即使有作者植株配置，也不能产生可收割番茄。 */
        (product) => product === 'tomato',
      ).length;

      if (field.active || lockedTomatoes !== 0) throw new Error('未付80前番茄田已可收割');

      move(altar.cashApproachPoint || altar.cashPoint);

      for (let frame = 0; frame < 2400 && g.state.money < 80; frame++) g.update(0.05);

      if (g.state.money < 80) throw new Error('第一章自然经营未赚够开田80金币');

      const pad = g.unlocks.find(
        /** 只购买实际绑定番茄田的建设阶段。 */
        (entry) =>
          g.levelDefinition.stages
            .find(
              /** 作者阶段引用是唯一建设归属。 */
              (stage) => stage.id === entry.id,
            )
            ?.stations.includes(field.id),
      );

      const paymentBefore = { money: g.state.money, earned: g.state.earned };

      move(pad);

      for (let frame = 0; frame < 1200 && !field.active; frame++) g.update(0.05);

      if (!field.active) throw new Error('实际支付后番茄田仍未开放');

      const paymentAfter = { money: g.state.money, earned: g.state.earned };

      move(field.outputPoint);

      for (let frame = 0; frame < 240; frame++) {
        g.update(0.05);

        if (
          g.state.player.inventory.filter(
            /** 必须发生真实挥割后才结束首次采集验证。 */
            (product) => product === 'tomato',
          ).length >= 3
        )
          break;
      }

      g.cancelMove();
      c.save();

      return {
        before,
        after: { x: g.state.player.x, z: g.state.player.z },
        time: g.state.time,
        lockedTomatoes,
        paymentBefore,
        paymentAfter,
        padCost: pad.cost,
        fieldActive: field.active,
      };
    },
  );

  assert.equal(report.move.lockedTomatoes, 0);
  assert.equal(report.move.padCost, 80);
  assert(report.move.fieldActive);

  assert.equal(
    report.move.paymentBefore.money +
      (report.move.paymentAfter.earned - report.move.paymentBefore.earned) -
      report.move.paymentAfter.money,
    80,
    '必须从真实钱包支付80，不能免费开放番茄田',
  );

  report.saved = await snapshot();

  assert(
    report.saved.fieldActive && report.saved.tomatoCount >= 3,
    '真实付款开田并挥割后才能保存带番茄的试玩进度',
  );

  await page.reload();
  await ready();
  report.reloaded = await snapshot();
  assert(report.reloaded.time >= report.saved.time, '正常刷新必须继续已有试玩进度');
  assert.deepEqual(report.reloaded.stages, report.saved.stages);
  assert.deepEqual(report.reloaded.hired, report.saved.hired);
  assert.deepEqual(report.reloaded.official, [sentinel, sentinel, sentinel]);
  await page.goto(report.url);
  await ready();
  report.reentered = await snapshot();
  assert(report.reentered.time >= report.saved.time, '重复试玩入口不能覆盖已保存的经营时间');

  assert(
    Math.hypot(
      report.reentered.player.x - report.saved.player.x,
      report.reentered.player.z - report.saved.player.z,
    ) < 0.5,
    '重复试玩入口必须恢复走动后位置，不能回到种子档',
  );

  assert.deepEqual(report.reentered.official, [sentinel, sentinel, sentinel]);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  await screenshot('trial-reentered-progress.png');
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;
} finally {
  await fs.writeFile(new URL('verification.json', output), JSON.stringify(report, null, 2));
  await browser.close();
}

console.log(
  JSON.stringify({
    passed: report.passed,
    failure: report.failure,
    initial: report.initial,
    savedTime: report.saved?.time,
    reenteredTime: report.reentered?.time,
    errors: report.errors,
    network: report.network,
  }),
);
