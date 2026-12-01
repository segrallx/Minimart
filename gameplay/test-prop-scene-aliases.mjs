import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { propsForScene } from '../cocos-first/assets/scripts/rendering/PropSceneAliases.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Mat4, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');
const { RenderAssets } = loadModule('rendering/RenderAssets.ts');
const { RenderSpace } = loadModule('rendering/RenderSpace.ts');
const { PropRenderer } = loadModule('rendering/PropRenderer.ts');

/** 构造一个原站点动画，顶点保持世界烘焙坐标，便于独立检查初建变换。 */
function sourceProp() {
  return {
    name: 'source-machine',
    stationId: 'SourceMachine',
    sourcePath: 'BigMart/SourceMachine',
    idleClip: 'Idle',
    workClip: 'Work',
    topology: [
      {
        name: 'body',
        sourcePath: 'BigMart/SourceMachine/body',
        normals: [0, 1, 0, 0, 1, 0, 0, 1, 0],
        uv: [0, 0, 1, 0, 0, 1],
        submeshes: [[0, 1, 2]],
        materials: ['main'],
      },
    ],
    clips: {
      Idle: { duration: 1, frames: [[[10, 0, 20, 11, 0, 20, 10, 0, 21]]] },
      Work: { duration: 1, frames: [[[10, 1, 20, 11, 1, 20, 10, 1, 21]]] },
    },
  };
}

/** 同一原设施可对应两个不同策划设施，每个实例均保留唯一完整作者根。 */
function aliasNode(id) {
  return {
    name: `/Yiquan/${id}/body`,
    translation: id === 'loom1' ? [-20, 0, 8] : [20, 0, -8],
    rotation: [0, 0, 0, 1],
    scale: [2, 1, 0.5],
    extras: {
      facilityId: id,
      sourceStationId: 'SourceMachine',
      sourceRoot: `/Yiquan/${id}`,
      originalSourceRoot: '/BigMart/SourceMachine',
      originalTranslation: [10, 0, 20],
      originalRotation: [0, 0, 0, 1],
      originalScale: [1, 1, 1],
    },
  };
}

test(
  '同源设施动画各有独立身份与拓扑路径，原始世界姿态保持共享只读',
  /** 重复源节点不能重复载入同一设施，改写目标路径也不能污染原包或另一个实例。 */
  () => {
    const source = sourceProp();
    const first = aliasNode('loom1');
    const second = aliasNode('loom2');
    const original = structuredClone(source);
    const unused = { ...source, stationId: 'unused' };
    const props = { items: [source, unused], materials: { main: { name: 'palette' } } };
    const selected = propsForScene(props, [first, first, second]);

    assert.deepEqual(
      selected.items.map(
        /** 只接纳本关两个真实设施，不保留大店其它站点。 */ (item) => item.stationId,
      ),
      ['loom1', 'loom2'],
    );

    assert.equal(selected.items[0].sourcePath, 'Yiquan/loom1');
    assert.equal(selected.items[1].topology[0].sourcePath, 'Yiquan/loom2/body');
    assert.notEqual(selected.items[0], selected.items[1]);
    assert.notEqual(selected.items[0].topology[0], selected.items[1].topology[0]);
    assert.equal(selected.items[0].clips, source.clips);
    assert.equal(selected.materials, props.materials);
    selected.items[0].topology[0].sourcePath = 'only-the-first-instance';
    assert.equal(selected.items[1].topology[0].sourcePath, 'Yiquan/loom2/body');
    assert.deepEqual(source, original);
  },
);

test(
  '无别名的既有布局沿用原设施筛选，冲突来源或相似路径前缀明确拒绝',
  /** 普通资源和文兄布局不改路径；错误别名不能悄悄绑定同名前缀的另一原站点。 */
  () => {
    const source = sourceProp();

    const selected = propsForScene({ items: [source, { ...source, stationId: 'unused' }] }, [
      { extras: { facilityId: 'SourceMachine' } },
    ]);

    assert.equal(selected.items.length, 1);
    assert.equal(selected.items[0], source);

    const legacy = { ...source, stationId: undefined };
    const legacySelected = propsForScene({ items: [legacy] }, [{}]);

    assert.equal(legacySelected.items[0], legacy);

    const conflicting = aliasNode('loom1');

    conflicting.extras.originalSourceRoot = '/BigMart/OtherMachine';

    assert.throws(
      /** 同一目标设施的两份元数据不能覆盖彼此的原动画身份。 */
      () => propsForScene({ items: [source] }, [aliasNode('loom1'), conflicting]),
      /冲突/,
    );

    assert.throws(
      /** SourceMachine2 不能被 SourceMachine 根的前缀替换误认为自己的部件。 */
      () =>
        propsForScene({ items: [{ ...source, sourcePath: 'BigMart/SourceMachine2' }] }, [
          aliasNode('loom1'),
        ]),
      /不属于原设施/,
    );
  },
);

test(
  '双实例动画按各自经营状态播放，初建缩放和平移只作用一次',
  /** 通过真实渲染器核对别名、作者节点、烘焙逆变换与独立姿态缓冲的完整链路。 */
  () => {
    const sources = [aliasNode('loom1'), aliasNode('loom2')];
    const assets = new RenderAssets();

    assets.propsData = propsForScene({ items: [sourceProp()] }, sources);
    assets.sceneData = { nodes: sources };

    const scene = new Node('scene');
    const leaves = new Map();

    for (const source of sources) {
      const node = new Node(source.name);

      node.setRTS(
        new Quat(...source.rotation),
        new Vec3(...source.translation),
        new Vec3(...source.scale),
      );

      scene.addChild(node);
      leaves.set(source.name, node);
    }

    const space = new RenderSpace(scene, {
      /** 完整唯一源路径决定本关叶节点，不能按原设施名返回同一个模型。 */
      getSourceNode(path) {
        return leaves.get(path) || null;
      },
    });

    const renderer = new PropRenderer(assets, space);

    renderer.initialize();

    renderer.sync(
      { time: 0 },
      {
        /** 两设施工作状态故意不同，若复用姿态缓冲就会覆盖彼此。 */
        station(id) {
          return { id, active: true, kind: 'machine', processing: id === 'loom2' };
        },
      },
      1,
    );

    assert.equal(renderer.props.length, 2);
    assert.notEqual(renderer.props[0].pose.positions[0], renderer.props[1].pose.positions[0]);
    assert.equal(renderer.props[0].pose.action, 'Idle');
    assert.equal(renderer.props[1].pose.action, 'Work');

    for (const prop of renderer.props) {
      const source = sources.find(
        /** 业务身份必须能定位同一实例的源节点和原始变换。 */
        (node) => node.extras.facilityId === prop.stationId,
      );

      const leaf = leaves.get(source.name);

      const original = Mat4.fromRTS(
        new Mat4(),
        new Quat(...source.extras.originalRotation),
        new Vec3(...source.extras.originalTranslation),
        new Vec3(...source.extras.originalScale),
      );

      const vertex = new Vec3(...prop.pose.positions[0].slice(0, 3));

      const expectedMatrix = Mat4.multiply(
        new Mat4(),
        leaf.worldMatrix,
        Mat4.invert(new Mat4(), original),
      );

      const actual = Vec3.transformMat4(new Vec3(), vertex, prop.renderers[0].mr.node.worldMatrix);

      const expected = Vec3.transformMat4(new Vec3(), vertex, expectedMatrix);

      assert(
        Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z) < 1e-5,
      );
    }

    renderer.destroy();
    space.root.destroy();
    assets.destroy();
  },
);
