import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const root = new URL('../cocos-first/assets/scripts/', import.meta.url);

/** 在 Creator 的 ES5 松散转译下加载真实模块，防止纯 Node 测试漏过发布兼容问题。 */
function load(file, dependencies = {}, globals = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, root), 'utf8'), {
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
    require: /** 仅替换引擎边界；被测镜头逻辑使用真实源文件。 */ (name) =>
      dependencies[name] || (name === './CameraOrbit' ? load('runtime/CameraOrbit.ts') : {}),
    ...globals,
  });

  return module.exports;
}

const { UnlockCameraDirector, unlockCameraTargets, UNLOCK_CAMERA_TIMING } = load(
  'runtime/UnlockCameraDirector.ts',
);

/** 消除虚拟机对象原型差异，仅比较公开序列数据。 */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** 用小帧步推进真实展示状态机，保持测试与实际渲染的跨阶段行为一致。 */
function advance(director, seconds, player = { x: 0, z: 0 }) {
  let pose = null;

  while (seconds > 1e-9) {
    const dt = Math.min(0.01, seconds);

    pose = director.update(dt, player);
    seconds -= dt;
  }

  return pose;
}

test(
  'only explicit unlocks and hires select original next-pad targets',
  /** 核对原生显式目标，不把教程箭头或普通经营事件误认为自动镜头。 */ () => {
    assert.deepEqual(plain(unlockCameraTargets({ type: 'unlock', stageId: 'blender' })), [
      { kind: 'pad', id: 'job:cashierA' },
      { kind: 'pad', id: 'tile1' },
    ]);

    assert.deepEqual(plain(unlockCameraTargets({ type: 'unlock', stageId: 'tomatoShelf' })), []);

    assert.deepEqual(plain(unlockCameraTargets({ type: 'hire', jobId: 'shelfA' })), [
      { kind: 'worker', id: 'shelfA' },
    ]);

    for (const type of ['stock', 'coin', 'checkout', 'harvest', 'upgrade', 'expansion-payment'])
      assert.equal(unlockCameraTargets({ type, stageId: 'blender' }).length, 0);

    for (const stageId of ['tomatoShelf', 'tomato1', 'eggShelf', 'tile1', 'tile2', 'mill'])
      assert.equal(unlockCameraTargets({ type: 'unlock', stageId }).length, 0);
  },
);

test(
  'runtime mapping agrees with decoded APK object references',
  /** 逐项比对 APK 原引用，避免手写映射把下一地贴误指向刚建好的模型。 */ () => {
    const audit = JSON.parse(
      readFileSync(
        new URL(
          '../fidelity-audit/mobile-landscape-20261129/camera/activation-targets.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );

    const game = new Game();
    const targetsByNode = new Map();

    for (const stage of game.levelDefinition.stages) targetsByNode.set(stage.nodeName, stage.id);

    for (const job of game.levelDefinition.jobs) targetsByNode.set(job.nodeName, 'job:' + job.id);

    let configuredStages = 0;

    assert.equal(game.levelDefinition.stages.length, 34);

    for (const stage of game.levelDefinition.stages) {
      const raw = audit.activations.find(
        /** 按原节点名连接编辑后的稳定关卡 ID 与 APK 数据。 */ (entry) =>
          entry.name === stage.nodeName,
      );

      assert(raw, stage.id);

      const expected = [raw.objectToHighlight, raw.secondObjectToHighlight].filter(Boolean).map(
        /** 原入口路标独立于建设垫，其余显式目标必须对应建设或招聘地贴。 */ (entry) => ({
          kind: entry.name === 'Mat_NextMart' ? 'landmark' : 'pad',
          id: entry.name === 'Mat_NextMart' ? 'nextMart' : targetsByNode.get(entry.name),
        }),
      );

      if (expected.length) configuredStages++;

      assert.deepEqual(
        plain(unlockCameraTargets({ type: 'unlock', stageId: stage.id })),
        expected,
        stage.id,
      );
    }

    assert.equal(configuredStages, 10);
    assert.equal(game.levelDefinition.jobs.length, 6);

    for (const job of game.levelDefinition.jobs) {
      const raw = audit.activations.find(
        /** 招聘垫独立按节点身份匹配，避免与同名设施建设混淆。 */ (entry) =>
          entry.name === job.nodeName,
      );

      assert(raw, job.id);

      assert.equal(
        raw.objectToHighlight?.name,
        `_Worker_${job.id[0].toUpperCase()}${job.id.slice(1)}`,
      );

      assert.deepEqual(
        plain(unlockCameraTargets({ type: 'hire', jobId: job.id })),
        [{ kind: 'worker', id: job.id }],
        job.id,
      );
    }
  },
);

test(
  'protected native highlights keep their delay and lock only the original presentation window',
  /** 一秒待播仍可行走且移动不能取消，单目标与双目标分别只锁定二点五秒和四点五秒。 */ () => {
    for (const count of [1, 2]) {
      const director = new UnlockCameraDirector(
        /** 为每个镜头提供持续存在的位置，隔离目标失效分支。 */ (target) => ({
          x: target.id === 'first' ? 100 : 200,
          z: 20,
        }),
      );

      const targets = [
        { kind: 'pad', id: 'first' },
        { kind: 'pad', id: 'second' },
      ].slice(0, count);

      director.show(targets, { protected: true });
      assert.equal(director.active, true);
      assert.equal(director.blocksMovement, false);
      assert.equal(advance(director, 0.99, { x: 12, z: 8 }), null);
      director.cancel();
      assert.equal(director.active, true, 'ordinary movement preserves protected pending shows');
      assert.equal(director.blocksMovement, false);
      advance(director, 0.02, { x: 18, z: 11 });
      assert.equal(director.blocksMovement, true);
      director.cancel();
      assert.equal(director.active, true, 'ordinary movement preserves protected active shows');
      advance(director, count * 2 + 0.44);
      assert.equal(director.blocksMovement, true);
      advance(director, 0.08);
      assert.equal(director.blocksMovement, false);
      advance(director, 1);
      assert.equal(director.active, false);
      director.show(targets, { protected: true });
      advance(director, 1.1);
      assert.equal(director.blocksMovement, true);
      director.clear();
      assert.equal(director.active, false);
      assert.equal(director.blocksMovement, false);
      assert.equal(advance(director, 10), null);
    }
  },
);

test(
  'immediate upgrades use their own two-second smooth half-second blend without a lens jump',
  /** 升级镜头立即开始，使用独立半秒平滑曲线和两秒展示，不继承建设的一秒延迟及近景。 */ () => {
    const director = new UnlockCameraDirector(
      /** 固定升级对象以精确检查位移、镜头比例和结束时机。 */ () => ({ x: 100, z: 40 }),
    );

    director.show([{ kind: 'player', id: 'player' }], {
      delay: 0,
      duration: 2,
      lensScale: 1,
      blend: 0.5,
      ease: 'smooth',
      protected: true,
    });

    director.update(0, { x: 0, z: 0 });
    assert.equal(director.blocksMovement, true);
    const halfway = advance(director, 0.25);

    assert(Math.abs(halfway.x - 50) < 1e-6);
    assert(Math.abs(halfway.z - 20) < 1e-6);
    assert.equal(halfway.lensScale, 1);
    assert.equal(advance(director, 0.3).x, 100);
    assert.equal(advance(director, 1.4).x, 100);
    const returning = advance(director, 0.3);

    assert(returning.x > 0 && returning.x < 100);
    assert.equal(returning.lensScale, 1);
    assert.equal(advance(director, 0.4), null);
    assert.equal(director.blocksMovement, false);
    assert.equal(director.active, false);
  },
);

test(
  'native delay, lens ratio, Hermite blend and live player return are preserved',
  /** 核对序列化时长与曲线，并确保回程读取当前玩家而不是开镜时的旧位置。 */ () => {
    const director = new UnlockCameraDirector(
      /** 提供稳定的目标以隔离时序和混合计算。 */ () => ({ x: 100, z: 20, y: 3 }),
    );

    director.onEvent({ type: 'unlock', stageId: 'tomato2' });
    assert.equal(advance(director, 0.99), null);
    advance(director, 0.02);
    const halfway = advance(director, 0.375);

    assert(Math.abs(halfway.x - 67.5) < 1.5, 'native EaseIn starts with tangent 1.4');
    const held = advance(director, 0.5);

    assert.equal(held.x, 100);
    assert.equal(held.lensScale, 25 / 35);
    assert.equal(UNLOCK_CAMERA_TIMING.focus, 2);
    const returning = advance(director, 1.5, { x: 50, z: 80 });

    assert(returning.x > 50 && returning.x < 100);
    assert(returning.z > 20 && returning.z < 80);
    assert.equal(advance(director, 0.8, { x: 70, z: 90 }), null);
  },
);

test(
  'new events replace old sequences and completed pads are skipped',
  /** 连续激活不积压旧镜头，开始前或展示中已建成的目标都不能被反复回看。 */ () => {
    const points = {
      'job:cashierA': { x: 10, z: 0 },
      tile1: { x: 20, z: 0 },
      cow: { x: 90, z: 0 },
    };

    const director = new UnlockCameraDirector(
      /** 模拟经营完成后地贴从可展示集合消失。 */ (target) => points[target.id] || null,
    );

    director.onEvent({ type: 'unlock', stageId: 'blender' });
    delete points['job:cashierA'];
    advance(director, 1.8);
    assert.equal(advance(director, 0.1).x, 20);
    director.onEvent({ type: 'unlock', stageId: 'milkShelf' });
    advance(director, 1.8);
    assert.equal(advance(director, 0.1).x, 90);
    delete points.cow;
    assert.equal(advance(director, 0.8), null);
    director.onEvent({ type: 'unlock', stageId: 'blender' });
    director.cancel();
    assert.equal(advance(director, 2), null);
  },
);

test(
  'real Game events display edited pads, current workers and live completion state',
  /** 使用真实经营解锁与招聘事件，不用虚构事件结构掩盖接入错误。 */ () => {
    let director;

    const game = new Game({
      onEvent: /** 原样传递经营层实际事件，覆盖 stageId 和 jobId 契约。 */ (event) =>
        director?.onEvent(event),
    });

    const miniModule = load(
      'MiniMart.ts',
      {
        cc: {
          Component: class {},
          Vec3,
          _decorator: {
            ccclass: /** 保留组件类，隔离 Creator 注册流程。 */ () =>
              /** 返回真实组件实现以测试其解析入口。 */ (component) =>
                component,
          },
        },
      },
      { location: { search: '' }, URLSearchParams },
    );

    const component = Object.create(miniModule.MiniMart.prototype);

    component.simulation = game;

    director = new UnlockCameraDirector(
      /** 调用实际组件解析器，确保镜头与编辑后的关卡数据接通。 */ (target) =>
        component.resolveUnlockCameraTarget(target),
    );

    const edited = game.levelDefinition.stages.find(
      /** 修改原目标坐标，模拟编译后的 Editor 布局。 */ (stage) => stage.id === 'eggShelf',
    );

    edited.x = 120;
    edited.z = 44;
    game.state.money = 100000;
    game.unlock('cashierA');
    game.unlock('tomatoShelf');
    assert.equal(advance(director, 2), null, 'tutorial arrow does not trigger an automatic camera');
    game.unlock('tomato1');
    game.unlock('tomato2');
    const pose = advance(director, 1.9);

    assert.equal(pose.x, 120);
    assert.equal(pose.z, 44);
    game.unlock('eggShelf');
    assert.equal(advance(director, 0.8), null);
    game.unlock('chicken1');
    game.hire('shelfA');

    const worker = game.state.workers.find(
      /** 找到真实招聘产生的员工并移动，验证镜头实时跟随。 */ (entry) => entry.jobId === 'shelfA',
    );

    assert(worker);
    worker.x = 88;
    worker.z = 55;
    assert.equal(advance(director, 1.9).x, 88);
    worker.x = 93;
    assert.equal(advance(director, 0.01).x, 93);

    component.levelAuthoring = {
      getMarkerNode: /** 模拟 Editor 中的地贴父层级已经重排。 */ () => ({
        isValid: true,
        worldPosition: { x: 132, y: 4, z: -18 },
      }),
      getUnlockPadDelta: /** 同时旋转和平移路标，验证相对目标不依赖原世界位置。 */ () => [
        0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 10, 6, 20, 1,
      ],
    };

    assert.deepEqual(plain(component.resolveUnlockCameraTarget({ kind: 'pad', id: 'cow' })), {
      x: 132,
      y: 4,
      z: 18,
    });

    assert.deepEqual(
      plain(component.resolveUnlockCameraTarget({ kind: 'landmark', id: 'nextMart' })),
      { x: -52, y: 6, z: 71 },
    );

    director.clear();
    game._emit('coin', '拾钞');
    assert.equal(advance(director, 3), null);
  },
);

class Vec3 {
  /** 保存简化的真实三维坐标，用于验证镜头偏移和地面轴反向。 */
  constructor(x = 0, y = 0, z = 0) {
    this.set(x, y, z);
  }

  /** 原位更新向量，保持 CameraRig 复用向量的调用契约。 */
  set(x, y, z) {
    Object.assign(this, { x, y, z });

    return this;
  }

  /** 以列主序矩阵变换原入口点，覆盖 Editor 旋转与平移的完整坐标链。 */
  static transformMat4(out, point, matrix) {
    const { x, y, z } = point;

    return out.set(
      matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
      matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
      matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
    );
  }

  /** 将跟随目标与已编排偏移相加，验证展示不重置相机旋转。 */
  static add(out, a, b) {
    return out.set(a.x + b.x, a.y + b.y, a.z + b.z);
  }
}

test(
  'CameraRig retains authored offset, landscape scale and changing user zoom',
  /** 在实际镜头模块验证展示比例叠加于用户缩放，结束后恢复原缩放且全图不受影响。 */ () => {
    const camera = {
      projection: 0,
      orthoHeight: 42,
      node: {
        worldPosition: { x: 10, y: 100, z: 200 },
        worldRotation: { x: 0, y: 0, z: 0, w: 1 },
        setWorldRotation: /** 记录真实模块设置的运行时四元数。 */ (x, y, z, w) => {
          camera.node.worldRotation = { x, y, z, w };
        },
        setWorldPosition: /** 记录运行后的相机位置，检查作者偏移与目标高度均被保留。 */ (
          position,
        ) => {
          camera.node.worldPosition = { ...position };
        },
      },
    };

    const { CameraRig } = load(
      'runtime/CameraRig.ts',
      { cc: { Vec3, Camera: { ProjectionType: { ORTHO: 0 } } } },
      { innerWidth: 844, innerHeight: 390 },
    );

    const rig = new CameraRig(null, { x: 0, z: 0 }, camera);
    const rotation = camera.node.worldRotation;
    const focus = { x: 80, z: -20, y: 3, lensScale: 25 / 35 };

    rig.update({ x: 5, z: 8 }, 70, false, focus);
    assert(Math.abs(camera.orthoHeight - (((70 * 25) / 35) * 390) / 640) < 1e-9);
    assert.deepEqual(camera.node.worldPosition, { x: 90, y: 103, z: 220 });
    assert.deepEqual(camera.node.worldRotation, rotation);
    rig.update({ x: 7, z: 9 }, 56, false, null);
    assert.equal(camera.orthoHeight, (56 * 390) / 640);
    assert.deepEqual(camera.node.worldPosition, { x: 17, y: 100, z: 191 });
    rig.update({ x: 7, z: 9 }, 56, true, focus);
    assert.equal(camera.orthoHeight, 65);
  },
);

test(
  'scene-specific highlight maps replace Classic defaults for every event key',
  /** 空表与显式表不能泄漏经典店目标，招聘仅使用带 job 前缀的独立事件键。 */ () => {
    const custom = {
      blender: [
        { kind: 'facility', id: 'big-blender' },
        { kind: 'landmark', id: 'north-entrance' },
      ],
      'job:shelfA': [{ kind: 'worker', id: 'big-worker' }],
      shelfA: [{ kind: 'pad', id: 'wrong-unprefixed-key' }],
      tomatoShelf: [],
    };

    assert.deepEqual(
      plain(unlockCameraTargets({ type: 'unlock', stageId: 'blender' }, custom)),
      custom.blender,
    );

    assert.deepEqual(
      plain(unlockCameraTargets({ type: 'hire', jobId: 'shelfA' }, custom)),
      custom['job:shelfA'],
    );

    assert.equal(unlockCameraTargets({ type: 'unlock', stageId: 'tomatoShelf' }, custom).length, 0);
    assert.equal(unlockCameraTargets({ type: 'unlock', stageId: 'tomato2' }, custom).length, 0);
    assert.equal(unlockCameraTargets({ type: 'stock', stageId: 'blender' }, custom).length, 0);

    for (const event of [
      { type: 'unlock', stageId: 'blender' },
      { type: 'unlock', stageId: 'nextMart' },
      { type: 'hire', jobId: 'shelfA' },
      { type: 'unlock', stageId: 'constructor' },
    ]) {
      assert.equal(unlockCameraTargets(event, {}).length, 0);
    }

    assert.equal(unlockCameraTargets({ type: 'unlock', stageId: 'blender' }, undefined).length, 2);
  },
);

test(
  'configured targets retain metadata and independent directors never consume the shared map',
  /** 展示中的数组推进和目标解析不能污染场景配置，两个场景也不共享播放状态。 */ () => {
    const config = Object.freeze({
      open: Object.freeze([
        Object.freeze({ kind: 'pad', id: 'big-next-pad' }),
        Object.freeze({ kind: 'facility', id: 'big-counter' }),
      ]),
      'job:staff': Object.freeze([Object.freeze({ kind: 'worker', id: 'staff' })]),
    });

    const original = JSON.stringify(config);
    const seen = [];

    const first = new UnlockCameraDirector(
      /** 按配置的类型和稳定 ID 解析当前目标，记录每一类目标都走过解析边界。 */ (target) => {
        seen.push(target.kind + ':' + target.id);

        return { x: target.kind === 'facility' ? 200 : 100, z: 8 };
      },
      config,
    );

    const empty = new UnlockCameraDirector(
      /** 空表应完全不调用目标解析器。 */ () => {
        assert.fail('empty map must never resolve Classic defaults');
      },
      {},
    );

    first.onEvent({ type: 'unlock', stageId: 'open' });
    assert.equal(advance(first, 1.9).x, 100);
    assert.equal(advance(first, 2).x, 200);
    empty.onEvent({ type: 'unlock', stageId: 'blender' });
    empty.onEvent({ type: 'hire', jobId: 'shelfA' });
    assert.equal(advance(empty, 10), null);
    first.onEvent({ type: 'hire', jobId: 'staff' });
    advance(first, 1.9);
    assert(seen.includes('worker:staff'));
    assert.equal(JSON.stringify(config), original);

    assert.deepEqual(
      plain(unlockCameraTargets({ type: 'unlock', stageId: 'open' }, config)),
      config.open,
    );
  },
);

const bigCameraDefinitionUrl = new URL(
  '../cocos-first/assets/resources/mm/big-store1/level-definition.json',
  import.meta.url,
);

test(
  'BigStore1 camera metadata uses its own event and target namespace',
  /** 实际新店必须显式提供映射，并且每个事件与目标引用都能在本店定义中解析。 */ () => {
    const level = JSON.parse(readFileSync(bigCameraDefinitionUrl, 'utf8'));

    assert(
      level.cameraHighlights !== undefined,
      'BigStore1 must explicitly opt out of Classic defaults',
    );

    const stageIds = new Set(
      level.stages.map(/** 收集新店自己的建设键，拒绝引用其他场景的事件。 */ (stage) => stage.id),
    );

    const jobIds = new Set(
      level.jobs.map(/** 收集当前新店岗位键，区分招聘与同名建设事件。 */ (job) => job.id),
    );

    const stationIds = new Set(
      level.stations.map(/** 设施展示仅允许引用当前新店拥有的设施。 */ (station) => station.id),
    );

    for (const [key, targets] of Object.entries(level.cameraHighlights)) {
      assert(key.startsWith('job:') ? jobIds.has(key.slice(4)) : stageIds.has(key), key);

      const event = key.startsWith('job:')
        ? { type: 'hire', jobId: key.slice(4) }
        : { type: 'unlock', stageId: key };

      assert.deepEqual(plain(unlockCameraTargets(event, level.cameraHighlights)), targets);

      for (const target of targets) {
        if (target.kind === 'pad')
          assert(
            target.id.startsWith('job:') ? jobIds.has(target.id.slice(4)) : stageIds.has(target.id),
            target.id,
          );
        else if (target.kind === 'worker') assert(jobIds.has(target.id), target.id);
        else if (target.kind === 'facility') assert(stationIds.has(target.id), target.id);
        else if (target.kind === 'landmark') assert(level.cameraLandmarks?.[target.id], target.id);
        else assert.fail('unknown camera target kind: ' + target.kind);
      }
    }
  },
);
