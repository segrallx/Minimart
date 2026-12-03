import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game, createDefaultLevelDefinition } from './Game.ts';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const root = new URL('../cocos-first/assets/scripts/runtime/', import.meta.url);

/** 执行真实相机模块，只在测试边界装配依赖，兼容 Creator 所用的松散 ES5 转译。 */
function load(file, dependencies = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, root), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS },
  });

  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    /** 只替换模块解析，不替换任何经营状态或镜头判断。 */
    require: (key) => dependencies[key] || {},
  });

  return module.exports;
}

const directorModule = load('UnlockCameraDirector.ts');
const rulesModule = load('PadFocusRules.ts', { './UnlockCameraDirector': directorModule });

const storeModule = load('StoreCameraController.ts', {
  './UnlockCameraDirector': directorModule,
  './PadFocusRules': rulesModule,
});

const tutorialModule = load('ClassicTutorialCamera.ts');

const classicModule = load('ClassicCameraController.ts', {
  './StoreCameraController': storeModule,
  './ClassicTutorialCamera': tutorialModule,
});

/** 给真实关卡添加本次显式镜头覆盖，未涉及节点保持原建设表与解锁条件。 */
function definition(padFocus) {
  const level = createDefaultLevelDefinition();

  level.padFocus = padFocus;

  return level;
}

/** 记录实际交给原锁控播放器的请求，仍用真实播放器推进混合、展示和返回。 */
function fixture(level, classic = false, saved = null) {
  const game = new Game({ levelDefinition: level, config: { maxCustomers: 0 } });

  if (saved) assert.equal(game.load(saved), true);

  const requests = [];

  const director = new directorModule.UnlockCameraDirector(
    /** 目标持续有效以隔离镜头排队行为，具体位置解析沿用 MiniMart 已有实现。 */
    () => ({ x: 50, z: 25 }),
  );

  const show = director.show.bind(director);

  director.show =
    /** 记录后继续实际执行受保护镜头，不能用记录桩代替锁控验证。 */
    (targets, request) => {
      requests.push(JSON.parse(JSON.stringify({ targets, request })));
      show(targets, request);
    };

  const Controller = classic
    ? classicModule.ClassicCameraController
    : storeModule.StoreCameraController;

  const controller = new Controller(game, director);

  return { game, requests, director, controller };
}

/** 镜头使用渲染帧时钟，测试不通过经营加速缩短展示的锁控窗口。 */
function render(f, duration) {
  let remaining = duration;

  while (remaining > 1e-9) {
    const dt = Math.min(0.05, remaining);

    f.controller.update(dt);
    f.director.update(dt, f.game.state.player);
    remaining -= dt;
  }
}

test(
  'pad appearance is based on rendered visibility rather than wallet and only occurs once',
  /** 钱包不足也能看到已显露地贴；重复更新、清理相机或同节点重新可见均不能重播。 */
  () => {
    const f = fixture(definition({ cashierA: { appear: true, unlock: false } }));

    assert.equal(f.game.state.money, 0);
    f.controller.update(0.05);

    assert.deepEqual(f.requests[0].targets, [
      { kind: 'pad', id: 'cashierA', includeCompleted: true },
    ]);

    f.director.clear();
    f.controller.update(0.05);
    assert.equal(f.requests.length, 1);
    assert.deepEqual(Array.from(f.game.state.padFocusCheckpoint.appeared), ['cashierA']);
  },
);

test(
  'completed objects are shown first and newly appearing pads follow in a protected FIFO',
  /** 同次建设先展示实际建成设施，随后展示新地贴；移动或菜单取消不能丢失后续镜头。 */
  () => {
    const f = fixture(
      definition({
        cashierA: { appear: false, unlock: true },
        tomatoShelf: { appear: true, unlock: false },
      }),
    );

    assert.equal(f.game._openStage('cashierA'), true);
    f.controller.onEvent({ type: 'unlock', stageId: 'cashierA' });
    f.controller.update(0.05);

    assert.deepEqual(f.requests[0].targets, [
      { kind: 'facility', id: 'cashierA', includeCompleted: true },
    ]);

    assert.equal(f.requests.length, 1);
    f.director.update(0.05, f.game.state.player);
    assert.equal(f.director.blocksMovement, true);
    f.director.cancel();
    assert.equal(f.director.active, true);
    render(f, 3);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].targets[0].id, 'tomatoShelf');
    assert(f.requests.every(/** 所有新镜头都必须走已有的移动锁控。 */ (r) => r.request.protected));
    f.controller.onEvent({ type: 'unlock', stageId: 'cashierA' });
    render(f, 3);
    assert.equal(f.requests.length, 2);
  },
);

test(
  'explicit false suppresses original automatic targets but preserves the manual task button',
  /** 明确关闭番茄田自动镜头时不播初始提醒，玩家手动任务按钮仍按原版聚焦。 */
  () => {
    const f = fixture(definition({ tomato1: { appear: false, unlock: false } }), true);

    render(f, 6);
    assert.equal(f.requests.length, 0);
    f.controller.focusTask();
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].targets[0].id, 'tomato1');
    const native = fixture(definition({ eggShelf: { appear: false, unlock: false } }));

    native.controller.onEvent({ type: 'unlock', stageId: 'tomato2' });
    assert.equal(native.requests.length, 0, '旧事件指向显式关闭的地贴时也不能再聚焦');
  },
);

test(
  'saved checkpoints and old saves do not replay already visible pads',
  /** 新检查点读档保留已安排标记，旧档没有标记时只补齐历史已可见节点而不重播。 */
  () => {
    const level = definition({ cashierA: { appear: true, unlock: true } });
    const first = fixture(level);

    first.controller.update(0.05);
    first.game.update(0.1);
    const saved = JSON.parse(first.game.serialize());
    const resumed = fixture(level, false, saved);

    resumed.controller.update(0.05);
    assert.equal(resumed.requests.length, 0);
    delete saved.state.padFocusCheckpoint;
    const legacy = fixture(level, false, saved);

    legacy.controller.update(0.05);
    assert.equal(legacy.requests.length, 0);
  },
);

test(
  'hiring focuses the actual worker and empty construction nodes use the retained pad position',
  /** 招聘目标必须是该岗位员工，纯扩区和下一店节点无设施时回退到已完成地贴原位。 */
  () => {
    const level = definition({
      'job:shelfA': { appear: false, unlock: true },
      nextMart: { appear: false, unlock: true },
    });

    const f = fixture(level);

    f.controller.onEvent({ type: 'hire', jobId: 'shelfA' });

    assert.deepEqual(f.requests[0].targets, [
      { kind: 'worker', id: 'shelfA', includeCompleted: true },
    ]);

    render(f, 3);
    f.controller.onEvent({ type: 'unlock', stageId: 'nextMart' });

    assert.deepEqual(f.requests[1].targets, [
      { kind: 'pad', id: 'nextMart', includeCompleted: true },
    ]);
  },
);

test(
  'default checkbox metadata retains original construction maps and the classic first-shelf exception',
  /** 元数据只反映已有自动展示，不替换原版时序；显式本关基线覆盖可作为继承默认显示。 */
  () => {
    const level = createDefaultLevelDefinition();
    const defaults = rulesModule.buildPadFocusDefaults(level);

    assert.equal(defaults.tomato1.appear, true);
    assert.equal(defaults.eggShelf.appear, true);
    assert.equal(defaults['job:shelfA'].unlock, true);
    assert.equal(defaults.cashierA.unlock, false);
    level.padFocus = { tomato1: { appear: false, unlock: true } };

    assert.deepEqual(JSON.parse(JSON.stringify(rulesModule.buildPadFocusDefaults(level).tomato1)), {
      appear: false,
      unlock: true,
    });
  },
);

test(
  'delayed activation waits until the pad is actually visible',
  /** 建设后的延迟地贴必须等经营层真正显露，不能仅凭前置事件提前播放出现镜头。 */
  () => {
    const level = definition({
      tomatoShelf: { appear: true, unlock: false },
      tomato1: { appear: true, unlock: false },
    });

    const shelf = level.stages.find(
      /** 只给明确目标增加延迟，不改变其他建设门槛。 */
      (stage) => stage.id === 'tomatoShelf',
    );

    shelf.requires = [];
    shelf.requiresAny = ['cashierA'];
    shelf.requiresAnyDelays = { cashierA: 1 };
    const f = fixture(level);

    f.game._openStage('cashierA');
    f.controller.update(0.05);
    assert.equal(f.requests.length, 0);
    f.game.update(0.1);
    f.controller.update(0.05);
    assert.equal(f.requests.length, 0);

    for (let i = 0; i < 10; i++) f.game.update(0.1);

    f.controller.update(0.05);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].targets[0].id, 'tomatoShelf');
  },
);

test(
  'pending player upgrade shots retain menu hiding and are not filtered by pad overrides',
  /** 节点自动镜头排队期间升级仍聚焦原拥有者；菜单等待开播后再按实际展示时长恢复。 */
  () => {
    const f = fixture(definition({ cashierA: { appear: true, unlock: false } }));

    f.controller.update(0.05);
    f.controller.focusOwner('player');
    assert.equal(f.controller.hidesUpgradeMenu, true);
    assert.equal(f.requests.length, 1);
    render(f, 3);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].targets[0].kind, 'player');
    assert.equal(f.controller.hidesUpgradeMenu, true);
    render(f, 3);
    assert.equal(f.controller.hidesUpgradeMenu, false);
  },
);

test(
  'all six registered stores use the same explicit pad focus contract without importing Classic rules',
  /** 六关分别从自身真实定义选择尚未开放的节点，显式镜头只读取本关设施身份。 */
  () => {
    const definitions = [createDefaultLevelDefinition()];

    for (const name of ['big-store1', 'store03', 'store13', 'wenxiong1', 'yiquan1'])
      definitions.push(
        JSON.parse(
          readFileSync(
            new URL(
              `../cocos-first/assets/resources/mm/${name}/level-definition.json`,
              import.meta.url,
            ),
            'utf8',
          ),
        ),
      );

    for (const level of definitions) {
      const candidate = level.stages.find(
        /** 初始开放节点属于历史状态，不作为本次新完成事件的测试目标。 */
        (stage) => !(level.initialUnlockedStages || []).includes(stage.id),
      );

      level.padFocus = { [candidate.id]: { appear: false, unlock: true } };
      const f = fixture(level);

      f.controller.onEvent({ type: 'unlock', stageId: candidate.id });
      assert.equal(f.requests.length, 1, level.id);
      const target = f.requests[0].targets[0];

      if (candidate.stations.length) {
        assert.equal(target.kind, 'facility', level.id);
        assert(candidate.stations.includes(target.id), level.id);
      } else {
        assert.equal(target.kind, 'pad', level.id);
        assert.equal(target.id, candidate.id, level.id);
      }
    }
  },
);

test(
  'an overridden source preserves legacy focus on a different node that still inherits its rule',
  /** 关闭番茄田二自身镜头不能影响仍继承原版的鸡蛋架，开启自身镜头时也应先后播放二者。 */
  () => {
    const disabled = fixture(definition({ tomato2: { appear: false, unlock: false } }));

    disabled.controller.onEvent({ type: 'unlock', stageId: 'tomato2' });
    assert.equal(disabled.requests.length, 1);
    assert.equal(disabled.requests[0].targets[0].id, 'eggShelf');
    const enabled = fixture(definition({ tomato2: { appear: false, unlock: true } }));

    enabled.controller.onEvent({ type: 'unlock', stageId: 'tomato2' });
    assert.equal(enabled.requests.length, 1);
    assert.equal(enabled.requests[0].targets[0].kind, 'facility');
    assert.equal(enabled.requests[0].targets[0].id, 'tomato2');
    render(enabled, 3);
    assert.equal(enabled.requests.length, 2);
    assert.equal(enabled.requests[1].targets[0].id, 'eggShelf');
    const shelf = fixture(definition({ tomatoShelf: { appear: false, unlock: false } }), true);

    shelf.controller.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    render(shelf, 1.1);
    assert.equal(shelf.requests.length, 1);

    assert.equal(
      shelf.requests[0].targets[0].id,
      'tomato1',
      '首架的继承教程只展示另一个未覆盖节点',
    );
  },
);

test(
  'a section-locked visible pad focuses once before payment becomes available',
  /** 分区锁可阻止付款但不隐藏地贴；首次显露即聚焦，解锁分区后和旧档恢复都不能重播。 */
  () => {
    const level = definition({ cashierA: { appear: true, unlock: false } });

    const cashier = level.stages.find(
      /** 用真实首个建设节点验证可见和可付款两种状态明确分离。 */
      (stage) => stage.id === 'cashierA',
    );

    cashier.sectionGate = { sectionId: 2, expansionId: 1 };

    level.sectionTiles = [
      {
        id: 'focus-section-tile',
        sectionId: 2,
        expansionId: 1,
        initiallyUnlocked: false,
        unlockedBy: ['tomato1'],
      },
    ];

    const f = fixture(level);

    const locked = f.game.expansions.find(
      /** 直接读取经营层真实展示字段，不在相机测试中伪造可见状态。 */
      (entry) => entry.id === 'cashierA',
    );

    assert.equal(locked.visible, true);
    assert.equal(locked.available, false);
    f.controller.update(0.05);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].targets[0].id, 'cashierA');
    f.game.update(0.1);
    const saved = JSON.parse(f.game.serialize());

    delete saved.state.padFocusCheckpoint;
    const legacy = fixture(level, false, saved);

    legacy.controller.update(0.05);
    assert.equal(legacy.requests.length, 0, '旧档已可见但不可付款的地贴也要补齐历史去重');
    f.game.levelDefinition.sectionTiles[0].initiallyUnlocked = true;

    for (let i = 0; i < 11; i++) f.game.update(0.1);

    assert.equal(
      f.game.expansions.find(
        /** 分区检查到期后确认真实付款权限已经开启。 */
        (entry) => entry.id === 'cashierA',
      ).available,
      true,
    );

    f.director.clear();
    f.controller.update(0.05);
    assert.equal(f.requests.length, 1, '分区开放不能被误判成第二次出现');
  },
);
