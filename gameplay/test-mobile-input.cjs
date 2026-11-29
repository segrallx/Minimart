const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert/strict');

const ts = require(
  [
    '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/',
    'app.asar.unpacked/node_modules/typescript/lib/typescript.js',
  ].join(''),
);

class Target {
  handlers = new Map();
  style = {};
  captures = new Set();

  /** 保存同类事件的所有监听器，模拟浏览器输入订阅。 */
  addEventListener(type, callback) {
    this.handlers.set(type, [...(this.handlers.get(type) || []), callback]);
  }

  /** 按回调身份移除监听器，用于验证销毁后的输入清理。 */
  removeEventListener(type, callback) {
    this.handlers.set(
      type,
      this.handlers.get(type).filter(/** 保留其他监听器，仅删除指定回调。 */ (x) => x !== callback),
    );
  }

  /** 分发带默认事件接口的输入，驱动真实控制器的状态切换。 */
  emit(type, values = {}) {
    for (const fn of this.handlers.get(type) || [])
      fn({
        type,
        /** 补齐阻止默认行为接口，保持测试事件与浏览器调用契约一致。 */
        preventDefault() {},
        ...values,
      });
  }

  /** 记录指针捕获，验证拖动期间控制器拥有指针。 */
  setPointerCapture(id) {
    this.captures.add(id);
  }

  /** 查询指针捕获状态，供真实控制器执行释放判断。 */
  hasPointerCapture(id) {
    return this.captures.has(id);
  }

  /** 释放捕获并派发丢失事件，验证手势中断会正确复位。 */
  releasePointerCapture(id) {
    this.captures.delete(id);
    this.emit('lostpointercapture', { pointerId: id });
  }

  /** 补齐摇杆节点挂载接口，让测试聚焦输入状态而非 DOM。 */
  appendChild() {}

  /** 补齐节点属性接口，支持真实控制器创建输入提示。 */
  setAttribute() {}

  /** 标记节点已移除，用于模拟控制器销毁时的 DOM 清理。 */
  remove() {
    this.removed = true;
  }
}

const browserWindow = new Target();

const document = Object.assign(new Target(), {
  body: new Target(),
  createElement: /** 为输入提示创建独立事件目标，避免不同节点共享监听状态。 */ () => new Target(),
});

const canvas = new Target();
const context = { exports: {}, window: browserWindow, document, Set, Math };

const source = fs.readFileSync(
  path.join(__dirname, '../cocos-first/assets/scripts/runtime/InputController.ts'),
  'utf8',
);

vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText,
  context,
);

const axis = { x: 0, z: 0 };
const moves = [];

let blocked = false,
  zoom = 35,
  gestures = 0;

const input = new context.exports.InputController(canvas, {
  axis,
  blocked: /** 返回当前弹窗阻塞状态，验证按下后打开弹窗会取消点击移动。 */ () => blocked,
  moveTo: /** 收集点击导航请求，检查旋转、缩放和中断不会误触移动。 */ (...point) =>
    moves.push(point),
  /** 隔离滚轮缩放处理，使本测试专注手机双指手势。 */
  zoom() {},
  pinch: /** 按双指距离比例更新镜头高度，验证放大手势对应拉近视角。 */ (ratio) => (zoom /= ratio),
  gestureStart: /** 统计缩放手势启动，验证第二指按下会取消已有导航。 */ () => gestures++,
});

const pointer = { button: 0, pointerId: 1, clientX: 100, clientY: 100 };

canvas.emit('pointerdown', pointer);
canvas.emit('pointermove', { ...pointer, clientX: 180 });
assert.equal(axis.x, 1);
browserWindow.emit('keydown', { key: 'w' });
assert(input.keys.has('w'));
browserWindow.emit('orientationchange');
assert.equal(axis.x, 0);
assert.equal(axis.z, 0);
assert.equal(input.keys.size, 0);
assert.equal(canvas.captures.size, 0);
canvas.emit('pointerup', pointer);
assert.equal(moves.length, 0, 'a rotated interrupted drag must not become a click');
canvas.emit('pointerdown', pointer);
canvas.emit('pointerup', pointer);
assert.deepEqual(moves, [[100, 100]], 'a normal tap still moves');
canvas.emit('pointerdown', pointer);
blocked = true;
canvas.emit('pointerup', pointer);
assert.equal(moves.length, 1, 'opening a modal before release must cancel tap');
blocked = false;

for (const event of ['resize', 'blur', 'pagehide']) {
  canvas.emit('pointerdown', pointer);
  canvas.emit('pointermove', { ...pointer, clientY: 180 });
  browserWindow.emit(event);
  assert.equal(axis.z, 0, `${event} cancels movement`);
}

const firstTouch = { ...pointer, pointerType: 'touch' };
const secondTouch = { ...firstTouch, pointerId: 2, clientX: 200 };

canvas.emit('pointerdown', firstTouch);
canvas.emit('pointermove', { ...firstTouch, clientX: 140 });
assert(axis.x > 0);
canvas.emit('pointerdown', secondTouch);
assert.equal(axis.x, 0, 'second finger cancels joystick');
assert.equal(gestures, 1, 'pinch cancels existing navigation');
canvas.emit('pointermove', { ...secondTouch, clientX: 260 });
assert.equal(zoom, 17.5, 'doubling finger distance halves camera height');
canvas.emit('pointerup', firstTouch);
canvas.emit('pointerup', secondTouch);
assert.equal(moves.length, 1, 'pinch release must never issue move-to');
assert.equal(canvas.captures.size, 0);
input.destroy();
browserWindow.emit('keydown', { key: 'd' });
assert.equal(input.keys.size, 0, 'destroy removes keyboard handlers');

const cameraContext = {
  exports: {},
  require: /** 隔离镜头模块的引擎依赖，仅验证横屏高度计算。 */ () => ({}),
};

const cameraSource = fs.readFileSync(
  path.join(__dirname, '../cocos-first/assets/scripts/runtime/CameraRig.ts'),
  'utf8',
);

vm.runInNewContext(
  ts.transpileModule(cameraSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText,
  cameraContext,
);

const height = cameraContext.exports.responsiveOrthoHeight;

assert(
  height(35, 844, 390) >= 20 && height(35, 844, 390) <= 24,
  'short landscape phone gets a readable close view',
);

assert.equal(height(35, 1440, 900), 35, 'desktop keeps authored framing');
assert.equal(height(35, 390, 844), 35, 'portrait keeps authored framing');

console.log(
  [
    'PASS: mobile interruption, orientation/background cancellation, ',
    'two-finger zoom without accidental movement, modal handover, normal tap ',
    'and cleanup',
  ].join(''),
);
