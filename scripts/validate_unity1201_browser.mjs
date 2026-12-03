// 在真实浏览器验证迁移关卡的人物、触控、自然经营、响应式画布和独立读档。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { YiquanFlowDriver } from '../gameplay/yiquan-flow-driver.ts';
import { Unity1201FlowDriver } from '../gameplay/unity1201-flow-driver.ts';

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const output = new URL('../temp/unity1201/', import.meta.url);
const userWindow = process.env.MINIMART_USER_WINDOW === '1';

const url = new URL(
  process.env.MINIMART_TEST_URL ||
    (userWindow ? 'http://localhost:7460/' : 'http://127.0.0.1:7460/'),
);

url.searchParams.set(
  'scene',
  url.port === '7460' ? '660634dd-4845-495f-a9b3-59ba30585cf7' : 'unity-egypt1201',
);

url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('run', 'browser-' + Date.now());

if (userWindow) url.search = ''; // 全新浏览器上下文保留同一地址，存储仍与用户浏览器完全隔离。

const report = { passed: false, url: url.href, errors: [], network: [], checkpoints: [] };

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({
  viewport: userWindow ? { width: 2844, height: 1407 } : { width: 390, height: 844 },
  deviceScaleFactor: userWindow ? 0.8999999761581421 : 2,
  isMobile: !userWindow,
  hasTouch: true,
});

const page = await context.newPage();

page.on(
  'pageerror',
  /** 保存实际运行异常，不把画布出现当作游戏可用。 */ (e) => report.errors.push(e.stack),
);

page.on(
  'console',
  /** 资源错误同样进入验收报告。 */ (m) => {
    if (m.type() === 'error') report.errors.push({ message: m.text(), location: m.location() });
  },
);

page.on(
  'response',
  /** 拒绝丢失运行资源；Creator 的可选网页图标单独忽略。 */ (r) => {
    if (r.status() >= 400 && !r.url().endsWith('favicon.ico'))
      report.network.push({ status: r.status(), url: r.url() });
  },
);

/** 必须等待本关的经营对象与角色实例一起就绪。 */
async function ready() {
  await page.waitForFunction(
    /** 不接受其他关卡或尚未建立的人物。 */ () =>
      window.__mm?.ready &&
      window.__mm.sceneInfo.id === 'unity-egypt1201' &&
      window.__mm.sceneView.actorRenderer.actors.has('player'),
    null,
    { timeout: 90000 },
  );
}

/** 所有截图均来自本轮实际渲染结果。 */
async function screenshot(name) {
  await page.screenshot({ path: new URL(name, output).pathname });
}

try {
  await page.goto(url.href);
  await ready();

  const initial = await page.evaluate(
    /** 检查缺角色曾出现的无效缩放和包围盒，同时读取真实位置。 */ () => {
      const c = window.__mm,
        a = c.sceneView.actorRenderer.actors.get('player');

      return {
        player: { x: c.simulation.state.player.x, z: c.simulation.state.player.z },
        scale: { x: a.node.worldScale.x, y: a.node.worldScale.y, z: a.node.worldScale.z },
        bounds: a.renderers[0].mr.model.worldBounds,
        height: (
          /** 用真实顶点高度避免宽松包围盒误报角色尺寸。 */ () => {
            const ys = a.renderers.flatMap(
              /** 汇总所有身体子网格。 */ (r) =>
                Array.from(r.part.positions).filter(
                  /** 仅取三维顶点的高度分量。 */ (_, i) => i % 3 === 1,
                ),
            );

            return (Math.max(...ys) - Math.min(...ys)) * a.node.worldScale.y;
          }
        )(),
        targetHeight: c.sceneView.assets.sceneData.characterMetrics?.player.sourceHeight,
        author: !!c.levelAuthoring,
      };
    },
  );

  for (const value of Object.values(initial.scale)) assert(Number.isFinite(value) && value > 0);

  assert(initial.author, '运行必须来自已保存的原生作者场景');

  assert(
    Math.abs(initial.height - initial.targetHeight) < 0.2,
    '站立人物实测身高应与Unity实例一致',
  );

  report.character = initial;
  await screenshot('browser-initial.png');
  const cdp = await context.newCDPSession(page);

  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 140, y: 620 }],
  });

  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 200, y: 620 }],
  });

  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await screenshot('browser-after-touch.png');

  const moved = await page.evaluate(
    /** 只读取触控之后的模拟坐标，不能以直接位移伪造输入。 */ () => ({
      x: window.__mm.simulation.state.player.x,
      z: window.__mm.simulation.state.player.z,
    }),
  );

  assert(
    Math.hypot(moved.x - initial.player.x, moved.z - initial.player.z) > 0.5,
    '真实触控应移动角色',
  );

  report.touch = { from: initial.player, to: moved };

  await page.evaluate(
    /** 停止组件自动时钟，验证驱动只调用普通移动与驻留。 */ (source) => {
      window.__mm.enabled = false;
      window.__unityDriver = (0, eval)(source);
    },
    `(()=>{${YiquanFlowDriver.toString()};${Unity1201FlowDriver.toString()};` +
      'return new Unity1201FlowDriver({includeJobs:true});})()',
  );

  let firstSale = false;

  for (let batch = 0; batch < 1000; batch++) {
    const state = await page.evaluate(
      /** 逐步正常推进真实经营，画面同步同一状态，不改钱、库存或解锁。 */ () => {
        const c = window.__mm,
          g = c.simulation,
          d = window.__unityDriver;

        for (let n = 0; n < 250 && !d.done; n++) {
          d.update(g, 0.05);
          g.update(0.05);
        }

        c.sceneView.sync(g.state, g);
        c.cameraRig.update(g.state.player, c.zoom, c.allMap);
        c.hud.update(g.state, g);
        c.lateUpdate();

        return {
          done: d.done,
          time: g.state.time,
          money: g.state.money,
          served: g.state.served,
          stages: [...g.state.unlockedStages],
          hired: [...g.state.hired],
          sales: d.sales.length,
          products: [...d.soldProducts],
        };
      },
    );

    if (batch % 40 === 0 || state.done) {
      report.checkpoints.push(state);
      console.log(JSON.stringify(state));
    }

    if (!firstSale && state.sales) {
      firstSale = true;
      await screenshot('browser-first-sale.png');
    }

    report.result = state;

    if (state.done || (process.env.MINIMART_SMOKE_ONLY === '1' && state.sales > 0)) break;
  }

  assert(report.result.sales > 0, '必须出现真实成交');

  if (process.env.MINIMART_SMOKE_ONLY !== '1')
    assert(report.result.done, '必须完成全部建设与五类首售');

  await screenshot('browser-result.png');

  for (const size of url.port === '7460'
    ? []
    : [
        { width: 844, height: 390 },
        { width: 390, height: 844 },
      ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(200);

    const viewport = await page.evaluate(
      /** 同时核对物理画布与相机比例，防止仅 CSS 拉伸。 */ () => {
        const c = document.querySelector('canvas');

        return {
          width: innerWidth,
          height: innerHeight,
          canvasWidth: c.width,
          canvasHeight: c.height,
          aspect: window.__mm.camera.camera.aspect,
        };
      },
    );

    assert(Math.abs(viewport.aspect - viewport.width / viewport.height) < 0.01);

    assert(
      Math.abs(viewport.canvasWidth - viewport.width * (userWindow ? 0.8999999761581421 : 2)) <= 1,
    );

    assert(
      Math.abs(viewport.canvasHeight - viewport.height * (userWindow ? 0.8999999761581421 : 2)) <=
        1,
    );
  }

  const before = await page.evaluate(
    /** 保存正式序列化结果，再进行真正页面重载。 */ () => {
      const c = window.__mm;

      c.save();

      return {
        money: c.simulation.state.money,
        stages: [...c.simulation.state.unlockedStages],
        hired: [...c.simulation.state.hired],
      };
    },
  );

  await page.reload();
  await ready();

  const after = await page.evaluate(
    /** 重载后只读比较独立试玩档，不写回快照。 */ () => {
      const c = window.__mm;

      c.enabled = false;

      return {
        money: c.simulation.state.money,
        stages: [...c.simulation.state.unlockedStages],
        hired: [...c.simulation.state.hired],
      };
    },
  );

  assert.deepEqual(after, before);
  report.persistence = { before, after };
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  await screenshot('browser-failed.png');
  process.exitCode = 1;
} finally {
  await fs.writeFile(new URL('browser-validation.json', output), JSON.stringify(report, null, 2));

  console.log(
    JSON.stringify({ passed: report.passed, failure: report.failure, result: report.result }),
  );

  await browser.close();
}
