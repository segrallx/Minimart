import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game, createDefaultLevelDefinition } from './Game.ts';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = new URL('../cocos-first/assets/scripts/runtime/', import.meta.url);
const modules = new Map();

/** 执行 Creator 的真实松散 ES5 输出，递归接入实际模块而不复制业务实现。 */
function load(name) {
  if (modules.has(name)) return modules.get(name).exports;

  const module = { exports: {} };

  modules.set(name, module);

  const compiled = ts.transpileModule(readFileSync(new URL(name + '.ts', root), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      downlevelIteration: false,
    },
  });

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 类型依赖已擦除，剩余真实运行模块均位于当前 runtime 目录。 */ (specifier) =>
      load(specifier.replace(/^\.\//, '').replace(/\.ts$/, '')),
  });

  return module.exports;
}

const {
  createOriginalProgressionPlan,
  validateProgressionPlan,
  progressionPlanSignature,
  resolveProgressionPlan,
} = load('ProgressionPlan');

const { ClassicTutorialCamera, CLASSIC_TUTORIAL_TASKS } = load('ClassicTutorialCamera');
const { ClassicCameraController } = load('ClassicCameraController');
const { StoreCameraController } = load('StoreCameraController');
const { UnlockCameraDirector } = load('UnlockCameraDirector');

/** 比较公开 JSON 数据而不受虚拟机对象原型影响。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 由原版真实表复制测试方案，默认关闭首货架专例以便单独验证各入口。 */
function planFixture() {
  const definition = createDefaultLevelDefinition();
  const plan = plain(createOriginalProgressionPlan(definition));

  plan.firstShelf = null;

  return { definition, plan };
}

/** 用实际 Game 状态运行作者任务，检查点签名通过生产函数生成。 */
function tutorialFixture(plan, game = new Game()) {
  const signature = progressionPlanSignature(plan);
  const tutorial = new ClassicTutorialCamera(game, { progressionPlan: plan, signature });

  return { game, tutorial, signature };
}

/** 从模板选一项任务并隔离其他教程，所有默认字段仍来自真实原版。 */
function onlyTask(plan, id) {
  plan.tasks = [plan.tasks.find(/** 通过稳定任务 ID 选取模板步骤。 */ (task) => task.id === id)];
  plan.tasks[0].activationDelay = 0;
  plan.tasks[0].manual = null;

  return plan.tasks[0];
}

/** 捕获实际交给播放器的目标和参数，同时照常执行真实保护镜头。 */
function cameraFixture(plan, game = null) {
  const runtime =
    game ||
    new Game({
      levelDefinition: { ...createDefaultLevelDefinition(), progressionPlan: plan },
    });

  const requests = [];

  const director = new UnlockCameraDirector(
    /** 所有合法目标提供真实播放器所需位置，本测试只隔离渲染坐标计算。 */ () => ({ x: 20, z: 10 }),
  );

  const show = director.show.bind(director);

  director.show = /** 记录请求后继续执行同一个原版播放器。 */ (targets, timing) => {
    requests.push(plain({ targets, timing }));
    show(targets, timing);
  };

  const controller = new ClassicCameraController(runtime, director);

  runtime.onEvent = /** 实际建设、招聘和升级事件直接进入正式控制器。 */ (event) =>
    controller.onEvent(event);

  return { game: runtime, controller, director, requests };
}

/** 只隔离 Creator 注册，读取真实 MiniMart 的地贴完成过滤，不在测试中重写解析条件。 */
function loadTargetResolver() {
  const source = readFileSync(new URL('../MiniMart.ts', root), 'utf8');

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  });

  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 组件实例通过原型构建，其余浏览器与引擎依赖不执行初始化。 */ (specifier) =>
      specifier === 'cc'
        ? {
            Component: class {},
            _decorator: {
              ccclass: /** 仅返回原类，保留真实目标解析方法。 */ () =>
                /** 模拟 Creator 注册并不替换组件行为。 */ (component) =>
                  component,
            },
          }
        : {},
  });

  return module.exports.MiniMart.prototype.resolveUnlockCameraTarget;
}

test(
  '原模板复制十五步及显式镜头，默认空方案仍使用原检查点与静默切步',
  /** 对照原表并确认编辑模板不污染默认值，也不凭任务目标生成自动展示。 */
  () => {
    const definition = createDefaultLevelDefinition();
    const template = plain(createOriginalProgressionPlan(definition));

    assert.equal(template.id, 'native-classic-v1');
    assert.equal(template.tasks.length, 15);
    assert.deepEqual(plain(validateProgressionPlan(template, definition)), []);

    assert.deepEqual(
      template.tasks.map(
        /** 只核对原任务身份、动作与定位。 */ (task) => [task.id, task.action, task.target],
      ),
      plain(
        CLASSIC_TUTORIAL_TASKS.map(
          /** 原版是比较来源，测试不维护第二套模板。 */ (task) => [
            task.id,
            task.action,
            task.target,
          ],
        ),
      ),
    );

    assert.equal(
      template.tasks.every(
        /** 原任务切换本身均不自动展示或自行调度提醒。 */ (task) =>
          task.auto === null && task.reminder === null,
      ),
      true,
    );

    assert.equal(template.cameraEvents.tomato1, null);

    assert.deepEqual(template.cameraEvents.blender.targets, [
      { kind: 'pad', id: 'job:cashierA', includeCompleted: true },
      { kind: 'pad', id: 'tile1', includeCompleted: true },
    ]);

    const cues = [
      ...template.tasks.map(/** 模板手动入口均沿用原控制器的保留语义。 */ (task) => task.manual),
      ...Object.values(template.cameraEvents),
      template.firstShelf.cue,
    ].filter(Boolean);

    assert.equal(
      cues.every(
        /** 原模板的每类展示都显式保留已完成目标，避免复制后语义依赖自定义默认值。 */
        (cue) =>
          cue.targets.every(
            /** 目标标志不是只在首货架或建设事件中补齐。 */
            (target) => target.includeCompleted === true,
          ),
      ),
      true,
    );

    template.tasks[0].target.id = 'changed';
    assert.equal(CLASSIC_TUTORIAL_TASKS[0].target.id, 'tomato1');
    const game = new Game();
    const tutorial = new ClassicTutorialCamera(game);

    assert.equal(tutorial.update(1), null);
    assert.equal(game.state.classicCameraTutorial.version, 1);
    assert.equal(game.state.authoredProgressionTutorials, undefined);
    assert.equal(resolveProgressionPlan(definition), null);
    assert.equal(resolveProgressionPlan({ ...definition, progressionPlan: null }), null);
  },
);

test(
  '方案校验拒绝无效目标、时序、商品和非 JSON 数据，畸形招聘目标返回错误而非崩溃',
  /** 验证作者可修复的中文错误与签名稳定性，保持 JSON 扩展字段兼容。 */
  () => {
    const { definition, plan } = planFixture();

    const cases = [
      /** 同 ID 的设施不能冒充建设地贴。 */ (copy) => {
        copy.tasks[0].target.kind = 'facility';
      },
      /** 劳动商品必须存在。 */ (copy) => {
        copy.tasks[1].product = 'missing';
      },
      /** 展示时间不能为零。 */ (copy) => {
        copy.tasks[0].manual.duration = 0;
      },
      /** 非有限值不能被 JSON 静默转换为空值。 */ (copy) => {
        copy.upgradeCue.blend = Infinity;
      },
      /** 缺失的招聘 ID 不得触发字符串方法异常。 */ (copy) => {
        copy.tasks[0].action = 'hire';
        copy.tasks[0].target = {};
      },
      /** 非字符串招聘 ID 同样返回字段校验错误。 */ (copy) => {
        copy.tasks[0].action = 'hire';
        copy.tasks[0].target = { kind: 'pad', id: 123 };
      },
      /** Date 不是方案约定的纯 JSON 对象。 */ (copy) => {
        copy.extra = new Date();
      },
      /** 显式 undefined 不应被签名序列化悄悄丢弃。 */ (copy) => {
        copy.extra = undefined;
      },
      /** 循环必须提前拒绝，不能等复制或签名栈溢出。 */ (copy) => {
        copy.extra = copy;
      },
    ];

    for (const mutate of cases) {
      const copy = plain(plan);

      mutate(copy);
      assert(validateProgressionPlan(copy, definition).length > 0);
    }

    const reorderedFields = Object.fromEntries(Object.entries(plan).reverse());

    assert.equal(progressionPlanSignature(plan), progressionPlanSignature(reorderedFields));
    const reorderedTasks = plain(plan);

    reorderedTasks.tasks.reverse();
    assert.notEqual(progressionPlanSignature(plan), progressionPlanSignature(reorderedTasks));
  },
);

test(
  '提前完成的建设招聘可补认，玩家劳动仍按目标和商品的真实事件推进',
  /** 读档已有库存与员工代劳不能跳过采摘，任务状态只写作者方案检查点。 */
  () => {
    const { plan } = planFixture();
    const first = plain(plan.tasks[0]);

    const hire = {
      ...plain(first),
      id: 'hire-cashier',
      action: 'hire',
      target: { kind: 'pad', id: 'job:cashierA' },
      manual: null,
    };

    plan.tasks = [first, hire, plain(plan.tasks[1])];
    const game = new Game();

    game.state.money = 1000000;

    for (let pass = 0; pass < 40; pass++) {
      for (const pad of game.expansions) if (pad.available && !pad.unlocked) game.unlock(pad.id);

      for (const job of game.jobs) if (job.available && !job.hired) game.hire(job.id);
    }

    const { tutorial, signature } = tutorialFixture(plan, game);

    tutorial.update(1);
    tutorial.update(1);
    tutorial.update(1);
    assert.equal(tutorial.currentTask.id, 'pickUpTomatoes');
    game.state.player.inventory = ['tomato'];
    game.state.stats.harvested = 100;
    tutorial.update(10);
    assert.equal(tutorial.currentTask.id, 'pickUpTomatoes');

    tutorial.onEvent({
      type: 'pickup',
      product: 'tomato',
      from: { id: 'tomato1' },
      to: { id: 'worker' },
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
    assert.equal(game.state.classicCameraTutorial, undefined);

    assert.deepEqual(plain(game.state.authoredProgressionTutorials[signature].completedTaskIds), [
      'waitForTomatoes',
      'hire-cashier',
      'pickUpTomatoes',
    ]);
  },
);

test(
  '自动、手动、超时三种入口相互独立，切步延迟不计入超时且暂停不推进',
  /** 明确启用的自动展示仅一次，关闭手动入口不影响超时入口。 */
  () => {
    const { plan } = planFixture();
    const task = onlyTask(plan, 'pickUpTomatoes');

    const cue = {
      targets: [{ kind: 'facility', id: 'tomato1' }],
      delay: 0.2,
      duration: 1,
      blend: 0.25,
      lensScale: 0.8,
      ease: 'smooth',
    };

    task.activationDelay = 0.5;
    task.auto = plain(cue);

    task.reminder = {
      after: 1,
      cue: { ...plain(cue), targets: [{ kind: 'facility', id: 'tomatoShelf' }] },
    };

    const { tutorial, game } = tutorialFixture(plan);

    assert.equal(tutorial.update(0.49), null);
    const automatic = plain(tutorial.update(0.01));

    assert.equal(automatic.targets[0].id, 'tomato1');
    assert.equal(automatic.delay, 0.2);
    assert.equal(tutorial.focusTask(), null);
    game.state.paused = true;
    assert.equal(tutorial.update(100), null);
    game.state.paused = false;
    assert.equal(tutorial.update(0.5), null);
    assert.equal(tutorial.update(0.49), null);
    assert.equal(tutorial.update(0.02).targets[0].id, 'tomatoShelf');
    assert.equal(tutorial.update(100), null);
  },
);

test(
  '自定义首货架专例保留独立条件与时序，禁用后不补播',
  /** 使用实际建设事件调度，已完成目标、错误任务或显式禁用均不能生成展示。 */
  () => {
    const definition = createDefaultLevelDefinition();
    const plan = plain(createOriginalProgressionPlan(definition));
    const { tutorial, game, signature } = tutorialFixture(plan);

    game.onEvent = /** 由经营系统发送真实解锁事件。 */ (event) => tutorial.onEvent(event);
    game.state.money = 10;
    game.unlock('cashierA');
    game.unlock('tomatoShelf');
    assert.equal(tutorial.update(0.6), null);
    assert.equal(tutorial.update(0.4).targets[0].id, 'tomato1');
    assert.equal(game.state.authoredProgressionTutorials[signature].firstShelfShown, true);
    tutorial.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    assert.equal(tutorial.update(10), null);
    const disabled = plain(plan);

    disabled.firstShelf = null;
    const next = tutorialFixture(disabled);

    next.tutorial.onEvent({ type: 'unlock', stageId: 'tomatoShelf' });
    assert.equal(next.tutorial.update(10), null);
  },
);

test(
  '自定义检查点按方案签名和任务 ID 读档，重排不误用数字索引，切回原版保留旧字段',
  /** 同方案继续劳动进度，改序作为独立方案，原版 version1 检查点始终不被覆盖。 */
  () => {
    const { plan } = planFixture();

    plan.tasks = [plain(plan.tasks[1]), plain(plan.tasks[2])];

    plan.tasks.forEach(
      /** 只隔离计时，不改变任务事件判断。 */ (task) => {
        task.activationDelay = 0;
      },
    );

    const { tutorial, game, signature } = tutorialFixture(plan);

    game.state.classicCameraTutorial = { version: 1, index: 5, firstShelfShown: true };
    tutorial.update(0);

    tutorial.onEvent({
      type: 'pickup',
      product: 'tomato',
      from: { id: 'tomato1' },
      to: { id: 'player' },
    });

    assert.equal(tutorial.currentTask.id, 'ServeTomatoes');
    const saved = game.serialize();
    const loaded = new Game();

    assert.equal(loaded.load(saved), true);
    const continued = tutorialFixture(plan, loaded);

    continued.tutorial.update(0);
    assert.equal(continued.tutorial.currentTask.id, 'ServeTomatoes');
    const reordered = plain(plan);

    reordered.tasks.reverse();
    const changed = tutorialFixture(reordered, loaded);

    changed.tutorial.update(0);
    assert.notEqual(changed.signature, signature);
    assert.equal(changed.tutorial.currentTask.id, 'ServeTomatoes');

    changed.tutorial.onEvent({
      type: 'stock',
      product: 'tomato',
      from: { id: 'player' },
      to: { id: 'tomatoShelf' },
    });

    assert.equal(changed.tutorial.currentTask.id, 'pickUpTomatoes');

    assert.deepEqual(plain(loaded.state.classicCameraTutorial), {
      version: 1,
      index: 5,
      firstShelfShown: true,
    });

    const native = new ClassicTutorialCamera(loaded);

    native.update(1);
    assert.equal(native.currentTask.id, 'waitForChicken');
    assert(loaded.state.authoredProgressionTutorials[signature]);
  },
);

test(
  '现金门槛、收银目标与升级等级使用自定义条件，旧版固定条件不再误推进',
  /** 现金与等级可在激活时补认，劳动收银仍必须命中本任务柜台事件。 */
  () => {
    const cash = planFixture().plan;
    const cashTask = onlyTask(cash, 'PlayerCash');

    cashTask.cashThreshold = 7;
    const cashFixture = tutorialFixture(cash);

    cashFixture.game.state.money = 6;
    cashFixture.tutorial.update(0);
    cashFixture.tutorial.onEvent({ type: 'coin-collected' });
    assert(cashFixture.tutorial.currentTask);
    cashFixture.game.state.money = 7;
    cashFixture.tutorial.update(0);
    assert.equal(cashFixture.tutorial.currentTask, null);
    const checkout = planFixture().plan;

    onlyTask(checkout, 'checkoutCustomer').target.id = 'cashierB';
    const checkoutFixture = tutorialFixture(checkout);

    checkoutFixture.tutorial.update(0);
    checkoutFixture.tutorial.onEvent({ type: 'checkout-complete', stationId: 'cashierA' });
    assert(checkoutFixture.tutorial.currentTask);
    checkoutFixture.tutorial.onEvent({ type: 'checkout-complete', stationId: 'cashierB' });
    assert.equal(checkoutFixture.tutorial.currentTask, null);
    const capacity = planFixture().plan;

    onlyTask(capacity, 'upgradePlayerStack').capacityLevel = 2;
    const capacityFixture = tutorialFixture(capacity);

    capacityFixture.game.state.upgrades.capacity = 1;
    capacityFixture.tutorial.update(0);
    assert(capacityFixture.tutorial.currentTask);
    capacityFixture.game.state.upgrades.capacity = 2;
    capacityFixture.tutorial.update(0);
    assert.equal(capacityFixture.tutorial.currentTask, null);
  },
);

test(
  '建设招聘使用方案镜头且 null 不回退原版，升级时序保留保护和菜单恢复',
  /** 实际 Game 事件接入正式控制器，验证自定义时序不只停留在元数据。 */
  () => {
    const { plan } = planFixture();

    plan.cameraEvents.cashierA = {
      targets: [{ kind: 'pad', id: 'tomatoShelf' }],
      delay: 0.3,
      duration: 0.6,
      blend: 0.2,
      lensScale: 0.8,
      ease: 'smooth',
    };

    plan.cameraEvents.tomato2 = null;

    plan.cameraEvents['job:cashierA'] = {
      targets: [{ kind: 'worker', id: 'cashierA' }],
      delay: 0.4,
      duration: 1.2,
      blend: 0.3,
      lensScale: 0.9,
      ease: 'native-in',
    };

    plan.upgradeCue = { delay: 0.4, duration: 3, blend: 0.8, lensScale: 0.6, ease: 'smooth' };
    const { game, controller, director, requests } = cameraFixture(plan);

    game.state.money = 100;
    assert(game.unlock('cashierA'));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].targets[0].id, 'tomatoShelf');
    assert.equal(requests[0].timing.delay, 0.3);
    assert.equal(requests[0].timing.protected, true);
    controller.onEvent({ type: 'unlock', stageId: 'tomato2' });
    assert.equal(requests.length, 1);
    controller.onEvent({ type: 'hire', jobId: 'cashierA' });
    assert.equal(requests[1].timing.duration, 1.2);
    assert(game.upgrade('capacity'));
    assert.equal(requests[2].targets[0].kind, 'player');
    assert.equal(requests[2].timing.delay, 0.4);
    assert.equal(requests[2].timing.duration, 3);
    assert.equal(controller.hidesUpgradeMenu, true);
    director.update(0.41, { x: 0, z: 0 });
    assert.equal(director.blocksMovement, true);
    director.cancel();
    assert.equal(director.active, true);
    controller.update(3.89);
    assert.equal(controller.hidesUpgradeMenu, true);
    controller.update(0.02);
    assert.equal(controller.hidesUpgradeMenu, false);
    const disabled = plain(plan);

    disabled.upgradeCue = null;
    const noUpgrade = cameraFixture(disabled);

    noUpgrade.controller.focusOwner('player');
    assert.equal(noUpgrade.requests.length, 0);
    assert.equal(noUpgrade.controller.hidesUpgradeMenu, false);
  },
);

test(
  '大店忽略小店方案，重开清理待播状态并恢复本方案任务',
  /** 通用控制器的误传参数也不能让小店事件覆盖大店的显式空映射。 */
  () => {
    const { definition, plan } = planFixture();

    assert.equal(
      resolveProgressionPlan({
        ...definition,
        datasetRoot: 'mm/big-store1',
        progressionPlan: plan,
      }),
      null,
    );

    const fixture = cameraFixture(plan);

    fixture.controller.focusOwner('player');
    assert(fixture.controller.hidesUpgradeMenu);
    fixture.controller.reset();
    assert.equal(fixture.controller.hidesUpgradeMenu, false);
    assert.equal(fixture.director.active, false);
    fixture.controller.update(1);
    assert.equal(fixture.controller.currentTask.id, 'waitForTomatoes');
    const game = new Game();

    game.levelDefinition.datasetRoot = 'mm/big-store1';
    const requests = [];

    const director = {
      show: /** 只记录大店是否错误播放小店建设规则。 */ (...args) => requests.push(args),
    };

    const big = new StoreCameraController(game, director, {
      progressionPlan: plan,
      cameraHighlights: {},
    });

    big.onEvent({ type: 'unlock', stageId: 'cashierA' });
    assert.equal(requests.length, 0);

    const tutorial = new ClassicTutorialCamera(game, {
      progressionPlan: plan,
      signature: progressionPlanSignature(plan),
    });

    assert.equal(tutorial.update(100), null);
    assert.equal(game.state.authoredProgressionTutorials, undefined);
    assert.equal(game.state.classicCameraTutorial, undefined);
  },
);

test(
  '自定义完成目标开关控制真实解析和播放，原版及原模板继续保留完成地贴',
  /** 将真实 MiniMart 过滤器、Game 解锁事件和导演连起来验证，展示仍受保护。 */
  () => {
    const resolve = loadTargetResolver();

    for (const includeCompleted of [false, undefined, true]) {
      const { plan } = planFixture();

      plan.tasks = [];
      const target = { kind: 'pad', id: 'cashierA' };

      if (includeCompleted !== undefined) target.includeCompleted = includeCompleted;

      plan.cameraEvents = {
        cashierA: {
          targets: [target],
          delay: 0,
          duration: 0.2,
          blend: 0.1,
          lensScale: 0.8,
          ease: 'smooth',
        },
      };

      const game = new Game({
        levelDefinition: { ...createDefaultLevelDefinition(), progressionPlan: plan },
      });

      const component = { simulation: game };

      const director = new UnlockCameraDirector(
        /** 使用原组件解析器，未允许完成地贴时真实返回空目标。 */
        (item) => resolve.call(component, item),
      );

      const controller = new ClassicCameraController(game, director);

      game.onEvent = /** 成功解锁先改变实际完成状态，再向镜头控制器发送原事件。 */ (event) =>
        controller.onEvent(event);

      game.state.money = 10;
      assert.equal(game.unlock('cashierA'), true);
      const focus = director.update(0, game.state.player);

      assert.equal(focus !== null, includeCompleted === true);
      assert.equal(director.active, includeCompleted === true);
      assert.equal(director.blocksMovement, includeCompleted === true);

      if (includeCompleted === true) {
        director.cancel();
        assert.equal(director.active, true);
      }
    }

    for (const mode of ['native', 'template']) {
      const definition = createDefaultLevelDefinition();
      const plan = mode === 'template' ? plain(createOriginalProgressionPlan(definition)) : null;
      const game = new Game({ levelDefinition: { ...definition, progressionPlan: plan } });

      game.state.money = 100;

      for (const id of ['cashierA', 'tomatoShelf', 'tomato1', 'tomato2', 'eggShelf'])
        assert.equal(game.unlock(id), true);

      const component = { simulation: game };

      const director = new UnlockCameraDirector(
        /** 原版和复制模板均通过同一个完成状态过滤器。 */
        (item) => resolve.call(component, item),
      );

      const controller = new ClassicCameraController(game, director);

      controller.onEvent({ type: 'unlock', stageId: 'tomato2' });
      assert.notEqual(director.update(1.01, game.state.player), null);
      assert.equal(director.blocksMovement, true);
    }
  },
);
