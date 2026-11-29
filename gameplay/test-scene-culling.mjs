import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cc, loadModule, Node, MeshRenderer, makeMesh } = require('./helpers/rendering-harness.cjs');
const cocos = { ...cc, gfx: { ...cc.gfx, CullMode: { ...cc.gfx.CullMode, BACK: 2 } } };
const { RenderAssets } = loadModule('rendering/RenderAssets.ts', cocos);
const { RenderSpace } = loadModule('rendering/RenderSpace.ts', cocos);
const { StaticSceneRenderer } = loadModule('rendering/StaticSceneRenderer.ts', cocos);
const assets = new RenderAssets();

await assets.loadWorld();

const cull = /** 读取材质剔除模式，统一核对主体与外扩描边的正反面设置。 */ (material) =>
  material.options.states.rasterizerState.cullMode;

test(
  [
    'native scene Toon base uses original Back culling while expanded ',
    'silhouettes retain Front culling',
  ].join(''),
  /** 验证场景主体使用背面剔除、描边使用正面剔除，并保留原网格数据。 */ () => {
    assert(assets.sceneMaterials.length > 0);

    for (const material of assets.sceneMaterials)
      assert.equal(cull(material), cocos.gfx.CullMode.BACK);

    assert.equal(cull(assets.outlineMat), cocos.gfx.CullMode.FRONT);

    assert.equal(
      cull(assets.originalProductMaterial),
      cocos.gfx.CullMode.NONE,
      'product material scope remains unchanged',
    );

    assert.equal(
      cull(assets.white),
      cocos.gfx.CullMode.NONE,
      'generic material scope remains unchanged',
    );

    for (let mesh = 0; mesh < assets.sceneData.meshes.length; mesh++) {
      const original = assets.sceneData.meshes[mesh],
        runtime = assets.sceneMeshes[mesh];

      assert.equal(
        runtime.length,
        original.length,
        'Outline material is a textured base, not a deleted submesh',
      );

      for (let part = 0; part < original.length; part++) {
        assert.deepEqual(
          runtime[part].mesh.geometry.positions,
          original[part].positions,
          'base position buffer unchanged',
        );

        assert.deepEqual(
          runtime[part].mesh.geometry.uvs,
          original[part].uvs,
          'base UV buffer unchanged',
        );

        assert.deepEqual(
          runtime[part].mesh.geometry.indices,
          original[part].indices,
          'base index buffer unchanged',
        );
      }
    }
  },
);

test(
  [
    'Editor-bound mesh stays native and receives one base material plus one ',
    'genuinely expanded silhouette',
  ].join(''),
  /** 验证编辑器绑定网格不被替换，且仅附加一个真正外扩的描边节点。 */ () => {
    const source = assets.sceneData.nodes.find(
      /** 选取原始墙体作为编辑器网格绑定与描边验证对象。 */ (source) =>
        source.name === '/ENVIRONMENT/Store01/wall.018',
    );

    const scene = new Node('scene'),
      bound = new Node('authored wall');

    scene.addChild(bound);

    const mr = bound.addComponent(MeshRenderer),
      nativeMesh = makeMesh({ native: true }),
      nativeMaterial = { native: true };

    mr.mesh = nativeMesh;
    mr.sharedMaterials = [nativeMaterial];

    const space = new RenderSpace(scene, {
      getSourceNode: /** 仅将目标源墙体映射到编辑器节点，模拟实际场景绑定。 */ (path) =>
        path === source.name ? bound : null,
    });

    const renderer = new StaticSceneRenderer(assets, space);

    renderer.initialize();
    assert.strictEqual(mr.mesh, nativeMesh);
    assert.equal(cull(mr.sharedMaterials[0]), cocos.gfx.CullMode.BACK);

    const children = bound.children.filter(
      /** 筛出运行时描边子节点，检查没有重复创建描边。 */ (child) =>
        child.name === 'Runtime original toon silhouette',
    );

    assert.equal(children.length, 1);

    const outline = children[0].getComponent(MeshRenderer),
      base = assets.sceneData.meshes[source.mesh][0];

    assert.equal(cull(outline.sharedMaterials[0]), cocos.gfx.CullMode.FRONT);

    assert(
      base.positions.some(
        /** 查找相对主体发生外扩的顶点，排除共面复制导致的深度闪烁。 */ (value, index) =>
          Math.abs(outline.mesh.geometry.positions[index] - value) > 1e-6,
      ),
      'outline vertices are extruded, not coplanar duplicates',
    );

    renderer.destroy();
    assert.strictEqual(mr.mesh, nativeMesh);
    assert.strictEqual(mr.sharedMaterials[0], nativeMaterial);
    space.root.destroy();
  },
);
