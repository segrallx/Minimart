// 用真实浏览器验证视频关的冷启动、触控、原生区域显隐、自然经营、棺材运输和独立存档。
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

const output = new URL('../temp/egypt-video/', import.meta.url);
const oldSaveKey = 'mm-unity-egypt1201-v1';
const sentinel = 'egypt-original-save-sentinel-' + Date.now();
const url = new URL(process.env.MINIMART_TEST_URL || 'http://localhost:7457/');

if (!url.searchParams.has('scene'))
  url.searchParams.set('scene', '47fc49fd-c89c-4ddb-8d07-a415f1a7395e');

url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('run', 'video-browser-' + Date.now());

const report = {
  passed: false,
  url: url.href,
  errors: [],
  network: [],
  checkpoints: [],
  coffinSamples: [],
  groundSamples: [],
  screenshots: [],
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

await context.addInitScript(
  /** 只在隔离浏览器首次访问时放入旧关哨兵，重载时不掩盖任何意外覆盖。 */
  ({ key, value }) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  },
  { key: oldSaveKey, value: sentinel },
);

const page = await context.newPage();

page.on(
  'pageerror',
  /** 记录浏览器实际异常，资源有画面不代表经营系统可用。 */
  (error) => report.errors.push(error.stack || String(error)),
);

page.on(
  'console',
  /** 控制台错误与页面异常都必须进入最终验收报告。 */
  (message) => {
    if (message.type() === 'error')
      report.errors.push({ message: message.text(), location: message.location() });
  },
);

page.on(
  'response',
  /** 完整运行资源不得丢失，只忽略浏览器自动请求的可选站点图标。 */
  (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ status: response.status(), url: response.url() });
  },
);

/** 等到真实作者场景、模拟和人物实例同时就绪，避免只验证一个空画布。 */
async function ready() {
  await page.waitForFunction(
    /** 只接受本轮视频关，不允许误入旧1201或尚未渲染角色的启动过程。 */
    () =>
      window.__mm?.ready &&
      window.__mm.sceneInfo.id === 'unity-egypt1201-video' &&
      window.__mm.levelAuthoring &&
      window.__mm.sceneView.actorRenderer.actors.has('player'),
    null,
    { timeout: 90000 },
  );
}

/** 等到浏览器提交当前帧，再保存截图，所有图片均来自本轮真实渲染。 */
async function screenshot(name) {
  await page.evaluate(
    /** 两个真实浏览器帧让Cocos变换和WebGL提交完成，不替换截图中的内容。 */
    () =>
      new Promise(
        /** 第二帧后才允许截取，避免同步模拟后仍捕获上一帧。 */
        (resolve) =>
          requestAnimationFrame(
            /** 外层回调之后再等待一次浏览器合成。 */
            () => requestAnimationFrame(resolve),
          ),
      ),
  );

  await page.screenshot({ path: new URL(name, output).pathname });
  report.screenshots.push(name);
}

/** 只读保存节点和真正渲染器的层级状态，未来区域内部的局部显隐不被误当成整体开放。 */
async function regionState() {
  return page.evaluate(
    /** 遍历所有子节点含隐藏对象，逐个检查实际MeshRenderer的所属节点是否活跃。 */
    () => {
      const author = window.__mm.levelAuthoring.getVideoCourtyard();

      /** 递归读取整个原生层级，不跳过局部inactive对象。 */
      const meshes = (node) => {
        const result = [];

        /** 记录真实组件启用和节点层级激活状态，不靠父节点标志推断画面。 */
        const visit = (current) => {
          for (const renderer of current.getComponents('cc.MeshRenderer'))
            result.push({
              name: current.name,
              active: current.active,
              activeInHierarchy: current.activeInHierarchy,
              enabled: renderer.enabled,
              enabledInHierarchy: renderer.enabledInHierarchy,
            });

          for (const child of current.children) visit(child);
        };

        if (node) visit(node);

        return result;
      };

      return {
        author: !!author,
        initial: author?.initialRegion?.active ?? null,
        future: author?.futureRegion?.active ?? null,
        partition: author?.partition?.active ?? null,
        futureMeshes: meshes(author?.futureRegion),
        initialMeshes: meshes(author?.initialRegion),
        partitionMeshes: meshes(author?.partition),
        expanded: window.__mm.simulation.state.unlockedStages.includes('video-expansion'),
      };
    },
  );
}

/** 只调整已支持的全图视角和可视同步，不移动人物、重建模型或写入经济状态。 */
async function overview(enabled) {
  await page.evaluate(
    /** 采用游戏自己的镜头、HUD和后投影逻辑，截图反映同一运行状态。 */
    (allMap) => {
      const c = window.__mm;

      c.allMap = allMap;
      c.sceneView.sync(c.simulation.state, c.simulation);
      c.cameraRig.update(c.simulation.state.player, c.zoom, c.allMap);
      c.hud.update(c.simulation.state, c.simulation);
      c.lateUpdate();
    },
    enabled,
  );
}

/** 使用实际界面继续经营，保留通过经营触发过完成弹窗的事实，避免截图被对话框遮挡。 */
async function dismissCompletion() {
  const button = page.getByRole('button', { name: '继续经营', exact: true });

  if (await button.isVisible()) {
    await button.click();
    report.completionDialogDismissed = true;
  }
}

/** 区域检查始终比较原生组及其可见网格，扩张前后不得只有单个入口标记改变。 */
function assertRegion(state, expanded) {
  assert(state.author, '必须存在原生院落作者组件');
  assert.equal(state.initial, true, '初始区域始终保留');
  assert.equal(state.future, expanded, '未来区域必须按真实扩展阶段整体显隐');
  assert.equal(state.partition, !expanded, '初始隔断必须随真实扩展切换');
  assert.equal(state.expanded, expanded);
  assert(state.futureMeshes.length > 0, '未来区域必须保留真实可编辑建筑网格');

  if (!expanded)
    assert(
      state.futureMeshes.every(
        /** 隐藏阶段所有网格必须真正离开激活层级，不能只改祖先属性却残留副本。 */
        (mesh) => !mesh.activeInHierarchy && !mesh.enabledInHierarchy,
      ),
      '扩张前未来区域所有MeshRenderer均不可见',
    );
  else
    assert(
      state.futureMeshes.some(
        /** 允许未来区域内部个别节点仍按自身规则隐藏，但建筑组必须实际显露。 */
        (mesh) => mesh.activeInHierarchy && mesh.enabledInHierarchy,
      ),
      '扩张后必须有未来区域建筑真实可见',
    );
}

try {
  await page.goto(url.href);
  await ready();

  report.ground = await page.evaluate(
    /** 只读原生台阶定义，并在同一平面位置分别诊断台下高度；不移动任何实际角色。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const altar = g.station(g.levelDefinition.ritual.altarStationId);
      const supply = g.station(g.levelDefinition.ritual.supplyStationId);

      const probes = [
        { name: 'service', station: altar, side: 'service', point: altar.usePoint },
        { name: 'supply', station: supply, side: 'input', point: supply.inputPoint },
        { name: 'cash', station: altar, side: 'cash', point: altar.cashPoint },
      ];

      return {
        surfaces: g.levelDefinition.walkableSurfaces,
        underPlatform: probes.map(
          /** 假设角色仍在零高地面时，必须被真实触发规则拒绝，而非隔空服务。 */
          (probe) => ({
            name: probe.name,
            contact: g.playerInteractions.nativeContact(
              { ...probe.point, y: 0 },
              probe.station,
              probe.side,
            ),
          }),
        ),
      };
    },
  );

  assert.equal(report.ground.surfaces.length, 5, '保存场景应有一个高台和四级台阶');

  assert.deepEqual(
    report.ground.surfaces
      .map(
        /** 台面和末级台阶同高，完整保留五个独立作者矩形。 */
        (surface) => surface.height,
      )
      .sort(
        /** 数值排序避免字符串顺序干扰台阶验收。 */
        (a, b) => a - b,
      ),
    [0.625, 1.25, 1.875, 2.5, 2.5],
  );

  for (const probe of report.ground.underPlatform)
    assert.equal(probe.contact, false, '台下禁止' + probe.name + '交互');

  report.character = await page.evaluate(
    /** 冷启动现场检查人物模型、非零比例和已编译作者供料槽，不能以模拟坐标代替人物出现。 */
    () => {
      const c = window.__mm;
      const actor = c.sceneView.actorRenderer.actors.get('player');
      const supply = c.simulation.station(c.simulation.levelDefinition.ritual.supplyStationId);

      return {
        sceneId: c.sceneInfo.id,
        levelId: c.simulation.levelDefinition.id,
        saveKey: c.saveKey,
        player: { x: c.simulation.state.player.x, z: c.simulation.state.player.z },
        actorActive: actor.node.activeInHierarchy,
        scale: {
          x: actor.node.worldScale.x,
          y: actor.node.worldScale.y,
          z: actor.node.worldScale.z,
        },
        rendererCount: actor.renderers.length,
        rendered: actor.renderers.some(
          /** 检查实际渲染模型已经创建，避免空人物根节点误通过。 */
          (part) => !!part.mr?.model && part.mr.node.activeInHierarchy,
        ),
        inputSlotCount: supply.inputSlots?.length || 0,
        inputSlotsFinite: (supply.inputSlots || []).every(
          /** 每个作者槽使用保存的世界坐标，不能出现NaN导致商品消失。 */
          (slot) => slot.position?.length === 3 && slot.position.every(Number.isFinite),
        ),
        nativeAuthoring: !!c.levelAuthoring,
      };
    },
  );

  assert(report.character.nativeAuthoring);
  assert(report.character.actorActive && report.character.rendered, '冷启动必须看见玩家');
  assert(report.character.rendererCount > 0);

  for (const scale of Object.values(report.character.scale))
    assert(Number.isFinite(scale) && scale > 0, '人物比例必须为有限正数');

  assert.equal(report.character.inputSlotCount, 96, '低长桌必须读取96个作者供料槽');
  assert(report.character.inputSlotsFinite);
  assert.notEqual(report.character.saveKey, oldSaveKey);
  await screenshot('initial-follow.png');
  report.initialRegion = await regionState();
  assertRegion(report.initialRegion, false);
  await overview(true);
  await screenshot('initial-overview-hidden.png');
  await overview(false);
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

  report.touch = await page.evaluate(
    /** 只读取真实CDP触控之后的位置，验收代码不直接修改人物坐标。 */
    () => ({ x: window.__mm.simulation.state.player.x, z: window.__mm.simulation.state.player.z }),
  );

  assert(
    Math.hypot(
      report.touch.x - report.character.player.x,
      report.touch.z - report.character.player.z,
    ) > 0.5,
    '真实触控应移动角色',
  );

  await screenshot('after-touch.png');

  await page.evaluate(
    /** 触控独立验收结束后只调用正式新局reset；后续全部经营由普通移动和驻留完成。 */
    (source) => {
      const c = window.__mm;

      c.enabled = false;
      c.inputController.cancel(false);
      c.unlockCamera.clear();
      c.simulation.reset();
      c.sceneView.sync(c.simulation.state, c.simulation);
      c.cameraRig.update(c.simulation.state.player, c.zoom, false);
      c.hud.update(c.simulation.state, c.simulation);
      c.lateUpdate();
      window.__egyptVideoDriver = (0, eval)(source);
    },
    `(()=>{${YiquanFlowDriver.toString()};${EgyptVideoFlowDriver.toString()};` +
      'return new EgyptVideoFlowDriver();})()',
  );

  report.walletBeforePayment = await page.evaluate(
    /** 新局真实完成首单并领取20金币，停在钱包首次达到20的帧，保留背负及HUD证据。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const driver = window.__egyptVideoDriver;

      for (let frame = 0; frame < 2400 && g.state.money < 20; frame++) {
        driver.update(g, 0.05);
        g.update(0.05);
        c.sceneView.sync(g.state, g);
      }

      c.cameraRig.update(g.state.player, c.zoom, false);
      c.hud.update(g.state, g);
      c.lateUpdate();
      const actor = c.sceneView.actorRenderer.actors.get('player');

      return {
        money: g.state.money,
        representedMoney: (actor.walletCoinValues || []).reduce(
          /** 代表币可能压缩大额，但数值总和必须与实际钱包完全一致。 */
          (sum, amount) => sum + amount,
          0,
        ),
        visibleCoins:
          actor.walletCoins?.children.filter(
            /** 金币背负节点独立于物料大背包，只数真实激活的硬币。 */
            (node) => node.activeInHierarchy,
          ).length || 0,
        usesNativeCoinGeometry: !!c.sceneView.assets.videoCoinSource,
        hudCoinImage: document.querySelector('.mm-bill')?.getAttribute('src') || '',
      };
    },
  );

  assert.equal(report.walletBeforePayment.money, 20);
  assert.equal(report.walletBeforePayment.representedMoney, 20);
  assert(report.walletBeforePayment.visibleCoins > 0, '20金币须真实背在背上');
  assert(report.walletBeforePayment.usesNativeCoinGeometry, '场景必须使用原1201硬币几何');

  assert(
    report.walletBeforePayment.hudCoinImage.startsWith('data:image/svg'),
    '视频HUD须显示金币而非美元图',
  );

  await screenshot('gold-coins-twenty-on-back.png');

  report.largeCottonBackpack = await page.evaluate(
    /** 独立新局正常赚首20开田，再只靠实际挥割采满60件；不注资、不免费解锁、不造货。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const driver = window.__egyptVideoDriver;

      for (let frame = 0; frame < 2400 && !g.station('u142').active; frame++) {
        driver.update(g, 0.05);
        g.update(0.05);
        c.sceneView.sync(g.state, g);
      }

      if (!g.station('u142').active) throw new Error('大背包验证未自然赚到首轮棉田');

      const field = g.station('u142');
      const loom = g.station('u140');
      const point = driver.contactPoint(g, field, 'output');
      const inputBeforeHarvest = loom.inputs.cotton;
      const producedBeforeHarvest = g.state.stats.produced;
      const eventStart = driver.events.length;

      g.cancelMove();
      g.moveTo(point.x, point.z);

      for (let frame = 0; frame < 2400 && g.state.player.inventory.length < 60; frame++) {
        g.update(0.05);
        c.sceneView.sync(g.state, g);
      }

      // 库存命中先到账，最后一刀仍有飞背动画；正常推进收尾后再检查完整60件常驻外观。
      for (let frame = 0; frame < 20; frame++) {
        g.update(0.05);
        c.sceneView.sync(g.state, g);
      }

      c.cameraRig.update(g.state.player, c.zoom, false);
      c.hud.update(g.state, g);
      c.lateUpdate();
      const actor = c.sceneView.actorRenderer.actors.get('player');

      return {
        walletAfterPayment: {
          money: g.state.money,
          representedMoney: (actor.walletCoinValues || []).reduce(
            /** 支付完成后可见硬币的代表金额应与扣款后的钱包同步。 */
            (sum, amount) => sum + amount,
            0,
          ),
        },
        capacity: g.state.player.capacity,
        inventory: [...g.state.player.inventory],
        visibleCotton: actor.carry.children.filter(
          /** 只数实际激活的棉花模型，不把背包数据或预分配隐藏模型算作可见堆叠。 */
          (node) => node.name === 'cotton' && node.activeInHierarchy,
        ).length,
        inputBeforeHarvest,
        inputAfterHarvest: loom.inputs.cotton,
        producedBeforeHarvest,
        producedAfterHarvest: g.state.stats.produced,
        harvestEvents: driver.events.slice(eventStart).filter(
          /** 每一份背棉必须由真实田块pickup产生。 */
          (event) => event.type === 'pickup' && event.product === 'cotton',
        ).length,
        autoFeedEvents: driver.events.slice(eventStart).filter(
          /** 新要求覆盖旧自动送料，本关不得同时走两种入库路径。 */
          (event) => event.type === 'mow-transfer',
        ).length,
      };
    },
  );

  assert.equal(
    report.largeCottonBackpack.walletAfterPayment.representedMoney,
    report.largeCottonBackpack.walletAfterPayment.money,
  );

  assert(
    report.largeCottonBackpack.walletAfterPayment.money < report.walletBeforePayment.money,
    '真实支付20开田后背负金币必须减少',
  );

  assert.equal(report.largeCottonBackpack.capacity, 60);
  assert.equal(report.largeCottonBackpack.inventory.length, 60);

  assert(
    report.largeCottonBackpack.inventory.every(
      /** 大背包图必须来自真实棉花而非额外商品撑高件数。 */
      (product) => product === 'cotton',
    ),
  );

  assert.equal(report.largeCottonBackpack.visibleCotton, 60, '背上60棉花不能截成3件或16件');

  assert.equal(
    report.largeCottonBackpack.inputAfterHarvest,
    report.largeCottonBackpack.inputBeforeHarvest,
  );

  assert.equal(
    report.largeCottonBackpack.producedAfterHarvest,
    report.largeCottonBackpack.producedBeforeHarvest,
  );

  assert.equal(report.largeCottonBackpack.autoFeedEvents, 0);
  await screenshot('cotton-backpack-sixty.png');

  report.largeCottonDelivery = await page.evaluate(
    /** 从已拍摄的满背包现场正常走到织布机输入区，逐件交出棉花，不改背包或机器库存。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const driver = window.__egyptVideoDriver;
      const loom = g.station('u140');
      const point = driver.contactPoint(g, loom, 'input');
      const eventStart = driver.events.length;

      g.moveTo(point.x, point.z);

      for (let frame = 0; frame < 2400 && g.state.player.inventory.includes('cotton'); frame++) {
        g.update(0.05);
        c.sceneView.sync(g.state, g);
      }

      c.cameraRig.update(g.state.player, c.zoom, false);
      c.hud.update(g.state, g);
      c.lateUpdate();

      return {
        remainingCotton: g.state.player.inventory.filter(
          /** 只比较棉花余量，投完后碰到成品范围的普通取货另行记账。 */
          (product) => product === 'cotton',
        ).length,
        inputs: driver.events.slice(eventStart).filter(
          /** 每件交付都必须是玩家到机器后发出的正式input事件。 */
          (event) =>
            event.type === 'input' && event.product === 'cotton' && event.from === 'player',
        ).length,
        machineInput: loom.inputs.cotton,
        produced: g.state.stats.produced,
      };
    },
  );

  assert.equal(report.largeCottonDelivery.remainingCotton, 0);
  assert.equal(report.largeCottonDelivery.inputs, 60);
  assert(report.largeCottonDelivery.machineInput > 0);
  await screenshot('cotton-input-delivery.png');

  await page.evaluate(
    /** 大背包独立诊断结束后从正常新局重新测首轮节奏，不能把60件测试进度带入主流程。 */
    () => {
      const c = window.__mm;

      c.simulation.reset();
      c.sceneView.sync(c.simulation.state, c.simulation);
      c.cameraRig.update(c.simulation.state.player, c.zoom, false);
      c.hud.update(c.simulation.state, c.simulation);
      c.lateUpdate();
      window.__egyptVideoDriver = new window.__egyptVideoDriver.constructor();
    },
  );

  let firstCoffinCaptured = false;
  let suppliedTableCaptured = false;
  let platformDesktopCaptured = false;

  for (let batch = 0; batch < 1200; batch++) {
    const checkpoint = await page.evaluate(
      /** 小批量正常推进并逐帧同步运输实物，捕获同一棺材在保存路径上的多个世界位置。 */
      () => {
        const c = window.__mm;
        const g = c.simulation;
        const driver = window.__egyptVideoDriver;
        const samples = [];
        const groundSamples = [];
        let workerCottonCarried = 0;
        let workerCottonVisible = 0;

        for (let frame = 0; frame < 5 && !driver.done; frame++) {
          driver.update(g, 0.05);
          g.update(0.05);
          c.sceneView.sync(g.state, g);

          for (const worker of g.state.workers) {
            if (worker.role !== 'mower') continue;

            const actor = c.sceneView.actorRenderer.actors.get(String(worker.id));

            workerCottonCarried = Math.max(workerCottonCarried, worker.inventory.length);

            workerCottonVisible = Math.max(
              workerCottonVisible,
              actor?.carry.children.filter(
                /** 员工同样实际背棉，不能只有工作姿势而没有运输实物。 */
                (node) => node.name === 'cotton' && node.activeInHierarchy,
              ).length || 0,
            );
          }

          for (const entity of [g.state.player, ...g.state.workers]) {
            if (!(entity.y > 0)) continue;

            const actor = c.sceneView.actorRenderer.actors.get(String(entity.id));

            if (actor)
              groundSamples.push({
                time: g.state.time,
                id: entity.id,
                x: entity.x,
                z: entity.z,
                simulationY: entity.y,
                renderedY: actor.node.position.y,
                expectedY: g.groundSurfaces.heightAt(entity),
              });
          }

          const author = c.levelAuthoring.getRitualAuthoring();

          if (g.state.ritual?.phase === 'transport' && author.coffin?.activeInHierarchy)
            samples.push({
              time: g.state.time,
              serviceId: g.state.ritual.serviceId,
              progress: g.state.ritual.coffinProgress,
              position: {
                x: author.coffin.worldPosition.x,
                y: author.coffin.worldPosition.y,
                z: author.coffin.worldPosition.z,
              },
            });
        }

        c.cameraRig.update(g.state.player, c.zoom, c.allMap);
        c.hud.update(g.state, g);
        c.lateUpdate();
        const supply = g.station(g.levelDefinition.ritual.supplyStationId);
        const supplyNodes = c.sceneView.stockRenderer.stock.get(supply.id) || [];

        return {
          done: driver.done,
          time: g.state.time,
          money: g.state.money,
          earned: g.state.earned,
          served: g.state.served,
          dispatched: g.state.ritual?.dispatched || 0,
          phase: g.state.ritual?.phase,
          playerY: g.state.player.y,
          staffOnPlatform: g.state.workers.some(
            /** 祭台员工真实就位后才安排玩家与操作员同台的摄影证据。 */
            (worker) => worker.role === 'cashier' && Math.abs((worker.y || 0) - 2.5) < 1e-6,
          ),
          stages: [...g.state.unlockedStages],
          hired: [...g.state.hired],
          stock: supply.stock,
          supplyVisibleNodes: supplyNodes.filter(
            /** 供料截图只在真实库存网格已显示时采集。 */
            (node) => node.activeInHierarchy,
          ).length,
          supplyPositions: supplyNodes
            .filter(
              /** 只读取本轮实际显示的布卷，不把预分配隐藏节点算成补货。 */
              (node) => node.activeInHierarchy,
            )
            .map(
              /** 与作者槽世界位置一起保留，以核查布卷是否在桌面而非旧货架上。 */
              (node) => ({
                x: node.worldPosition.x,
                y: node.worldPosition.y,
                z: node.worldPosition.z,
              }),
            ),
          samples,
          groundSamples,
          workerCottonCarried,
          workerCottonVisible,
          milestones: { ...driver.milestones },
        };
      },
    );

    report.coffinSamples.push(...checkpoint.samples);
    report.groundSamples.push(...checkpoint.groundSamples);

    report.workerCottonCarried = Math.max(
      report.workerCottonCarried || 0,
      checkpoint.workerCottonCarried,
    );

    report.workerCottonVisible = Math.max(
      report.workerCottonVisible || 0,
      checkpoint.workerCottonVisible,
    );

    if (batch % 20 === 0 || checkpoint.done) {
      report.checkpoints.push(checkpoint);

      console.log(
        JSON.stringify({ time: checkpoint.time, hired: checkpoint.hired, done: checkpoint.done }),
      );
    }

    if (!suppliedTableCaptured && checkpoint.stock > 0 && checkpoint.supplyVisibleNodes > 0) {
      report.suppliedTable = checkpoint;
      await screenshot('supplied-gauze-table.png');
      suppliedTableCaptured = true;
    }

    if (!firstCoffinCaptured && ['coffin-output', 'transport'].includes(checkpoint.phase)) {
      await page.evaluate(
        /** 只把摄影镜头对准实际金棺，不改变玩家位置、运输阶段或任何模型。 */
        () => {
          const c = window.__mm;
          const coffin = c.levelAuthoring.getRitualAuthoring().coffin;

          c.cameraRig.update(
            { x: coffin.worldPosition.x, z: -coffin.worldPosition.z },
            c.zoom,
            false,
          );

          c.lateUpdate();
        },
      );

      await screenshot('first-coffin.png');
      firstCoffinCaptured = true;
    }

    if (
      !platformDesktopCaptured &&
      checkpoint.staffOnPlatform &&
      Math.abs((checkpoint.playerY || 0) - 2.5) < 1e-6
    ) {
      await page.setViewportSize({ width: 1280, height: 800 });

      await page.evaluate(
        /** 自然行走抵达高台时拍摄玩家与操作员，不用传送或修改脚底高度来摆拍。 */
        () => {
          const c = window.__mm;
          const altar = c.simulation.station(c.simulation.levelDefinition.ritual.altarStationId);
          const supply = c.simulation.station(c.simulation.levelDefinition.ritual.supplyStationId);

          c.cameraRig.update({ x: (altar.x + supply.x) / 2, z: altar.z - 4 }, c.zoom, false);
          c.lateUpdate();
        },
      );

      await screenshot('altar-platform-desktop.png');
      await page.setViewportSize({ width: 390, height: 844 });
      await overview(false);
      platformDesktopCaptured = true;
    }

    report.result = checkpoint;

    if (checkpoint.done) break;
  }

  assert(report.result.done, '自然流程必须完成开田、三岗真实工作及50扩展');

  for (const height of [0.625, 1.25, 1.875, 2.5])
    assert(
      report.groundSamples.some(
        /** 玩家必须真实经过每级台阶，不能只在最终高台赋值。 */
        (sample) => sample.id === 'player' && Math.abs(sample.simulationY - height) < 1e-6,
      ),
      '自然玩家路线应踏上高度' + height,
    );

  assert(
    report.groundSamples.some(
      /** 至少一名岗位员工必须实际登上2.5高台工作，不能仅在台下播放动画。 */
      (sample) => sample.id !== 'player' && Math.abs(sample.simulationY - 2.5) < 1e-6,
    ),
    '员工必须真实登上祭祀高台',
  );

  assert(
    report.groundSamples.every(
      /** 渲染根节点脚底高度须与同帧模拟地面一致，不能只修改数据看似通过。 */
      (sample) =>
        Math.abs(sample.simulationY - sample.expectedY) < 1e-6 &&
        Math.abs(sample.renderedY - sample.expectedY) < 1e-6,
    ),
    '玩家与员工渲染脚底必须对齐台面高度',
  );

  assert(suppliedTableCaptured, '必须实际渲染已补货的供纱布长桌');
  assert(platformDesktopCaptured, '必须捕获玩家与操作员真实同台的桌面画面');
  assert(firstCoffinCaptured, '必须现场捕获金棺产出或运送');
  assert(report.workerCottonCarried >= 12, '员工须真实背起批量棉花');
  assert(report.workerCottonVisible >= 12, '员工背上须显示批量棉花');
  assert(report.result.milestones.cottonWorkerDelivery !== undefined, '员工须实际到机器入口投棉');
  assert(report.result.dispatched >= 3, '至少三棺实际送到路径末端');

  const movedCoffin = report.coffinSamples.some(
    /** 同一单棺材必须经过不同世界位置，不能用不同批次的静态摆件蒙混。 */
    (sample, index, all) =>
      all.some(
        /** 至少一个后续采样与当前服务相同，且实际移动距离可测。 */
        (other, otherIndex) =>
          otherIndex > index &&
          other.serviceId === sample.serviceId &&
          Math.hypot(
            sample.position.x - other.position.x,
            sample.position.y - other.position.y,
            sample.position.z - other.position.z,
          ) > 0.5,
      ),
  );

  assert(movedCoffin, '必须采到同一棺材至少两个不同世界位置');
  report.expandedRegion = await regionState();
  assertRegion(report.expandedRegion, true);

  report.expansion = await page.evaluate(
    /** 50元扩张只能通过正常支付记录完成，不能只切换展示节点。 */
    () => {
      const g = window.__mm.simulation;

      const pad = g.levelDefinition.stages.find(
        /** 按本关稳定扩展标识读取已保存费用。 */
        (stage) => stage.id === 'video-expansion',
      );

      return {
        cost: pad.cost,
        paid: g.state.expansionPaid[pad.id],
        unlocked: g.state.unlockedStages.includes(pad.id),
      };
    },
  );

  assert.equal(report.expansion.cost, 50);
  assert.equal(report.expansion.paid, 50);
  assert(report.expansion.unlocked);
  await dismissCompletion();
  await overview(true);
  await screenshot('expanded-overview.png');

  report.continuation = await page.evaluate(
    /** 玩家不再发任何移动或互动命令，30秒内只由原模拟自行推进员工与棺材循环。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const driver = window.__egyptVideoDriver;

      const before = {
        time: g.state.time,
        money: g.state.money,
        dispatched: g.state.ritual.dispatched,
      };

      const eventStart = driver.events.length;

      g.cancelMove();

      for (let frame = 0; frame < 600; frame++) {
        g.update(0.05);
        c.sceneView.sync(g.state, g);
      }

      c.cameraRig.update(g.state.player, c.zoom, c.allMap);
      c.hud.update(g.state, g);
      c.lateUpdate();
      const events = driver.events.slice(eventStart);

      return {
        seconds: 30,
        playerCommands: 0,
        before,
        after: { time: g.state.time, money: g.state.money, dispatched: g.state.ritual.dispatched },
        serviceCount: events.filter(
          /** 实际启动服务且操作者为员工才算祭台岗位工作。 */
          (event) => event.type === 'ritual-start' && event.operatorId !== 'player',
        ).length,
        mowerCount: events.filter(
          /** 员工刀刃实际命中才有该事件。 */
          (event) => event.type === 'worker-mow',
        ).length,
        cottonDeliveryCount: events.filter(
          /** 员工无人接管后仍须本人到机器投入棉花。 */
          (event) => event.type === 'worker-cotton-delivered',
        ).length,
        transportCount: events.filter(
          /** 布卷实际到达供应台才算完成运输。 */
          (event) => event.type === 'stock' && event.from === 'worker-worker-3',
        ).length,
        events,
      };
    },
  );

  assert(report.continuation.serviceCount > 0, '祭台员工必须继续处理');
  assert(report.continuation.mowerCount > 0, '棉田工必须继续真实收割');
  assert(report.continuation.transportCount > 0, '运输员必须继续真实补料');
  assert(report.continuation.cottonDeliveryCount > 0, '棉田工必须继续真实背棉投机');

  assert(
    report.continuation.after.dispatched - report.continuation.before.dispatched >= 3,
    '零玩家输入30秒至少再送走三棺',
  );

  await screenshot('expanded-autonomous.png');

  report.flow = await page.evaluate(
    /** 保存完整事件与自然路线供复核，不把目标时间当作成功条件。 */
    () => ({
      milestones: window.__egyptVideoDriver.milestones,
      pacing: window.__egyptVideoDriver.pacing(),
      events: window.__egyptVideoDriver.events,
      history: window.__egyptVideoDriver.history,
    }),
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await overview(true);
  await screenshot('expanded-overview-desktop.png');

  await page.evaluate(
    /** 桌面摄影镜头对准保存的高台中央，展示操作员实际站台；不改变人物或台面。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const altar = g.station(g.levelDefinition.ritual.altarStationId);
      const supply = g.station(g.levelDefinition.ritual.supplyStationId);

      c.allMap = false;
      c.cameraRig.update({ x: (altar.x + supply.x) / 2, z: altar.z - 4 }, c.zoom, false);
      c.lateUpdate();
    },
  );

  await screenshot('altar-platform-autonomous-desktop.png');
  report.viewports = [];

  for (const size of [
    { width: 1280, height: 800 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await overview(true);
    await page.waitForTimeout(200);

    const viewport = await page.evaluate(
      /** 同时读物理画布、实际DPR及相机aspect，排除CSS独自拉伸造成的比例失真。 */
      () => {
        const canvas = document.querySelector('canvas');

        return {
          width: innerWidth,
          height: innerHeight,
          dpr: devicePixelRatio,
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          aspect: window.__mm.camera.camera.aspect,
        };
      },
    );

    assert(Math.abs(viewport.aspect - viewport.width / viewport.height) < 0.01);
    assert(Math.abs(viewport.canvasWidth - viewport.width * viewport.dpr) <= 1);
    assert(Math.abs(viewport.canvasHeight - viewport.height * viewport.dpr) <= 1);
    report.viewports.push(viewport);
  }

  const before = await page.evaluate(
    /** 通过正式存档入口写入独立试玩槽，并保留待比较的真实区域和出棺进度。 */
    (key) => {
      const c = window.__mm;

      c.save();

      return {
        saveKey: c.saveKey,
        money: c.simulation.state.money,
        dispatched: c.simulation.state.ritual.dispatched,
        stages: [...c.simulation.state.unlockedStages],
        hired: [...c.simulation.state.hired],
        oldSave: localStorage.getItem(key),
      };
    },
    oldSaveKey,
  );

  assert.equal(before.oldSave, sentinel, '新关自然游玩不得覆盖原1201存档');
  await page.reload();
  await ready();

  const after = await page.evaluate(
    /** 真正重载页面后停止自动时钟，只读比对已恢复的独立存档。 */
    (key) => {
      const c = window.__mm;

      c.enabled = false;
      c.sceneView.sync(c.simulation.state, c.simulation);
      c.cameraRig.update(c.simulation.state.player, c.zoom, c.allMap);
      c.hud.update(c.simulation.state, c.simulation);
      c.lateUpdate();

      return {
        saveKey: c.saveKey,
        money: c.simulation.state.money,
        dispatched: c.simulation.state.ritual.dispatched,
        stages: [...c.simulation.state.unlockedStages],
        hired: [...c.simulation.state.hired],
        oldSave: localStorage.getItem(key),
      };
    },
    oldSaveKey,
  );

  assert.deepEqual(after, before, '页面重载应恢复独立经营、棺材与扩张记录');
  report.persistence = { before, after, region: await regionState() };
  assertRegion(report.persistence.region, true);
  await dismissCompletion();
  await overview(true);
  await screenshot('reloaded-expanded-overview.png');
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);

  try {
    await screenshot('browser-failed.png');
  } catch (captureError) {
    report.captureFailure = String(captureError);
  }

  process.exitCode = 1;
} finally {
  await fs.writeFile(new URL('browser-verification.json', output), JSON.stringify(report, null, 2));

  console.log(
    JSON.stringify({ passed: report.passed, failure: report.failure, result: report.result }),
  );

  await browser.close();
}
