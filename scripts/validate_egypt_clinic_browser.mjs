import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const output = new URL('../fidelity-audit/egypt-clinic/', import.meta.url);
const saveFile = new URL('../temp/egypt-clinic/natural-save.json', import.meta.url);
const flowFile = new URL('../temp/egypt-clinic/natural-flow.json', import.meta.url);
const saved = await fs.readFile(saveFile, 'utf8');
const natural = JSON.parse(await fs.readFile(flowFile, 'utf8'));
const url = new URL(process.env.MINIMART_TEST_URL || 'http://127.0.0.1:8511/');

url.searchParams.set('scene', 'unity-egypt1201-video');
url.searchParams.set('qaSlot', 'unlock-editor');
url.searchParams.set('run', 'clinic-browser-' + Date.now());

const report = {
  passed: false,
  url: url.href,
  errors: [],
  network: [],
  screenshots: [],
  provenance: {
    browserStart: '正常冷启动后，加载自然经营形成的六房存档继续试玩',
    naturalFullFlowInThisBrowser: false,
    naturalCommandsOnly: true,
    fullFlowReport: 'temp/egypt-clinic/natural-flow.json',
    fullFlowPassed: natural.passed,
    fullFlowSeconds: natural.simulatedSeconds,
    fullFlowPaid: natural.state?.clinic?.served,
    saveSha256: createHash('sha256').update(saved).digest('hex'),
  },
};

assert(natural.passed && natural.naturalCommandsOnly, '必须先有未经注资的完整自然经营证据');
await fs.mkdir(output, { recursive: true });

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

const officialKeys = ['mm-unity-egypt1201-video-v1', 'mm-unity-egypt1201-v1'];
const sentinel = 'clinic-browser-save-sentinel-' + Date.now();

await context.addInitScript(
  /** 仅在新隔离浏览器中放入正式档哨兵，QA快照不得覆盖正式或旧还原档。 */
  ({ keys, value }) => {
    for (const key of keys)
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  },
  { keys: officialKeys, value: sentinel },
);

const page = await context.newPage();

page.on(
  'pageerror',
  /** 页面异常单独保存，不能用能截图掩盖运行逻辑失败。 */
  (error) => report.errors.push(error.stack || String(error)),
);

page.on(
  'console',
  /** 资源、脚本或着色器报错均进入验收结果，普通警告不误判成功资源。 */
  (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  },
);

page.on(
  'response',
  /** 浏览器自动图标可缺省，其余运行资源必须得到成功响应。 */
  (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ url: response.url(), status: response.status() });
  },
);

page.on(
  'requestfailed',
  /** 没有HTTP响应的连接失败也需记录，避免网络空数组漏掉中断请求。 */
  (request) => report.network.push({ url: request.url(), error: request.failure()?.errorText }),
);

/** 等待真实视频场景和角色完成启动，随即停止组件墙钟，以普通固定步长重现操作。 */
async function ready() {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (report.errors.length || report.network.length)
      throw new Error(
        '启动已出现真实错误：' + JSON.stringify(report.errors[0] || report.network[0]),
      );

    const loaded = await page.evaluate(
      /** 就绪同时要求作者场景、医馆配置和玩家渲染实例，排除空画布或错误入口。 */
      () => {
        const c = window.__mm;

        if (
          !c?.ready ||
          c.sceneInfo.id !== 'unity-egypt1201-video' ||
          !c.levelAuthoring?.getClinicAuthoring() ||
          !c.sceneView.actorRenderer.actors.has('player')
        )
          return false;

        c.enabled = false;
        c.inputController.cancel(false);
        c.unlockCamera.clear();

        return true;
      },
    );

    if (loaded) return;

    await page.waitForTimeout(1000);
  }

  throw new Error('真实医馆场景启动超过120秒');
}

/** 现场读取全部原生作者节点，显隐与三处白色铺路必须与保存场景一致。 */
async function authoredState() {
  return page.evaluate(
    /** 读取真实节点身份与层级状态，不从模拟配置推测床和进度条已经生成。 */
    () => {
      const c = window.__mm;
      const author = c.levelAuthoring.getClinicAuthoring();
      const whitePaths = [];

      /** 包含隐藏节点地遍历，区分彻底缺失和按用户要求隐藏。 */
      const visit = (node) => {
        if (['中央走廊', '首章南门接走廊', '餐厅南门接前厅'].includes(node.name))
          whitePaths.push({
            name: node.name,
            active: node.active,
            visible: node.activeInHierarchy,
          });

        for (const child of node.children) visit(child);
      };

      visit(author.node);

      /** 节点引用和网格实际存在，不能只保留空的房间业务ID。 */
      const nodes = (entries) =>
        (entries || []).map(
          /** 同时取父链可见性和本身激活，定位整区显隐及单房建设故障。 */
          (node) => ({
            name: node?.name,
            active: node?.active,
            visible: node?.activeInHierarchy,
            meshes: node?.getComponentsInChildren('cc.MeshRenderer').length || 0,
          }),
        );

      return {
        areaVisible: author.areaRoot?.activeInHierarchy,
        roomIds: [...author.roomIds],
        rooms: nodes(author.roomNodes),
        beds: nodes(author.bedPoints),
        gates: nodes(author.gateClosures),
        progress: nodes(author.progressRoots),
        cleaningProgress: nodes(author.cleanProgressRoots),
        whitePaths,
        camera: {
          width: innerWidth,
          height: innerHeight,
          dpr: devicePixelRatio,
          canvasWidth: document.querySelector('canvas').width,
          canvasHeight: document.querySelector('canvas').height,
          aspect: c.camera.camera.aspect,
        },
      };
    },
  );
}

/** 床侧读数同时记录模拟状态、原生节点和身体姿势，不能用DOM文字代替三维进度。 */
async function bedside(roomId) {
  return page.evaluate(
    /** 所有信息均来自当前真实运行状态，不写入房间、玩家或疗养计时。 */
    (id) => {
      const c = window.__mm;
      const g = c.simulation;
      const a = c.levelAuthoring.getClinicAuthoring();
      const index = a.roomIds.indexOf(id);

      const room = g.state.clinic.rooms.find(
        /** 按稳定房号取得这一轮床况。 */ (entry) => entry.id === id,
      );

      const patient = g.state.customers.find(
        /** 床上患者仍用真实预约ID关联，不借相邻客人凑进度。 */
        (entry) => entry.id === room.customerId,
      );

      const actor = patient && c.sceneView.actorRenderer.actors.get(patient.id);

      return {
        roomId: id,
        phase: room.phase,
        progress: room.healingProgress,
        active: room.healingActive,
        rootVisible: a.progressRoots[index].activeInHierarchy,
        fillVisible: a.progressFills[index].activeInHierarchy,
        fillScaleX: a.progressFills[index].scale.x,
        fillX: a.progressFills[index].position.x,
        dirtyVisible: a.dirtyNodes[index].activeInHierarchy,
        hasTrash: room.hasTrash,
        cleanProgress: room.cleanProgress,
        cleaningActive: room.cleaningActive,
        cleanerId: room.cleanerId,
        cleanRootVisible: a.cleanProgressRoots[index]?.activeInHierarchy,
        cleanFillVisible: a.cleanProgressFills[index]?.activeInHierarchy,
        cleanFillWidth: a.cleanProgressFills[index]?.scale.x,
        cleanRootPosition: a.cleanProgressRoots[index]?.worldPosition,
        cleanerPosition: c.sceneView.actors.get(room.cleanerId)?.node.worldPosition,
        patientId: patient?.id,
        patientPhase: patient?.phase,
        patientClinic: patient?.clinic,
        patientRestaurant: patient?.restaurant,
        lying: actor?.clinicLying,
        player: { x: g.state.player.x, z: g.state.player.z },
      };
    },
    roomId,
  );
}

/** 将原生进度条真实网格投影到屏幕，与房态DOM牌做独立矩形核验，避免条虽激活却被文字盖住。 */
async function progressProjection(roomId) {
  return page.evaluate(
    /** 读取原生节点世界矩阵和浏览器实际排版尺寸，不沿用运行层的标签位置估算。 */
    (id) => {
      const c = window.__mm;
      const a = c.levelAuthoring.getClinicAuthoring();
      const index = a.roomIds.indexOf(id);
      const bar = a.progressRoots[index].getChildByName('进度条底框');
      const Vector = c.labelWorld.constructor;
      const canvas = document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const corners = [];

      for (const x of [-0.5, 0.5])
        for (const y of [-0.5, 0.5]) {
          const point = Vector.transformMat4(new Vector(), new Vector(x, y, 0), bar.worldMatrix);
          const projected = c.camera.worldToScreen(point);

          corners.push({
            x: rect.left + (projected.x / canvas.width) * rect.width,
            y: rect.bottom - (projected.y / canvas.height) * rect.height,
          });
        }

      const native = {
        left: Math.min(...corners.map(/** 屏幕左边界。 */ (point) => point.x)),
        right: Math.max(...corners.map(/** 屏幕右边界。 */ (point) => point.x)),
        top: Math.min(...corners.map(/** 屏幕上边界。 */ (point) => point.y)),
        bottom: Math.max(...corners.map(/** 屏幕下边界。 */ (point) => point.y)),
      };

      const entry = c.labelNodes.get('clinic-room:clinic-room:' + id);
      const plaque = entry.el.getBoundingClientRect();
      const width = Math.min(native.right, plaque.right) - Math.max(native.left, plaque.left);
      const height = Math.min(native.bottom, plaque.bottom) - Math.max(native.top, plaque.top);

      return {
        native,
        plaque: { left: plaque.left, right: plaque.right, top: plaque.top, bottom: plaque.bottom },
        overlapArea: Math.max(0, width) * Math.max(0, height),
      };
    },
    roomId,
  );
}

/** 把头顶清扫条、背币顶端与全部可见文字投影到同一屏幕，证明原生填充没有被遮住。 */
async function cleaningProjection(roomId) {
  return page.evaluate(
    /** 检查的是当前WebGL作者节点和真实DOM边框，摄影不改钱或工作进度。 */
    (id) => {
      const c = window.__mm;
      const author = c.levelAuthoring.getClinicAuthoring();
      const index = author.roomIds.indexOf(id);
      const root = author.cleanProgressRoots[index];

      const box = root.children.find(
        /** 黑色底框必须是作者保存的完整宽条。 */ (entry) => /底框/.test(entry.name),
      );

      const Vector = c.labelWorld.constructor;
      const canvas = document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const points = [];

      /** 同步Cocos物理画布与CSS坐标，横竖屏使用各自真实分辨率。 */
      const project = (point) => {
        const projected = c.camera.worldToScreen(point);

        return {
          x: rect.left + (projected.x / canvas.width) * rect.width,
          y: rect.bottom - (projected.y / canvas.height) * rect.height,
        };
      };

      for (const x of [-0.5, 0.5])
        for (const y of [-0.5, 0.5])
          points.push(
            project(Vector.transformMat4(new Vector(), new Vector(x, y, 0), box.worldMatrix)),
          );

      const native = {
        left: Math.min(...points.map(/** 条的屏幕左端。 */ (point) => point.x)),
        right: Math.max(...points.map(/** 条的屏幕右端。 */ (point) => point.x)),
        top: Math.min(...points.map(/** 条的屏幕上沿。 */ (point) => point.y)),
        bottom: Math.max(...points.map(/** 条的屏幕下沿。 */ (point) => point.y)),
      };

      let overlapArea = 0;
      let coinTop = Infinity;

      for (const entry of c.labelNodes.values()) {
        if (!entry.visible || entry.el.style.display === 'none') continue;

        const plaque = entry.el.getBoundingClientRect();
        const width = Math.min(native.right, plaque.right) - Math.max(native.left, plaque.left);
        const height = Math.min(native.bottom, plaque.bottom) - Math.max(native.top, plaque.top);

        overlapArea += Math.max(0, width) * Math.max(0, height);
      }

      const room = c.simulation.state.clinic.rooms.find(
        /** 只读当前房实际工作者。 */ (entry) => entry.id === id,
      );

      const actor = c.sceneView.actors.get(room.cleanerId);

      for (const coin of actor.walletCoins?.children || []) {
        const p = coin.worldPosition;

        coinTop = Math.min(coinTop, project(new Vector(p.x, p.y + 1.25, p.z)).y);
      }

      return {
        native,
        overlapArea,
        coinClearance: Number.isFinite(coinTop) ? coinTop - native.bottom : 999,
      };
    },
    roomId,
  );
}

/** 普通寻路与固定步长推进，条件由正式房间和患者状态满足，不直接完成任何任务。 */
async function act(point, condition, options = {}) {
  return page.evaluate(
    /** 同步实际Game和WebGL，保留所有原有经营、员工工资与金币飞行事件。 */
    ({ target, test, maxFrames, roomId, patientId, threshold, gate, cashSource }) => {
      const c = window.__mm;
      const g = c.simulation;

      if (target && !g.moveTo(target.x, target.z)) {
        if (Math.hypot(g.state.player.x - target.x, g.state.player.z - target.z) > 0.5)
          throw new Error('没有普通寻路路径：' + JSON.stringify(target));
      }

      let crossed = false;

      for (let frame = 0; frame < maxFrames; frame++) {
        g.update(0.05);

        if (frame % 3 === 0) c.sceneView.sync(g.state, g);

        const room = g.state.clinic.rooms.find(
          /** 目标房间由正常接诊产生。 */ (entry) => entry.id === roomId,
        );

        const patient = g.state.customers.find(
          /** 收费针对同一真实患者。 */ (entry) => entry.id === patientId,
        );

        if (
          gate &&
          Math.abs(g.state.player.z - gate.z) < 1.2 &&
          Math.abs(g.state.player.x - gate.x) < gate.width / 2
        )
          crossed = true;

        const arrived =
          target && Math.hypot(g.state.player.x - target.x, g.state.player.z - target.z) < 0.4;

        const patienceDone =
          test === 'patience'
            ? !!patient &&
              (patient.phase === 'clinic-treat' ? patient.clinicBedWait : patient.wait) >= threshold
            : test === 'angry'
              ? patient?.phase === 'clinic-exit' && patient.angry
              : test === 'exited'
                ? !patient
                : test === 'waiting-patient'
                  ? g.state.customers.some(
                      /** 自然生成新候诊者，给现场耐心截图留出足够时间。 */
                      (entry) => entry.phase === 'clinic-wait' && entry.wait > 1 && entry.wait < 15,
                    )
                  : undefined;

        const done =
          patienceDone ??
          (test === 'arrived'
            ? arrived
            : test === 'healing'
              ? g.state.clinic.rooms.some(
                  /** 等待正常入床，不直接指定房态。 */ (entry) => entry.phase === 'healing',
                )
              : test === 'progress'
                ? room?.phase === 'healing' && room.healingProgress >= threshold
                : test === 'away'
                  ? arrived && room?.phase === 'healing' && !room.healingActive
                  : test === 'healed'
                    ? room?.phase === 'dirty'
                    : test === 'paid'
                      ? patient?.clinicPaymentCreated || !patient
                      : test === 'cash-collected'
                        ? !g.state.cashPickups.some(
                            /** 只等待本房门口的现金被实际领取。 */
                            (coin) => coin.cashierId === cashSource,
                          )
                        : test === 'clean-progress'
                          ? room?.cleaningActive && room.cleanProgress >= threshold
                          : test === 'cleaned'
                            ? room?.phase === 'empty'
                            : frame === maxFrames - 1);

        if (done) {
          c.sceneView.sync(g.state, g);

          return { frames: frame + 1, seconds: (frame + 1) * 0.05, crossed };
        }
      }

      throw new Error(
        JSON.stringify({
          message: '医馆普通操作未完成',
          test,
          target,
          roomId,
          player: g.state.player,
          rooms: g.state.clinic.rooms,
        }),
      );
    },
    { target: point, test: condition, maxFrames: 2400, ...options },
  );
}

/** 截图仅调整相机，等待两次真实帧提交；不移动玩家、不重新生成房间。 */
async function screenshot(name, target, zoom = 26) {
  await page.evaluate(
    /** 走现有相机和HUD接口摄影，确保原生条、角色与文字属于同一运行帧。 */
    async ({ point, size }) => {
      const c = window.__mm;
      const g = c.simulation;

      c.unlockCamera.clear();
      c.sceneView.sync(g.state, g);
      c.cameraRig.update(point || g.state.player, size, false);
      c.cameraRig.camera.camera.update(true);
      c.hud.update(g.state, g);
      c.lateUpdate();

      await new Promise(
        /** 两帧后才截图，避免相机已经更新而HTML投影仍停留在上一次位置。 */
        (resolve) =>
          requestAnimationFrame(
            /** 第一帧刷新渲染，第二帧截图。 */ () => requestAnimationFrame(resolve),
          ),
      );
    },
    { point: target, size: zoom },
  );

  await page.screenshot({ path: new URL(name, output).pathname });
  report.screenshots.push(name);
}

/** 按真实患者ID读取耐心条与怒离气泡，表情、站姿和未付钱均需来自当前运行实例。 */
async function patientPresentation(patientId) {
  return page.evaluate(
    /** 仅检索正式房间、客人和DOM，不改候诊或床上等待计时。 */
    (id) => {
      const c = window.__mm;

      const patient = c.simulation.state.customers.find(
        /** 身份关联使用真实接诊ID。 */ (entry) => entry.id === id,
      );

      const actor = c.sceneView.actors.get(id);

      const key =
        patient.phase === 'clinic-treat'
          ? 'clinic-room:clinic-room:' + patient.clinicRoomId
          : 'clinic-customer:' + id;

      const label = c.labelNodes.get(key);

      return {
        patient: {
          id,
          phase: patient.phase,
          angry: patient.angry,
          wait: patient.wait,
          clinicBedWait: patient.clinicBedWait,
          x: patient.x,
          z: patient.z,
        },
        label: label && {
          text: label.text.nodeValue,
          visible: label.visible,
          patience: label.patience,
          barVisible: !label.bar.hidden && label.bar.style.display !== 'none',
          fill: label.fill.style.transform,
          color: label.el.style.color,
          icon: label.src,
        },
        lying: actor?.clinicLying,
        actorY: actor?.node.position.y,
        playerDistance: Math.hypot(
          patient.x - c.simulation.state.player.x,
          patient.z - c.simulation.state.player.z,
        ),
        paid: window.__clinicBrowserEvents.some(
          /** 怒离客人不能有任何正常收费事件。 */
          (event) => event.type === 'clinic-paid' && event.customerId === id,
        ),
      };
    },
    patientId,
  );
}

/** 现场自然等候超时，分别核对卧床和候诊怒离，不直接调用超时或切换客人阶段。 */
async function validateAngryDepartures() {
  const definition = report.loaded.definition;

  await act(definition.receptionPoint, 'healing');

  const patient = await page.evaluate(
    /** 正常接诊后选一名实际在床患者。 */
    () => {
      const g = window.__mm.simulation;

      const patient = g.state.customers.find(
        /** 只选仍有足够自然等待时间的真实患者。 */
        (entry) => entry.phase === 'clinic-treat' && (entry.clinicBedWait || 0) < 20,
      );

      return { id: patient.id, roomId: patient.clinicRoomId };
    },
  );

  const room = definition.rooms.find(
    /** 原生摄影与工作点均取同一房间。 */ (entry) => entry.id === patient.roomId,
  );

  await act(room.doorPoint, 'arrived');
  await act(null, 'patience', { patientId: patient.id, threshold: 15 });
  await screenshot('browser-12-bed-wait-patience.png', room.bedPoint, 26);
  const bedWaiting = await patientPresentation(patient.id);

  assert.equal(bedWaiting.patient.phase, 'clinic-treat');
  assert(bedWaiting.label.visible && bedWaiting.label.barVisible);
  assert(bedWaiting.label.patience > 0 && bedWaiting.label.patience <= 0.5);
  assert.equal(bedWaiting.lying, true);
  await act(null, 'angry', { patientId: patient.id });
  await screenshot('browser-13-bed-timeout-angry.png', room.bedPoint, 26);
  const bedAngry = await patientPresentation(patient.id);

  report.bedAngryDiagnostic = bedAngry;
  const dirty = await bedside(room.id);

  assert.equal(bedAngry.label.text, '生气离开');
  assert.equal(bedAngry.lying, false);
  assert.equal(bedAngry.actorY, 0);
  assert.equal(bedAngry.paid, false);
  assert(dirty.hasTrash && dirty.dirtyVisible);
  assert.equal(dirty.rootVisible, false);
  await act(null, 'exited', { patientId: patient.id });
  await act(definition.waitingPoints[0], 'arrived');
  await act(null, 'waiting-patient');

  const waitingId = await page.evaluate(
    /** 从自然客流中选择新候诊者，绝不造人或重置其等待值。 */
    () =>
      window.__mm.simulation.state.customers.find(
        /** 留出至少半段耐心供正常推进。 */
        (entry) => entry.phase === 'clinic-wait' && entry.wait < 15,
      ).id,
  );

  await act(null, 'patience', { patientId: waitingId, threshold: 15 });
  const waitingTarget = await patientPresentation(waitingId);

  await screenshot('browser-14-reception-wait-patience.png', waitingTarget.patient, 28);
  const waiting = await patientPresentation(waitingId);

  assert(waiting.label.visible && waiting.label.barVisible);
  assert(waiting.label.patience > 0 && waiting.label.patience <= 0.5);
  await act(null, 'angry', { patientId: waitingId });
  const angryTarget = await patientPresentation(waitingId);

  await screenshot('browser-15-reception-timeout-angry.png', angryTarget.patient, 28);
  const waitingAngry = await patientPresentation(waitingId);

  assert.equal(waitingAngry.label.text, '生气离开');
  assert.equal(waitingAngry.paid, false);
  await act(null, 'exited', { patientId: waitingId });

  return {
    bedWaiting,
    bedAngry,
    dirty,
    waiting,
    waitingAngry,
    bedExited: true,
    waitingExited: true,
    naturalWaitingOnly: true,
  };
}

/** 对已保存的蓝饰条读取真实厚度，再以玩家连续行走和跟随相机拍多帧，核验移动时没有共面花纹。 */
async function validateWallMotion() {
  const geometry = await page.evaluate(
    /** 以墙体、蓝条的实际世界尺度核对法线间距，不靠截图中的一条蓝线猜深度。 */
    () => {
      const root = window.__mm.levelAuthoring.getClinicAuthoring().node;
      const belts = [];

      /** 只检查本章有成对墙体与蓝腰的持久节点，其他章节原模型保持原样。 */
      const visit = (node) => {
        const wall = node.getChildByName('墙体');
        const belt = node.getChildByName('蓝色墙腰');

        if (wall && belt) {
          const horizontal = Math.abs(wall.worldScale.x) >= Math.abs(wall.worldScale.z);
          const widthDelta = Math.abs(belt.worldScale.x) - Math.abs(wall.worldScale.x);
          const depthDelta = Math.abs(belt.worldScale.z) - Math.abs(wall.worldScale.z);
          const xOffset = Math.abs(belt.worldPosition.x - wall.worldPosition.x);
          const zOffset = Math.abs(belt.worldPosition.z - wall.worldPosition.z);
          const material = belt.getComponent('cc.MeshRenderer')?.sharedMaterials[0];

          belts.push({
            name: node.name,
            width: Math.abs(wall.worldScale.x),
            depth: Math.abs(wall.worldScale.z),
            faceClearance:
              (horizontal ? depthDelta : widthDelta) / 2 - (horizontal ? zOffset : xOffset),
            endInset:
              -(horizontal ? widthDelta : depthDelta) / 2 - (horizontal ? xOffset : zOffset),
            material: material?.name || null,
          });
        }

        for (const child of node.children) visit(child);
      };

      visit(root);

      return belts;
    },
  );

  assert(geometry.length >= 30, '必须覆盖南边界和六房墙面蓝饰条');

  for (const belt of geometry) {
    assert(belt.faceClearance >= 0.025, '蓝条与墙面仍共面：' + belt.name);
    assert(belt.endInset >= 0.015, '蓝条长轴端帽尚未收进墙角：' + belt.name);
    assert(belt.material && /Video-blue/.test(belt.material), '蓝饰条缺少原持久蓝材质');
  }

  const raw = new URL('../temp/egypt-clinic/wall-motion/', import.meta.url);

  await fs.mkdir(raw, { recursive: true });
  const frames = [];

  for (const route of [
    { id: 'room-corner', from: { x: -5, z: -81 }, to: { x: -47, z: -81 } },
    { id: 'south-boundary', from: { x: -35, z: -46 }, to: { x: 25, z: -46 } },
  ]) {
    await act(route.from, 'arrived');

    await page.evaluate(
      /** 只发一次普通移动，后续相机跟随玩家连续行走，不逐帧传送或固定世界视角。 */
      (point) => {
        if (!window.__mm.simulation.moveTo(point.x, point.z))
          throw new Error('墙面移动验收缺少真实路径：' + JSON.stringify(point));
      },
      route.to,
    );

    for (let index = 0; index < 12; index++) {
      await act(null, 'wait', { maxFrames: 3 });

      await page.evaluate(
        /** 摄影只按当前真实玩家位置跟随，相邻帧对应不同位置及投影视角。 */
        () => {
          const c = window.__mm;

          c.cameraRig.update(c.simulation.state.player, 30, false);
          c.cameraRig.camera.camera.update(true);
          c.hud.update(c.simulation.state, c.simulation);
          c.lateUpdate();
        },
      );

      await page.evaluate(
        /** 等待两帧提交实际移动后的墙体，截图不复用旧帧。 */
        () =>
          new Promise(
            /** 第二帧读出稳定WebGL画面。 */ (resolve) =>
              requestAnimationFrame(
                /** 第一帧刷新跟随镜头。 */ () => requestAnimationFrame(resolve),
              ),
          ),
      );

      const name = `wall-${route.id}-${String(index).padStart(2, '0')}.png`;
      const file = new URL(name, raw);

      await page.screenshot({ path: file.pathname, scale: 'css' });

      const sample = await page.evaluate(
        /** 位置与时间用于确认每帧确实在行走，避免静止镜头掩盖深度闪烁。 */
        () => ({
          time: window.__mm.simulation.state.time,
          player: {
            x: window.__mm.simulation.state.player.x,
            z: window.__mm.simulation.state.player.z,
          },
        }),
      );

      frames.push({ route: route.id, frame: index, ...sample, raw: file.pathname });

      if ([0, 4, 8, 11].includes(index)) {
        await fs.copyFile(file, new URL(name, output));
        report.screenshots.push(name);
      }
    }
  }

  return { geometry, frames, rawDirectory: raw.pathname, ordinaryMovement: true };
}

try {
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await ready();
  report.cold = await authoredState();
  assert.equal(report.cold.roomIds.length, 6);
  assert.equal(report.cold.cleaningProgress.length, 6);
  assert.equal(report.cold.areaVisible, false);
  assert(report.cold.rooms.every(/** 开局六张床都应在锁区隐藏。 */ (entry) => !entry.visible));
  assert.equal(report.cold.whitePaths.length, 3);

  assert(
    report.cold.whitePaths.every(
      /** 用户取消的铺路面仍保存为隐藏。 */ (entry) => !entry.active && !entry.visible,
    ),
  );

  report.loaded = await page.evaluate(
    /** 加载已保存自然经营快照，只控制QA浏览器中的独立游戏实例。 */
    (source) => {
      const c = window.__mm;
      const g = c.simulation;
      const loaded = g.load(source);

      c.sceneView.sync(g.state, g);
      const previous = g.onEvent;

      window.__clinicBrowserEvents = [];

      g.onEvent = /** 原订阅照常接收，验收只旁听医馆事件。 */ (event) => {
        previous.call(g, event);

        if (event.type.startsWith('clinic-'))
          window.__clinicBrowserEvents.push({
            type: event.type,
            time: event.time,
            customerId: event.customerId,
            roomId: event.roomId,
            amount: event.amount,
            cashSource: event.cashSource,
          });
      };

      return {
        loaded,
        served: g.state.clinic.served,
        revenue: g.state.clinic.revenue,
        roomCount: g.state.clinic.rooms.filter(
          /** 只数实际付费建成的房间。 */ (entry) => entry.built,
        ).length,
        hired: [...g.state.hired],
        definition: g.levelDefinition.clinic,
        restaurant: g.levelDefinition.restaurant,
      };
    },
    saved,
  );

  assert(report.loaded.loaded);
  assert.equal(report.loaded.roomCount, 6);
  assert(!report.loaded.hired.includes(report.loaded.definition.nurseJobId));
  assert.notDeepEqual(report.loaded.definition.spawnPoint, report.loaded.restaurant.spawnPoint);

  for (const entry of report.loaded.definition.rooms)
    assert.notEqual(entry.cashStationId || entry.stationId, report.loaded.restaurant.cashStationId);

  report.expanded = await authoredState();
  assert(report.expanded.areaVisible);
  assert.equal(report.expanded.gates.length, 2);

  assert(
    report.expanded.gates.every(
      /** 同次区域付费后两扇封门均关闭显隐。 */ (entry) => !entry.visible,
    ),
  );

  assert(
    report.expanded.rooms.every(
      /** 房间必须有可见真实模型。 */ (entry) => entry.visible && entry.meshes > 0,
    ),
  );

  assert(
    report.expanded.whitePaths.every(
      /** 整区开放也不重新显露取消的白色铺路。 */ (entry) => !entry.active && !entry.visible,
    ),
  );

  await screenshot('browser-01-six-rooms-landscape.png', { x: 0, y: 0, z: -80 }, 69);

  report.gateRoutes = [];

  for (const gate of report.loaded.definition.gates) {
    await act({ x: gate.x, z: gate.z + 8 }, 'arrived');
    const route = await act({ x: gate.x, z: gate.z - 8 }, 'arrived', { gate });

    assert(route.crossed, '必须真实穿过本扇门洞，而不是从另一扇门绕到目标：' + gate.id);
    report.gateRoutes.push({ id: gate.id, ...route });
  }

  await act(report.loaded.definition.receptionPoint, 'healing');

  await screenshot(
    'browser-08-reception-long-desk.png',
    report.loaded.definition.receptionPoint,
    27,
  );

  const room = await page.evaluate(
    /** 选择正式接诊分配后已经入床的患者，不在验收脚本中指定分房或生成顾客。 */
    () => {
      const g = window.__mm.simulation;

      const current = g.state.clinic.rooms.find(
        /** 选择已正常入床的房间。 */ (entry) => entry.phase === 'healing',
      );

      return g.levelDefinition.clinic.rooms.find(
        /** 取同房作者工作点。 */ (entry) => entry.id === current.id,
      );
    },
  );

  await act(room.servicePoint, 'progress', { roomId: room.id, threshold: 0.2 });
  report.treating = await bedside(room.id);
  assert(report.treating.rootVisible && report.treating.fillVisible && report.treating.active);
  assert(report.treating.progress >= 0.2 && report.treating.progress < 1);
  assert.equal(report.treating.lying, true);
  assert.equal(report.treating.patientClinic, true);
  assert(!report.treating.patientRestaurant);
  assert(Math.abs(report.treating.fillScaleX / 5 - report.treating.progress) < 0.001);
  const patientId = report.treating.patientId;

  await screenshot('browser-02-bedside-progress-landscape.png', room.bedPoint, 24);
  report.landscapeProgressProjection = await progressProjection(room.id);
  assert.equal(report.landscapeProgressProjection.overlapArea, 0, '横屏房态牌不能遮挡原生进度条');
  await act(room.doorPoint, 'away', { roomId: room.id });
  report.left = await bedside(room.id);
  await act(null, 'wait', { maxFrames: 40 });
  report.paused = await bedside(room.id);
  assert.equal(report.paused.progress, report.left.progress);
  assert.equal(report.paused.rootVisible, false);
  assert.equal(report.paused.fillVisible, false);
  assert.equal(report.paused.phase, 'healing');
  await screenshot('browser-03-left-bed-progress-hidden.png', room.bedPoint, 26);

  await act(room.servicePoint, 'progress', {
    roomId: room.id,
    threshold: Math.min(0.8, report.paused.progress + 0.15),
  });

  report.resumed = await bedside(room.id);
  assert(report.resumed.progress > report.paused.progress);
  assert(report.resumed.rootVisible && report.resumed.fillVisible);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await screenshot('browser-04-bedside-progress-portrait.png', room.bedPoint, 24);
  report.portraitProgressProjection = await progressProjection(room.id);
  assert.equal(report.portraitProgressProjection.overlapArea, 0, '竖屏房态牌不能遮挡原生进度条');
  report.portrait = (await authoredState()).camera;
  assert(Math.abs(report.portrait.aspect - 390 / 844) < 0.01);
  assert(Math.abs(report.portrait.canvasWidth - 390 * report.portrait.dpr) <= 1);
  assert(Math.abs(report.portrait.canvasHeight - 844 * report.portrait.dpr) <= 1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  await act(null, 'healed', { roomId: room.id });
  report.healed = await bedside(room.id);
  assert.equal(report.healed.phase, 'dirty');
  assert.equal(report.healed.rootVisible, false);
  assert(report.healed.dirtyVisible);
  assert(report.healed.hasTrash);

  assert(
    Math.hypot(room.cleanPoint.x - room.servicePoint.x, room.cleanPoint.z - room.servicePoint.z) >=
      5.9,
  );

  await act(null, 'wait', { maxFrames: 80 });
  report.stillAtTreatmentPoint = await bedside(room.id);
  assert.equal(report.stillAtTreatmentPoint.phase, 'dirty', '治疗原位停留不能顺带完成清扫');
  assert.equal(report.stillAtTreatmentPoint.cleanProgress, 0);
  assert(report.stillAtTreatmentPoint.hasTrash && report.stillAtTreatmentPoint.dirtyVisible);
  await screenshot('browser-05-healed-room-trash.png', room.bedPoint, 26);
  await act(null, 'paid', { patientId });

  report.roomCash = await page.evaluate(
    /** 患者自行到本房门口放下金币，玩家仍在治疗点，不存在前台收费操作。 */
    (id) => {
      const g = window.__mm.simulation;

      const room = g.levelDefinition.clinic.rooms.find(
        /** 按同房独立现金取门口站位。 */ (entry) => entry.id === id,
      );

      const source = room.cashStationId || room.stationId;
      const station = g.station(source);

      return {
        source,
        point: station.cashApproachPoint,
        coins: g.state.cashPickups.filter(
          /** 只数该房已落地的真实金币。 */ (coin) => coin.cashierId === source,
        ),
        frontCash: g.state.cashPickups.filter(
          /** 前台已不接收疗养费用。 */ (coin) => coin.cashierId === 'clinic-cash',
        ),
      };
    },
    room.id,
  );

  assert.equal(report.roomCash.source, room.stationId);
  assert(report.roomCash.coins.length > 0, '本房门口必须确实留下可领取现金');
  assert.equal(report.roomCash.frontCash.length, 0, '医馆前台不再代收本房费用');
  await screenshot('browser-06-room-door-coins.png', room.doorCashPoint || room.doorPoint, 25);
  await act(report.roomCash.point, 'cash-collected', { cashSource: report.roomCash.source });
  await act(room.cleanPoint, 'clean-progress', { roomId: room.id, threshold: 0.25 });
  report.cleaning = await bedside(room.id);
  assert(report.cleaning.cleanRootVisible && report.cleaning.cleanFillVisible);
  assert(report.cleaning.cleaningActive && report.cleaning.hasTrash);
  assert.equal(report.cleaning.cleanerId, 'player');
  assert(Math.abs(report.cleaning.cleanFillWidth - 5 * report.cleaning.cleanProgress) < 0.001);
  assert(Math.abs(report.cleaning.cleanRootPosition.x - report.cleaning.cleanerPosition.x) < 0.1);
  assert(Math.abs(report.cleaning.cleanRootPosition.z - report.cleaning.cleanerPosition.z) < 0.1);
  await screenshot('browser-09-cleaning-head-progress.png', room.cleanPoint, 24);
  report.cleaningProjection = await cleaningProjection(room.id);
  assert.equal(report.cleaningProjection.overlapArea, 0, '清扫条不能被任何可见文字牌遮挡');
  assert(report.cleaningProjection.coinClearance > 0, '清扫头顶条必须高于背币的屏幕顶端');

  await act(room.servicePoint, 'arrived');
  report.cleaningLeft = await bedside(room.id);
  assert.equal(report.cleaningLeft.cleanRootVisible, false);
  assert.equal(report.cleaningLeft.cleaningActive, false);
  await act(null, 'wait', { maxFrames: 40 });
  report.cleaningPaused = await bedside(room.id);
  assert.equal(report.cleaningPaused.cleanProgress, report.cleaningLeft.cleanProgress);
  assert(report.cleaningPaused.hasTrash && report.cleaningPaused.dirtyVisible);
  await screenshot('browser-10-cleaning-left-hidden.png', room.cleanPoint, 24);
  await act(room.cleanPoint, 'clean-progress', { roomId: room.id, threshold: 0.75 });
  report.cleaningResumed = await bedside(room.id);
  assert(report.cleaningResumed.cleanRootVisible && report.cleaningResumed.cleanFillVisible);
  assert(report.cleaningResumed.cleanProgress > report.cleaningPaused.cleanProgress);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await screenshot('browser-11-cleaning-progress-portrait.png', room.cleanPoint, 24);
  report.cleaningPortraitProjection = await cleaningProjection(room.id);
  assert.equal(report.cleaningPortraitProjection.overlapArea, 0);
  assert(report.cleaningPortraitProjection.coinClearance > 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  await act(null, 'cleaned', { roomId: room.id });
  report.cleaned = await bedside(room.id);
  assert.equal(report.cleaned.phase, 'empty');
  assert.equal(report.cleaned.cleanRootVisible, false);
  assert.equal(report.cleaned.cleanFillVisible, false);
  assert.equal(report.cleaned.dirtyVisible, false);
  assert.equal(report.cleaned.hasTrash, false);
  await screenshot('browser-07-cleaned-room.png', room.bedPoint, 26);

  report.final = await page.evaluate(
    /** 结账证据与实际独立现金归属同时保存，所有患者仍归医馆而非餐厅。 */
    () => {
      const c = window.__mm;
      const g = c.simulation;

      return {
        served: g.state.clinic.served,
        revenue: g.state.clinic.revenue,
        cash: g.state.cashPickups.map(
          /** 独立现金归属来自实际币片。 */ (coin) => ({
            id: coin.id,
            owner: coin.cashierId,
            value: coin.value,
          }),
        ),
        patients: g.state.customers
          .filter(/** 不混入餐厅或购物顾客。 */ (entry) => entry.clinic)
          .map(
            /** 保留本章独立生命周期身份。 */ (entry) => ({
              id: entry.id,
              phase: entry.phase,
              restaurant: !!entry.restaurant,
            }),
          ),
        events: window.__clinicBrowserEvents,
      };
    },
  );

  const paid = report.final.events.filter(
    /** 同一名顾客只能生成一笔医馆付款事件。 */
    (event) => event.type === 'clinic-paid' && event.customerId === patientId,
  );

  assert.equal(paid.length, 1);
  assert.equal(paid[0].amount, report.loaded.definition.price);
  assert.equal(paid[0].cashSource, room.stationId);
  assert(report.final.served > report.loaded.served);

  assert(
    report.final.patients.every(
      /** 医馆客人不进入餐厅状态机。 */ (entry) =>
        !entry.restaurant && entry.phase.startsWith('clinic-'),
    ),
  );

  report.landscape = (await authoredState()).camera;
  assert(Math.abs(report.landscape.aspect - 1280 / 800) < 0.01);
  assert(Math.abs(report.landscape.canvasWidth - 1280 * report.landscape.dpr) <= 1);
  assert(Math.abs(report.landscape.canvasHeight - 800 * report.landscape.dpr) <= 1);

  report.officialSavesUntouched = await page.evaluate(
    /** 哨兵始终保持，表明本次快照续玩未改写正式或旧还原存档。 */
    ({ keys, value }) =>
      keys.every(/** 逐键核对原哨兵未被覆盖。 */ (key) => localStorage.getItem(key) === value),
    { keys: officialKeys, value: sentinel },
  );

  assert(report.officialSavesUntouched);
  report.angryDepartures = await validateAngryDepartures();
  report.wallMotion = await validateWallMotion();
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;

  await page.screenshot({ path: new URL('browser-failure.png', output).pathname }).catch(
    /** 截图失败不能覆盖最先发生的游戏或网络故障。 */
    () => {},
  );
} finally {
  await fs.writeFile(new URL('browser-verification.json', output), JSON.stringify(report, null, 2));
  await browser.close();
}

console.log(
  JSON.stringify({
    passed: report.passed,
    failure: report.failure,
    errors: report.errors,
    network: report.network,
    screenshots: report.screenshots,
  }),
);
