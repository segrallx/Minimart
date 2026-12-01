// 验收独立 HTML 包的一权关真实加载、触控、响应式画布、自然经营与隔离读档。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { YiquanFlowDriver } from '../gameplay/yiquan-flow-driver.ts';
import { reconstructionScene } from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const definitionFile = path.join(
  root,
  'cocos-first/assets/resources/mm/yiquan1/level-definition.json',
);

const expectedDefinition = JSON.parse(await fs.readFile(definitionFile, 'utf8'));

const dependency =
  process.env.MINIMART_PLAYWRIGHT ||
  path.join(
    homedir(),
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
  );

const { chromium } = require(dependency);
const scope = process.env.MINIMART_BROWSER_SCOPE || 'full';
const maxBatches = Number(process.env.MINIMART_BROWSER_BATCHES || 800);
const scene = reconstructionScene('yiquan1');
const authoringExpectedPath = process.env.MINIMART_AUTHORING_EXPECTED;

const authoringExpected = authoringExpectedPath
  ? JSON.parse(await fs.readFile(authoringExpectedPath, 'utf8'))
  : null;

const reportPrefix =
  process.env.MINIMART_REPORT_PREFIX || (authoringExpected ? 'browser-authored' : 'browser');

assert(scene, '一权关必须已登记独立场景与存档');
assert(['full', 'expanded'].includes(scope), '浏览器覆盖范围只能是 full 或 expanded');
assert(Number.isInteger(maxBatches) && maxBatches > 0, '批次数必须为正整数');
assert(/^[a-z0-9-]{1,48}$/.test(reportPrefix), '报告前缀只能使用短横线、小写字母和数字');

const run = new Date().toISOString().replace(/[^0-9]/g, '');
const url = new URL(process.env.MINIMART_TEST_URL || 'http://127.0.0.1:8770/');

url.searchParams.set('scene', 'yiquan1');
url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('plan', 'yiquan-browser');
url.searchParams.set('run', run);

const output = path.join(root, 'fidelity-audit/yiquan1');
const errors = [];
const network = [];
const screenshots = [];
const sizes = [];
const sales = [];
const checkpoints = [];

const report = {
  capturedAt: new Date().toISOString(),
  url: url.href,
  scope,
  reportPrefix,
  passed: false,
  coverage: {
    coldLoad: false,
    nativeAuthoring: false,
    realTouch: false,
    portraitAndLandscapeDpr2: false,
    firstSale: false,
    expandedArea: false,
    bothCashiers: false,
    pageReloadRestored: false,
    naturalCompletion: false,
    continueAfterComplete: null,
    authoredEditPropagation: null,
    authoredPadPositions: false,
  },
  screenshots,
  sizes,
  sales,
  checkpoints,
  errors,
  network,
};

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

page.on(
  'pageerror',
  /** 页面异常包含实际运行栈，记录后仍写出失败报告，不能静默吞掉。 */
  (error) => errors.push({ type: 'pageerror', message: error.message }),
);

page.on(
  'console',
  /** Cocos 资源与游戏主动报告的错误同样影响可体验包的通过结论。 */
  (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', message: message.text() });
  },
);

page.on(
  'response',
  /** 校验完整静态包中的脚本和资源，而不是只检验 HTML 首页。 */
  (response) => {
    if (response.status() >= 400)
      network.push({ type: 'http', status: response.status(), url: response.url() });
  },
);

page.on(
  'requestfailed',
  /** 主动重载取消旧请求属于浏览器行为，其余网络失败均保留为资源问题。 */
  (request) => {
    const message = request.failure()?.errorText || 'Unknown request failure';

    if (!message.includes('ERR_ABORTED'))
      network.push({ type: 'requestfailed', message, url: request.url() });
  },
);

/** 等待目标场景与相机实际可用，避免把旧场景短暂 ready 当成当前包加载完成。 */
async function ready() {
  await page.waitForFunction(
    /** 完成身份、经营与画布的共同就绪检查后才能采集状态。 */
    () =>
      window.__mm?.ready &&
      window.__mm.sceneInfo?.id === 'yiquan1' &&
      window.__mm.simulation &&
      document.querySelector('canvas')?.width > 0,
    null,
    { timeout: 90000 },
  );
}

/** 截图来自本轮真实浏览器画面，文件名与报告一一对应。 */
async function screenshot(name) {
  const file = path.join(output, name.replace(/^browser/, reportPrefix));

  await page.screenshot({ path: file });
  screenshots.push(path.relative(root, file));
}

/** 只注入同一自然经营驱动；停止组件时钟后由真实 Game 正常时间步推进，避免双时钟。 */
async function attachDriver() {
  await page.evaluate(
    /** 不改变钱包、库存、设施或解锁，只建立普通移动与事件观测入口。 */
    (source) => {
      const component = window.__mm;

      component.enabled = false;
      window.__yiquanDriver = new ((0, eval)(`(${source})`))({ includeBranches: true });
    },
    YiquanFlowDriver.toString(),
  );
}

/** 从真实页面读回最小经营快照，供重载前后比较，包含正在携带的商品和已付地贴。 */
async function stateSnapshot() {
  return page.evaluate(
    /** 状态只读，不用保存夹具或直接设置解锁来伪造覆盖阶段。 */
    () => {
      const component = window.__mm;
      const state = component.simulation.state;

      return {
        scene: component.sceneInfo.id,
        saveKey: component.saveKey,
        money: state.money,
        stages: [...state.unlockedStages],
        hired: [...state.hired],
        inventory: [...state.player.inventory],
        served: state.served,
        time: state.time,
      };
    },
  );
}

/** 仅比较预期文件明确列出的字段，坐标允许 Creator 浮点序列化产生的微小舍入。 */
function assertAuthoredValue(actual, expected, field) {
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', `${field} 应是数值`);
    assert(Math.abs(actual - expected) < 0.0001, `${field}: ${actual} != ${expected}`);

    return;
  }

  if (Array.isArray(expected)) {
    assert(Array.isArray(actual), `${field} 应是数组`);
    assert.equal(actual.length, expected.length, `${field} 长度变化`);

    expected.forEach(
      /** 按真实队列和角点索引比较，不能把变更顺序误当作同一集合。 */
      (value, index) => assertAuthoredValue(actual[index], value, `${field}[${index}]`),
    );

    return;
  }

  if (expected && typeof expected === 'object') {
    assert(actual && typeof actual === 'object', `${field} 应是对象`);

    for (const [key, value] of Object.entries(expected))
      assertAuthoredValue(actual[key], value, `${field}.${key}`);

    return;
  }

  assert.deepEqual(actual, expected, field);
}

/** 对照正式数据中的全部建设与招聘地贴，省略未显式配置的高度并保持稳定 ID 顺序。 */
function padCoordinates(definition) {
  const result = {};

  for (const kind of ['stages', 'jobs']) {
    result[kind] = definition[kind]
      .map(
        /** 位置和费用同时比较，防止旧作者缓存保留同名但已经过期的地贴配置。 */
        (pad) => ({
          id: pad.id,
          x: pad.x,
          z: pad.z,
          ...(typeof pad.y === 'number' ? { y: pad.y } : {}),
          cost: pad.cost,
        }),
      )
      .sort(
        /** 按稳定业务 ID 比较，不把 Creator 层级顺序变化误判为坐标变化。 */ (a, b) =>
          a.id.localeCompare(b.id),
      );
  }

  return result;
}

let failure;

try {
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await ready();
  report.coverage.coldLoad = true;

  const initial = await page.evaluate(
    /** 初始资产必须来自一权作者场景，编辑辅助隐藏且正式存档槽保持未写入。 */
    (formalKey) => {
      const component = window.__mm;
      const game = component.simulation;
      const markers = component.levelAuthoring?.editorOnlyNodes || [];

      return {
        scene: component.sceneInfo.id,
        datasetRoot: component.datasetRoot,
        definitionId: game.levelDefinition.id,
        money: game.state.money,
        stages: [...game.state.unlockedStages],
        saveKey: component.saveKey,
        automaticRun: component.automaticRun,
        nativeAuthoring: !!component.levelAuthoring,
        markerCount: markers.length,
        hiddenMarkers: markers.every(
          /** 定位模型只在 Creator 显示，游玩不能看见编辑标记。 */
          (node) => !node.activeInHierarchy,
        ),
        formalSave: localStorage.getItem(formalKey),
        player: { x: game.state.player.x, z: game.state.player.z },
        activeCashiers: game.state.stations
          .filter(
            /** 初始只能启用祭台收银，不提前开放上区的独立收银台。 */
            (station) => station.kind === 'cashier' && station.active,
          )
          .map(/** 记录稳定业务 ID 便于与实际客群归属核对。 */ (station) => station.id),
      };
    },
    scene.saveKey,
  );

  report.initial = initial;
  assert.equal(initial.scene, 'yiquan1');
  assert.equal(initial.datasetRoot, 'mm/yiquan1');
  assert.equal(initial.money, 15);
  assert.deepEqual(initial.stages, ['base']);
  assert(initial.saveKey.startsWith(scene.saveKey + ':unlock-editor:yiquan-browser:'));
  assert.equal(initial.automaticRun, false);
  assert.equal(initial.nativeAuthoring, true);
  assert(initial.markerCount > 0);
  assert.equal(initial.hiddenMarkers, true);
  assert.equal(initial.formalSave, null);
  assert.deepEqual(initial.activeCashiers, ['AltarCashier']);
  report.coverage.nativeAuthoring = true;

  const compiledPads = await page.evaluate(
    /** 从浏览器实际编译结果取全量地贴，不通过基础 JSON 或编辑器 UI 反推运行位置。 */
    () => {
      const definition = window.__mm.simulation.levelDefinition;

      return { stages: definition.stages, jobs: definition.jobs };
    },
  );

  const expectedPads = padCoordinates(expectedDefinition);
  const actualPads = padCoordinates(compiledPads);

  assert.equal(expectedPads.stages.length + expectedPads.jobs.length, 20);
  assertAuthoredValue(actualPads, expectedPads, 'pads');

  const paidPads = [...actualPads.stages, ...actualPads.jobs].filter(
    /** base 是初始完成别名，其余十九块应是正式正价建设或招聘地贴。 */
    (pad) => pad.id !== 'base',
  );

  assert.equal(paidPads.length, 19);
  assert(paidPads.every(/** 所有实际付费地贴都必须保留正价。 */ (pad) => pad.cost > 0));

  report.padCompilation = {
    expectedDefinition: path.relative(root, definitionFile),
    stageCount: actualPads.stages.length,
    jobCount: actualPads.jobs.length,
    paidPadCount: paidPads.length,
    expected: expectedPads,
    actual: actualPads,
  };

  report.coverage.authoredPadPositions = true;

  if (authoringExpected) {
    assert(authoringExpected.fields, '作者结果预期文件必须包含 fields');

    const fields = await page.evaluate(
      /** 读取真实经营层编译结果，验证取货点、排队点与互动区采用已保存作者修改。 */
      () => {
        const game = window.__mm.simulation;

        return {
          customerSlots: game.station('GauzeShelf').customerSlots,
          queueSlots: game.station('AltarCashier').queueSlots,
          inputCorners: game.levelDefinition.interactionAreas.GauzeShelf.input[0].corners,
        };
      },
    );

    assertAuthoredValue(fields, authoringExpected.fields, 'fields');

    report.authoredEditPropagation = {
      expectedFile: path.relative(root, path.resolve(authoringExpectedPath)),
      expected: authoringExpected.fields,
      actual: fields,
    };

    report.coverage.authoredEditPropagation = true;
  }

  await screenshot('browser-mobile-initial.png');

  const touch = await context.newCDPSession(page);

  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 90, y: 650 }],
  });

  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 165, y: 650 }],
  });

  await page.waitForTimeout(450);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  const movement = await page.evaluate(
    /** 以真实触控后的位移验证浮动摇杆，禁止传送或直接赋玩家坐标。 */
    () => ({ x: window.__mm.simulation.state.player.x, z: window.__mm.simulation.state.player.z }),
  );

  report.movement = movement;
  assert(Math.hypot(movement.x - initial.player.x, movement.z - initial.player.z) > 0.5);
  report.coverage.realTouch = true;

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);

    await page.waitForFunction(
      /** 等待画布实际完成旋转后的物理尺寸更新，而不是靠 CSS 外框推断。 */
      ({ width, height }) =>
        document.querySelector('canvas')?.width === width * devicePixelRatio &&
        document.querySelector('canvas')?.height === height * devicePixelRatio &&
        Math.abs(window.__mm.camera.camera.aspect - width / height) < 0.001,
      viewport,
    );

    const size = await page.evaluate(
      /** 相机 aspect 与物理画布必须同时匹配，避免横竖切换后比例失真。 */
      () => ({
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
        canvas: [document.querySelector('canvas').width, document.querySelector('canvas').height],
        aspect: window.__mm.camera.camera.aspect,
      }),
    );

    assert.equal(size.dpr, 2);
    assert.equal(size.width, viewport.width);
    assert.equal(size.height, viewport.height);
    assert.deepEqual(size.canvas, [viewport.width * 2, viewport.height * 2]);
    assert(Math.abs(size.aspect - viewport.width / viewport.height) < 0.001);
    sizes.push(size);

    if (viewport.width > viewport.height) await screenshot('browser-landscape-initial.png');
  }

  report.coverage.portraitAndLandscapeDpr2 = true;
  await page.setViewportSize({ width: 1280, height: 720 });
  await attachDriver();

  let result;
  let seenSales = 0;
  let lastStageCount = initial.stages.length;

  for (let batch = 0; batch < maxBatches; batch++) {
    result = await page.evaluate(
      /** 每批仅使用真实移动、采集、加工、取货、补货和收银状态机推进正常时差。 */
      () => {
        const component = window.__mm;
        const game = component.simulation;
        const driver = window.__yiquanDriver;

        for (let step = 0; step < 250 && !driver.done; step++) {
          driver.update(game, 0.05);
          game.update(0.05);
        }

        component.sceneView.sync(game.state, game);
        component.cameraRig.update(game.state.player, component.zoom, component.allMap);
        component.hud.update(game.state, game);
        component.lateUpdate();

        return {
          done: driver.done,
          completed: game.state.completed,
          time: game.state.time,
          money: game.state.money,
          served: game.state.served,
          stages: [...game.state.unlockedStages],
          hired: [...game.state.hired],
          sales: [...driver.sales],
          soldProducts: [...driver.soldProducts],
          history: driver.history.slice(-8),
          activeCashiers: game.state.stations
            .filter(
              /** 扩建完成后真实上区柜台应启用，而不是只有地图上出现模型。 */
              (station) => station.kind === 'cashier' && station.active,
            )
            .map(/** 以稳定柜台 ID 对照实际成交归属。 */ (station) => station.id),
        };
      },
    );

    sales.push(...result.sales.slice(seenSales));
    seenSales = result.sales.length;
    report.result = { ...result, sales: result.sales.length };
    report.coverage.firstSale = sales.length > 0;
    report.coverage.expandedArea = result.stages.includes('resinShelf');

    report.coverage.bothCashiers =
      sales.some(/** 初始区必须有真实祭台收银。 */ (sale) => sale.cashier === 'AltarCashier') &&
      sales.some(/** 扩建区必须有真实上台收银。 */ (sale) => sale.cashier === 'UpperCashier');

    if (lastStageCount !== result.stages.length) {
      lastStageCount = result.stages.length;

      const checkpoint = {
        time: result.time,
        stages: result.stages,
        served: result.served,
        money: result.money,
      };

      checkpoints.push(checkpoint);
      console.log(JSON.stringify(checkpoint));
    }

    if (!report.coverage.pageReloadRestored && result.stages.includes('resinShelf')) {
      await page.evaluate(
        /** 只取消普通移动并调用游戏本身的存档入口，再用页面重载验证实际持久化。 */
        () => {
          const component = window.__mm;

          component.simulation.cancelMove();
          component.save();
        },
      );

      const before = await stateSnapshot();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await ready();

      const after = await stateSnapshot();

      assert.equal(after.scene, before.scene);
      assert.equal(after.saveKey, before.saveKey);
      assert.equal(after.money, before.money);
      assert.deepEqual(after.stages, before.stages);
      assert.deepEqual(after.hired, before.hired);
      assert.deepEqual(after.inventory, before.inventory);
      assert(after.time >= before.time);
      report.reload = { before, after };
      report.coverage.pageReloadRestored = true;
      seenSales = 0;
      await attachDriver();
    }

    if (result.done) {
      report.coverage.naturalCompletion = true;
      break;
    }

    if (
      scope === 'expanded' &&
      report.coverage.firstSale &&
      report.coverage.expandedArea &&
      report.coverage.bothCashiers &&
      report.coverage.pageReloadRestored
    )
      break;
  }

  assert.equal(report.coverage.firstSale, true, JSON.stringify(report.result));
  assert.equal(report.coverage.expandedArea, true, JSON.stringify(report.result));
  assert.equal(report.coverage.bothCashiers, true, JSON.stringify(report.result));
  assert.equal(report.coverage.pageReloadRestored, true, JSON.stringify(report.result));
  assert.deepEqual([...report.result.activeCashiers].sort(), ['AltarCashier', 'UpperCashier']);

  if (scope === 'full') assert.equal(report.coverage.naturalCompletion, true);

  for (const sale of sales)
    assert.equal(sale.cashier, sale.group === 'upper' ? 'UpperCashier' : 'AltarCashier');

  if (report.coverage.naturalCompletion) {
    await screenshot('browser-completed.png');
    await page.getByRole('button', { name: '继续经营', exact: true }).click();

    await page.waitForFunction(
      /** 通过真实通关弹窗按钮返回营业画面，防止总览截图被弹窗遮住。 */
      () => document.querySelector('.mm-overlay')?.hidden === true,
    );

    report.coverage.continueAfterComplete = true;
  }

  await screenshot('browser-progress.png');

  await page.evaluate(
    /** 全图展示只改变相机取景，不开放设施、不改经营进度。 */
    () => {
      const component = window.__mm;

      component.allMap = true;
      component.cameraRig.update(component.simulation.state.player, component.zoom, true);
      component.lateUpdate();
    },
  );

  await screenshot('browser-overview.png');

  const formalSave = await page.evaluate(
    /** QA 过程不能生成或覆盖用户将使用的一权正式存档。 */
    (key) => localStorage.getItem(key),
    scene.saveKey,
  );

  assert.equal(formalSave, null);
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
  report.passed = true;
} catch (error) {
  failure = error;

  report.failure =
    error instanceof Error ? { message: error.message, stack: error.stack } : String(error);

  try {
    await screenshot('browser-failure.png');
  } catch (captureError) {
    report.captureFailure = String(captureError);
  }
} finally {
  report.finishedAt = new Date().toISOString();

  await fs.writeFile(
    path.join(output, `${reportPrefix}-validation.json`),
    JSON.stringify(report, null, 2) + '\n',
  );

  await context.close();
  await browser.close();
}

console.log(
  JSON.stringify({ passed: report.passed, scope, coverage: report.coverage, errors, network }),
);

if (failure) throw failure;
