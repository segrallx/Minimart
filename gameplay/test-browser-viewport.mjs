import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = new URL('../cocos-first/assets/scripts/runtime/BrowserViewport.ts', import.meta.url);

const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
});

/** 提供浏览器事件订阅边界，测试不触碰实际 Creator 窗口。 */
function events() {
  const listeners = new Map();

  return {
    listeners,
    /** 同类型支持多订阅，便于检查组件销毁能完整清理。 */
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, new Set());

      listeners.get(type).add(callback);
    },
    /** 删除单个回调而不影响浏览器或引擎原有的监听。 */
    removeEventListener(type, callback) {
      listeners.get(type)?.delete(callback);
    },
    /** 使用同步浏览器事件触发真实适配器回调。 */
    emit(type) {
      for (const callback of [...(listeners.get(type) || [])]) callback();
    },
  };
}

/** 构造 DOM 尺寸已正确而 RenderWindow 仍为模拟设备大小的实际故障边界。 */
function fixture(exactFitScreen = false) {
  const win = { ...events(), innerWidth: 2560, innerHeight: 1267, devicePixelRatio: 2 };
  const frame = { style: { width: '1280px', height: '720px' } };
  const canvas = { width: 5120, height: 2534 };

  const doc = {
    ...events(),
    /** 只提供引擎固定的画框和画布对象，不模拟相机或经营逻辑。 */
    getElementById(id) {
      return id === 'GameDiv' ? frame : id === 'GameCanvas' ? canvas : null;
    },
  };

  const queries = [];
  const writes = [];
  const renderWindow = { width: 2560, height: 1440 };
  let fullscreen = false;

  const screen = {
    /** DPR 与 Cocos Web ScreenAdapter 一致，上限为二。 */
    get devicePixelRatio() {
      return Math.min(win.devicePixelRatio, 2);
    },
    /** 故障场景的公开 getter 已由 DOM 得到正确值，不能据此跳过首次同步。 */
    get windowSize() {
      return {
        width: win.innerWidth * this.devicePixelRatio,
        height: win.innerHeight * this.devicePixelRatio,
      };
    },
    /** 模拟公开 setter 引发的原生尺寸事件，将渲染窗和物理画布一起更新。 */
    set windowSize(size) {
      writes.push({ width: size.width, height: size.height });
      frame.style.width = `${size.width / this.devicePixelRatio}px`;
      frame.style.height = `${size.height / this.devicePixelRatio}px`;
      canvas.width = renderWindow.width = size.width;
      canvas.height = renderWindow.height = size.height;
    },
    /** 以引擎检测结果为准，覆盖带浏览器前缀的 DOM 全屏情况。 */
    fullScreen() {
      return fullscreen;
    },
  };

  /** 保存各次媒体查询，允许模拟 DPR 单独变化且没有浏览器 resize。 */
  win.matchMedia = (query) => {
    const result = { ...events(), media: query };

    queries.push(result);

    return result;
  };

  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    window: win,
    document: doc,
    require: /** 仅替换引擎接口，实际窗口适配控制流使用真实源码。 */ () => ({
      screen,
      settings: {
        /** 采用引擎实际初始化配置，已构建 true 路径应完全旁路。 */
        querySettings() {
          return exactFitScreen;
        },
      },
      SettingsCategory: { SCREEN: 'screen' },
      Size: class {
        /** 保留物理像素值，避免测试偷偷按 CSS 像素补偿。 */
        constructor(width, height) {
          Object.assign(this, { width, height });
        }
      },
    }),
  });

  return {
    win,
    doc,
    frame,
    canvas,
    screen,
    writes,
    queries,
    renderWindow,
    bind: module.exports.bindBrowserViewport,
    /** 测试浏览器原生全屏和退出时改变引擎公开状态。 */
    setFullscreen(value) {
      fullscreen = value;
    },
  };
}

test(
  '源码预览首次同步不信任已正确的 DOM getter，公开 setter 修复实际 RenderWindow',
  /** 复现高清屏只绘制四分之一：CSS 与画布看似正确，渲染窗仍为模拟设备尺寸。 */
  () => {
    const browser = fixture();

    assert.equal(browser.screen.windowSize.width, 5120);
    assert.equal(browser.renderWindow.width, 2560);
    const destroy = browser.bind();

    assert.deepEqual(browser.writes, [{ width: 5120, height: 2534 }]);
    assert.deepEqual(browser.renderWindow, { width: 5120, height: 2534 });
    browser.win.emit('resize');
    assert.equal(browser.writes.length, 1);
    destroy();
  },
);

test(
  '窗口横竖切换和 DPR 单独变化更新物理尺寸，采用引擎 DPR 上限并清理订阅',
  /** 覆盖无 resize 的跨屏场景，旧媒体监听应在重订阅后被清除。 */
  () => {
    const browser = fixture();
    const destroy = browser.bind();

    browser.win.innerWidth = 900;
    browser.win.innerHeight = 1400;
    browser.win.emit('resize');
    assert.deepEqual(browser.writes.at(-1), { width: 1800, height: 2800 });
    browser.win.devicePixelRatio = 1;
    browser.queries.at(-1).emit('change');
    assert.deepEqual(browser.writes.at(-1), { width: 900, height: 1400 });
    assert.equal(browser.queries[0].listeners.get('change').size, 0);
    browser.win.devicePixelRatio = 3;
    browser.queries.at(-1).emit('change');
    assert.deepEqual(browser.writes.at(-1), { width: 1800, height: 2800 });
    assert.equal(browser.queries.at(-1).media, '(resolution: 3dppx)');
    const writes = browser.writes.length;

    destroy();
    browser.win.innerWidth = 100;
    browser.win.emit('resize');
    browser.doc.emit('fullscreenchange');
    browser.queries.at(-1).emit('change');
    assert.equal(browser.writes.length, writes);
  },
);

test(
  '真实全屏由引擎接管，退出后恢复源码预览；F11 非 DOM 全屏仍可同步',
  /** 使用 engineScreen.fullScreen 检测厂商前缀，不猜 document.fullscreenElement 字段。 */
  () => {
    const browser = fixture();
    const destroy = browser.bind();

    browser.setFullscreen(true);
    browser.win.innerWidth = 2800;
    browser.win.emit('resize');
    browser.doc.emit('webkitfullscreenchange');
    assert.equal(browser.writes.length, 1);
    browser.setFullscreen(false);
    browser.doc.emit('webkitfullscreenchange');
    assert.deepEqual(browser.writes.at(-1), { width: 5600, height: 2534 });
    browser.win.innerHeight = 1500;
    browser.win.emit('resize');
    assert.deepEqual(browser.writes.at(-1), { width: 5600, height: 3000 });
    destroy();
  },
);

test(
  '已构建原生 exactFitScreen 路径无额外写入或浏览器订阅',
  /** 保留已验收的 HTML 属性与引擎铺屏配置，修复仅针对未启用铺屏的源码预览。 */
  () => {
    const browser = fixture(true);
    const destroy = browser.bind();

    assert.equal(browser.writes.length, 0);
    assert.equal(browser.win.listeners.size, 0);
    assert.equal(browser.doc.listeners.size, 0);
    assert.equal(browser.queries.length, 0);
    destroy();
  },
);
