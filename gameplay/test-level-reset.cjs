const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');

/** 执行真实界面及主组件方法，只隔离引擎和浏览器设备接口。 */
function load(file, dependencies = {}, globals = {}) {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../cocos-first/assets/scripts', file),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      experimentalDecorators: true,
    },
  });

  const exports = {};

  vm.runInNewContext(compiled.outputText, {
    exports,
    /** 仅提供当前被测方法需要的依赖，避免启动真实场景。 */
    require: (name) =>
      dependencies[name] ||
      (name.endsWith('VideoPresentation') ? load('VideoPresentation.ts') : {}),
    ...globals,
  });

  return exports;
}

/** 创建真实弹窗状态和按钮命令入口，验证确认次数与取消后的状态失效。 */
function hudFixture() {
  const { Hud } = load(
    'Hud.ts',
    {},
    {
      /** 同步处理焦点交接，测试不依赖计时等待。 */
      setTimeout: (callback) => callback(),
    },
  );

  const hud = Object.create(Hud.prototype);
  const actions = [];
  const overlay = { hidden: true, dataset: {} };
  const content = { innerHTML: '' };
  const button = { /** 聚焦不改变确认阶段。 */ focus() {} };

  hud.handlers = {
    sceneOptions: [{ id: 'store13-cross', title: '十字超市', current: true }],
    /** 只记录完成两次确认后真正分派的动作。 */
    action: (name) => actions.push(name),
    /** 提供关卡入口以验证重置按钮可见。 */
    selectScene() {},
  };

  hud.axis = { x: 1, z: 1 };

  hud.hideUpgrades = /** 升级面板在本夹具中没有独立内容。 */ () => {};

  hud.setMenu = /** 菜单关闭不改变确认次数。 */ () => {};

  hud.q = /** 通用弹窗使用可观察的真实字段，其他查询仅提供焦点目标。 */ (selector) =>
    selector === '.mm-overlay' ? overlay : selector === '.mm-dialog-content' ? content : button;

  /** 从实际按钮命令分派入口触发，不直接调用确认方法。 */
  function click(cmd) {
    hud.onClick({
      target: { /** 返回被点击按钮的命令。 */ closest: () => ({ dataset: { cmd } }) },
    });
  }

  return { hud, actions, overlay, content, click };
}

/** 已完成视频关只设置真实终点条件，取消动作仍经过正式按钮与通用弹窗方法。 */
function finaleFixture() {
  const f = hudFixture();

  f.hud.game = {
    /** 只记录恢复请求；实际运行、移动和生产由真实Game专项覆盖。 */
    resumeVideoFinale() {
      this.resumeRequests = (this.resumeRequests || 0) + 1;
    },
    levelDefinition: {
      datasetRoot: 'mm/unity-egypt1201-video',
      completionStageId: 'video-finale',
    },
  };

  f.hud.state = {
    completed: true,
    unlockedStages: ['clinic-expansion', 'video-finale'],
    money: 42,
    expansionPaid: { 'video-finale': 300 },
  };

  return f;
}

test(
  '视频终点重开任一步取消后不重弹结束框，也不清档或解除已完成状态',
  /** 模拟连续帧和随后打开设置，取消不能被结束状态的自动同步覆盖。 */ () => {
    for (const step of [1, 2]) {
      const f = finaleFixture();
      const progress = JSON.stringify(f.hud.state);

      assert.equal(f.hud.syncVideoFinaleDialog(), true);
      assert.match(f.content.innerHTML, /<h2>游戏结束<\/h2>/);
      f.click('ask-reset');

      if (step === 2) f.click('confirm-reset');

      assert.equal(f.hud.syncVideoFinaleDialog(), true, '确认过程中不能覆盖确认框');
      assert.match(f.content.innerHTML, new RegExp(`第 ${step} 次确认`));
      f.click('dismiss');

      for (let frame = 0; frame < 120; frame++) assert.equal(f.hud.syncVideoFinaleDialog(), false);

      assert.equal(f.overlay.hidden, true);
      assert.equal(f.hud.game.resumeRequests, 1, '两步任一步取消都必须向模拟请求继续经营');
      assert.equal(JSON.stringify(f.hud.state), progress);
      assert.deepEqual(f.actions, []);
      f.hud.showSettings();
      assert.equal(f.hud.syncVideoFinaleDialog(), false);
      assert.match(f.content.innerHTML, /<h2>设置<\/h2>/);
      assert.equal(f.overlay.hidden, false);

      f.hud.closeOverlay();
      f.click('ask-reset');
      f.hud.closeOverlay();
      assert.equal(f.hud.game.resumeRequests, 2, 'Esc等通用关闭方式与取消按钮一致');
    }
  },
);

test(
  '视频终点取消后仍可重新发起完整重开，首次载入和新一轮通关仍提示一次',
  /** 关闭提示不能永久屏蔽新局完成；真正重置仍须两次独立确认。 */ () => {
    const f = finaleFixture();

    f.hud.syncVideoFinaleDialog();
    f.click('ask-reset');
    f.click('dismiss');
    f.click('reset');
    assert.deepEqual(f.actions, []);
    f.click('ask-reset');
    f.click('confirm-reset');
    f.click('reset');
    assert.deepEqual(f.actions, ['reset']);
    f.hud.state = { completed: false, unlockedStages: [] };
    assert.equal(f.hud.syncVideoFinaleDialog(), false);
    f.hud.state = finaleFixture().hud.state;
    assert.equal(f.hud.syncVideoFinaleDialog(), true);
    assert.match(f.content.innerHTML, /<h2>游戏结束<\/h2>/);

    const restored = finaleFixture();

    assert.equal(restored.hud.syncVideoFinaleDialog(), true);
    assert.match(restored.content.innerHTML, /<h2>游戏结束<\/h2>/);
  },
);

test(
  '重置须两次独立确认，任一步取消或切换弹窗都会使确认失效',
  /** 覆盖绕过、重复点击和取消重试。 */ () => {
    const f = hudFixture();

    f.click('reset');
    f.click('confirm-reset');
    assert.deepEqual(f.actions, []);

    for (const cancelAt of [1, 2]) {
      f.click('ask-reset');
      assert.match(f.content.innerHTML, /十字超市/);
      assert.match(f.content.innerHTML, /第 1 次确认/);
      assert.doesNotMatch(f.content.innerHTML, /data-cmd="reset"/);

      if (cancelAt === 2) f.click('confirm-reset');

      f.click('dismiss');
      f.click('reset');
      f.click('confirm-reset');
      assert.deepEqual(f.actions, []);
    }

    f.click('ask-reset');
    f.click('confirm-reset');
    assert.match(f.content.innerHTML, /第 2 次确认/);
    assert.match(f.content.innerHTML, /清除后无法恢复/);
    f.hud.showSettings();
    f.click('reset');
    assert.deepEqual(f.actions, []);

    f.click('ask-reset');
    f.click('confirm-reset');
    f.click('reset');
    f.click('reset');
    assert.deepEqual(f.actions, ['reset']);
    assert.equal(f.overlay.hidden, true);
  },
);

/** 用独立浏览器存储模拟当前关卡槽、其他关卡及音频偏好。 */
function runtimeFixture(qa = false, fail = false) {
  const catalog = load('level/SceneCatalog.ts');
  const scene = catalog.reconstructionScene('store13-cross');
  const saveKey = qa ? scene.qaSaveKey : scene.saveKey;

  const local = new Map([
    [saveKey, 'old-current-progress'],
    [qa ? scene.saveKey : scene.qaSaveKey, 'other-slot'],
    ['mm-cocos-store03-portrait-v1', 'other-scene'],
    ['mm-audio-settings-v1', 'audio-settings'],
  ]);

  const session = new Map([
    [scene.qaHistoryKey, 'old-trace'],
    ['other-history', 'other-trace'],
  ]);

  const writes = [];
  const notices = [];
  let reloads = 0;
  let component;

  const { MiniMart } = load(
    'MiniMart.ts',
    {
      cc: {
        Component: class {},
        _decorator: {
          ccclass: /** 保留主组件类型，不执行 Creator 注册。 */ () =>
            /** 不替换被装饰的类。 */ (value) =>
              value,
        },
      },
      './level/SceneCatalog': catalog,
      './ui/LoadingProgress': {
        /** 收集重开提示，确保用户能看到载入状态。 */
        showLoading: (...args) => notices.push(args),
        /** 失败时结束加载状态，不额外改存档。 */
        hideLoading() {},
      },
    },
    {
      localStorage: {
        /** 删除当前指定键，模拟浏览器存储不可用的失败路径。 */
        removeItem(key) {
          if (fail) throw new Error('storage unavailable');

          local.delete(key);
        },
        /** 记录所有写回，以发现动作尾部或离页监听复活旧进度。 */
        setItem(key, value) {
          writes.push(key);
          local.set(key, value);
        },
      },
      sessionStorage: {
        /** 清除当前轨迹，保留另一关卡的记录。 */
        removeItem: (key) => session.delete(key),
        /** 失败恢复时允许保存当前仍有效的轨迹。 */
        setItem: (key, value) => session.set(key, value),
      },
      location: {
        /** 模拟 reload 同步触发 beforeunload 存档，验证禁止旧进度写回。 */
        reload() {
          reloads++;
          component.save();
        },
      },
      console: { /** 预期存储失败不污染测试输出。 */ error() {} },
    },
  );

  component = Object.create(MiniMart.prototype);

  Object.assign(component, {
    ready: true,
    resetting: false,
    sceneInfo: scene,
    saveKey,
    qaHistoryKey: scene.qaHistoryKey,
    inputController: { /** 重置前释放移动手势。 */ cancel() {} },
    simulation: {
      state: {},
      /** 旧状态绝不能在成功重开后写回。 */ serialize: () => 'old-current-progress',
    },
    hud: { /** 记录失败提示供断言。 */ toast: (message) => notices.push(message) },
  });

  return {
    component,
    scene,
    saveKey,
    local,
    session,
    writes,
    notices,
    /** 返回实际重载次数，避免复制尚未变化的数值。 */
    reloads: () => reloads,
  };
}

test(
  '清除当前关卡存档和轨迹后重载，自动保存与离页保存均不能写回旧档',
  /** 普通槽和 QA 槽分别验证。 */ () => {
    for (const qa of [false, true]) {
      const f = runtimeFixture(qa);

      f.component.action('reset');
      f.component.action('reset');
      f.component.save();
      assert.equal(f.local.has(f.saveKey), false);
      assert.equal(f.session.has(f.scene.qaHistoryKey), false);
      assert.equal(f.local.get(qa ? f.scene.saveKey : f.scene.qaSaveKey), 'other-slot');
      assert.equal(f.local.get('mm-cocos-store03-portrait-v1'), 'other-scene');
      assert.equal(f.local.get('mm-audio-settings-v1'), 'audio-settings');
      assert.equal(f.session.get('other-history'), 'other-trace');
      assert.equal(f.component.ready, false);
      assert.deepEqual(f.writes, []);
      assert.equal(f.reloads(), 1);
    }
  },
);

test(
  '存储拒绝清理时保留当前可玩状态，提示失败且不重载',
  /** 防止用户卡在永久加载层。 */ () => {
    const f = runtimeFixture(false, true);

    f.component.action('reset');
    assert.equal(f.component.ready, true);
    assert.equal(f.component.resetting, false);
    assert.equal(f.local.get(f.saveKey), 'old-current-progress');
    assert.equal(f.reloads(), 0);

    assert(
      f.notices.some(
        /** 错误应向用户说明可重试，而不是静默失败。 */ (value) =>
          typeof value === 'string' && value.includes('重置失败'),
      ),
    );
  },
);
