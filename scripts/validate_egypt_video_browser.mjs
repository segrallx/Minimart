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
        /** 第二帧后才允许截取，镜头矩阵与DOM投影均采用当前摄影机位。 */
        (resolve) =>
          requestAnimationFrame(
            /** 强制刷新批量模拟后的相机缓存，再同步依赖投影的原生UI标签。 */
            () => {
              const c = window.__mm;

              c.cameraRig.camera.camera.update(true);
              c.lateUpdate();

              requestAnimationFrame(
                /** 第二帧再同步一次投影，避免截图只更新WebGL而标签仍停留旧机位。 */
                () => {
                  c.cameraRig.camera.camera.update(true);
                  c.lateUpdate();
                  resolve();
                },
              );
            },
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
      c.cameraRig.camera.camera.update(true);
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
        groundSupply: {
          point: supply.inputPoint,
          height: g.groundSurfaces.heightAt(supply.inputPoint),
          walkable: g.isWalkable(supply.inputPoint.x, supply.inputPoint.z),
          aboveContact: g.playerInteractions.nativeContact(
            { ...supply.inputPoint, y: 2.5 },
            supply,
            'input',
          ),
          previousContact: g.playerInteractions.nativeContact(
            { x: 40, y: 2.5, z: 19.5 },
            supply,
            'input',
          ),
          slotMinY: Math.min(
            ...supply.inputSlots.map(
              /** 工作点下移不搬动台上真实库存槽，飞行终点仍在低长桌。 */
              (slot) => slot.y,
            ),
          ),
        },
        groundCash: {
          point: altar.cashApproachPoint,
          areas: g.levelDefinition.interactionAreas[altar.id].cash,
          contact: g.playerInteractions.nativeContact(
            { ...altar.cashApproachPoint, y: 0 },
            altar,
            'cash',
          ),
          aboveContact: g.playerInteractions.nativeContact(
            { ...altar.cashApproachPoint, y: 2.5 },
            altar,
            'cash',
          ),
          service: g.playerInteractions.nativeContact(
            { ...altar.cashApproachPoint, y: 0 },
            altar,
            'service',
          ),
        },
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
    assert.equal(
      probe.contact,
      probe.name === 'supply',
      probe.name === 'supply'
        ? '用户指定台阶下真实放布区允许地面交互'
        : '台下禁止' + probe.name + '交互',
    );

  assert.equal(report.ground.groundSupply.point.y, 0);
  assert(report.ground.groundSupply.point.x > 37 && report.ground.groundSupply.point.x < 42);
  assert(report.ground.groundSupply.point.z > 8 && report.ground.groundSupply.point.z < 15);
  assert.equal(report.ground.groundSupply.height, 0);
  assert.equal(report.ground.groundSupply.walkable, true);
  assert.equal(report.ground.groundSupply.aboveContact, false);
  assert.equal(report.ground.groundSupply.previousContact, false);
  assert(report.ground.groundSupply.slotMinY >= 4.8, '货物仍须投到台上长桌库存槽');

  assert.equal(report.ground.groundCash.contact, true, '台前新增原生cash Mat允许地面领币');
  assert.equal(report.ground.groundCash.aboveContact, false, '新增地面cash Mat不混用台上高度');
  assert.equal(report.ground.groundCash.service, false, '地面领币不授权台下祭祀服务');

  assert.equal(
    report.ground.groundCash.areas.find(
      /** 明确匹配本次新增原生区，不把原台上cash区冒充地面范围。 */
      (area) => area.contactId === 'video:altar-cash-ground',
    )?.contactHeight,
    0,
  );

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

  report.layoutCorrections = await page.evaluate(
    /** 读取本轮真实默认相机、六个可见原生框和田院墙通行，避免只验证JSON参数。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const author = c.levelAuthoring.getVideoCourtyard();
      const camera = c.cameraRig.camera;
      const position = camera.node.worldPosition;

      return {
        economy: {
          reward: g.levelDefinition.ritual.reward,
          firstReward: g.levelDefinition.ritual.firstReward,
          firstWrapSeconds: g.levelDefinition.ritual.firstWrapSeconds,
          wrapSeconds: g.levelDefinition.ritual.wrapSeconds,
          cashCapacity: g.levelDefinition.ritual.cashCapacity,
          expansionCost: g.levelDefinition.stages.find(
            /** 真实扩张费用来自当前作者定义，不假设所有解锁使用统一价格。 */
            (stage) => stage.id === 'video-expansion',
          ).cost,
          jobs: g.levelDefinition.jobs.map(
            /** 保存当前递增招聘成本，用于新经济下的真实节拍说明。 */
            (job) => ({ id: job.id, cost: job.cost }),
          ),
        },
        camera: {
          projection: camera.projection,
          orthoHeight: camera.orthoHeight,
          offset: {
            x: position.x - g.state.player.x,
            y: position.y,
            z: position.z + g.state.player.z,
          },
          definition: g.levelDefinition.camera,
        },
        cues: author.interactionCues.map(
          /** 每处边框必须绑定真实互动组件和保存工作点，所有线段实际启用。 */
          (node) => {
            const cue = node.getComponent('InteractionCueAuthoring');
            const p = cue.standPoint.worldPosition;
            const meshes = node.getComponentsInChildren('cc.MeshRenderer');

            return {
              name: node.name,
              active: node.activeInHierarchy,
              point: { x: p.x, y: p.y, z: -p.z },
              side: cue.sourceArea.side,
              index: cue.sourceArea.index,
              contactId: JSON.parse(cue.sourceArea.sourceJson).contactId,
              meshCount: meshes.length,
              visibleMeshes: meshes.filter(
                /** 不以作者数组数量替代实际线框已显示。 */
                (mesh) => mesh.node.activeInHierarchy && mesh.enabledInHierarchy,
              ).length,
            };
          },
        ),
        fieldCorridor: [
          { x: 31, z: -6 },
          { x: 31, z: -14 },
          { x: 31, z: -35 },
        ].map(
          /** 田院门口与田内中央必须可走，不能补可见墙却封住正常割棉动线。 */
          (point) => ({ ...point, walkable: g.isWalkable(point.x, point.z) }),
        ),
        fieldWalls: [
          { x: 17, z: -26 },
          { x: 45, z: -26 },
          { x: 31, z: -43 },
        ].map(
          /** 三边实体墙中心必须实际阻挡，装饰外观和导航范围同时成立。 */
          (point) => ({ ...point, walkable: g.isWalkable(point.x, point.z) }),
        ),
      };
    },
  );

  assert.equal(report.layoutCorrections.economy.reward, 20, '每个对象只产20金币');
  assert.equal(report.layoutCorrections.economy.firstReward, 20, '首单不得额外赠送收益');
  assert.equal(report.layoutCorrections.economy.firstWrapSeconds, 1.2, '首个对象采用最新快速包裹');
  assert.equal(report.layoutCorrections.economy.wrapSeconds, 2.5, '后续对象保持常规加工节奏');

  const mowerCost = report.layoutCorrections.economy.jobs.find(
    /** 取当前真实割棉工成本，不假设所有岗位统一20。 */
    (job) => job.id === 'cotton-mower',
  ).cost;

  const transporterCost = report.layoutCorrections.economy.jobs.find(
    /** 后续运输员属于递增解锁，不沿用旧人工配平值。 */
    (job) => job.id === 'worker-3',
  ).cost;

  assert(
    mowerCost >= 80 &&
      transporterCost > mowerCost &&
      report.layoutCorrections.economy.expansionCost > transporterCost,
    '后续岗位与扩张应按当前用户要求递增，至少80金币',
  );

  assert.equal(report.layoutCorrections.camera.projection, 0, '默认MiniMart镜头采用正交投影');
  assert(Math.abs(report.layoutCorrections.camera.orthoHeight - 35) < 0.001);

  for (const [axis, expected] of Object.entries({ x: 77.379997, y: 253.929993, z: 310.619995 }))
    assert(
      Math.abs(report.layoutCorrections.camera.offset[axis] - expected) < 0.01,
      '实际默认相机偏移须采用项目MiniMart基准',
    );

  assert.equal(report.layoutCorrections.cues.length, 6, '六处真实操作范围必须保存为作者节点');

  const groundClothCue = report.layoutCorrections.cues.find(
    /** 只按保存的地面放布Mat身份匹配，不把祭祀或取布框冒充用户红框。 */
    (cue) => cue.contactId === 'video:altar-cloth-ground',
  );

  assert(groundClothCue, '新地面放布区必须有对应原生操作框');
  assert.deepEqual(groundClothCue.point, report.ground.groundSupply.point);

  for (const cue of report.layoutCorrections.cues)
    assert(
      cue.active && cue.meshCount >= 7 && cue.visibleMeshes === cue.meshCount,
      '原生操作框和方向箭头必须全部可见：' + cue.name,
    );

  for (const point of report.layoutCorrections.fieldCorridor)
    assert(point.walkable, '田院门口和割棉区域仍可正常走入');

  for (const point of report.layoutCorrections.fieldWalls)
    assert(!point.walkable, '田院新增墙应有真实导航碰撞');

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

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(200);

  report.loomFacing = await page.evaluate(
    /** 独立视觉局只用空手正常寻路走到料斗南侧，拍摄无原料遮挡的主机新朝向后再重开新局。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;

      c.enabled = false;
      c.inputController.cancel(false);
      c.unlockCamera.clear();
      g.reset();
      const loom = g.station('u140');
      const input = loom.inputPoint;

      for (const point of [{ x: input.x, z: g.state.player.z }, input]) {
        g.moveTo(point.x, point.z);

        for (let frame = 0; frame < 600; frame++) {
          g.update(0.05);
          c.sceneView.sync(g.state, g);

          if (Math.hypot(g.state.player.x - point.x, g.state.player.z - point.z) < 0.3) break;
        }
      }

      c.allMap = false;
      c.cameraRig.update(g.state.player, c.zoom, false);
      c.hud.update(g.state, g);
      c.lateUpdate();

      return {
        photographicFixtureOnly: true,
        input: { x: input.x, z: input.z },
        player: { x: g.state.player.x, z: g.state.player.z },
        inventory: [...g.state.player.inventory],
        cottonInput: loom.inputs.cotton,
        sourceRotations: c.levelAuthoring.node
          .getComponentsInChildren('StaticSourceAuthoring')
          .filter(
            /** 主机和地毯均须采用新的原生朝向，不能只修改生成配置里的其中一个。 */
            (source) => source.sourcePath.startsWith('Unity1201/u140/'),
          )
          .map(
            /** 直接读取保存场景已加载的原生节点局部旋转，不使用贴图、标签或模拟值代替。 */
            (source) => ({ sourcePath: source.sourcePath, yaw: source.node.eulerAngles.y }),
          ),
      };
    },
  );

  assert(
    Math.hypot(
      report.loomFacing.input.x - report.loomFacing.player.x,
      report.loomFacing.input.z - report.loomFacing.player.z,
    ) < 0.3,
    '空手摄影局应正常走到真实新料斗入口',
  );

  assert.deepEqual(report.loomFacing.inventory, []);
  assert.equal(report.loomFacing.cottonInput, 0, '主机朝向近景不得有高堆棉花遮住料斗');
  assert.equal(report.loomFacing.sourceRotations.length, 2, '主机和地毯两个原生source都需检查');

  for (const source of report.loomFacing.sourceRotations)
    assert(
      Math.abs(Math.sin((source.yaw * Math.PI) / 360)) < 0.0001,
      '主机和地毯原生Y旋转应由180变为0：' + source.sourcePath,
    );

  await screenshot('loom-facing-input-empty-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);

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
      window.__videoCurrencySamples = [];
      window.__groundCollectionCommanded = false;
      window.__videoOpeningSamples = [];

      /** 采样真实DOM箭头，屏外须保留方向提示，且不能提前指向未获收入的开田。 */
      window.__sampleVideoOpeningGuide = () => {
        c.cameraRig.camera.camera.update(true);
        c.lateUpdate();
        const g = c.simulation;
        const entries = [...c.labelNodes.entries()];

        window.__videoOpeningSamples.push({
          time: g.state.time,
          money: g.state.money,
          earned: g.state.earned,
          inventory: [...g.state.player.inventory],
          fieldOpen: g.station('u142').active,
          guides: entries
            .filter(
              /** 仅当前视频开局引导属于本次顺序验收，招聘箭头另走原逻辑。 */
              ([key]) => key.startsWith('build:guide:video-opening-'),
            )
            .map(
              /** 保存实际DOM身份与箭头显示标志，不调用纯helper伪造界面证据。 */
              ([key, entry]) => ({
                key,
                visible: entry.visible,
                arrow: entry.showArrow,
                edge: entry.edgeArrow,
                offscreen: entry.el.dataset.offscreen,
                rotation: entry.arrow?.style.transform,
                text: entry.el.textContent,
              }),
            ),
          visibleArrows: entries
            .filter(
              /** 同屏只能有一个真正显示的目标箭头，隐藏的旧节点不计为当前可见。 */
              ([, entry]) => entry.visible && entry.showArrow,
            )
            .map(
              /** 保存可见箭头业务key以排查多个目标竞争。 */
              ([key]) => key,
            ),
        });
      };

      /** 只读真实飞行副本、后背槽与默认相机投影，保留逐帧世界轨迹供验收。 */
      window.__sampleVideoCurrencyFlights = () => {
        c.cameraRig.update(c.simulation.state.player, c.zoom, false);
        // 批量模拟尚未提交浏览器帧，先刷新相机缓存矩阵再进行真实世界投影。
        c.cameraRig.camera.camera.update(true);
        const renderer = c.sceneView.interactionRenderer;
        const actor = c.sceneView.actorRenderer.actors.get('player');
        const canvas = document.getElementById('GameCanvas') || document.querySelector('canvas');

        for (const transfer of renderer.transfers) {
          if (!transfer.node?.activeInHierarchy || !['cash', 'payment'].includes(transfer.kind))
            continue;

          // 正式渲染器严格排除本帧待销毁的旧币，读取其实际目标避免延迟销毁错索引。
          const to = renderer.destinationPose(transfer.destination).pose.position;

          const point = transfer.node.worldPosition;
          const projected = c.cameraRig.camera.worldToScreen(point);

          window.__videoCurrencySamples.push({
            time: c.simulation.state.time,
            id: transfer.id,
            kind: transfer.kind,
            index: transfer.destination.index,
            progress: transfer.progress,
            position: [point.x, point.y, point.z],
            from: [...transfer.from.position],
            to: [...to],
            jumpVector: [...transfer.jumpVector],
            screen: [projected.x / canvas.width, projected.y / canvas.height],
            money: c.simulation.state.money,
            representedMoney: (actor.walletCoinValues || []).reduce(
              /** 飞币只改变可见性，常驻币代表值合计仍须等于真实钱包。 */
              (sum, value) => sum + value,
              0,
            ),
          });
        }
      };

      /** 首单包裹开始后使用正常寻路走下台前指定范围，后续不再让driver把玩家拉回台上。 */
      window.__videoIncomeStep = () => {
        const g = c.simulation;
        const altar = g.station(g.levelDefinition.ritual.altarStationId);

        if (
          !window.__groundCollectionCommanded &&
          g.state.ritual &&
          g.state.ritual.phase !== 'idle'
        ) {
          g.cancelMove();
          g.moveTo(altar.cashApproachPoint.x, altar.cashApproachPoint.z);
          window.__groundCollectionCommanded = true;
        }

        if (!window.__groundCollectionCommanded) window.__egyptVideoDriver.update(g, 0.05);

        g.update(0.05);
        c.sceneView.sync(g.state, g);
        window.__sampleVideoCurrencyFlights();
        c.hud.update(g.state, g);
        c.lateUpdate();
        window.__sampleVideoOpeningGuide();
      };

      window.__sampleVideoOpeningGuide();
    },
    `(()=>{${YiquanFlowDriver.toString()};${EgyptVideoFlowDriver.toString()};` +
      'return new EgyptVideoFlowDriver();})()',
  );

  report.groundSupplyFirstTransfer = await page.evaluate(
    /** 自然取启动布后，在第一卷真正从台阶下投入时暂停；不传送、补布或直接改库存。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const supply = g.station(g.levelDefinition.ritual.supplyStationId);

      for (let frame = 0; frame < 2400 && supply.stock === 0; frame++) window.__videoIncomeStep();

      return {
        player: { x: g.state.player.x, y: g.state.player.y, z: g.state.player.z },
        stock: supply.stock,
        contact: g.playerInteractions.nativeContact(g.state.player, supply, 'input'),
        flights: c.sceneView.interactionRenderer.transfers
          .filter(
            /** 只接受真实供布台库存交接副本，不能用其它机器的棉花飞行充数。 */
            (transfer) => transfer.product === 'cloth' && transfer.destination.id === supply.id,
          )
          .map(
            /** 投入从地面背包起飞，最终仍落到保存的台上纱布槽。 */
            (transfer) => ({
              from: transfer.from.position,
              to: transfer.destination.fallback.position,
              visible: transfer.node?.activeInHierarchy,
            }),
          ),
      };
    },
  );

  assert.equal(report.groundSupplyFirstTransfer.player.y, 0);
  assert(report.groundSupplyFirstTransfer.stock > 0);
  assert.equal(report.groundSupplyFirstTransfer.contact, true);

  assert(
    report.groundSupplyFirstTransfer.flights.some(
      /** 必须观察到真实地面到台上交接，不能只判断库存瞬时增加。 */
      (flight) => flight.visible && flight.to[1] >= 4.8,
    ),
  );

  await screenshot('ground-cloth-first-transfer.png');

  report.groundCashFirstFlight = await page.evaluate(
    /** 自然完成首单的一半现金领取时暂停，截图保留真实金币短弧而非静态背负。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;

      for (let frame = 0; frame < 2400 && g.state.money < 10; frame++) window.__videoIncomeStep();

      return {
        money: g.state.money,
        player: { x: g.state.player.x, y: g.state.player.y, z: g.state.player.z },
        flights: c.sceneView.interactionRenderer.transfers.filter(
          /** 只统计真实存在的收币飞行，不把待创建记录算成画面。 */
          (transfer) => transfer.kind === 'cash' && transfer.node?.activeInHierarchy,
        ).length,
      };
    },
  );

  assert.equal(report.groundCashFirstFlight.money, 10, '地面正常逐枚收款应经过十币检查点');
  assert.equal(report.groundCashFirstFlight.player.y, 0, '本次金币须在台前地面真实领取');
  assert(report.groundCashFirstFlight.flights > 0);
  await screenshot('ground-cash-short-arc.png');

  report.walletBeforePayment = await page.evaluate(
    /** 新局真实完成首单并领取20金币，停在钱包首次达到20的帧，保留背负及HUD证据。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const driver = window.__egyptVideoDriver;

      for (let frame = 0; frame < 2400 && g.state.money < 20; frame++) window.__videoIncomeStep();

      // 二十币已实际计入钱包后继续正常驻留，让最后一批飞币交接结束再拍完整二十枚背币。
      for (let frame = 0; frame < 11; frame++) window.__videoIncomeStep();

      c.cameraRig.update(g.state.player, c.zoom, false);
      c.hud.update(g.state, g);
      c.lateUpdate();
      const actor = c.sceneView.actorRenderer.actors.get('player');

      return {
        money: g.state.money,
        collectionPlayerY: g.state.player.y,
        groundCollectionCommanded: window.__groundCollectionCommanded,
        hudCoinWidth: document.querySelector('.mm-bill').getBoundingClientRect().width,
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
  assert.equal(report.walletBeforePayment.collectionPlayerY, 0);
  assert.equal(report.walletBeforePayment.groundCollectionCommanded, true);
  assert(report.walletBeforePayment.hudCoinWidth >= 36, '视频移动端HUD币图标应适当放大');

  assert.equal(
    report.walletBeforePayment.visibleCoins,
    20,
    '交接结束后二十金币必须逐枚真实背在背上',
  );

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
        window.__sampleVideoCurrencyFlights();
        window.__sampleVideoOpeningGuide();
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
      const flightTargets = [];

      g.moveTo(point.x, point.z);

      for (let frame = 0; frame < 2400 && g.state.player.inventory.includes('cotton'); frame++) {
        g.update(0.05);
        c.sceneView.sync(g.state, g);

        for (const transfer of c.sceneView.interactionRenderer.transfers) {
          if (
            transfer.kind !== 'input' ||
            transfer.product !== 'cotton' ||
            transfer.destination.id !== loom.id
          )
            continue;

          const target = c.sceneView.interactionRenderer.destinationPose(transfer.destination).pose
            .position;

          flightTargets.push({ id: transfer.id, position: [...target] });
        }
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
        inputPoint: { x: loom.inputPoint.x, z: loom.inputPoint.z },
        loomCenterX: loom.x,
        flightTargets,
        visualInputPositions: (c.sceneView.stockRenderer.stock.get(loom.id + ':input:cotton') || [])
          .filter(
            /** 只采用实际显示在原料槽的棉花，不以计数变化代替新左箱的位置。 */
            (node) => node.activeInHierarchy,
          )
          .map(
            /** 真库存世界位置必须跟飞行终点共同位于用户指定左箱。 */
            (node) => ({
              x: node.worldPosition.x,
              y: node.worldPosition.y,
              z: -node.worldPosition.z,
            }),
          ),
        produced: g.state.stats.produced,
      };
    },
  );

  assert.equal(report.largeCottonDelivery.remainingCotton, 0);
  assert.equal(report.largeCottonDelivery.inputs, 60);
  assert(report.largeCottonDelivery.machineInput > 0);

  assert(
    report.largeCottonDelivery.inputPoint.x < report.largeCottonDelivery.loomCenterX,
    '真实投棉工作点必须位于主机左侧木箱前方',
  );

  assert(report.largeCottonDelivery.flightTargets.length > 0, '须采到真实投棉飞行终点');
  assert(report.largeCottonDelivery.visualInputPositions.length > 0, '须有实际左箱棉花库存可见');

  for (const target of report.largeCottonDelivery.flightTargets)
    assert(
      target.position[0] < report.largeCottonDelivery.loomCenterX,
      '投棉终点须为左箱而非原右料斗',
    );

  for (const point of report.largeCottonDelivery.visualInputPositions)
    assert(point.x < report.largeCottonDelivery.loomCenterX, '原料堆须跟真实左箱槽同步');

  await screenshot('cotton-input-delivery.png');

  report.openingGuide = await page.evaluate(
    /** 导出实际普通玩法推进中的开局箭头记录，不以手工切换库存测试顺序。 */
    () => window.__videoOpeningSamples,
  );

  const expectedGuideKeys = [
    'take-cloth',
    'stock-cloth',
    'ritual',
    'collect-revenue',
    'open-field',
  ].map(
    /** 五个目标对应四个步骤，服务与领取首单收益同属第三步。 */
    (stage) => 'build:guide:video-opening-' + stage,
  );

  const observedGuideKeys = [
    ...new Set(
      report.openingGuide.flatMap(
        /** 实际出现的DOM key用于检查首次顺序，屏外阶段也必须保留真实方向提示。 */
        (sample) =>
          sample.guides.map(
            /** 每个现存的阶段都应已经进入正式DOM。 */
            (guide) => guide.key,
          ),
      ),
    ),
  ];

  assert.deepEqual(
    observedGuideKeys,
    expectedGuideKeys,
    '实际开局箭头应依次取布、放布、祭祀、领首20、开田',
  );

  for (const sample of report.openingGuide) {
    if (!sample.fieldOpen)
      assert.equal(sample.visibleArrows.length, 1, '开局每个阶段须持续有一个屏内或屏边目标箭头');

    if (sample.earned < 20)
      assert(
        !sample.guides.some(
          /** 第一笔20真正领齐之前不能只因已产棺就误指开田。 */
          (guide) => guide.key.endsWith('-open-field'),
        ),
      );

    if (sample.fieldOpen) assert.equal(sample.guides.length, 0, '开田后退出这套开局箭头');
  }

  for (const key of expectedGuideKeys)
    assert(
      report.openingGuide.some(
        /** 正常移动过程中每个步骤都要有真实可见目标；屏外时使用边缘方向提示。 */
        (sample) =>
          sample.guides.some(
            /** 只接受实际显示箭头的DOM节点，不能仅存在一个隐藏标签。 */
            (guide) => guide.key === key && guide.visible && guide.arrow,
          ),
      ),
      '必须在正常视野中看见开局箭头：' + key,
    );

  assert(
    report.openingGuide.some(
      /** 领齐首20后田贴在屏外，仍要保留真实黄色方向箭头帮助玩家开始寻路。 */
      (sample) =>
        sample.earned >= 20 &&
        !sample.fieldOpen &&
        sample.guides.some(
          /** 标记和旋转都必须来自实际复用的DOM节点，不能仅检查helper配置。 */
          (guide) => guide.visible && guide.arrow && guide.edge && guide.offscreen === 'true',
        ),
    ),
    '开田目标在屏外时必须显示屏边方向箭头',
  );

  report.currencyFlights = await page.evaluate(
    /** 导出自然收款和开田付款期间的真实轨迹，不补造事件或重定位飞币。 */
    () => window.__videoCurrencySamples,
  );

  for (const kind of ['cash', 'payment']) {
    const samples = report.currencyFlights.filter(
      /** 两个方向都要实测，收币通过不能代替支付轨迹验收。 */
      (sample) => sample.kind === kind,
    );

    assert(samples.length >= 3, '必须采到' + kind + '真实飞行轨迹');

    for (const sample of samples) {
      assert.equal(sample.money, sample.representedMoney, '动画期间钱包代表数守恒');
      assert.deepEqual(sample.jumpVector, [0, 0.8, 0], '新关金币只使用世界Y短弧');
      assert(sample.position[1] <= Math.max(sample.from[1], sample.to[1]) + 0.8001);

      assert(
        sample.screen.every(
          /** 默认MiniMart相机中的收款与支付飞币都必须留在屏幕内。 */
          (value) => value >= 0 && value <= 1,
        ),
        '金币不能飞出默认视角画面',
      );

      for (const axis of [0, 2])
        assert(
          sample.position[axis] >= Math.min(sample.from[axis], sample.to[axis]) - 0.0001 &&
            sample.position[axis] <= Math.max(sample.from[axis], sample.to[axis]) + 0.0001,
          '飞币水平路径必须留在源和后背/地贴之间',
        );
    }
  }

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

        const expansionPad = g.unlocks.find(
          /** 前置仍由正式解锁系统判断，只有当前可购买扩展才采集其可见地贴。 */
          (pad) => pad.id === 'video-expansion' && pad.available && !pad.completed,
        );

        const expansionRecord =
          expansionPad &&
          [...c.sceneView.markerRenderer.records.values()].find(
            /** 地贴记录必须对应真实扩展入口，不能拿地面提示框替代建设金额牌。 */
            (record) => record.pad.id === expansionPad.id && record.visual.worldScale.x > 0.05,
          );

        const expansionPosition = expansionRecord?.visual.worldPosition;
        const expansionGraphic = expansionRecord?.visual.getComponent('cc.MeshRenderer');

        return {
          expansionPurchasePad: expansionRecord
            ? {
                trigger: { x: expansionPad.x, y: expansionPad.y, z: expansionPad.z },
                anchorPosition: {
                  x: expansionRecord.anchor.worldPosition.x,
                  y: expansionRecord.anchor.worldPosition.y,
                  z: expansionRecord.anchor.worldPosition.z,
                },
                planeOffsetZ: expansionRecord.visual.position.z,
                position: {
                  x: expansionPosition.x,
                  y: expansionPosition.y,
                  z: expansionPosition.z,
                },
                anchorActive: expansionRecord.anchor.activeInHierarchy,
                graphicActive:
                  expansionRecord.visual.activeInHierarchy && expansionGraphic.enabledInHierarchy,
                futureActive: c.levelAuthoring.getVideoCourtyard().futureRegion.active,
                remaining: expansionPad.remaining,
              }
            : null,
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

    if (!report.expansionPurchasePad && checkpoint.expansionPurchasePad) {
      report.expansionPurchasePad = checkpoint.expansionPurchasePad;
      assert(report.expansionPurchasePad.anchorActive && report.expansionPurchasePad.graphicActive);

      assert.equal(
        report.expansionPurchasePad.futureActive,
        false,
        '入口可购买时未来地图仍须整组隐藏',
      );

      assert(report.expansionPurchasePad.position.y >= 0.19, '扩张地贴金额平面须高于0.15道路顶面');

      assert(
        Math.abs(
          report.expansionPurchasePad.anchorPosition.x - report.expansionPurchasePad.trigger.x,
        ) < 0.001,
      );

      assert(
        Math.abs(
          report.expansionPurchasePad.anchorPosition.z + report.expansionPurchasePad.trigger.z,
        ) < 0.001,
      );

      assert(
        Math.abs(report.expansionPurchasePad.planeOffsetZ + 0.1) < 0.001,
        '金额绘制平面仅保留APK原有0.1局部偏移，交互仍以原生锚点同步',
      );

      await page.evaluate(
        /** 仅摄影近取景已可购买的入口，保留当前隐藏边界且不移动人物或改变支付进度。 */
        (point) => {
          const c = window.__mm;

          c.allMap = false;
          c.cameraRig.update({ x: point.x + 8, z: point.z }, c.zoom * 0.75, false);
          c.cameraRig.camera.camera.update(true);
          c.lateUpdate();
        },
        report.expansionPurchasePad.trigger,
      );

      await screenshot('expansion-purchase-pad.png');
      await overview(false);
    }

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
      Math.abs(checkpoint.playerY || 0) < 1e-6
    ) {
      await page.setViewportSize({ width: 1280, height: 800 });

      await page.evaluate(
        /** 拍摄台上操作员与台阶下放布区，不用传送或修改玩家脚底高度来摆拍。 */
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

  assert(report.result.done, '自然流程必须完成开田、三岗真实工作及付费扩展');
  assert(report.expansionPurchasePad, '真实可购买扩展地贴必须出现，且前置不被放宽');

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
  assert(platformDesktopCaptured, '必须捕获台上操作员与台阶下放布区的桌面画面');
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
    /** 扩张实际费用只能通过正常支付记录完成，不能只切换展示节点。 */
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

  assert.equal(report.expansion.cost, report.layoutCorrections.economy.expansionCost);
  assert.equal(report.expansion.paid, report.expansion.cost);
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

  report.ritualMax = await page.evaluate(
    /** 三岗自然运转直到真实落地300币，玩家只普通走到不收款的旁观位置，不注资、不补布。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const altar = g.station(g.levelDefinition.ritual.altarStationId);
      const driver = window.__egyptVideoDriver;
      const parking = { x: altar.cashApproachPoint.x - 15, z: altar.cashApproachPoint.z - 8 };
      let peakPending = g.ritualSystem.pendingCash;

      /** 同步经营实际状态和原生实物；MAX等待与员工供料继续使用正式更新链。 */
      const step = () => {
        g.update(0.05);
        c.sceneView.sync(g.state, g);
        peakPending = Math.max(peakPending, g.ritualSystem.pendingCash);
      };

      g.moveTo(parking.x, parking.z);

      for (
        let frame = 0;
        frame < 600 && Math.hypot(g.state.player.x - parking.x, g.state.player.z - parking.z) > 0.3;
        frame++
      )
        step();

      const walletBefore = g.state.money;

      for (let frame = 0; frame < 6000 && g.ritualSystem.pendingCash < 300; frame++) step();

      // 最后一单已获得收益的棺材仍须完成运输，然后在idle保持MAX。
      for (let frame = 0; frame < 100 && g.state.ritual.phase !== 'idle'; frame++) step();

      const atMax = {
        time: g.state.time,
        pending: g.ritualSystem.pendingCash,
        money: g.state.money,
        sequence: g.state.ritual.sequence,
        completed: g.state.ritual.completed,
        dispatched: g.state.ritual.dispatched,
        phase: g.state.ritual.phase,
      };

      for (let frame = 0; frame < 160; frame++) step();

      const afterWait = {
        pending: g.ritualSystem.pendingCash,
        sequence: g.state.ritual.sequence,
        completed: g.state.ritual.completed,
        dispatched: g.state.ritual.dispatched,
        phase: g.state.ritual.phase,
      };

      c.allMap = false;
      c.cameraRig.update({ x: altar.x, z: altar.z - 5 }, c.zoom * 0.75, false);
      c.cameraRig.camera.camera.update(true);
      c.hud.update(g.state, g);
      c.lateUpdate();
      window.__videoMaxParking = parking;

      return {
        capacity: g.levelDefinition.ritual.cashCapacity,
        stateCapacity: g.state.ritual.cashCapacity,
        parking,
        walletBefore,
        peakPending,
        atMax,
        afterWait,
        blocked: g.ritualSystem.cashBlocked,
        renderedCoins: c.sceneView.cashRenderer.cashBillCount,
        lastFifteenRewards: driver.events
          .filter(
            /** 300个未领取币必须对应十五笔真实20收入，而不是测试时直接添加现金。 */
            (event) => event.type === 'ritual-coffin',
          )
          .slice(-15)
          .map(
            /** 保存简明金额列表供精简永久证据使用。 */
            (event) => event.amount,
          ),
        maxLabel:
          [...document.querySelectorAll('[data-kind="interaction-cue"]')]
            .map(
              /** 读取实际DOM标签，而非只断言纯表现helper返回值。 */
              (node) => node.textContent,
            )
            .find(
              /** 原生提示必须显示金币MAX及真实300容量。 */
              (text) => /MAX.*300/.test(text),
            ) || '',
      };
    },
  );

  assert.equal(report.ritualMax.capacity, 300);
  assert.equal(report.ritualMax.stateCapacity, 300);
  assert.equal(report.ritualMax.peakPending, 300, '真实经营不得超过300未领取金币');
  assert.equal(report.ritualMax.atMax.pending, 300);

  assert.equal(
    report.ritualMax.atMax.money,
    report.ritualMax.walletBefore,
    '等MAX期间玩家没有隔空收钱',
  );

  assert.equal(report.ritualMax.renderedCoins, 300, '落地显示数量不得额外堆出第301金币');
  assert.equal(report.ritualMax.blocked, true);
  assert.equal(report.ritualMax.maxLabel.includes('MAX'), true);
  assert.deepEqual(report.ritualMax.lastFifteenRewards, Array(15).fill(20));

  for (const key of ['pending', 'sequence', 'completed', 'dispatched', 'phase'])
    assert.equal(
      report.ritualMax.afterWait[key],
      report.ritualMax.atMax[key],
      'MAX驻留期间不得新增祭祀或扣布',
    );

  await screenshot('ritual-max-three-hundred.png');

  report.ritualMaxRecovery = await page.evaluate(
    /** 普通走入台前领取后再走离，验证空位释放便恢复真实用布出棺，现金总额严格守恒。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;
      const altar = g.station(g.levelDefinition.ritual.altarStationId);

      const before = {
        money: g.state.money,
        pending: g.ritualSystem.pendingCash,
        completed: g.state.ritual.completed,
        dispatched: g.state.ritual.dispatched,
      };

      let peakPending = before.pending;

      /** 恢复仍走正式更新，飞币、员工与落地金币均按真实状态同步。 */
      const step = () => {
        g.update(0.05);
        c.sceneView.sync(g.state, g);
        peakPending = Math.max(peakPending, g.ritualSystem.pendingCash);
      };

      g.moveTo(altar.cashApproachPoint.x, altar.cashApproachPoint.z);

      for (let frame = 0; frame < 1200 && g.state.money < before.money + 40; frame++) step();

      const collected = g.state.money - before.money;

      g.moveTo(window.__videoMaxParking.x, window.__videoMaxParking.z);

      for (let frame = 0; frame < 600 && g.state.ritual.dispatched <= before.dispatched; frame++)
        step();

      c.cameraRig.update(g.state.player, c.zoom, false);
      c.cameraRig.camera.camera.update(true);
      c.hud.update(g.state, g);
      c.lateUpdate();

      return {
        before,
        collected,
        peakPending,
        after: {
          money: g.state.money,
          pending: g.ritualSystem.pendingCash,
          completed: g.state.ritual.completed,
          dispatched: g.state.ritual.dispatched,
        },
      };
    },
  );

  assert(report.ritualMaxRecovery.collected >= 40, '恢复必须先真实领取释放空间');

  assert(
    report.ritualMaxRecovery.after.dispatched > report.ritualMaxRecovery.before.dispatched,
    '领取后员工必须再次真实送走棺材',
  );

  assert(report.ritualMaxRecovery.peakPending <= 300);

  assert.equal(
    report.ritualMaxRecovery.after.money + report.ritualMaxRecovery.after.pending,
    report.ritualMaxRecovery.before.money +
      report.ritualMaxRecovery.before.pending +
      (report.ritualMaxRecovery.after.completed - report.ritualMaxRecovery.before.completed) * 20,
    '暂停与恢复不吞金币、不截断收益，也不重复发钱',
  );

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
  await context.storageState({ path: new URL('browser-storage-state.json', output).pathname });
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
