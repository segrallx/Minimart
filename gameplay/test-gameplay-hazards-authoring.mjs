import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const engine = require('./helpers/rendering-harness.cjs');
const authorRoot = '../cocos-first/assets/scripts/authoring/';
const sceneRoot = '../cocos-first/assets/scenes/';

/** 场景与meta读取真实保存文件，不依赖Editor缓存或测试内镜像配置。 */
function json(relative) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
}

/** 按Creator实际UUID压缩规则识别持久组件，避免靠相似字段误判作者身份。 */
function scriptType(name) {
  const hex = json(authorRoot + name + '.ts.meta').uuid.replaceAll('-', '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = hex.slice(0, 5);

  for (let index = 5; index < hex.length; index += 3) {
    const value = Number.parseInt(hex.slice(index, index + 3), 16);

    result += alphabet[value >> 6] + alphabet[value & 63];
  }

  return result;
}

/** 复用已验证的TRS替身，只补本次作者方法需要的原生节点查询和世界定位。 */
class Node extends engine.Node {
  /** 具名直系节点用于幂等复用，不把其他子树的同名节点拿来覆盖。 */
  getChildByName(name) {
    return (
      this.children.find(/** 同一父节点内匹配原生作者名称。 */ (child) => child.name === name) ||
      null
    );
  }

  /** 世界点逆变换回父节点空间，验证父层级旋转缩放后锚点仍有正确位置。 */
  setWorldPosition(...coordinates) {
    const point = new engine.Vec3().set(...coordinates);

    this.setPosition(
      this.parent
        ? engine.Vec3.transformMat4(
            new engine.Vec3(),
            point,
            engine.Mat4.invert(new engine.Mat4(), this.parent.worldMatrix),
          )
        : point,
    );
  }
}

/** 引擎组件生命周期不参与配置编译，节点归属仍使用真实作者类字段。 */
class Component {}

/** 设施替身只提供稳定业务ID，避免启动无关渲染或完整运行时。 */
class FacilityAuthoring extends Component {}

/** 交互点替身保留业务用途，偷币锚点必须引用同一设施的真实地面入口。 */
class InteractionPointAuthoring extends Component {}

/** 装饰器不改变测试类，持久属性另从真实Creator场景恢复。 */
function decorator() {}

const exports = {};

const compiled = ts.transpileModule(
  readFileSync(new URL(authorRoot + 'GameplayHazardsAuthoring.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  },
);

vm.runInNewContext(compiled.outputText, {
  exports,
  /** 运行真实作者源码，仅替换引擎环境与本次用到的两种业务身份。 */
  require(name) {
    if (name === 'cc')
      return {
        Node,
        Component,
        _decorator: { ccclass: decorator, property: decorator, menu: decorator },
      };

    if (name === 'cc/env') return { EDITOR: true };

    if (name === './FacilityAuthoring') return { FacilityAuthoring };

    if (name === './InteractionPointAuthoring') return { InteractionPointAuthoring };

    throw new Error('本专项未授权替换的作者依赖：' + name);
  },
});

const { GameplayHazardsAuthoring } = exports;

/** 数据跨VM后只比较序列化内容，避免原型差异干扰真实配置结果。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 建立真实父子关系与唯一现金入口，不给作者方法提供另一个同名假坐标。 */
function fixture() {
  const scene = new Node('scene');
  const authorNode = new Node('hazards');

  scene.addChild(authorNode);
  const author = authorNode.addComponent(GameplayHazardsAuthoring);
  const altar = new Node('u145');

  scene.addChild(altar);
  altar.addComponent(FacilityAuthoring).stationId = 'u145';
  const cash = new Node('cashApproachPoint');

  altar.addChild(cash);
  cash.setPosition(60, 0, -13);
  const point = cash.addComponent(InteractionPointAuthoring);

  point.kind = 'cashApproachPoint';
  point.index = 0;

  return { scene, author, altar, cash };
}

test(
  'hazard anchors are idempotent and the compiled theft target follows the native cashier reference',
  /** 重跑不得复制入口或覆盖作者调整；设施移动后必须读取同一现金点的新世界位置。 */ () => {
    const { author, altar, cash } = fixture();

    author.buildLayout();
    assert.equal(author.node.children.length, 4);
    assert.equal(author.thiefStealPoint, cash);
    author.thiefSpawnPoint.setWorldPosition(17.5, 0.2, -39);
    altar.setPosition(5, 2, 7);
    author.buildLayout(JSON.stringify({ spawnPoint: { x: 200, y: 0, z: 200 } }));
    assert.equal(author.node.children.length, 4);
    const result = plain(author.getDefinitions());

    assert.deepEqual(result.thief.spawnPoint, { x: 17.5, y: 0.2, z: 39 });
    assert.deepEqual(result.thief.stealPoint, { x: 65, y: 2, z: 6 });
    assert.equal(result.workerFatigue.cyclesPerPayment, 10);
    assert.equal(result.workerFatigue.wage, 20);

    assert.deepEqual(result.carryDecay, {
      holdSeconds: 30,
      warningSeconds: 3,
      dropInterval: 1.5,
      dropLifetime: 1.2,
    });
  },
);

test(
  'turning mechanisms off remains explicit and zero flee speed removes an inherited fixed speed',
  /** 派生关默认不能重新启用作者关闭项；速度填零也不能残留旧基础配置的强制速度。 */ () => {
    const { author } = fixture();

    author.buildLayout();
    const inherited = author.getDefinitions();

    inherited.thief.fleeSpeed = 999;
    assert.equal(author.getDefinitions(inherited).thief.fleeSpeed, undefined);
    author.workerFatigueEnabled = false;
    author.carryDecayEnabled = false;
    author.thiefEnabled = false;
    author.thiefSpawnPoint = null;

    assert.deepEqual(plain(author.getDefinitions(inherited)), {
      workerFatigue: false,
      carryDecay: false,
      thief: false,
    });
  },
);

test(
  'saved video scene owns native hazard anchors while old APK scenes remain unmodified',
  /** 核对Creator实际保存的组件和节点引用，门口来源及范围不能只存在于运行JSON。 */ () => {
    const scene = json(sceneRoot + 'Store1201_Video.scene');
    const type = scriptType('GameplayHazardsAuthoring');

    const records = scene.filter(
      /** 使用脚本meta真实类型定位组件，拒绝仅依赖某个字段碰巧同名。 */
      (entry) => entry.__type__ === type,
    );

    assert.equal(records.length, 1);
    const saved = records[0];
    const cache = new Map();

    /** 从保存的父链还原完整TRS，避免未来移动作者根后仍误读局部点为世界坐标。 */
    function hydrate(index) {
      if (cache.has(index)) return cache.get(index);

      const entry = scene[index];
      const node = new Node(entry._name);

      cache.set(index, node);

      if (entry._parent) hydrate(entry._parent.__id__).addChild(node);

      node.setPosition(entry._lpos.x, entry._lpos.y, entry._lpos.z);
      node.setRotation(new engine.Quat(entry._lrot.x, entry._lrot.y, entry._lrot.z, entry._lrot.w));
      node.setScale(entry._lscale.x, entry._lscale.y, entry._lscale.z);

      return node;
    }

    const author = new GameplayHazardsAuthoring();

    for (const key of Object.keys(author)) {
      const value = saved[key];

      if (value === undefined) continue;

      author[key] =
        value && typeof value === 'object' && '__id__' in value ? hydrate(value.__id__) : value;
    }

    const result = plain(author.getDefinitions());

    assert.deepEqual(result.thief.spawnPoint, { x: 16, y: 0, z: 40 });
    assert.deepEqual(result.thief.entryPoint, { x: 16, y: 0, z: 36 });
    assert.deepEqual(result.thief.stealPoint, { x: 60, y: 0, z: 13 });
    assert.deepEqual(result.thief.patrolBounds, { minX: 0, maxX: 70, minZ: -2, maxZ: 35 });
    assert.equal(result.thief.maxLoot, 20);
    assert.equal(result.thief.fleeSeconds, 10);
    const cashNode = scene[saved.thiefStealPoint.__id__];

    assert(
      cashNode._components.some(
        /** 偷币目标必须引用真正的cashApproachPoint业务组件，不能另造独立假标记。 */
        (reference) => scene[reference.__id__].kind === 'cashApproachPoint',
      ),
    );

    for (const filename of readdirSync(new URL(sceneRoot, import.meta.url))) {
      if (!filename.endsWith('.scene') || filename === 'Store1201_Video.scene') continue;

      assert(
        !json(sceneRoot + filename).some(
          /** 原APK场景不额外挂载新危险机制组件，保持当前任务的场景边界。 */
          (entry) => entry.__type__ === type,
        ),
        filename + '不应被本次新视频机制自动开启',
      );
    }
  },
);
