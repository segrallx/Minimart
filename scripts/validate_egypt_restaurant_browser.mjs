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
        facilities: nodes([
          author?.kitchenNode,
          author?.fieldNode,
          ...(author?.coopNodes || []),
          ...(author?.tableNodes || []),
        ]),
        meals: nodes(author?.mealNodes),
        trash: nodes(author?.trashNodes),
        entrance: nodes([author?.entranceNode, author?.spawnPoint, author?.exitPoint]),
        meshes,
      };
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
        !['03-backpack-tomato', '04-backpack-egg', '05-cooking'].includes(result.capture),
      );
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
    }),
  );

  assert(report.flow.captures['07-dirty'], '必须截图真实脏桌');
  assert(report.flow.captures['08-angry'], '必须验证脏桌阻塞后的等位愤怒');
  assert(report.flow.captures['09-manual-cleaned'], '必须验证手动清桌完成');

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
  await screenshot('10-four-tables-three-jobs.png', true);

  report.continuation = await page.evaluate(
    /** 玩家不再发任何移动命令，持续模拟确认三岗位真正循环而非只完成手中存量。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const before = g.state.restaurant.served;
      const eventStart = window.__restaurantDriver.events.length;

      g.cancelMove();

      for (let frame = 0; frame < 2400; frame++) {
        g.update(0.05);

        if (frame % 4 === 0) c.sceneView.sync(g.state, g);
      }

      return {
        seconds: 120,
        playerCommands: 0,
        servedBefore: before,
        servedAfter: g.state.restaurant.served,
        events: window.__restaurantDriver.events.slice(eventStart),
      };
    },
  );

  assert(
    report.continuation.servedAfter >= report.continuation.servedBefore + 3,
    '浏览器中玩家停手后三岗必须持续完成至少三单',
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
  await browser.close();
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
