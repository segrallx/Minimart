import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { carriedPlacement } from '../cocos-first/assets/scripts/CharacterPresentation.ts';
import { checkoutCartScale } from '../cocos-first/assets/scripts/CheckoutPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Mat4, Vec3, MeshRenderer } = require('./helpers/rendering-harness.cjs');
const { RenderAssets } = loadModule('rendering/RenderAssets.ts');
const { RenderableFactory } = loadModule('rendering/RenderableFactory.ts');

const evidence = JSON.parse(
  readFileSync(new URL('../fidelity-audit/full-run/carry-geometry-evidence.json', import.meta.url)),
);

const assets = new RenderAssets();

await assets.loadWorld();
await assets.loadAccessories();
const factory = new RenderableFactory(assets);

const near = /** 比较坐标或比例的整体误差，发现搬运几何的尺寸与偏移偏差。 */ (a, b, message = '') =>
  assert(
    Math.hypot(...a.map(/** 计算各轴差值，供三维距离断言使用。 */ (v, i) => v - b[i])) < 0.0001,
    `${message}: ${a} != ${b}`,
  );

const vertex = /** 将网格局部顶点变到世界空间，核对实际渲染位置。 */ (node, p) => {
  const v = Vec3.transformMat4(new Vec3(), new Vec3(...p), node.worldMatrix);

  return [v.x, v.y, v.z];
};

test(
  'cart vertices retain exact baked position, dimensions and orientation at full scale',
  /** 验证满尺寸推车保留原始顶点与原生枢轴，不叠加角色原点偏移。 */ () => {
    const trolley = factory.accessory('trolley');
    const renderer = trolley.getComponentsInChildren(MeshRenderer)[0];
    const original = assets.accessories.assets.trolley.positions;

    for (let index = 0; index < original.length; index += 3)
      near(
        vertex(renderer.node, original.slice(index, index + 3)),
        original.slice(index, index + 3),
        'identity baked vertex',
      );

    near(
      [trolley.position.x, trolley.position.y, trolley.position.z],
      evidence.trolley.relativeMatrixRenderColumnMajor.slice(12, 15),
    );

    assert(evidence.trolley.maxVertexError < 0.00001);
    trolley.destroy();
  },
);

test(
  [
    'native closing scale keeps trolley pivot forward instead of sweeping ',
    'the basket through its customer',
  ].join(''),
  /** 验证结账缩车始终绕前方原生枢轴收缩，避免车体扫过角色。 */ () => {
    const trolley = factory.accessory('trolley'),
      renderer = trolley.getComponentsInChildren(MeshRenderer)[0];

    const original = assets.accessories.assets.trolley.positions,
      pivot = evidence.trolley.relativeMatrixRenderColumnMajor.slice(12, 15);

    for (const time of [0, 0.05, 0.1, 0.15, 0.2]) {
      const scale = checkoutCartScale('closing', time);

      trolley.setScale(scale, scale, scale);
      let nearest = Infinity;

      for (let index = 0; index < original.length; index += 3) {
        const p = original.slice(index, index + 3),
          actual = vertex(renderer.node, p),
          expected = p.map(
            /** 围绕推车枢轴缩放原始顶点，生成独立的预期坐标。 */ (v, i) =>
              pivot[i] + (v - pivot[i]) * scale,
          );

        near(actual, expected, 'native fixed-pivot scale');
        nearest = Math.min(nearest, actual[2]);
      }

      assert(
        nearest >= evidence.trolley.boundsRenderCustomerRoot[0][2] - 0.0001,
        'shrinking cart must not slide backwards into torso',
      );
    }

    trolley.destroy();
  },
);

test(
  [
    'product and package source geometry and original carrying anchors ',
    'require no arbitrary size reduction',
  ].join(''),
  /** 验证商品、包装和搬运槽位使用原始尺寸及分层间距。 */ () => {
    near(evidence.productPrefabRoot.scale, [1, 1, 1]);

    for (const state of ['open', 'closed'])
      assert(evidence.package[state].maxVertexError < 0.000001);

    const presentation = JSON.parse(
      readFileSync(
        new URL('../cocos-first/assets/resources/mm/characters/presentation.json', import.meta.url),
      ),
    );

    near(carriedPlacement(presentation, 'player', 0).position, [0, 2.3, 1.35]);

    near(carriedPlacement(presentation, 'player', 1).position, [
      0,
      2.3 + evidence.productHeight,
      1.35,
    ]);

    for (let index = 0; index < 8; index++) {
      const p = carriedPlacement(presentation, 'customer', index, true).position,
        slot = evidence.anchors.customer.trolley[index % 4].position;

      near(p, [slot[0], slot[1] + Math.floor(index / 4) * 1.5, slot[2]]);
    }

    near(presentation.anchors.customer.box.position, [-0.450001, 2.15, 1.86]);
  },
);
