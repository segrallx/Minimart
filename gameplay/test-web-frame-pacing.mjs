import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const finishWebScript = fileURLToPath(new URL('../scripts/finish_web.py', import.meta.url));

// 保留实际 Creator 3.8.6 的限帧入口及原后半段，夹具仅隔离浏览器和引擎其他生命周期。
const original = [
  'this._handleRAF=function(){var e=performance.now(),',
  'i=e-t._ccprivate$_startTime,n=Math.floor(i/t._ccprivate$_frameTime);',
  'n<0&&(t._ccprivate$_startTime=e,t._ccprivate$_frameCount=0),',
  'n<t._ccprivate$_frameCount?',
  't._ccprivate$_stHandle=t._ccprivate$_rAF.call(window,t._handleRAF):',
  '(t._ccprivate$_frameCount=n+1,t._ccprivate$_callback&&t._ccprivate$_callback())};',
].join('');

/** 通过真实后处理命令取得产物，同时验证重复执行不会叠加补丁。 */
function patchedEngine(source = original) {
  const root = mkdtempSync(path.join(tmpdir(), 'minimart-frame-pacing-'));

  try {
    mkdirSync(path.join(root, 'cocos-js'));
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'cocos-js/cc.js'), source);
    writeFileSync(path.join(root, 'src/settings.json'), '{}');

    writeFileSync(
      path.join(root, 'index.html'),
      '<html><head></head><body><div id="GameDiv"></div></body></html>',
    );

    execFileSync('python3', [finishWebScript, '--web', root]);
    const patched = readFileSync(path.join(root, 'cocos-js/cc.js'), 'utf8');

    execFileSync('python3', [finishWebScript, '--web', root]);
    assert.equal(readFileSync(path.join(root, 'cocos-js/cc.js'), 'utf8'), patched);

    return patched;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** 输入独立生成的显示时间戳和主线程抖动，记录实际产物何时调用原游戏循环。 */
function run(source, stamps, rate = 60, options = {}) {
  const updates = [];
  let stamp = 0;
  let now = 0;

  const pacer = {
    _ccprivate$_startTime: 0.9,
    _ccprivate$_frameTime: 1000 / rate,
    _ccprivate$_frameCount: 0,
    _ccprivate$_rAF: /** 记录被跳过的帧即可，不在同步测试中递归执行。 */ () => 1,
    _ccprivate$_callback: /** 每个原回调代表一次游戏更新，不能出现追帧连调。 */ () =>
      updates.push(stamp),
  };

  const context = vm.createContext({
    t: pacer,
    window: {},
    performance: { now: /** 主线程开始时间刻意不同于同帧 VSync 时间。 */ () => now },
  });

  vm.runInContext(`(function(){${source}}).call(t)`, context);

  for (let index = 0; index < stamps.length; index++) {
    stamp = stamps[index];
    const latency = options.latency ?? [0.1, 12, 0.4, 9, 0.2, 5][index % 6];

    now = stamp + latency;

    if (options.restartAt === index) {
      pacer._ccprivate$_frameCount = 0;
      pacer._ccprivate$_startTime = now;
    }

    pacer._handleRAF(options.omitStamp ? undefined : stamp);
  }

  return updates;
}

/** 按浏览器精度取整生成显示节奏，避免使用生产限帧公式计算期望。 */
function displayStamps(refresh, seconds = 2) {
  return Array.from(
    { length: refresh * seconds + 1 },
    /** 浏览器常见的十分之一毫秒取整不应导致额外漏帧。 */ (_, index) =>
      Math.round((500 + (index * 1000) / refresh) * 10) / 10,
  );
}

const patched = patchedEngine();

test(
  '60 Hz 主线程相位抖动可复现漏帧，修正后每个显示帧都更新一次',
  /** 同一份时间戳驱动修改前后的真实入口，确保修复针对移动停一帧再追两步的原因。 */ () => {
    const stamps = displayStamps(60);

    assert(run(original, stamps).length < stamps.length - 10);
    assert.deepEqual(run(patched, stamps), stamps);
  },
);

for (const refresh of [30, 120, 144, 240]) {
  test(
    `${refresh} Hz 显示器仍保留 60 帧目标且不追帧连调`,
    /** 高刷屏保留名义目标帧率，低刷屏只在可显示的帧上运行，不擅自加速原逐帧投币。 */ () => {
      const stamps = displayStamps(refresh);
      const updates = run(patched, stamps);

      assert.equal(updates.length, Math.min(refresh, 60) * 2 + 1);
      assert.equal(new Set(updates).size, updates.length);
    },
  );
}

test(
  '配置 30 帧及长时间后台恢复保留原限帧语义',
  /** 不强设引擎帧率，恢复时也只发出当前一次更新，时差继续由原游戏循环处理。 */ () => {
    assert.equal(run(patched, displayStamps(120), 30).length, 61);
    assert.deepEqual(run(patched, [500, 516.7, 10000, 10016.7]), [500, 516.7, 10000, 10016.7]);
  },
);

test(
  '无法识别的新引擎拒绝静默修改',
  /** 引擎升级时明确失败，避免把针对单一版本的补丁误套到不兼容代码。 */ () => {
    assert.throws(
      /** 未命中精确原入口必须由真实构建命令返回失败。 */ () =>
        patchedEngine('this._handleRAF=function(){differentEngineVersion()}'),
      /Command failed/,
    );
  },
);

test(
  '限帧节奏不受回调执行延迟影响，重启后仍与显示帧对齐',
  /** 同一 VSync 输入覆盖两个极端执行相位及原 stop/start 对计数的重置。 */ () => {
    const stamps = displayStamps(60);

    assert.deepEqual(run(patched, stamps, 60, { latency: 0 }), stamps);
    assert.deepEqual(run(patched, stamps, 60, { latency: 15.8 }), stamps);
    assert.deepEqual(run(patched, stamps, 60, { restartAt: 47 }), stamps);
  },
);

test(
  '兼容回调不传时间戳及单调时间重置后不会卡死',
  /** 旧浏览器回退到原时钟；倒退分支保留原重置语义，后续帧能够继续执行。 */ () => {
    const stamps = displayStamps(60);

    assert.deepEqual(run(patched, stamps, 60, { omitStamp: true, latency: 0 }), stamps);
    const updates = run(patched, [500, 516.7, 400, 416.7, 433.3]);

    assert.deepEqual(updates, [500, 516.7, 400, 416.7, 433.3]);
  },
);

for (const refresh of [59.94, 60.003, 60.06]) {
  test(
    `${refresh} Hz 长时间取整误差不会积成周期性漏帧`,
    /** 模拟实际Chrome略快的刷新时钟；每次回调仍应产生一次更新，不能每隔几帧停顿再追步。 */ () => {
      const stamps = Array.from(
        { length: 3601 },
        /** 使用独立真实时间基准取整，覆盖一分钟内跨越多个旧绝对分桶边界。 */ (_, index) =>
          Math.round((521.9 + (index * 1000) / refresh) * 10) / 10,
      );

      assert.deepEqual(run(patched, stamps), stamps);
    },
  );
}
