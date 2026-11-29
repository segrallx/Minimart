import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');

const source = new URL(
  '../cocos-first/assets/scripts/runtime/ClassicTutorialCamera.ts',
  import.meta.url,
);

const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS },
});

const module = { exports: {} };

vm.runInNewContext(compiled.outputText, { module, exports: module.exports });

const { ClassicTutorialCamera, CLASSIC_TUTORIAL_TASKS } = module.exports;

test(
  '真实新档与带休眠库存的旧档都从尚未完成的首任务恢复',
  /** 用真实 Game 开局并保留旧规格的休眠库存，证明迁移不把库存误当玩家劳动。 */ () => {
    const game = new Game();

    assert.equal(game.station('tomatoShelf').stock, 0);
    game.station('tomatoShelf').stock = 3;
    const tutorial = new ClassicTutorialCamera(game);

    assert.equal(game.station('tomatoShelf').active, false);
    assert.equal(activate(tutorial).id, 'waitForTomatoes');
    assert.equal(game.state.classicCameraTutorial.index, 0);
    game.state.money = 10;

    game.onEvent = /** 使用真实解锁事件接入教程，不直接伪造已完成建设状态。 */ (event) =>
      tutorial.onEvent(event);

    assert.equal(game.unlock('cashierA'), true);
    assert.equal(game.unlock('tomatoShelf'), true);
    assert.equal(tutorial.update(0.99), null);
    assert.equal(tutorial.update(0.02).targets[0].id, 'tomato1');
  },
);

test(
  '交互目标使用原 Transform 世界坐标，避免用寻路站位替代展示点',
  /** 逐一核对从原 local TRS 全链计算的坐标及玩家根节点身份。 */ () => {
    const evidence = JSON.parse(
      readFileSync(
        new URL('../fidelity-audit/small-store-camera/tutorial-contract.json', import.meta.url),
        'utf8',
      ),
    );

    for (const index of [1, 2, 6, 7, 8, 12, 13, 14]) {
      const actual = CLASSIC_TUTORIAL_TASKS[index].target.sourcePoint;
      const expected = evidence.tasks[index].focusWorldRender;

      for (const [axis, position] of ['x', 'y', 'z'].entries())
        assert(Math.abs(actual[position] - expected[axis]) < 1e-5, `${index} ${position}`);
    }

    assert.equal(evidence.tasks[10].focusPath, '/PLAYER/Player_Chef');
    assert.equal(CLASSIC_TUTORIAL_TASKS[10].target.kind, 'player');
    assert.equal(CLASSIC_TUTORIAL_TASKS[4].target.anchor, undefined);
    assert.equal(evidence.tasks[4].focusPath, '/PROGRESS MANAGER/CashierDesk');
  },
);

/** 将跨虚拟机对象转为普通数据，以免原型差异掩盖公开输出的真实比较结果。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 使用最少经营字段覆盖原教程触发条件，所有展示仍由真实发布模块执行。 */
function fixture(overrides = {}) {
  const state = {
    player: { id: 'player', inventory: [] },
    unlockedStages: [],
    hired: [],
    customers: [],
    upgrades: { capacity: 0 },
    stats: {},
    money: 0,
    paused: false,
    ...overrides,
  };

  const stations = new Map();

  const game = {
    state,
    levelDefinition: { datasetRoot: 'mm' },
    station: /** 未放置的设施返回空值，使旧档恢复不误读未来库存。 */ (id) => stations.get(id),
  };

  const tutorial = new ClassicTutorialCamera(
    game,
    /** 提醒不依赖测试伪造的播放状态，按原立即聚焦接口返回计划。 */ () => false,
  );

  return { game, state, stations, tutorial };
}

/** 模拟真实的一秒任务切换后取下个可操作目标，不自动为普通教程步骤开镜。 */
function activate(tutorial) {
  assert.equal(tutorial.update(1), null);

  return tutorial.currentTask;
}

test(
  '原十五步顺序、目标和静默切步与 APK 教程一致',
  /** 每次完成只推进一项，重复或员工事件不能越级。 */ () => {
    const { tutorial, state } = fixture();

    assert.equal(tutorial.currentTask, null);
    assert.equal(activate(tutorial).id, 'waitForTomatoes');
    assert.equal(tutorial.currentTask.label, '');
    assert.equal(CLASSIC_TUTORIAL_TASKS.length, 15);
    state.unlockedStages.push('tomato1');
    tutorial.onEvent({ type: 'unlock', stageId: 'tomato1' });
    assert.equal(activate(tutorial).id, 'pickUpTomatoes');

    tutorial.onEvent({
      type: 'pickup',
      product: 'tomato',
      from: { id: 'tomato1' },
      to: { id: 'worker1' },
    });

    tutorial.onEvent({
      type: 'pickup',
      product: 'tomato',
      from: { id: 'tomato2' },
      to: { id: 'player' },
    });

    assert.equal(tutorial.currentTask.id, 'pickUpTomatoes');

    tutorial.onEvent({
      type: 'pickup',
      product: 'tomato',
      from: { id: 'tomato1' },
      to: { id: 'player' },
    });

    assert.equal(tutorial.currentTask, null);
    assert.equal(activate(tutorial).id, 'ServeTomatoes');
    const plan = tutorial.focusTask();

    assert.equal(plan.delay, 0);
    assert.equal(plan.duration, 2);
    assert.equal(plan.protected, true);

    assert.deepEqual(plain(plan.targets), [
      {
        kind: 'facility',
        id: 'tomatoShelf',
        sourcePoint: { x: 16.5, y: 0, z: -16.999998 },
        includeCompleted: true,
      },
    ]);

    tutorial.onEvent({
      type: 'stock',
      product: 'tomato',
      from: { id: 'player' },
      to: { id: 'tomatoShelf' },
    });

    assert.equal(activate(tutorial).id, 'waitForQueue');
    state.customers.push({ cashier: 'cashierA', phase: 'queue' });
    tutorial.update(0);
    assert.equal(state.classicCameraTutorial.index, 3, '等待排队是原版不保存的临时步骤');
    assert.equal(activate(tutorial).id, 'checkoutCustomer');
    tutorial.onEvent({ type: 'checkout-start', stationId: 'cashierA' });
    assert.equal(tutorial.currentTask.id, 'checkoutCustomer');
    tutorial.onEvent({ type: 'checkout-complete', stationId: 'cashierA' });
    assert.equal(activate(tutorial).id, 'waitForChicken');
    state.unlockedStages.push('chicken1');
    tutorial.onEvent({ type: 'unlock', stageId: 'chicken1' });
    assert.equal(activate(tutorial).id, 'feedChicken');

    tutorial.onEvent({
      type: 'input',
      product: 'tomato',
      from: { id: 'player' },
      to: { id: 'chicken1' },
    });

    assert.equal(activate(tutorial).id, 'pickUpEgg');

    tutorial.onEvent({
      type: 'pickup',
      product: 'egg',
      from: { id: 'chicken1' },
      to: { id: 'player' },
    });

    assert.equal(activate(tutorial).id, 'serveEgg');

    tutorial.onEvent({
      type: 'stock',
      product: 'egg',
      from: { id: 'player' },
      to: { id: 'eggShelf' },
    });

    assert.equal(activate(tutorial).id, 'PlayerCash');
    state.money = 15;
    tutorial.onEvent({ type: 'coin-collected' });
    assert.equal(activate(tutorial).id, 'upgradePlayerStack');
    assert.equal(state.classicCameraTutorial.index, 9, '等待现金同样不提前保存永久索引');
    state.upgrades.capacity = 1;
    tutorial.onEvent({ type: 'upgrade', ownerId: 'player', upgradeId: 'capacity' });
    assert.equal(activate(tutorial).id, 'waitForBlender');
    state.unlockedStages.push('blender');
    tutorial.onEvent({ type: 'unlock', stageId: 'blender' });
    assert.equal(activate(tutorial).id, 'blendTomatoes');

    tutorial.onEvent({
      type: 'input',
      product: 'tomato',
      from: { id: 'player' },
      to: { id: 'blender' },
    });

    assert.equal(activate(tutorial).id, 'pickUpSauces');

    tutorial.onEvent({
      type: 'pickup',
      product: 'sauce',
      from: { id: 'blender' },
      to: { id: 'player' },
    });

    assert.equal(activate(tutorial).id, 'serveSauces');

    tutorial.onEvent({
      type: 'stock',
      product: 'sauce',
      from: { id: 'player' },
      to: { id: 'sauceShelf' },
    });

    assert.equal(activate(tutorial), null);
    assert.equal(state.classicCameraTutorial.index, 15);
  },
);

test(
  '原片首番茄架自动镜头只播放一次，载档不补播',
  /** 唯一自动教程特例保留约一秒实测时序，不泛化到其他解锁。 */ () => {
    const { tutorial, state, game } = fixture();

    activate(tutorial);
    state.unlockedStages.push('tomatoShelf');
    tutorial.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    assert.equal(tutorial.update(0.99), null);
    const plan = tutorial.update(0.02);

    assert.equal(plan.delay, 0);
    assert.equal(plan.targets[0].id, 'tomato1');
    tutorial.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    assert.equal(tutorial.update(5), null);
    game.state = JSON.parse(JSON.stringify(state));
    assert.equal(tutorial.update(5), null);

    const legacy = fixture({ unlockedStages: ['tomatoShelf'] });

    activate(legacy.tutorial);
    legacy.tutorial.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    assert.equal(legacy.tutorial.update(5), null, '无教程字段旧档不补播首架镜头');
    const progressed = fixture({ unlockedStages: ['tomato1'] });

    activate(progressed.tutorial);
    progressed.tutorial.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    assert.equal(progressed.tutorial.update(5), null, '番茄田已建成时不启动首任务特例');
  },
);

test(
  '明确调用才启用原三点五秒首步入口和十秒 smart 提醒',
  /** 原方法可复用，但没有把尚未证实的调用链接到任意经营事件上。 */ () => {
    const { tutorial, state } = fixture();

    activate(tutorial);
    assert.equal(tutorial.update(20), null);
    tutorial.skipFirstTask();
    assert.equal(tutorial.update(3.49), null);
    assert.equal(tutorial.update(0.02).targets[0].id, 'tomato1');
    tutorial.scheduleSmartReminder({ kind: 'pad', id: 'chicken1' });
    assert.equal(tutorial.update(9.99), null);
    assert.equal(tutorial.update(0.02).targets[0].id, 'chicken1');
    tutorial.scheduleSmartReminder({ kind: 'pad', id: 'blender' });
    state.unlockedStages.push('blender');
    assert.equal(tutorial.update(20), null);
  },
);

test(
  '旧档恢复、持久化和大店隔离不会重播开局镜头',
  /** 已有经营证据将旧档迁移到合理任务，大店完全不写此字段。 */ () => {
    const old = fixture({
      unlockedStages: ['tomato1', 'chicken1'],
      player: { id: 'player', inventory: ['egg'] },
    });

    assert.equal(activate(old.tutorial).id, 'serveEgg');
    const saved = plain(old.state);
    const resumed = fixture(saved);

    assert.equal(activate(resumed.tutorial).id, 'serveEgg');
    const finished = fixture({ unlockedStages: ['tile1'] });

    assert.equal(activate(finished.tutorial), null);
    const bigGame = { state: { paused: false }, levelDefinition: { datasetRoot: 'mm/big-store1' } };

    const big = new ClassicTutorialCamera(
      bigGame,
      /** 大店无教程，镜头状态与此测试无关。 */ () => false,
    );

    assert.equal(big.update(100), null);
    assert.equal(big.focusTask(), null);
    assert.equal(bigGame.state.classicCameraTutorial, undefined);
  },
);
