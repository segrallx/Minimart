import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const root = new URL('../cocos-first/assets/scripts/', import.meta.url);

/** 按 Creator 发布所用的松散 ES5 转译执行真实模块，只隔离引擎与浏览器边界。 */
function load(file, dependencies = {}, globals = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, root), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      downlevelIteration: false,
      experimentalDecorators: true,
    },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);
  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 模块逻辑保留原实现，由测试明确提供所需依赖。 */ (name) => dependencies[name] || {},
    ...globals,
  });

  return module.exports;
}

/** 仅消除虚拟机对象原型差异，保留全部可序列化行为字段。 */
const plain = (value) => JSON.parse(JSON.stringify(value));
const directorModule = load('runtime/UnlockCameraDirector.ts');
const tutorialModule = load('runtime/ClassicTutorialCamera.ts');
const { UnlockCameraDirector, unlockCameraTargets } = directorModule;

const storeModule = load('runtime/StoreCameraController.ts', {
  './UnlockCameraDirector': directorModule,
});

const { ClassicCameraController } = load('runtime/ClassicCameraController.ts', {
  './StoreCameraController': storeModule,
  './ClassicTutorialCamera': tutorialModule,
});

/** 记录真正交给播放器的请求，依然推进真实镜头而不是替换控制器规则。 */
function fixture(game = new Game()) {
  const requests = [];

  const director = new UnlockCameraDirector(
    /** 给每类目标提供有效位置，确保控制器时序测试不被目标失效分支吞掉。 */ () => ({
      x: 100,
      z: 20,
    }),
  );

  const show = director.show.bind(director);

  director.show = /** 记录请求后照常调用原播放器。 */ (targets, request) => {
    requests.push(plain({ targets, request }));
    show(targets, request);
  };

  const controller = new ClassicCameraController(game, director);

  return { game, director, controller, requests };
}

/** 用真实解锁及招聘为各类升级提供经营前提，保留升级方法发出的原事件结构。 */
function fullyOpenedGame() {
  const game = new Game();

  game.state.money = 100000000;

  for (let pass = 0; pass < 40; pass++) {
    for (const stage of game.unlocks) {
      if (stage.available && !stage.unlocked) game.unlock(stage.id);
    }

    for (const job of game.jobs) {
      if (job.available && !job.hired) game.hire(job.id);
    }
  }

  for (const job of game.jobs) assert.equal(job.hired, true, job.id);

  return game;
}

test(
  'Classic controller routes exactly ten configured builds and six real hires as protected retained targets',
  /** 所有三十四个建设逐项检查，未配置镜头的二十四项不得因教程箭头而自动拉镜头。 */ () => {
    const { game, controller, requests } = fixture();
    let configured = 0;

    for (const stage of game.levelDefinition.stages) {
      const targets = unlockCameraTargets({ type: 'unlock', stageId: stage.id });
      const before = requests.length;

      controller.onEvent({ type: 'unlock', stageId: stage.id });
      assert.equal(requests.length, before + (targets.length ? 1 : 0), stage.id);

      if (!targets.length) continue;

      configured++;

      assert.deepEqual(requests.at(-1), {
        targets: plain(targets).map(
          /** 经典店保存原引用，即使地贴已完成也不能取消待播镜头。 */ (target) => ({
            ...target,
            includeCompleted: true,
          }),
        ),
        request: { protected: true },
      });
    }

    assert.equal(game.levelDefinition.stages.length, 34);
    assert.equal(configured, 10);

    for (const job of game.levelDefinition.jobs) {
      controller.onEvent({ type: 'hire', jobId: job.id });

      assert.deepEqual(requests.at(-1), {
        targets: [{ kind: 'worker', id: job.id, includeCompleted: true }],
        request: { protected: true },
      });
    }

    assert.equal(requests.length, 16);
    controller.onEvent({ type: 'hire', jobId: 'foreign-worker' });
    controller.onEvent({ type: 'unlock', stageId: 'foreign-stage' });
    controller.onEvent({ type: 'pickup', stageId: 'blender' });
    assert.equal(requests.length, 16);
  },
);

test(
  'real player worker and factory upgrade events focus owners immediately and hide the menu for 2.5 seconds',
  /** 用实际扣费升级产生的事件区分玩家、员工、机器与动物，避免仅测试手写事件猜测。 */ () => {
    const { game, controller, director, requests } = fixture(fullyOpenedGame());

    game.onEvent = /** 把经营层真实升级结果接到控制器，保持 ownerId 与 upgradeId 原值。 */ (
      event,
    ) => controller.onEvent(event);

    for (const [id, kind, owner] of [
      ['capacity', 'player', 'player'],
      ['worker:shelfA:speed', 'worker', 'shelfA'],
      ['factory:blender:speed', 'facility', 'blender'],
      ['factory:chicken1:speed', 'facility', 'chicken1'],
    ]) {
      assert.equal(game.upgrade(id), true, id);

      assert.deepEqual(requests.at(-1), {
        targets: [{ kind, id: owner, includeCompleted: true }],
        request: { protected: true, delay: 0, blend: 0.5, ease: 'smooth' },
      });

      assert.equal(controller.hidesUpgradeMenu, true);
      director.update(0, game.state.player);
      assert.equal(director.blocksMovement, true);
      controller.update(2.49);
      assert.equal(controller.hidesUpgradeMenu, true);
      controller.update(0.02);
      assert.equal(controller.hidesUpgradeMenu, false);
    }

    const before = requests.length;

    for (const event of [
      { type: 'upgrade', ownerId: 'player', upgradeId: 'worker:shelfA:speed' },
      { type: 'upgrade', ownerId: 'foreign-worker', upgradeId: 'capacity' },
      { type: 'upgrade', ownerId: 'blender', upgradeId: 'missing-upgrade' },
      { type: 'upgrade', ownerId: 'player' },
    ])
      controller.onEvent(event);

    assert.equal(requests.length, before);
    assert.equal(controller.hidesUpgradeMenu, false);
  },
);

test(
  'Classic task focus never moves the player and reset clears protected playback and menu hiding',
  /** 任务按钮只聚焦任务目标，重开则清掉旧升级展示并重新绑定新档任务。 */ () => {
    const { game, controller, director, requests } = fixture();
    const playerBefore = plain(game.state.player);

    controller.update(1.01);
    assert.equal(controller.currentTask?.target.id, 'tomato1');
    controller.focusTask();
    assert.equal(requests.at(-1).targets[0].id, 'tomato1');
    assert.deepEqual(plain(game.state.player), playerBefore);
    assert.equal(director.active, true);
    game.state.money = 100;
    game.onEvent = /** 按真实升级事件设置菜单隐藏窗口。 */ (event) => controller.onEvent(event);
    assert.equal(game.upgrade('capacity'), true);
    assert.equal(controller.hidesUpgradeMenu, true);
    game.reset();
    controller.reset();
    assert.equal(controller.hidesUpgradeMenu, false);
    assert.equal(director.active, false);
    assert.equal(director.blocksMovement, false);
    controller.update(1.01);
    assert.equal(controller.currentTask?.target.id, 'tomato1');
    assert.equal(game.state.upgrades.capacity, 0);
  },
);

/** 只提供 MiniMart 定义时依赖的向量；本组测试不替代镜头坐标解析逻辑。 */
class Vec3 {
  /** 保存传入坐标以验证经营 Z 与 Creator Z 的反向。 */
  constructor(x = 0, y = 0, z = 0) {
    Object.assign(this, { x, y, z });
  }

  /** 按 Creator 列主序矩阵应用旋转平移，覆盖原始目标点随设施 Editor 增量变换。 */
  static transformMat4(out, point, matrix) {
    const { x, y, z } = point;

    Object.assign(out, {
      x: matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
      y: matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
      z: matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
    });

    return out;
  }
}

const { MiniMart } = load(
  'MiniMart.ts',
  {
    cc: {
      Component: class {},
      Vec3,
      _decorator: {
        ccclass: /** 隔离 Creator 注册，不替换实际组件方法。 */ () =>
          /** 保留装饰前的组件类型。 */ (component) =>
            component,
      },
    },
  },
  { location: { search: '' }, URLSearchParams },
);

test(
  'MiniMart resolves upgrade owners and completed Classic targets in current authored coordinates',
  /** 玩家和员工实时跟随，设施按拥有者定位，原版保留目标可在完成后继续使用编辑器坐标。 */ () => {
    const game = new Game();
    const component = Object.create(MiniMart.prototype);

    component.simulation = game;
    game.state.player.x = 21;
    game.state.player.y = 4;
    game.state.player.z = 17;

    assert.deepEqual(plain(component.resolveUnlockCameraTarget({ kind: 'player', id: 'player' })), {
      x: 21,
      y: 4,
      z: 17,
    });

    game.state.workers.push({ jobId: 'shelfA', x: 31, y: 2, z: -12 });

    assert.deepEqual(plain(component.resolveUnlockCameraTarget({ kind: 'worker', id: 'shelfA' })), {
      x: 31,
      y: 2,
      z: -12,
    });

    game.state.workers[0].x = 44;
    assert.equal(component.resolveUnlockCameraTarget({ kind: 'worker', id: 'shelfA' }).x, 44);
    assert.equal(component.resolveUnlockCameraTarget({ kind: 'worker', id: 'missing' }), null);
    const station = game.station('blender');

    station.x = 88;
    station.y = 3;
    station.z = 66;
    station.inputPoint = { x: 90, y: 1, z: 65 };

    assert.deepEqual(
      plain(component.resolveUnlockCameraTarget({ kind: 'facility', id: 'blender' })),
      {
        x: 88,
        y: 3,
        z: 66,
      },
    );

    assert.deepEqual(
      plain(
        component.resolveUnlockCameraTarget({
          kind: 'facility',
          id: 'blender',
          anchor: 'inputPoint',
        }),
      ),
      { x: 90, y: 1, z: 65 },
    );

    const sourceTarget = { kind: 'facility', id: 'blender', sourcePoint: { x: 2, y: 3, z: 4 } };

    assert.deepEqual(plain(component.resolveUnlockCameraTarget(sourceTarget)), {
      x: 2,
      y: 3,
      z: -4,
    });

    game.state.money = 100;
    assert.equal(game.unlock('cashierA'), true);
    assert.equal(component.resolveUnlockCameraTarget({ kind: 'pad', id: 'cashierA' }), null);

    component.levelAuthoring = {
      getMarkerNode: /** 即便原地贴隐藏，Transform 仍保留为展示引用。 */ () => ({
        isValid: true,
        worldPosition: { x: 120, y: 5, z: -48 },
      }),
      getFacilityDelta: /** 模拟设施在 Editor 中绕 Y 轴旋转后整体平移。 */ () => [
        0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 10, 6, 20, 1,
      ],
    };

    assert.deepEqual(plain(component.resolveUnlockCameraTarget(sourceTarget)), {
      x: 14,
      y: 9,
      z: -18,
    });

    assert.deepEqual(
      plain(
        component.resolveUnlockCameraTarget({
          kind: 'pad',
          id: 'cashierA',
          includeCompleted: true,
        }),
      ),
      { x: 120, y: 5, z: 48 },
    );

    game.state.hired.push('shelfA');
    assert.equal(component.resolveUnlockCameraTarget({ kind: 'pad', id: 'job:shelfA' }), null);

    assert.deepEqual(
      plain(
        component.resolveUnlockCameraTarget({
          kind: 'pad',
          id: 'job:shelfA',
          includeCompleted: true,
        }),
      ),
      { x: 120, y: 5, z: 48 },
    );
  },
);

test(
  'MiniMart allows pending protected shows to survive movement and clears movement during playback',
  /** 经实际每帧入口验证延迟可走、开镜停止旧寻路和键盘摇杆，锁控结束才恢复新移动。 */ () => {
    const component = Object.create(MiniMart.prototype);
    const axes = { x: 1, z: 0 };
    const inputs = [];
    const state = { paused: false, player: { x: 0, z: 0, moving: false } };
    let cancelledPaths = 0;
    let cancelledInputs = 0;

    component.ready = true;
    component.saveClock = 0;

    component.simulation = {
      state,
      /** 模拟普通输入推进玩家，记录组件是否仍把移动轴送入经营层。 */
      update(dt, axis) {
        inputs.push({ ...axis });
        state.player.x += axis.x * dt;
        state.player.moving = Math.hypot(axis.x, axis.z) > 0;
      },
      /** 记录播放器开始时旧寻路被取消。 */
      cancelMove() {
        cancelledPaths++;
      },
    };

    component.inputController = {
      /** 返回当前真实输入轴，不因测试绕过组件的清理处理。 */
      screenAxis: () => axes,
      /** 模拟真实输入取消，同时清掉按键和浮动摇杆。 */
      cancel() {
        cancelledInputs++;
        axes.x = 0;
        axes.z = 0;
      },
    };

    component.cameraRig = {
      /** 保持轴方向，隔离镜头旋转对输入的转换。 */
      movement: (x, z) => ({ x, z }),
      /** 此处只验证组件调度和锁控，不替代 CameraRig 自身渲染测试。 */
      update() {},
    };

    component.sceneView = {
      /** 不创建引擎对象，保留实际更新调用的完整顺序。 */
      sync() {},
    };

    component.hud = {
      blocksInput: false,
      /** 隔离本组测试无关的升级菜单呈现。 */
      setUpgradeCameraHidden() {},
      /** 隔离任务按钮渲染，不影响真实镜头锁控。 */
      setCameraTask() {},
      /** 兼容通关弹窗延后展示，不改变此处受测的输入和镜头状态。 */
      setCameraShowcaseActive() {},
      /** 接受正常组件状态刷新。 */
      update() {},
    };

    component.unlockCamera = new UnlockCameraDirector(
      /** 目标持续有效，避免目标失效改变锁定窗口。 */ () => ({ x: 100, z: 0 }),
    );

    component.unlockCamera.show([{ kind: 'pad', id: 'eggShelf' }], { protected: true });

    for (let frame = 0; frame < 18; frame++) component.update(0.05);

    assert.equal(component.unlockCamera.blocksMovement, false);
    assert.equal(component.unlockCamera.active, true);
    assert(state.player.x > 0, 'movement remains available through original one-second delay');

    for (let frame = 0; frame < 4; frame++) component.update(0.05);

    assert.equal(component.unlockCamera.blocksMovement, true);
    const start = state.player.x;

    axes.x = 1;
    component.update(0.05);
    assert.equal(state.player.x, start);
    assert.equal(state.player.moving, false);
    assert(cancelledPaths > 0);
    assert(cancelledInputs > 0);
    assert.deepEqual(inputs.at(-1), { x: 0, z: 0, controlsLocked: true });

    for (let frame = 0; frame < 60; frame++) component.update(0.05);

    assert.equal(component.unlockCamera.blocksMovement, false);
    axes.x = 1;
    component.update(0.05);
    assert(state.player.x > start);
  },
);
