import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const { chromium } = require(
  '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/' +
    'dependencies/node/node_modules/playwright',
);

const origin = process.env.MINIMART_TRIAL_ORIGIN || 'http://127.0.0.1:8511';
const output = new URL('../fidelity-audit/egypt-clinic/', import.meta.url);
const officialKey = 'mm-unity-egypt1201-video-v1';
const trialKey = officialKey + ':unlock-editor:clinic:chapter3-trial-v1';

const report = {
  passed: false,
  url: origin + '/clinic-trial.html',
  naturalCommandsOnly: true,
  errors: [],
  network: [],
  screenshots: [],
};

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
  /** 首次入口、跳转和继续游戏中的脚本异常一并记录。 */
  (error) => report.errors.push(error.stack || String(error)),
);

page.on(
  'console',
  /** 资源、着色器与存档错误不能由画面已经出现掩盖。 */
  (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  },
);

page.on(
  'response',
  /** 试玩入口和初始存档属于真实交付包，均必须正确提供。 */
  (response) => {
    if (response.status() >= 400 && !response.url().endsWith('favicon.ico'))
      report.network.push({ url: response.url(), status: response.status() });
  },
);

page.on(
  'requestfailed',
  /** 记录没有HTTP响应的连接失败，便于识别静态服务冷启动问题。 */
  (request) => report.network.push({ url: request.url(), error: request.failure()?.errorText }),
);

await fs.mkdir(output, { recursive: true });

/** 真实入口完成跳转后只停组件墙钟，后续以正式模拟更新重现普通走位与驻留。 */
async function ready() {
  await page.waitForURL(/run=chapter3-trial-v1/, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });

  await page.waitForFunction(
    /** 只接受真实视频关、玩家模型与可编辑作者场景已经启动的状态。 */
    () =>
      window.__mm?.ready &&
      window.__mm.sceneInfo.id === 'unity-egypt1201-video' &&
      window.__mm.sceneView.actorRenderer.actors.has('player'),
    null,
    { timeout: 120000 },
  );

  await page.evaluate(
    /** 停止墙钟避免截图和读档比较期间经营自动前进，不修改任何经营资产。 */
    () => {
      window.__mm.enabled = false;
    },
  );
}

/** 读取本章独立账本和真实存档键，正式槽在整个入口回归中必须始终为空。 */
async function snapshot() {
  return page.evaluate(
    /** 作者定义、患者和金币均来自同一个正常Game实例。 */
    ({ formal, trial }) => {
      const component = window.__mm;
      const game = component.simulation;

      return {
        sceneId: component.sceneInfo.id,
        saveKey: component.saveKey,
        officialValue: localStorage.getItem(formal),
        trialExists: localStorage.getItem(trial) !== null,
        money: game.state.money,
        time: game.state.time,
        player: { x: game.state.player.x, z: game.state.player.z },
        stages: [...game.state.unlockedStages],
        clinic: JSON.parse(JSON.stringify(game.state.clinic)),
        clinicPatients: game.state.customers.filter(
          /** 不把餐厅顾客数量混入独立候诊和疗养统计。 */
          (customer) => customer.clinic,
        ).length,
        pad: game.unlocks.find(
          /** 区域入口只读取实际可用的唯一地贴。 */
          (pad) => pad.id === game.levelDefinition.clinic.requiresStage,
        ),
      };
    },
    { formal: officialKey, trial: trialKey },
  );
}

/** 摄影只调整已有镜头，真实世界节点、玩家位置与经营结果保持不变。 */
async function screenshot(name, target, height = 34) {
  await page.evaluate(
    /** 同步本帧真实WebGL和世界提示，再等待两帧提交后截图。 */
    async ({ focus, zoom }) => {
      const component = window.__mm;
      const game = component.simulation;

      component.sceneView.sync(game.state, game);
      component.unlockCamera.clear();
      component.cameraRig.update(focus || game.state.player, zoom, false);
      component.cameraRig.camera.camera.update(true);
      component.hud.update(game.state, game);
      component.lateUpdate();

      await new Promise(
        /** 截图前等待实际绘制，不通过后处理添加进度或地贴文字。 */
        (resolve) =>
          requestAnimationFrame(
            /** 第二帧确保Cocos提交与DOM世界投影一致。 */
            () => requestAnimationFrame(resolve),
          ),
      );
    },
    { focus: target, zoom: height },
  );

  await page.screenshot({ path: new URL(name, output).pathname });
  report.screenshots.push(name);
}

/** 从真实GroundPadTexture读取字形和颜色像素，辨别地贴图文与纯色作者定位网格。 */
async function padTexture(id) {
  const result = await page.evaluate(
    /** 不重绘纹理，直接读取当前已绑定到三维地面的Canvas原像素。 */
    (padId) => {
      const renderer = window.__mm.sceneView.markerRenderer;
      const record = renderer.records.get(padId);

      if (!record) return null;

      const canvas = record.texture.canvas;
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      let opaque = 0;
      let white = 0;

      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3] < 30) continue;

        opaque++;

        if (pixels[index] > 220 && pixels[index + 1] > 220 && pixels[index + 2] > 220) white++;

        if (colors.size < 1000)
          colors.add(pixels[index] + ',' + pixels[index + 1] + ',' + pixels[index + 2]);
      }

      return {
        id: padId,
        name: record.name,
        remaining: record.remaining,
        anchorActive: record.anchor.activeInHierarchy,
        visualName: record.visual.name,
        visualScale: record.visual.scale.x,
        width: canvas.width,
        height: canvas.height,
        opaquePixels: opaque,
        whitePixels: white,
        colors: colors.size,
        png: canvas.toDataURL('image/png'),
      };
    },
    id,
  );

  assert(result, '可见地贴必须绑定真实运行图文纹理：' + id);
  assert(result.anchorActive && result.visualName.startsWith('APK mobile ground pad'));
  assert(result.visualScale > 0.95, '地贴出场缩放应已经完成，不能只检查尚不可见的纹理');
  assert(result.whitePixels > 100 && result.opaquePixels > 1000 && result.colors > 20);
  const png = result.png;

  delete result.png;

  await fs.writeFile(
    new URL('trial-texture-' + id + '.png', output),
    Buffer.from(png.split(',')[1], 'base64'),
  );

  return result;
}

try {
  await page.goto(report.url, { waitUntil: 'domcontentloaded' });
  await ready();
  assert(new URL(page.url()).searchParams.get('scene') === 'unity-egypt1201-video');
  report.initial = await snapshot();
  assert.equal(report.initial.saveKey, trialKey);
  assert.equal(report.initial.officialValue, null, '首次进入不能创建或写入正式档');
  assert(report.initial.trialExists);
  assert.equal(report.initial.money, 420, '自然起点须保留实际挣出的420金币');
  assert(report.initial.pad.visible && report.initial.pad.available);
  assert(!report.initial.stages.includes('clinic-expansion'));

  assert(
    report.initial.clinic.rooms.every(
      /** 整片区域和床位必须继续由玩家付费，入口不能预开。 */
      (room) => !room.built,
    ),
  );

  await page.evaluate(
    /** 只推进正常驻留让地贴出场缩放完成，玩家仍停在安全起点。 */
    () => {
      const component = window.__mm;

      for (let frame = 0; frame < 20; frame++) component.simulation.update(0.05);

      component.sceneView.sync(component.simulation.state, component.simulation);
    },
  );

  await page.waitForFunction(
    /** 等待异步原图和字体就绪，不接受蓝色作者占位作为地贴加载成功。 */
    () => window.__mm.sceneView.markerRenderer.records.has('clinic-expansion'),
    null,
    { timeout: 30000 },
  );

  report.areaTexture = await padTexture('clinic-expansion');
  assert.equal(report.areaTexture.remaining, 260);

  await screenshot(
    'trial-01-area-unlock-pad.png',
    {
      x: report.initial.pad.x,
      y: 0,
      z: report.initial.pad.z,
    },
    30,
  );

  report.areaPayment = await page.evaluate(
    /** 正常走到区域地贴并驻留付款260，不调用直接解锁接口。 */
    () => {
      const component = window.__mm;
      const game = component.simulation;

      const pad = game.unlocks.find(
        /** 当前关只有一个医馆整区解锁节点。 */
        (entry) => entry.id === 'clinic-expansion',
      );

      const before = game.state.money;

      if (!game.moveTo(pad.x, pad.z)) throw new Error('区域地贴没有连续可行路径');

      for (let frame = 0; frame < 1600 && !game.state.unlockedStages.includes(pad.id); frame++)
        game.update(0.05);

      if (!game.state.unlockedStages.includes(pad.id)) throw new Error('驻留付款后整区仍未开放');

      component.sceneView.sync(game.state, game);

      for (let frame = 0; frame < 20; frame++) game.update(0.05);

      component.sceneView.sync(game.state, game);

      return { before, after: game.state.money, player: game.state.player, cost: pad.cost };
    },
  );

  assert.equal(report.areaPayment.before - report.areaPayment.after, 260);
  report.roomTexture = await padTexture('build-clinic-room-01');
  assert.equal(report.roomTexture.remaining, 160);
  await screenshot('trial-02-first-room-build-pad.png', { x: -25, y: 0, z: -76 }, 34);

  report.firstRoom = await page.evaluate(
    /** 从已开南门进入医馆，正常付160建首房并在独立接诊台接待真实患者。 */
    () => {
      const component = window.__mm;
      const game = component.simulation;
      const definition = game.levelDefinition.clinic;
      const room = definition.rooms[0];

      const pad = game.unlocks.find(
        /** 房间的唯一地贴由其真实设施归属定位。 */
        (entry) => entry.stations.includes(room.stationId),
      );

      const before = game.state.money;

      if (!game.moveTo(pad.x, pad.z)) throw new Error('南门到首房地贴没有连续可行路径');

      for (let frame = 0; frame < 1600 && !game.station(room.stationId).active; frame++)
        game.update(0.05);

      if (!game.station(room.stationId).active) throw new Error('实际支付160后首房仍未营业');

      const after = game.state.money;

      if (!game.moveTo(definition.receptionPoint.x, definition.receptionPoint.z))
        throw new Error('首房到医馆独立接诊点没有路径');

      for (let frame = 0; frame < 1600; frame++) {
        game.update(0.05);

        if (
          game.state.customers.some(
            /** 只接受本章实际进入首房的患者，不借用餐馆角色。 */
            (customer) =>
              customer.clinic &&
              customer.clinicRoomId === room.id &&
              customer.phase === 'clinic-treat',
          )
        )
          break;
      }

      const patient = game.state.customers.find(
        /** 入床后患者已经拥有自己的本章账单与房间归属。 */
        (customer) =>
          customer.clinic && customer.clinicRoomId === room.id && customer.phase === 'clinic-treat',
      );

      if (!patient) throw new Error('真实候诊接诊后没有患者进入首房');

      component.sceneView.sync(game.state, game);

      return { before, after, patientId: patient.id, restaurant: !!patient.restaurant };
    },
  );

  assert.equal(report.firstRoom.before - report.firstRoom.after, 160);
  assert.equal(report.firstRoom.restaurant, false);

  report.healing = await page.evaluate(
    /** 玩家正常靠近床侧，停在半程拍摄真实原生疗养条。 */
    () => {
      const component = window.__mm;
      const game = component.simulation;
      const room = game.levelDefinition.clinic.rooms[0];

      if (!game.moveTo(room.servicePoint.x, room.servicePoint.z))
        throw new Error('接诊点到首房床侧没有连续路径');

      const current = game.state.clinic.rooms.find(
        /** 本次只观察首房自己的进度，不把全局时间当完成度。 */
        (entry) => entry.id === room.id,
      );

      for (let frame = 0; frame < 1600 && current.healingProgress < 0.45; frame++)
        game.update(0.05);

      component.sceneView.sync(game.state, game);
      const author = component.levelAuthoring.getClinicAuthoring();
      const fullPose = component.sceneView.clinic.progressPoses.get(author.progressFills[0]);

      return {
        roomId: room.id,
        progress: current.healingProgress,
        active: current.healingActive,
        worldProgressActive: author.progressRoots[0].activeInHierarchy,
        fillScale: author.progressFills[0].scale.x,
        fullFillScale: fullPose.scale[0],
        fillFraction: author.progressFills[0].scale.x / fullPose.scale[0],
        player: { x: game.state.player.x, z: game.state.player.z },
      };
    },
  );

  assert(report.healing.active && report.healing.worldProgressActive);
  assert(report.healing.progress >= 0.45 && report.healing.progress < 1);
  assert(report.healing.fillFraction > 0 && report.healing.fillFraction < 1);
  assert(Math.abs(report.healing.fillFraction - report.healing.progress) < 1e-6);
  await screenshot('trial-03-first-bedside-progress.png', { x: -23, y: 0, z: -62 }, 25);

  await page.evaluate(
    /** 使用正式保存入口保存当前半程疗养档，重复进入不能被初始种子覆盖。 */
    () => window.__mm.save(),
  );

  report.saved = await snapshot();
  await page.goto(report.url, { waitUntil: 'domcontentloaded' });
  await ready();
  report.reentered = await snapshot();
  assert(report.reentered.stages.includes('clinic-expansion'));
  assert(report.reentered.stages.includes('build-clinic-room-01'));
  assert(report.reentered.time >= report.saved.time);
  assert.equal(report.reentered.money, report.saved.money);
  assert.equal(report.reentered.officialValue, null);

  assert(
    report.reentered.clinic.rooms[0].healingProgress >=
      report.saved.clinic.rooms[0].healingProgress,
  );

  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  await screenshot('trial-04-reentered-progress.png', { x: -23, y: 0, z: -62 }, 25);

  report.doorCash = await page.evaluate(
    /** 疗养结束后留在床侧，顾客自己走到所属房门口放钱，玩家不回前台收费或自动清扫。 */
    () => {
      const component = window.__mm;
      const game = component.simulation;
      const definition = game.levelDefinition.clinic;
      const authored = definition.rooms[0];

      const room = game.state.clinic.rooms.find(
        /** 只观察本次真实疗养的首房，不用其它房态代替垃圾生成。 */
        (entry) => entry.id === authored.id,
      );

      const before = { money: game.state.money, revenue: game.state.clinic.revenue };

      for (let frame = 0; frame < 240 && room.phase === 'healing'; frame++) game.update(0.05);

      if (room.phase !== 'dirty' || !room.hasTrash)
        throw new Error('疗养完成后首房没有进入真实垃圾待清扫状态');

      for (let frame = 0; frame < 160 && game.state.clinic.revenue === before.revenue; frame++)
        game.update(0.05);

      for (let frame = 0; frame < 60; frame++) game.update(0.05);

      component.sceneView.sync(game.state, game);
      const author = component.levelAuthoring.getClinicAuthoring();

      const coins = game.state.cashPickups.filter(
        /** 每房stationId是自己的门口现金池，前台和餐厅收入不计入本次付款。 */
        (coin) => coin.cashierId === authored.stationId,
      );

      return {
        roomId: room.id,
        cashSource: authored.stationId,
        before,
        after: { money: game.state.money, revenue: game.state.clinic.revenue },
        phase: room.phase,
        hasTrash: room.hasTrash,
        cleanProgress: room.cleanProgress,
        dirtyNodeActive: author.dirtyNodes[0].activeInHierarchy,
        coins: coins.reduce(
          /** 出币面额按真实金币累加，不使用渲染网格个数冒充30金币。 */
          (total, coin) => total + coin.value,
          0,
        ),
        doctorPoint: { x: game.state.player.x, z: game.state.player.z },
        cleanPoint: authored.cleanPoint,
        cashPoint: authored.doorCashPoint || authored.doorPoint,
        pickupPoint: game.station(authored.stationId).cashApproachPoint,
      };
    },
  );

  assert.equal(report.doorCash.after.revenue - report.doorCash.before.revenue, 30);
  assert.equal(report.doorCash.after.money, report.doorCash.before.money);
  assert.equal(report.doorCash.coins, 30, '患者自行离房后30金币必须留在本房门口');
  assert(report.doorCash.hasTrash && report.doorCash.dirtyNodeActive);
  assert.equal(report.doorCash.phase, 'dirty');
  assert.equal(report.doorCash.cleanProgress, 0, '站在疗养位不能顺手自动打扫分离的清扫点');
  await screenshot('trial-05-garbage-and-door-coins.png', { x: -25, y: 0, z: -70 }, 32);

  report.cleanup = await page.evaluate(
    /** 玩家先实际到本房门口领钱，再到独立清扫点持续工作，垃圾清除后才空房。 */
    () => {
      const component = window.__mm;
      const game = component.simulation;
      const authored = game.levelDefinition.clinic.rooms[0];

      const room = game.state.clinic.rooms.find(
        /** 清扫进度和门口收益继续归属同一房号。 */
        (entry) => entry.id === authored.id,
      );

      const station = game.station(authored.stationId);
      const before = game.state.money;

      if (
        !station.cashApproachPoint ||
        !game.moveTo(station.cashApproachPoint.x, station.cashApproachPoint.z)
      )
        throw new Error('首房门口领币点没有连续可达路径');

      for (let frame = 0; frame < 1600; frame++) {
        game.update(0.05);

        if (
          !game.state.cashPickups.some(
            /** 玩家真的领完本房金币后才转去打扫，不直接改变钱包或现金数组。 */
            (coin) => coin.cashierId === station.id,
          )
        )
          break;
      }

      const afterPickup = game.state.money;

      if (room.phase !== 'dirty' || !room.hasTrash)
        throw new Error('只到门口领钱竟然自动清扫了房间');

      if (!game.moveTo(authored.cleanPoint.x, authored.cleanPoint.z))
        throw new Error('门口到分离的清扫点没有连续路径');

      for (let frame = 0; frame < 1200; frame++) {
        game.update(0.05);

        if (
          Math.hypot(
            game.state.player.x - authored.cleanPoint.x,
            game.state.player.z - authored.cleanPoint.z,
          ) < 0.35
        )
          break;
      }

      const cleaningStarted = game.state.time;

      for (let frame = 0; frame < 10; frame++) game.update(0.05);

      const partial = { phase: room.phase, hasTrash: room.hasTrash, progress: room.cleanProgress };

      for (let frame = 0; frame < 120 && room.phase === 'dirty'; frame++) game.update(0.05);

      component.sceneView.sync(game.state, game);
      const author = component.levelAuthoring.getClinicAuthoring();

      component.save();

      return {
        before,
        afterPickup,
        partial,
        afterPhase: room.phase,
        afterHasTrash: room.hasTrash,
        dirtyNodeActive: author.dirtyNodes[0].activeInHierarchy,
        cleaningSecondsAtPoint: game.state.time - cleaningStarted,
        turnovers: room.completedTurnovers,
        officialValue: localStorage.getItem('mm-unity-egypt1201-video-v1'),
      };
    },
  );

  assert.equal(report.cleanup.afterPickup - report.cleanup.before, 30);
  assert.equal(report.cleanup.partial.phase, 'dirty');
  assert(report.cleanup.partial.hasTrash && report.cleanup.partial.progress > 0);
  assert.equal(report.cleanup.afterPhase, 'empty');
  assert(!report.cleanup.afterHasTrash && !report.cleanup.dirtyNodeActive);
  assert(report.cleanup.turnovers >= 1);
  assert.equal(report.cleanup.officialValue, null);
  await screenshot('trial-06-room-cleaned.png', { x: -23, y: 0, z: -65 }, 27);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.network, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;

  await page.screenshot({ path: new URL('trial-browser-failure.png', output).pathname }).catch(
    /** 页面已销毁时仍保留原始错误，不让失败截图掩盖实际原因。 */
    () => {},
  );
} finally {
  await fs.writeFile(new URL('trial-browser.json', output), JSON.stringify(report, null, 2));
  await browser.close();
}

console.log(
  JSON.stringify({
    passed: report.passed,
    failure: report.failure,
    initialMoney: report.initial?.money,
    areaTexture: report.areaTexture,
    roomTexture: report.roomTexture,
    healing: report.healing,
    errors: report.errors,
    network: report.network,
  }),
);
