const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { setImmediate: flushSceneTasks } = require('node:timers/promises');
const ts = require('../node_modules/typescript');

const scripts = path.resolve(__dirname, '../cocos-first/assets/scripts');

/** 按 Creator 的松散 ES5 发布方式加载原方法，只替换引擎和浏览器依赖。 */
function load(file, dependencies = {}, globals = {}) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(scripts, file), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
      downlevelIteration: false,
    },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);
  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 原场景路由表与组件方法均保留真实实现。 */ (name) => dependencies[name] || {},
    ...globals,
  });

  return module.exports;
}

/** 建立可变地址及引擎场景，刻意在 loadScene 回调前执行新组件入口以复现原竞争。 */
function fixture({ from, qa = false, fail = false }) {
  const catalog = load('level/SceneCatalog.ts', {}, { URL, URLSearchParams });
  const previous = catalog.reconstructionScene(from);
  const events = [];
  const saves = [];
  const loads = [];
  const toasts = [];
  const instances = [];
  let currentScene = { name: previous.sceneName };

  let currentUrl = new URL(
    `http://192.168.0.36:8768/?scene=${from}&quality=mobile${qa ? '&qaSlot=full-run&qaSpeed=4' : ''}#play`,
  );

  let serialized = 0;
  let cancelled = 0;
  let callbackDepth = 0;
  let MiniMart;

  const location = {
    /** 每次读取最新地址，模拟 replaceState 对同页新组件立即可见。 */
    get href() {
      return currentUrl.href;
    },
    /** 新组件 prepareScene 必须读取更新后的查询参数。 */
    get search() {
      return currentUrl.search;
    },
  };

  /** 不运行资源加载，只调用真实 prepareScene 及 selectScene 所依赖的浏览器交互。 */
  function component() {
    const value = Object.create(MiniMart.prototype);

    value.ready = true;

    value.simulation = {
      /** 计数实际存档序列化，验证切换失败或新组件启动不会重复保存旧店。 */
      serialize() {
        serialized++;

        return JSON.stringify({ scene: from, money: 37 });
      },
    };

    value.hud = {
      /** 记录失败提示和载入提示，但不创建 DOM。 */
      toast: (message) => toasts.push(message),
    };

    value.inputController = {
      /** 记录离店前旧输入已取消，避免输入状态泄漏到新店。 */
      cancel() {
        cancelled++;
      },
    };

    instances.push(value);

    return value;
  }

  const director = {
    /** 让已有进度层走真实场景切换分支而不下载测试资源。 */
    preloadScene(_name, progress, finish) {
      progress(1, 1);
      finish(null);
    },
    /** 新组件开始时返回已经装载的新场景，而回调尚未通知旧组件。 */
    getScene: () => currentScene,
    /** 模拟 Creator 先运行新场景组件，再触发场景加载完成回调的真实顺序。 */
    loadScene(name, callback) {
      events.push('load');
      loads.push({ name, url: location.href, ready: instances[0].ready });

      if (fail) {
        callback(new Error('scene bundle unavailable'), null);

        return;
      }

      currentScene = { name };

      if (callbackDepth === 0) {
        callbackDepth++;
        const next = component();

        next.prepared = next.prepareScene();
        events.push('prepared');
        callbackDepth--;
      }

      callback(null, currentScene);
      events.push('callback');

      return true;
    },
  };

  ({ MiniMart } = load(
    'MiniMart.ts',
    {
      cc: {
        Component: class {},
        director,
        _decorator: {
          ccclass: /** 隔离引擎注册，保留真实组件方法。 */ () =>
            /** 不修改装饰前的组件类型。 */ (value) =>
              value,
        },
      },
      './level/SceneCatalog': catalog,
      './ui/LoadingProgress': {
        /** 测试只校验实际切店、地址与存档，加载层不写 DOM。 */
        showLoading() {},
        /** 模拟资源阶段刷新，不改变切店事件顺序。 */
        updateLoading() {},
        /** 模拟加载失败回收外壳，不覆盖组件自身状态回滚。 */
        hideLoading() {},
        /** 保留真实代码的异步绘制边界，避免同步复现掩盖竞态。 */
        afterLoadingPaint: () => Promise.resolve(),
      },
    },
    {
      location,
      URL,
      URLSearchParams,
      history: {
        /** 地址更新立即生效，让回调前的新组件能够选择正确场景与存档键。 */
        replaceState(_state, _unused, url) {
          currentUrl = new URL(url, currentUrl);
          events.push('route');
        },
      },
      localStorage: {
        /** 保存每次写入的键和值，证明两店进度不会因路由竞争而串档。 */
        setItem(key, value) {
          saves.push({ key, value });
          events.push('save');
        },
      },
    },
  ));

  const old = component();

  assert.equal(old.prepareScene(), true);

  return {
    catalog,
    old,
    events,
    saves,
    loads,
    instances,
    toasts,
    location,
    initialUrl: currentUrl.href,
    /** 返回运行时计数，避免复制闭包变量的旧值影响检查。 */
    counts: () => ({ serialized, cancelled }),
  };
}

test(
  'scene switches publish the target route before new components prepare and load the target only once',
  /** 双向切店及正式、独立 QA 存档都按回调前的新 URL 选择，避免反向重载。 */ async () => {
    for (const qa of [false, true]) {
      for (const from of ['store01-big', 'store01-classic']) {
        const to = from === 'store01-big' ? 'store01-classic' : 'store01-big';
        const f = fixture({ from, qa });
        const source = f.catalog.reconstructionScene(from);
        const target = f.catalog.reconstructionScene(to);

        f.old.selectScene(to);
        await flushSceneTasks();
        assert.equal(f.loads.length, 1, from);
        assert.equal(f.loads[0].name, target.sceneName);
        assert.equal(f.loads[0].ready, false);
        assert.equal(new URL(f.loads[0].url).searchParams.get('scene'), to);
        assert.deepEqual(f.events, ['save', 'route', 'load', 'prepared', 'callback']);
        assert.equal(f.instances.length, 2);
        const next = f.instances[1];

        assert.equal(next.prepared, true);
        assert.equal(next.sceneInfo.id, to);
        assert.equal(next.saveKey, qa ? target.qaSaveKey : target.saveKey);
        assert.equal(next.qaHistoryKey, target.qaHistoryKey);
        assert.notEqual(next.saveKey, f.old.saveKey);
        assert.deepEqual(f.counts(), { serialized: 1, cancelled: 1 });
        assert.equal(f.saves.length, 1);
        assert.equal(f.saves[0].key, qa ? source.qaSaveKey : source.saveKey);
        assert.deepEqual(JSON.parse(f.saves[0].value), { scene: from, money: 37 });
        const url = new URL(f.location.href);

        assert.equal(url.origin, 'http://192.168.0.36:8768');
        assert.equal(url.searchParams.get('scene'), to);
        assert.equal(url.searchParams.get('quality'), 'mobile');
        assert.equal(url.searchParams.get('qaSlot'), qa ? 'full-run' : null);
        assert.equal(url.hash, '#play');

        assert.equal(
          f.old.ready,
          false,
          'old component stays stopped after a successful scene replacement',
        );
      }
    }
  },
);

test(
  'failed scene loads roll the URL and readiness back without losing or duplicating the source save',
  /** 构建场景缺失时恢复完整旧地址和旧组件输入条件，只保存一次原场景进度。 */ async () => {
    for (const from of ['store01-big', 'store01-classic']) {
      const to = from === 'store01-big' ? 'store01-classic' : 'store01-big';
      const f = fixture({ from, qa: true, fail: true });
      const source = f.catalog.reconstructionScene(from);

      f.old.selectScene(to);
      await flushSceneTasks();
      assert.equal(f.loads.length, 1);
      assert.equal(f.loads[0].ready, false);
      assert.equal(new URL(f.loads[0].url).searchParams.get('scene'), to);
      assert.equal(f.location.href, f.initialUrl);
      assert.equal(f.old.ready, true);
      assert.equal(f.old.sceneInfo.id, from);
      assert.equal(f.old.saveKey, source.qaSaveKey);
      assert.equal(f.instances.length, 1);
      assert.deepEqual(f.events, ['save', 'route', 'load', 'route']);
      assert.deepEqual(f.counts(), { serialized: 1, cancelled: 1 });
      assert.equal(f.saves.length, 1);
      assert.equal(f.saves[0].key, source.qaSaveKey);
      assert(f.toasts.at(-1).includes('关卡载入失败'));
    }
  },
);

test(
  'selecting the current scene or an unknown route has no save or loading side effects',
  /** 重复点击本店和无效入口不能创建切换、取消当前输入或污染浏览器地址。 */ () => {
    const f = fixture({ from: 'store01-classic' });

    f.old.selectScene('store01-classic');
    f.old.selectScene('foreign-scene');
    assert.equal(f.location.href, f.initialUrl);
    assert.equal(f.old.ready, true);
    assert.deepEqual(f.counts(), { serialized: 0, cancelled: 0 });
    assert.equal(f.saves.length, 0);
    assert.equal(f.loads.length, 0);
    assert.deepEqual(f.events, []);
  },
);
