import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const root = new URL('../cocos-first/assets/scripts/', import.meta.url);

const level = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
    'utf8',
  ),
);

const cameraEvidence = JSON.parse(
  readFileSync(
    new URL('../fidelity-audit/big-store-acceptance/camera-apk-evidence.json', import.meta.url),
    'utf8',
  ),
);

const progressionEvidence = JSON.parse(
  readFileSync(
    new URL(
      '../fidelity-audit/mobile-first-level/big-store1-effective-progression.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

/** 按 Creator 的松散 ES5 发布模式加载真实控制器，避免引擎运行时掩盖共享模块兼容问题。 */
function load(file, dependencies = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, root), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      downlevelIteration: false,
    },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);
  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 只替换模块导入边界，不另造镜头规则。 */ (name) => dependencies[name] || {},
  });

  return module.exports;
}

/** 消除虚拟机对象原型差异，同时保留目标的所有行为标记。 */
const plain = (value) => JSON.parse(JSON.stringify(value));
const directorModule = load('runtime/UnlockCameraDirector.ts');
const { UnlockCameraDirector, UNLOCK_CAMERA_TIMING } = directorModule;

const { StoreCameraController } = load('runtime/StoreCameraController.ts', {
  './UnlockCameraDirector': directorModule,
});

/** 以实际大店定义建立控制器，记录传入真实镜头播放器的请求。 */
function fixture(game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } })) {
  const requests = [];

  const director = new UnlockCameraDirector(
    /** 提供持续有效的目标，避免把目标失效误判为控制器没有发起展示。 */ () => ({ x: 100, z: 20 }),
  );

  const show = director.show.bind(director);

  director.show = /** 记录共享模块输出后正常执行真实播放器。 */ (targets, request) => {
    requests.push(plain({ targets, request }));
    show(targets, request);
  };

  const controller = new StoreCameraController(game, director, {
    cameraHighlights: game.levelDefinition.cameraHighlights || {},
  });

  return { game, director, controller, requests };
}

/** 在真实门槛下逐轮开店和招聘，每轮正常推进一秒以满足原分区检查节拍。 */
function fullyOpenedGame() {
  const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

  game.state.money = 1000000000;
  game.teleport(-70, -70);

  for (let pass = 0; pass < 80; pass++) {
    for (const pad of game.unlocks) {
      if (pad.available && !pad.complete) assert(game.unlock(pad.id));
    }

    for (const job of game.jobs) {
      if (job.available && !job.hired) assert(game.hire(job.id));
    }

    for (let frame = 0; frame < 22; frame++) game.update(0.05, { controlsLocked: true });

    if (
      game.state.unlockedStages.length === level.stages.length &&
      game.state.hired.length === level.jobs.length
    )
      break;
  }

  assert.equal(game.state.unlockedStages.length, 97);
  assert.equal(game.state.hired.length, 27);

  return game;
}

test(
  'Big camera duration and lens ratio agree with its original serialized CameraController',
  /** 大店不能沿用猜测参数，建设与升级共用的原生镜头明确为两秒及三十五到二十五景别。 */ () => {
    assert.equal(cameraEvidence.cameraController.data.highlight_duration, 2);
    assert.equal(cameraEvidence.cameras.mainCam.data.orthoSize, 35);
    assert.equal(cameraEvidence.cameras.highlightCam_1.data.orthoSize, 25);
    assert.equal(cameraEvidence.cameras.menuUpgradeCam.data.orthoSize, 25);

    assert.equal(
      UNLOCK_CAMERA_TIMING.focus,
      cameraEvidence.cameraController.data.highlight_duration,
    );

    assert.equal(
      UNLOCK_CAMERA_TIMING.lensScale,
      cameraEvidence.cameras.highlightCam_1.data.orthoSize /
        cameraEvidence.cameras.mainCam.data.orthoSize,
    );
  },
);

test(
  'all 97 Big builds and 27 hires match the first matching runtime RC highlight references',
  /** 原场景序列化为空，逐项对照独立有效 RC 的首条同名配置，只允许汽水柜拉向可乐卡车。 */ () => {
    const { game, controller, requests } = fixture();
    const originalMap = JSON.stringify(game.levelDefinition.cameraHighlights);
    const configured = [];

    assert.equal(cameraEvidence.nonEmptyConstructionTargets.length, 0);

    for (const [kind, entries] of [
      ['unlock', level.stages],
      ['hire', level.jobs],
    ]) {
      for (const entry of entries) {
        const raw = progressionEvidence.matActivateControllers.find(
          /** 原生查找采用第一条同名配置，不能使用后续重复条目的目标覆盖。 */ (candidate) =>
            candidate.matName === entry.nodeName,
        );

        assert(raw, entry.id);
        const key = kind === 'hire' ? `job:${entry.id}` : entry.id;

        const expected = [raw.objectToHighlight, raw.secondObjectToHighlight]
          .filter(/** 字符串 null 代表原 RC 的空引用。 */ (id) => id && id !== 'null')
          .map(/** 唯一有效引用指向本店可乐卡车建设垫。 */ (id) => ({ kind: 'pad', id }));

        assert.deepEqual(game.levelDefinition.cameraHighlights[key], expected, key);
        const before = requests.length;

        controller.onEvent(
          kind === 'hire' ? { type: kind, jobId: entry.id } : { type: kind, stageId: entry.id },
        );

        assert.equal(requests.length, before + (expected.length ? 1 : 0), key);

        if (!expected.length) continue;

        configured.push(key);

        assert.deepEqual(requests.at(-1), {
          targets: expected.map(
            /** 待播期间已完成的目标仍持有原 Transform，与小店共享原播放器语义。 */ (target) => ({
              ...target,
              includeCompleted: true,
            }),
          ),
          request: { protected: true },
        });

        assert.equal(raw.sourceIndex, 15);
      }
    }

    assert.deepEqual(configured, ['Mat_Activate_Fridge01_Soda']);

    assert.deepEqual(requests[0].targets, [
      { kind: 'pad', id: 'Mat_Activate_DeliveryTruck_Cola', includeCompleted: true },
    ]);

    assert.equal(JSON.stringify(game.levelDefinition.cameraHighlights), originalMap);
    const before = requests.length;

    for (const event of [
      { type: 'unlock', stageId: 'tomatoShelf' },
      { type: 'unlock', stageId: 'blender' },
      { type: 'hire', jobId: 'shelfA' },
      { type: 'stock', stageId: 'Mat_Activate_Fridge01_Soda' },
    ])
      controller.onEvent(event);

    assert.equal(requests.length, before, 'Big must not inherit Classic defaults');
  },
);

test(
  'every valid Big upgrade focuses its real owner immediately and restores the menu after 2.5 seconds',
  /** 所有七十九个真实升级分支都由实际扣费事件触发，覆盖玩家、二十二岗位和十七生产设施。 */ () => {
    const { game, director, controller, requests } = fixture(fullyOpenedGame());
    const options = game.upgrades;
    const owners = new Set();
    const kinds = new Set();

    assert.equal(options.length, 79);

    game.onEvent = /** 原样接入经营升级事件，防止测试绕过真实拥有者字段。 */ (event) =>
      controller.onEvent(event);

    for (const option of options) {
      assert(option.ownerUnlocked, option.id);
      assert(game.upgrade(option.id), option.id);

      const kind =
        option.ownerId === 'player'
          ? 'player'
          : option.category === 'workers'
            ? 'worker'
            : 'facility';

      owners.add(option.ownerId);
      kinds.add(kind);

      assert.deepEqual(requests.at(-1), {
        targets: [{ kind, id: option.ownerId, includeCompleted: true }],
        request: { protected: true, delay: 0, blend: 0.5, ease: 'smooth' },
      });

      assert.equal(controller.hidesUpgradeMenu, true, option.id);
      director.update(0, game.state.player);
      assert.equal(director.blocksMovement, true, option.id);
      const count = requests.length;

      controller.focusOwner(option.ownerId);
      controller.update(0);

      assert.equal(
        requests.length,
        count,
        'hidden cards cannot restart the current upgrade camera',
      );

      assert.equal(controller.hidesUpgradeMenu, true, 'paused frame keeps the menu hidden');
      director.update(0.5, game.state.player);
      assert.equal(director.update(0, game.state.player).lensScale, 25 / 35);
      controller.update(2.49);
      assert.equal(controller.hidesUpgradeMenu, true, option.id);
      controller.update(0.02);
      assert.equal(controller.hidesUpgradeMenu, false, option.id);
      director.clear();
    }

    assert.equal(requests.length, 79);
    assert.equal(owners.size, 40);
    assert.deepEqual([...kinds].sort(), ['facility', 'player', 'worker']);
    const before = requests.length;

    controller.onEvent({ type: 'upgrade', ownerId: 'player', upgradeId: 'missing' });
    controller.onEvent({ type: 'upgrade', ownerId: 'foreign-owner', upgradeId: 'capacity' });
    assert.equal(requests.length, before);
  },
);

test(
  'Big default AB path has no Classic tutorial state, task button or unsolicited first-shelf focus',
  /** 默认旧 TaskManager 关闭，升级镜头可复用但不能写入小店检查点或创建番茄架特例。 */ () => {
    const { game, director, controller, requests } = fixture();

    assert.equal(controller.tutorial, null);
    assert.equal(controller.currentTask, null);
    assert.equal(game.state.classicCameraTutorial, undefined);
    controller.update(30);
    controller.focusTask();
    controller.onEvent({ type: 'unlock', stageId: 'Mat_Activate_Shelf02_Tomato' });
    controller.onEvent({ type: 'pickup', product: 'tomato' });
    assert.equal(requests.length, 0);
    assert.equal(director.active, false);
    assert.equal(game.state.classicCameraTutorial, undefined);
    game.state.money = 100;

    game.onEvent = /** 验证真实升级仍可进入共用镜头，且不间接创建小店教程。 */ (event) =>
      controller.onEvent(event);

    assert(game.upgrade('capacity'));
    assert.equal(controller.hidesUpgradeMenu, true);
    controller.reset();
    assert.equal(director.active, false);
    assert.equal(controller.hidesUpgradeMenu, false);
    assert.equal(controller.currentTask, null);
    assert.equal(game.state.classicCameraTutorial, undefined);
    const restored = new Game({ levelDefinition: level });

    assert(restored.load(game.serialize()));
    const next = fixture(restored);

    next.controller.update(30);
    assert.equal(next.controller.currentTask, null);
    assert.equal(next.game.state.classicCameraTutorial, undefined);
    assert.equal(next.requests.length, 0);
  },
);
