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
  /** 按已注册类名查询当前场景持久作者，复现Creator字符串组件入口而非运行JSON。 */
  getComponentInChildren(name) {
    return (
      this.getComponentsInChildren(Component).find(
        /** 仅在真实父子树内按作者类身份查找，不使用持久点的相似名称。 */
        (component) => component.constructor.name === name,
      ) || null
    );
  }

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

/** 章节组件替身只承载从真实保存场景恢复的原生节点引用，不另提供门坐标副本。 */
class RestaurantAuthoring extends Component {}

/** 医馆没有独立外门中心，真实患者出生及离院节点就是该章入场和逃离来源。 */
class ClinicAuthoring extends Component {}

/** 三章门引用读取原生场景及完整祖先TRS，编辑父节点后重新编译仍采用实际世界位置。 */
test('多章小偷入口来自实际章节作者，门和医馆边界随原生父节点编辑变化', () => {
  const scene = json(sceneRoot + 'Store1201_Video.scene');
  const cache = new Map();

  /** 从保存父链恢复原生世界点，旋转和缩放也必须计入，不能只相加局部坐标。 */
  function hydrate(index) {
    if (cache.has(index)) return cache.get(index);

    const saved = scene[index];
    const node = new Node(saved._name);

    cache.set(index, node);

    if (saved._parent) hydrate(saved._parent.__id__).addChild(node);

    node.setPosition(saved._lpos.x, saved._lpos.y, saved._lpos.z);
    node.setRotation(new engine.Quat(saved._lrot.x, saved._lrot.y, saved._lrot.z, saved._lrot.w));
    node.setScale(saved._lscale.x, saved._lscale.y, saved._lscale.z);

    return node;
  }

  /** 脚本meta身份与保存引用共同恢复组件，不从基础定义猜门中心或候诊位置。 */
  function component(name, Type) {
    const saved = scene.find(
      /** 按真实压缩脚本UUID定位唯一作者。 */ (entry) => entry.__type__ === scriptType(name),
    );

    const instance = hydrate(saved.node.__id__).addComponent(Type);

    for (const [key, value] of Object.entries(saved)) {
      if (
        key === 'node' ||
        (!(key in instance) &&
          !['spawnPoint', 'exitPoint', 'entranceNode', 'boundsCorners'].includes(key))
      )
        continue;

      if (value && typeof value === 'object' && '__id__' in value)
        instance[key] = hydrate(value.__id__);
      else if (Array.isArray(value))
        instance[key] = value.map(
          /** 医馆边界角点保留同一组保存节点引用。 */ (entry) =>
            entry && typeof entry === 'object' && '__id__' in entry ? hydrate(entry.__id__) : entry,
        );
      else instance[key] = value;
    }

    return instance;
  }

  const author = component('GameplayHazardsAuthoring', GameplayHazardsAuthoring);
  const restaurant = component('RestaurantAuthoring', RestaurantAuthoring);
  const clinic = component('ClinicAuthoring', ClinicAuthoring);

  const base = {
    thief: {
      regions: ['chapter-1', 'chapter-2', 'chapter-3'].map(
        /** 基础数据只声明区域语义，入口故意占位以证明坐标真值来自原生引用。 */
        (id) => ({
          id,
          spawnPoint: { x: 0, z: 0 },
          entryPoint: { x: 0, z: 0 },
          exitPoint: { x: 0, z: 0 },
          cashierIds: ['test'],
          patrolBounds: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 },
        }),
      ),
    },
  };

  const result = plain(author.getDefinitions(base)).thief.regions;

  assert.deepEqual(result[0].spawnPoint, { x: 16, y: 0, z: 40 });
  assert.deepEqual(result[1].spawnPoint, { x: -83, y: 0, z: -4 });
  assert.deepEqual(result[1].entryPoint, { x: -78, y: 0, z: -2 });
  assert.deepEqual(result[1].exitPoint, { x: -83, y: 0, z: 0 });
  assert.deepEqual(result[2].spawnPoint, { x: -83, y: 0, z: -76 });
  assert.deepEqual(result[2].entryPoint, result[2].spawnPoint);
  assert.deepEqual(result[2].exitPoint, { x: -83, y: 0, z: -81 });
  assert.deepEqual(result[2].patrolBounds, { minX: -78, maxX: 78, minZ: -117, maxZ: -43 });
  restaurant.node.setPosition(5, 2, -7);
  clinic.spawnPoint.parent.setPosition(4, 0, 6);
  clinic.spawnPoint.parent.setRotationFromEuler(0, 15, 0);
  clinic.spawnPoint.parent.setScale(1.1, 1, 1.2);
  const changed = plain(author.getDefinitions(base)).thief.regions;
  const spawn = clinic.spawnPoint.worldPosition;

  assert.deepEqual(changed[1].entryPoint, { x: -73, y: 2, z: 5 });
  assert.deepEqual(changed[2].spawnPoint, { x: spawn.x, y: spawn.y, z: -spawn.z });
  assert.notDeepEqual(changed[2].patrolBounds, result[2].patrolBounds);
  const missing = fixture().author;

  missing.buildLayout();

  assert.throws(
    /** 原生章节作者缺失时明确失败，不把零点或JSON占位冒充门。 */ () =>
      missing.getDefinitions(base),
  );
});
