const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('../node_modules/typescript');

class Target {
  style = {};
  attributes = {};
  listeners = new Map();

  /** 保存真实控制器登记的监听，使测试经用户点击路径执行。 */
  addEventListener(type, callback) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), callback]);
  }

  /** 移除同一监听，覆盖重建场景后的回调清理。 */
  removeEventListener(type, callback) {
    this.listeners.set(
      type,
      (this.listeners.get(type) || []).filter(
        /** 只删除目标回调，保留其它全屏监听。 */ (entry) => entry !== callback,
      ),
    );
  }

  /** 发送实际点击或浏览器全屏变化，不直接调用私有切换实现。 */
  emit(type) {
    for (const callback of this.listeners.get(type) || []) callback();
  }

  /** 记录可访问名称和实际全屏状态。 */
  setAttribute(key, value) {
    this.attributes[key] = value;
  }

  /** 保留按钮移除状态，确认场景卸载没有遗留控件。 */
  remove() {
    this.removed = true;
  }
}

/** 隔离浏览器全屏能力，同时让强制方向锁真实改变测试屏幕以稳定复现原缺陷。 */
function fixture({ width = 375, height = 812, api = 'standard', reject = false } = {}) {
  const document = new Target();
  const button = new Target();
  const root = {};
  const calls = [];
  const messages = [];

  const navigator = {
    userAgent:
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
    standalone: false,
  };

  const window = {
    innerWidth: width,
    innerHeight: height,
    /** 粗指针与独立窗口分别模拟，普通浏览器不能被误当成主屏幕安装窗口。 */
    matchMedia: (query) => ({ matches: query === '(pointer: coarse)' }),
  };

  const orientation = {
    type: width > height ? 'landscape-primary' : 'portrait-primary',
    /** 一旦错误调用横屏锁即模拟原问题，不把方向接口变成无效果的测试桩。 */
    async lock(value) {
      calls.push('lock:' + value);
      this.type = value + '-primary';
      window.innerWidth = Math.max(width, height);
      window.innerHeight = Math.min(width, height);
    },
    /** 解除方向约束保留当前屏幕，不主动旋转设备。 */
    unlock() {
      calls.push('unlock');
    },
  };

  document.documentElement = root;
  document.createElement = /** 控制器只创建这一枚独立按钮。 */ () => button;

  document.body = {
    /** 保留真实挂载调用，避免只检查未进入页面的按钮。 */
    appendChild(node) {
      assert.equal(node, button);
    },
  };

  /** 请求沿当前用户手势立即发起，浏览器成功后才发状态事件。 */
  const request = async () => {
    calls.push('request');

    if (reject) throw new Error('Fullscreen denied');

    document[api === 'webkit' ? 'webkitFullscreenElement' : 'fullscreenElement'] = root;
    document.emit(api === 'webkit' ? 'webkitfullscreenchange' : 'fullscreenchange');
  };

  /** 退出只修改原浏览器全屏状态，不引入新的屏幕方向。 */
  const exit = async () => {
    calls.push('exit');
    document.fullscreenElement = null;
    document.webkitFullscreenElement = null;
    document.emit(api === 'webkit' ? 'webkitfullscreenchange' : 'fullscreenchange');
  };

  if (api === 'standard') {
    root.requestFullscreen = request;
    document.exitFullscreen = exit;
  } else if (api === 'webkit') {
    root.webkitRequestFullscreen = request;
    document.webkitExitFullscreen = exit;
  }

  const compiled = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, '../cocos-first/assets/scripts/runtime/FullscreenControl.ts'),
      'utf8',
    ),
    { compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS } },
  );

  const module = { exports: {} };

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    document,
    window,
    navigator,
    screen: { orientation },
  });

  const control = new module.exports.FullscreenControl(
    /** 提示按实际浏览器能力保存，不能夹带只能横屏的错误说法。 */ (message) =>
      messages.push(message),
    /** 普通网页全屏路径不应保存后跳转到 iOS 安装入口。 */ () => calls.push('save'),
  );

  return { control, document, button, window, orientation, calls, messages };
}

/** 等待浏览器请求的异步完成和后续方向释放，不用固定时长睡眠掩盖竞态。 */
async function click(button) {
  button.emit('click');
  await new Promise(/** 下一事件轮处理完请求后的微任务。 */ (resolve) => setImmediate(resolve));
}

for (const api of ['standard', 'webkit']) {
  for (const [width, height] of [
    [375, 812],
    [844, 390],
  ]) {
    test(
      `${api} ${width}×${height} 沿用户当前方向全屏，不强制横屏或竖屏`,
      /** 横竖两种入口都保持尺寸，并允许设备在全屏期间自行改变方向。 */ async () => {
        const f = fixture({ api, width, height });
        const expectedType = f.orientation.type;

        assert.equal(f.button.hidden, false, '普通浏览器应显示全屏按钮');
        f.button.emit('click');
        assert.equal(f.calls[0], 'request', '请求必须同步保留在用户手势调用链');
        await new Promise(/** 等待全屏成功后的方向处理。 */ (resolve) => setImmediate(resolve));
        assert.deepEqual(f.calls, ['request', 'unlock']);
        assert.equal(f.window.innerWidth, width);
        assert.equal(f.window.innerHeight, height);
        assert.equal(f.orientation.type, expectedType);
        assert.equal(f.button.attributes['aria-pressed'], 'true');
        assert.equal(f.button.attributes['aria-label'], '退出全屏');
        f.window.innerWidth = height;
        f.window.innerHeight = width;
        f.document.emit('fullscreenchange');
        assert.deepEqual(f.calls, ['request', 'unlock']);
        assert.equal(f.window.innerWidth, height);
        assert.equal(f.window.innerHeight, width);
        await click(f.button);
        assert.deepEqual(f.calls, ['request', 'unlock', 'exit']);
        assert.equal(f.button.attributes['aria-pressed'], 'false');
        f.control.destroy();
        assert(f.button.removed);
        assert.equal(f.document.listeners.get('fullscreenchange').length, 0);
        assert.equal(f.document.listeners.get('webkitfullscreenchange').length, 0);
      },
    );
  }
}

test(
  '没有方向释放接口或接口拒绝时，全屏成功仍保留当前方向',
  /** Safari 等环境可能没有 Orientation API，不能把缺少方向控制误报为全屏失败。 */ async () => {
    for (const mode of ['missing', 'denied']) {
      const f = fixture();

      if (mode === 'missing') delete f.orientation.unlock;
      else
        f.orientation.unlock = /** 复现浏览器拒绝方向操作，全屏状态仍然有效。 */ () => {
          throw new Error('Orientation unavailable');
        };

      await click(f.button);
      assert.equal(f.button.attributes['aria-pressed'], 'true');
      assert.equal(f.window.innerWidth, 375);
      assert.equal(f.window.innerHeight, 812);
      assert.deepEqual(f.messages, []);
      f.control.destroy();
    }
  },
);

test(
  '全屏被拒绝或不支持时提示实际能力，不要求横放手机',
  /** 两条失败路径均保持非全屏，避免错误声称用户必须切换横版才能使用。 */ async () => {
    for (const settings of [{ reject: true }, { api: 'none' }]) {
      const f = fixture(settings);

      await click(f.button);
      assert.equal(f.button.attributes['aria-pressed'], 'false');
      assert.equal(f.messages.length, 1);
      assert.doesNotMatch(f.messages[0], /横屏|横放|横版/);
      assert(!f.calls.some(/** 不允许失败时附带方向锁。 */ (call) => call.startsWith('lock:')));
      f.control.destroy();
    }
  },
);
