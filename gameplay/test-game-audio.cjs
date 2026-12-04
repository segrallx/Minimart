const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('../node_modules/typescript');

class Target {
  handlers = new Map();

  /** 保存模块注册的监听，便于模拟触摸授权与页面切换。 */
  addEventListener(type, callback) {
    this.handlers.set(type, [...(this.handlers.get(type) || []), callback]);
  }

  /** 仅删除当前实例的监听，用于验证销毁不会遗留音频入口。 */
  removeEventListener(type, callback) {
    this.handlers.set(
      type,
      (this.handlers.get(type) || []).filter(
        /** 保留其他模块仍在使用的监听。 */ (value) => value !== callback,
      ),
    );
  }

  /** 以浏览器事件方式调用真实模块回调，避免绕过手势解锁入口。 */
  emit(type) {
    for (const callback of this.handlers.get(type) || []) callback({ type });
  }

  /** 统计仍注册的监听，用于验证场景销毁后的清理。 */
  listenerCount() {
    let count = 0;

    for (const callbacks of this.handlers.values()) count += callbacks.length;

    return count;
  }
}

/** 排空加载地址、请求、解码与播放之间的微任务，不依赖真实计时器。 */
async function settle() {
  for (let index = 0; index < 24; index++) await Promise.resolve();
}

/** 构造独立浏览器与音频设备记录，所有断言均经过真实 GameAudio 实现。 */
function fixture({ saved, deferred = new Map(), failOnce = new Set() } = {}) {
  const window = new Target();
  const document = Object.assign(new Target(), { hidden: false });
  const contexts = [];
  const requests = [];
  const loads = [];
  const warnings = [];
  const storage = new Map(saved ? [['mm-audio-settings-v1', JSON.stringify(saved)]] : []);

  class Context {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    sources = [];
    gains = [];

    /** 收集创建的上下文，检查重复手势不会建立第二套播放器。 */
    constructor() {
      contexts.push(this);
    }

    /** 模拟真实用户手势解除浏览器音频暂停。 */
    async resume() {
      this.state = 'running';
    }

    /** 记录总线音量及连接目标，供独立音乐和音效开关断言。 */
    createGain() {
      const gain = {
        gain: { value: 1 },
        /** 记录音量节点输出目标。 */
        connect(target) {
          this.destination = target;
        },
      };

      this.gains.push(gain);

      return gain;
    }

    /** 记录每个播放器实际起播参数与停止动作，不把仅加载资源当作播放。 */
    createBufferSource() {
      const source = {
        loop: false,
        stopped: false,
        disconnected: false,
        /** 保存播放器连接的音量总线。 */
        connect(target) {
          this.destination = target;
        },
        /** 记录真实起播及恢复偏移。 */
        start(...args) {
          this.started = args;
        },
        /** 标记停止，供暂停和销毁检查。 */
        stop() {
          this.stopped = true;
        },
        /** 标记断开，确认已结束的播放器不残留连接。 */
        disconnect() {
          this.disconnected = true;
        },
      };

      this.sources.push(source);

      return source;
    }

    /** 将请求名称保存在解码结果，使断言能确认事件使用的原资源。 */
    async decodeAudioData(bytes) {
      return { name: bytes.name, duration: 120 };
    }

    /** 标记上下文释放，检查场景切换不会保留旧播放器。 */
    async close() {
      this.state = 'closed';
    }
  }

  window.AudioContext = Context;

  const module = { exports: {} };

  const source = fs.readFileSync(
    path.resolve(__dirname, '../cocos-first/assets/scripts/runtime/GameAudio.ts'),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    window,
    document,
    localStorage: {
      /** 返回隔离的浏览器偏好。 */
      getItem: (key) => storage.get(key) || null,
      /** 保存偏好供重新创建模块时读取。 */
      setItem: (key, value) => storage.set(key, value),
    },
    console: {
      /** 收集预期加载失败，避免测试输出混入无关警告。 */
      warn: (...args) => warnings.push(args),
    },
    /** 模拟原生音频请求，可按需延迟或失败以检查异步竞态。 */
    fetch: async (url) => {
      requests.push(url);

      if (failOnce.delete(url)) return { ok: false, status: 503 };

      if (deferred.has(url)) await deferred.get(url);

      return {
        ok: true,
        /** 将资源身份传给模拟解码器。 */
        arrayBuffer: async () => ({ name: url }),
      };
    },
  });

  const audio = new module.exports.GameAudio(
    /** 模拟 Creator 解析成功后的原生资源地址。 */ async (name) => {
      loads.push(name);

      return name;
    },
  );

  return { audio, window, document, contexts, requests, loads, warnings, storage };
}

test(
  'first real gesture starts one looping BGM and shares pending audio loads',
  /** 检查自动播放限制和连续触摸竞态。 */ async () => {
    const f = fixture();

    f.audio.play('pickup');
    await settle();
    assert.equal(f.contexts.length, 0);
    assert.deepEqual(f.loads, []);

    f.window.emit('pointerdown');
    f.window.emit('touchend');
    f.window.emit('keydown');
    await settle();

    assert.equal(f.contexts.length, 1);
    const context = f.contexts[0];

    assert.equal(context.sources.length, 1);
    assert.equal(context.sources[0].buffer.name, 'bgm');
    assert.equal(context.sources[0].loop, true);
    assert.deepEqual(f.requests, ['bgm']);
    f.audio.destroy();
  },
);

test(
  'real simulation events play mapped clips with per-clip throttling',
  /** 验证经营事件名称并防止一种声音压掉其他反馈。 */ async () => {
    const f = fixture();

    f.window.emit('pointerdown');
    await settle();
    const context = f.contexts[0];

    const cases = [
      ['pickup', 'collect'],
      ['input', 'stock'],
      ['stock', 'stock'],
      ['coin-collected', 'payment'],
      ['initial-cash-collected', 'payment'],
      ['expansion-payment', 'payment'],
      ['checkout-item', 'box-pop'],
      ['checkout-close', 'box-pickup'],
      ['sale', 'cash'],
      ['unlock', 'unlock'],
      ['hire', 'hire'],
      ['upgrade', 'upgrade'],
      ['complete', 'success'],
      ['worker-fatigue-resumed', 'hire'],
    ];

    for (const [event, clip] of cases) {
      context.currentTime += 1;
      f.audio.play(event);
      await settle();
      assert.equal(context.sources.at(-1).buffer.name, clip);
    }

    const before = context.sources.length;

    context.currentTime += 1;
    f.audio.play('pickup');
    f.audio.play('pickup');
    f.audio.play('sale');
    f.audio.play('unknown-event');
    await settle();
    assert.equal(context.sources.length, before + 2);

    assert.equal(
      f.requests.filter(/** 只统计原采集音效加载。 */ (name) => name === 'collect').length,
      1,
    );

    const effect = context.sources.at(-1);

    effect.onended();
    assert.equal(effect.disconnected, true);
    f.audio.destroy();
  },
);

test(
  'music and effects persist independently and restored preferences govern playback',
  /** 验证独立开关不会静音另一声道且刷新后保持选择。 */ async () => {
    const f = fixture({ saved: { sound: false, music: true } });

    f.window.emit('pointerdown');
    await settle();
    const context = f.contexts[0];
    const music = context.sources[0];

    f.audio.play('sale');
    await settle();
    assert.equal(context.sources.length, 1);
    assert.equal(context.gains[1].gain.value, 0);
    assert.equal(f.audio.toggle('sound'), true);
    assert.equal(f.audio.toggle('music'), false);
    assert.equal(music.stopped, true);
    f.audio.play('sale');
    await settle();
    assert.equal(context.sources.at(-1).buffer.name, 'cash');

    assert.deepEqual(JSON.parse(f.storage.get('mm-audio-settings-v1')), {
      sound: true,
      music: false,
    });

    const restored = fixture({ saved: JSON.parse(f.storage.get('mm-audio-settings-v1')) });

    restored.window.emit('pointerdown');
    await settle();
    assert.equal(restored.contexts[0].sources.length, 0);
    restored.audio.play('pickup');
    await settle();
    assert.equal(restored.contexts[0].sources.at(-1).buffer.name, 'collect');
    f.audio.destroy();
    restored.audio.destroy();
  },
);

test(
  'pause and background silence audio and resume music at its retained position',
  /** 验证暂停及后台不会重头播放或叠加循环。 */ async () => {
    const f = fixture();

    f.window.emit('pointerdown');
    await settle();
    const context = f.contexts[0];
    const first = context.sources[0];

    context.currentTime = 7;
    f.audio.setPaused(true);
    f.audio.play('sale');
    await settle();
    assert.equal(first.stopped, true);
    assert.equal(context.gains[1].gain.value, 0);
    assert.equal(context.sources.length, 1);
    context.currentTime = 20;
    f.audio.setPaused(false);
    await settle();
    assert.deepEqual(context.sources[1].started, [0, 7]);
    context.currentTime = 25;
    f.document.hidden = true;
    f.document.emit('visibilitychange');
    f.window.emit('touchend');
    f.audio.play('pickup');
    await settle();
    assert.equal(context.sources[1].stopped, true);
    assert.equal(context.gains[1].gain.value, 0);
    assert.equal(context.sources.length, 2);
    context.currentTime = 45;
    f.document.hidden = false;
    f.document.emit('visibilitychange');
    await settle();
    assert.deepEqual(context.sources[2].started, [0, 12]);
    assert.equal(context.gains[1].gain.value, 0.65);
    f.audio.destroy();
  },
);

test(
  'destroy removes gesture listeners and prevents delayed music from starting',
  /** 检查资源尚未返回时切场景也不会出现旧音乐。 */ async () => {
    let release;

    const pending = new Promise(
      /** 控制网络完成时机以复现真实慢请求。 */ (resolve) => {
        release = resolve;
      },
    );

    const f = fixture({ deferred: new Map([['bgm', pending]]) });

    f.window.emit('pointerdown');
    await settle();
    const context = f.contexts[0];

    assert.equal(context.sources.length, 0);
    f.audio.destroy();
    assert.equal(context.state, 'closed');
    assert.equal(f.window.listenerCount(), 0);
    assert.equal(f.document.listenerCount(), 0);
    release();
    await settle();
    f.audio.play('sale');
    f.window.emit('pointerdown');
    await settle();
    assert.equal(context.sources.length, 0);
    assert.equal(f.contexts.length, 1);
  },
);

test(
  'failed clip loads retry and stale delayed effects do not burst into playback',
  /** 验证网络失败可恢复且积压反馈不会突然同时响起。 */ async () => {
    const f = fixture({ failOnce: new Set(['collect']) });

    f.window.emit('pointerdown');
    await settle();
    const context = f.contexts[0];

    f.audio.play('pickup');
    await settle();
    assert.equal(f.warnings.length, 1);
    assert.equal(context.sources.length, 1);
    context.currentTime = 1;
    f.audio.play('pickup');
    await settle();
    assert.equal(context.sources.at(-1).buffer.name, 'collect');

    assert.equal(
      f.requests.filter(/** 统计失败后重新获取的采集音效。 */ (name) => name === 'collect').length,
      2,
    );

    f.audio.destroy();

    let release;

    const pending = new Promise(
      /** 暂缓收银音效响应以验证过期反馈丢弃。 */ (resolve) => {
        release = resolve;
      },
    );

    const slow = fixture({ deferred: new Map([['cash', pending]]) });

    slow.window.emit('pointerdown');
    await settle();
    slow.audio.play('sale');
    await settle();
    slow.contexts[0].currentTime = 2;
    release();
    await settle();
    assert.equal(slow.contexts[0].sources.length, 1);
    slow.audio.destroy();
  },
);
