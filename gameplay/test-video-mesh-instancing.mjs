import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { cc, loadModule, Node, MeshRenderer, makeMesh } = require('./helpers/rendering-harness.cjs');

class MaterialFixture extends cc.Material {
  /** 记录完整材质配置，使克隆测试能独立比较宏、状态、属性与销毁次数。 */
  constructor() {
    super();
    this.destroyCalls = 0;
    this.effectAsset = { name: 'VideoToon' };
    this.technique = 0;
    this.defines = { USE_TEXTURE: true, USE_VERTEX_COLOR: true };
    this.states = { rasterizerState: { cullMode: 0 }, depthStencilState: { depthWrite: true } };
    this.properties = { mainColor: [0.2, 0.4, 0.8, 1], mainTexture: { identity: 'texture' } };
    this.passes = [{ blendState: { targets: [{ blend: false }] } }];
  }

  /** 对齐引擎Material.copy的覆盖合并语义，不提供会忽略宏的recompileShaders替代捷径。 */
  copy(base, overrides) {
    this.effectAsset = base.effectAsset;
    this.technique = base.technique;
    this.defines = { ...base.defines, ...overrides.defines };
    this.states = structuredClone(base.states);
    this.properties = { ...base.properties };
    this.passes = base.passes;
  }

  /** 累计副本释放次数，重复清理不能对同一材质执行二次销毁。 */
  destroy() {
    this.destroyCalls++;
  }
}

const { VideoMeshInstancing } = loadModule('rendering/VideoMeshInstancing.ts', {
  ...cc,
  Material: MaterialFixture,
});

const dataset = 'mm/unity-egypt1201-video';

/** 建立具有真实父子变换与多材质槽的原生渲染节点，不依赖具体场景层级顺序。 */
function renderer(root, materials, mesh = makeMesh({ positions: [0, 0, 0] })) {
  const node = new Node('authored mesh');

  root.addChild(node);
  node.setPosition(13, 4, -28);
  node.setScale(9, 0.7, 3);
  node.setRotationFromEuler(0, 33, 0);
  const component = node.addComponent(MeshRenderer);

  component.mesh = mesh;
  component.sharedMaterials = materials;

  return component;
}

test(
  'video native meshes share one copied material across nodes and slots without layout changes',
  /** 同材质的任意节点与槽必须共用副本，但网格、父子关系、显隐与世界变换完整保留。 */ () => {
    const root = new Node('saved scene');
    const material = new MaterialFixture();
    const a = renderer(root, [material, null, material]);
    const b = renderer(root, [material], a.mesh);

    b.node.active = false;
    const before = [a.node.worldMatrix.a.slice(), b.node.worldMatrix.a.slice()];
    const instancing = new VideoMeshInstancing(dataset);

    instancing.initialize(root);
    const copy = a.sharedMaterials[0];

    assert.notEqual(copy, material);
    assert.equal(a.sharedMaterials[1], null);
    assert.equal(a.sharedMaterials[2], copy);
    assert.equal(b.sharedMaterials[0], copy);
    assert.equal(a.mesh, b.mesh);
    assert.equal(a.node.parent, root);
    assert.equal(b.node.active, false);
    assert.deepEqual(a.node.worldMatrix.a, before[0]);
    assert.deepEqual(b.node.worldMatrix.a, before[1]);
    instancing.initialize(root);
    assert.equal(a.sharedMaterials[0], copy, '重复初始化不能克隆副本或丢失原材质引用');
    instancing.destroy();
    assert.equal(a.sharedMaterials[0], material);
    assert.equal(b.sharedMaterials[0], material);
    assert.equal(copy.destroyCalls, 1);
  },
);

test(
  'copied materials retain source shader, texture, macros and render states',
  /** 仅增加实例宏，原材质不能受污染，非均匀缩放节点仍使用原渲染管线与属性。 */ () => {
    const root = new Node();
    const original = new MaterialFixture();

    const before = structuredClone({
      defines: original.defines,
      states: original.states,
      properties: original.properties,
    });

    const node = renderer(root, [original]);
    const instancing = new VideoMeshInstancing(dataset);

    instancing.initialize(root);
    const copied = node.sharedMaterials[0];

    assert.equal(copied.effectAsset, original.effectAsset);
    assert.equal(copied.technique, original.technique);
    assert.deepEqual(copied.defines, { ...before.defines, USE_INSTANCING: true });
    assert.deepEqual(copied.states, before.states);
    assert.deepEqual(copied.properties, before.properties);
    assert.equal(copied.properties.mainTexture, original.properties.mainTexture);
    assert.deepEqual(original.defines, before.defines);
    assert.deepEqual(original.states, before.states);
    assert.deepEqual(original.properties, before.properties);
    instancing.destroy();
    assert.equal(original.destroyCalls, 0);
  },
);

test(
  'other datasets do not scan or mutate their shared material assets',
  /** 非视频关不遍历原生模型，避免跨店运行时额外开销或改变缓存资产的批处理策略。 */ () => {
    for (const other of ['mm', 'mm/unity-egypt1201', 'mm/store13-cross']) {
      const instancing = new VideoMeshInstancing(other);

      instancing.initialize({
        /** 检测意外全场遍历，非视频入口即使没有合法场景对象也应直接返回。 */
        getComponentsInChildren() {
          assert.fail('非视频关不应扫描模型');
        },
      });

      instancing.destroy();
    }
  },
);

test(
  'transparent, unknown shaders and empty meshes retain their exact material references',
  /** 明确限制可验证的不透明管线，不能为合批接管未来透明物体或尚未初始化的渲染器。 */ () => {
    const root = new Node();
    const blended = new MaterialFixture();
    const transparent = new MaterialFixture();
    const unknown = new MaterialFixture();
    const valid = new MaterialFixture();
    const unlit = new MaterialFixture();

    blended.passes[0].blendState.targets[0].blend = true;
    transparent.technique = 1;
    unknown.effectAsset.name = 'custom-water';
    unlit.effectAsset.name = 'builtin-unlit';
    // 内建不透明材质的附加阴影通道有混合，不应误判首通道为透明。
    unlit.passes.push({ blendState: { targets: [{ blend: true }] } });
    const mixed = renderer(root, [blended, transparent, unknown, valid, unlit]);
    const empty = renderer(root, [valid], null);
    const instancing = new VideoMeshInstancing(dataset);

    instancing.initialize(root);
    assert.equal(mixed.sharedMaterials[0], blended);
    assert.equal(mixed.sharedMaterials[1], transparent);
    assert.equal(mixed.sharedMaterials[2], unknown);
    assert.notEqual(mixed.sharedMaterials[3], valid);
    assert.notEqual(mixed.sharedMaterials[4], unlit);
    assert.equal(empty.sharedMaterials[0], valid);
    instancing.destroy();
    assert.deepEqual(mixed.sharedMaterials, [blended, transparent, unknown, valid, unlit]);
  },
);

test(
  'cleanup restores owned slots, preserves later replacements and tolerates destroyed nodes',
  /** 真实切场景可先销毁节点；清理仍须释放副本，并避免读已清空材质表或覆盖别人换入的材质。 */ () => {
    const root = new Node();
    const original = new MaterialFixture();
    const replacement = new MaterialFixture();
    const a = renderer(root, [original, original]);
    const b = renderer(root, [original]);
    const instancing = new VideoMeshInstancing(dataset);

    instancing.initialize(root);
    const copy = a.sharedMaterials[0];

    a.sharedMaterials[1] = replacement;
    b.node.destroy();

    Object.defineProperty(b, 'sharedMaterials', {
      /** 场景先清空组件时读写都会失败，迫使生产清理严格检查节点有效性。 */
      get() {
        assert.fail('不能读取已销毁节点的材质');
      },
    });

    instancing.destroy();
    assert.equal(a.sharedMaterials[0], original);
    assert.equal(a.sharedMaterials[1], replacement);
    assert.equal(copy.destroyCalls, 1);
    assert.equal(original.destroyCalls, 0);
    assert.equal(replacement.destroyCalls, 0);
    instancing.destroy();
    assert.equal(copy.destroyCalls, 1);
  },
);

test(
  'VideoToon uses the engine full instance transform for positions and inverse transpose normals',
  /** 着色器需在实例与普通路径都读取完整世界矩阵，防止建筑非均匀缩放导致光照或定位改变。 */ () => {
    const shader = readFileSync(
      new URL('../cocos-first/assets/editor-models-unity1201/VideoToon.effect', import.meta.url),
      'utf8',
    );

    assert(shader.includes('#include <builtin/functionalities/world-transform>'));
    assert(shader.includes('CCGetWorldMatrixFull(matWorld, matWorldIT)'));
    assert(shader.includes('normalize(mat3(matWorldIT) * a_normal)'));
    assert(shader.includes('cc_matViewProj * matWorld * vec4(a_position, 1.0)'));
    assert(!shader.includes('cc_matViewProj * cc_matWorld'));

    for (const row of ['a_matWorld0', 'a_matWorld1', 'a_matWorld2'])
      assert(shader.includes(`in vec4 ${row};`));
  },
);
