const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert/strict');
const test = require('node:test');
const ts = require('../node_modules/typescript');

class Target {
  handlers = new Map();
  style = {};
  captures = new Set();
  children = [];
  attributes = {};

  /** 保存真实模块登记的监听，模拟浏览器事件分发与解绑。 */
  addEventListener(type, callback) {
    this.handlers.set(type, [...(this.handlers.get(type) || []), callback]);
  }

  /** 按身份移除监听，验证销毁不会留下响应。 */
  removeEventListener(type, callback) {
    this.handlers.set(
      type,
      this.handlers.get(type).filter(/** 保留其他组件的监听。 */ (value) => value !== callback),
    );
  }

  /** 派发具有阻止默认和冒泡能力的指针事件，并交还事件以核对 UI 隔离。 */
  emit(type, values = {}) {
    const event = {
      type,
      /** 记录默认行为被阻止，确保触摸不带动页面滚动。 */
      preventDefault() {
        this.prevented = true;
      },
      /** 记录按钮消费事件，避免模式切换穿透为画布轻点。 */
      stopPropagation() {
        this.stopped = true;
      },
      ...values,
    };

    for (const callback of this.handlers.get(type) || []) callback(event);

    return event;
  }

  /** 记录浏览器捕获的指针身份。 */
  setPointerCapture(id) {
    this.captures.add(id);
  }

  /** 查询捕获，支持真实控制器按身份释放。 */
  hasPointerCapture(id) {
    return this.captures.has(id);
  }

  /** 同步派发丢失事件，暴露释放时未先清身份的递归错误。 */
  releasePointerCapture(id) {
    this.captures.delete(id);
    this.emit('lostpointercapture', { pointerId: id });
  }

  /** 保存创建的摇杆和按钮，测试通过真实 DOM 控件触发模式改变。 */
  appendChild(child) {
    this.children.push(child);
  }

  /** 保存无障碍标签和模式状态供断言。 */
  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  /** 标记节点移除，验证销毁后的清理。 */
  remove() {
    this.removed = true;
  }
}

/** 按 Creator 松散 ES5 转译加载被测模块，覆盖发布时的集合迭代限制。 */
function load(file, dependencies, globals) {
  const module = { exports: {} };

  const compiled = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, '../cocos-first/assets/scripts', file), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES5,
        module: ts.ModuleKind.CommonJS,
        downlevelIteration: false,
        experimentalDecorators: true,
      },
      reportDiagnostics: true,
    },
  );

  assert.equal(compiled.diagnostics.length, 0);

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    require: /** 仅隔离引擎或外部入口，被测输入实现不替换成模拟逻辑。 */ (name) =>
      dependencies[name] || {},
    ...globals,
  });

  return module.exports;
}

/** 创建相互独立的 DOM 与回调记录，测试手势不会跨用例共享状态。 */
function fixture() {
  const window = new Target();
  const canvas = new Target();

  const document = Object.assign(new Target(), {
    body: new Target(),
    createElement: /** 每个控件有自己的监听和捕获集合。 */ () => new Target(),
    querySelector: /** 让真实 MiniMart 绑定同一测试画布。 */ () => canvas,
  });

  const globals = { window, document, location: { search: '' }, URLSearchParams };
  const inputModule = load('runtime/InputController.ts', {}, globals);

  const data = {
    blocked: false,
    zoom: 35,
    gestures: 0,
    starts: 0,
    resets: 0,
    moves: [],
    orbits: [],
  };

  const axis = { x: 0, z: 0 };

  const input = new inputModule.InputController(canvas, {
    axis,
    blocked: /** 模拟菜单或暂停阻挡状态。 */ () => data.blocked,
    moveTo: /** 收集普通轻点寻路目标。 */ (...point) => data.moves.push(point),
    zoom: /** 记录滚轮高度，核对菜单阻挡。 */ (direction) => {
      data.zoom += direction * 3;
    },
    pinch: /** 用真实距离比调整缩放，检查成员变化不会产生跳变。 */ (ratio) => {
      data.zoom /= ratio;
    },
    gestureStart: /** 统计进入双指手势时取消旧导航的次数。 */ () => data.gestures++,
    orbitStart: /** 统计真正开始转镜时的归还请求，轻点不触发。 */ () => data.starts++,
    orbit: /** 收集单指转镜增量，验证移动模式不会串入此入口。 */ (...delta) =>
      data.orbits.push(delta),
    resetOrbit: /** 记录显式恢复操作，验证按钮真实绑定。 */ () => data.resets++,
  });

  const nodes = Object.fromEntries(
    document.body.children.map(
      /** 用公开 DOM ID 定位控件，而非读取控制器私有模式字段。 */ (node) => [node.id, node],
    ),
  );

  return { window, document, canvas, globals, inputModule, input, data, axis, nodes };
}

const pointer = { button: 0, pointerId: 1, clientX: 100, clientY: 100 };
const firstTouch = { ...pointer, pointerType: 'touch' };
const secondTouch = { ...firstTouch, pointerId: 2, clientX: 200 };

/** 用同一事件序列模拟鼠标或触屏拖动，确保阈值、松手和捕获走真实代码。 */
function drag(canvas, start, end) {
  canvas.emit('pointerdown', start);
  canvas.emit('pointermove', { ...start, ...end });
  canvas.emit('pointerup', { ...start, ...end });
}

test(
  'default single pointer remains floating joystick and tap-to-move',
  /** 保留默认移动优先语义，画面拖动不能改镜头。 */ () => {
    const f = fixture();

    f.canvas.emit('pointerdown', firstTouch);
    f.canvas.emit('pointermove', { ...firstTouch, clientX: 180 });
    assert.equal(f.axis.x, 1);
    assert.equal(Math.abs(f.axis.z), 0);
    assert.equal(f.data.orbits.length, 0);
    assert.equal(f.nodes['mm-touch-stick'].style.display, 'block');
    f.canvas.emit('pointerup', firstTouch);
    assert.equal(f.axis.x, 0);
    assert.equal(f.nodes['mm-touch-stick'].style.display, 'none');
    assert.equal(f.data.moves.length, 0);
    drag(f.canvas, pointer, { clientX: 103, clientY: 101 });
    assert.deepEqual(f.data.moves, [[103, 101]]);
    assert.equal(f.canvas.captures.size, 0);
    assert.equal(f.nodes['mm-camera-mode'].attributes['aria-pressed'], 'false');
    assert.equal(f.nodes['mm-camera-reset'].style.display, 'none');
  },
);

test(
  'explicit camera mode consumes taps, orbits drags, resets and switches back',
  /** 通过真实可见按钮切换，确保调视角时不误走、回移动后不再转镜。 */ () => {
    const f = fixture();
    const mode = f.nodes['mm-camera-mode'];
    const event = mode.emit('click');

    assert(event.stopped && event.prevented);
    assert.equal(mode.attributes['aria-pressed'], 'true');
    assert.equal(f.nodes['mm-camera-reset'].style.display, 'block');
    drag(f.canvas, firstTouch, { clientX: 102 });
    assert.equal(f.data.moves.length, 0);
    assert.equal(f.data.starts, 0);
    drag(f.canvas, pointer, { clientX: 180, clientY: 120 });
    assert.deepEqual(f.data.orbits, [[80, 20]]);
    assert.equal(f.data.starts, 1);
    assert.equal(f.axis.x, 0);
    assert.equal(Math.abs(f.axis.z), 0);
    f.nodes['mm-camera-reset'].emit('click');
    assert.equal(f.data.resets, 1);
    mode.emit('click');
    f.canvas.emit('pointerdown', firstTouch);
    f.canvas.emit('pointermove', { ...firstTouch, clientY: 30 });
    assert.equal(f.axis.z, 1);
    assert.equal(f.data.orbits.length, 1);
    f.canvas.emit('pointerup', firstTouch);
    assert.equal(Math.abs(f.axis.z), 0);
  },
);

test(
  'reset consumes a captured drag while retaining camera mode',
  /** 恢复按钮在拖动中按下时，旧指针不能在恢复后再次扭动镜头。 */ () => {
    const f = fixture();

    f.nodes['mm-camera-mode'].emit('click');
    f.canvas.emit('pointerdown', firstTouch);
    f.canvas.emit('pointermove', { ...firstTouch, clientX: 130 });
    assert.equal(f.data.orbits.length, 1);
    f.nodes['mm-camera-reset'].emit('click');
    assert.equal(f.canvas.captures.size, 0);
    f.canvas.emit('pointermove', { ...firstTouch, clientX: 180 });
    f.canvas.emit('pointerup', firstTouch);
    assert.equal(f.data.orbits.length, 1);
    assert.equal(f.data.resets, 1);
    assert.equal(f.nodes['mm-camera-mode'].attributes['aria-pressed'], 'true');
    drag(f.canvas, firstTouch, { clientX: 120 });
    assert.equal(f.data.orbits.length, 2);
  },
);

test(
  'both modes pinch without accidental movement or orbit, including three fingers',
  /** 双指和第三指成员变化均消费触点，抬手后不能偷变成轻点、转镜或旧摇杆。 */ () => {
    for (const cameraMode of [false, true]) {
      const f = fixture();

      if (cameraMode) f.nodes['mm-camera-mode'].emit('click');

      f.canvas.emit('pointerdown', firstTouch);
      f.canvas.emit('pointerdown', secondTouch);
      f.canvas.emit('pointermove', { ...secondTouch, clientX: 300 });
      assert.equal(f.data.zoom, 17.5);
      assert.equal(f.data.gestures, 1);
      assert.equal(f.axis.x, 0);
      const third = { ...firstTouch, pointerId: 3, clientX: 450 };

      f.canvas.emit('pointerdown', third);
      f.canvas.emit('pointermove', { ...third, clientX: 460 });
      assert.equal(f.data.zoom, 17.5);
      f.canvas.emit('pointerup', firstTouch);
      f.canvas.emit('pointermove', { ...third, clientX: 620 });
      assert.equal(f.data.zoom, 8.75);
      f.canvas.emit('pointerup', secondTouch);
      f.canvas.emit('pointermove', { ...third, clientX: 700 });
      f.canvas.emit('pointerup', third);
      assert.equal(f.data.orbits.length, 0);
      assert.equal(f.data.moves.length, 0);
      assert.equal(f.canvas.captures.size, 0);
      assert.equal(f.data.gestures, 1);
      drag(f.canvas, firstTouch, { clientX: 120 });
      assert.equal(f.data.orbits.length, cameraMode ? 1 : 0);
      assert.equal(f.data.moves.length, 0);
    }
  },
);

test(
  'mode changes, menus and interruptions leave no axis or delayed click',
  /** 模式切换、系统中断和弹窗在按下后发生时，旧触点必须失效。 */ () => {
    for (const mode of [false, true]) {
      for (const interruption of [
        'resize',
        'orientationchange',
        'blur',
        'pagehide',
        'pointercancel',
        'lostpointercapture',
        'hidden',
        'menu',
        'switch',
      ]) {
        const f = fixture();

        if (mode) f.nodes['mm-camera-mode'].emit('click');

        f.canvas.emit('pointerdown', firstTouch);
        f.canvas.emit('pointermove', { ...firstTouch, clientX: 180 });
        f.window.emit('keydown', { key: 'w' });

        if (interruption === 'menu') {
          f.data.blocked = true;
          f.input.screenAxis();
        } else if (interruption === 'switch') f.nodes['mm-camera-mode'].emit('click');
        else if (interruption === 'hidden') {
          f.document.hidden = true;
          f.document.emit('visibilitychange');
        } else if (['pointercancel', 'lostpointercapture'].includes(interruption))
          f.canvas.emit(interruption, { pointerId: 1 });
        else f.window.emit(interruption);

        f.canvas.emit('pointerup', firstTouch);
        assert.equal(f.axis.x, 0, interruption);
        assert.equal(f.axis.z, 0, interruption);
        assert.equal(f.input.keys.size, 0, interruption);
        assert.equal(f.data.moves.length, 0, interruption);
        assert.equal(f.canvas.captures.size, 0, interruption);
      }
    }
  },
);

test(
  'blocked menus reject mode/reset/wheel and keyboard release remains reliable',
  /** 菜单阻挡所有相机动作，松键与销毁仍能可靠清理现有输入。 */ () => {
    const f = fixture();

    f.data.blocked = true;
    f.nodes['mm-camera-mode'].emit('click');
    f.nodes['mm-camera-reset'].emit('click');
    drag(f.canvas, pointer, { clientX: 200 });
    f.canvas.emit('wheel', { deltaY: 1 });
    f.window.emit('keydown', { key: 'd' });
    assert.equal(f.nodes['mm-camera-mode'].attributes['aria-pressed'], 'false');
    assert.equal(f.data.resets, 0);
    assert.equal(f.data.zoom, 35);
    assert.equal(f.input.keys.size, 0);
    f.data.blocked = false;
    f.window.emit('keydown', { key: 'w' });
    assert.equal(f.input.screenAxis().z, 1);
    f.window.emit('keyup', { key: 'w' });
    assert.equal(f.input.screenAxis().z, 0);
    f.canvas.emit('pointerdown', firstTouch);
    f.canvas.emit('pointerdown', secondTouch);
    f.input.destroy();
    assert.equal(f.canvas.captures.size, 0);
    f.window.emit('keydown', { key: 'd' });
    f.nodes['mm-camera-mode'].emit('click');
    assert.equal(f.input.keys.size, 0);

    for (const node of Object.values(f.nodes)) assert(node.removed);
  },
);

test(
  'real MiniMart callbacks cancel showcase only for orbit/reset and preserve pinch zoom',
  /** 真实启动器绑定真实输入控制器，避免回调模拟掩盖展示取消或缩放接入错误。 */ () => {
    const f = fixture();

    f.input.destroy();

    const { MiniMart } = load(
      'MiniMart.ts',
      {
        cc: {
          Component: class {},
          _decorator: {
            ccclass: /** 隔离 Creator 注册但保留真实组件类。 */ () =>
              /** 把组件交还测试调用实际绑定方法。 */ (value) =>
                value,
          },
        },
        './runtime/InputController': f.inputModule,
      },
      f.globals,
    );

    const component = Object.create(MiniMart.prototype);
    const calls = { movement: 0, cinematic: 0, reset: 0, orbit: [] };

    component.hud = { axis: { x: 0, z: 0 }, blocksInput: false };
    component.ready = true;
    component.listeners = [];
    component.zoom = 35;

    component.simulation = {
      state: { paused: false },
      cancelMove: /** 记录原寻路被停止，不修改缩放或全屏。 */ () => calls.movement++,
    };

    component.unlockCamera = { cancel: /** 记录镜头平滑回程请求。 */ () => calls.cinematic++ };

    component.cameraRig = {
      orbit: /** 记录实际拖动增量。 */ (...delta) => calls.orbit.push(delta),
      resetOrbit: /** 记录用户默认姿态恢复。 */ () => calls.reset++,
    };

    component.bindInput();

    const controls = Object.fromEntries(
      f.document.body.children.map(/** 获取最新启动器创建的真实控件。 */ (node) => [node.id, node]),
    );

    controls['mm-camera-mode'].emit('click');
    drag(f.canvas, firstTouch, { clientX: 120 });
    assert.deepEqual(calls.orbit, [[20, 0]]);
    assert.equal(calls.cinematic, 1);
    f.canvas.emit('pointerdown', firstTouch);
    f.canvas.emit('pointerdown', secondTouch);
    f.canvas.emit('pointermove', { ...secondTouch, clientX: 300 });
    assert.equal(component.zoom, 17.5);
    assert.equal(calls.cinematic, 1, 'pinch keeps showcase alive');
    f.canvas.emit('pointerup', secondTouch);
    f.canvas.emit('pointerup', firstTouch);
    controls['mm-camera-reset'].emit('click');
    assert.equal(calls.reset, 1);
    assert.equal(calls.cinematic, 2);
    assert.equal(component.zoom, 17.5);
    component.inputController.destroy();
  },
);
