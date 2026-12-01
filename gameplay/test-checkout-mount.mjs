import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { loadModule, Node, Mat4, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');
const { ActorRenderer } = loadModule('rendering/ActorRenderer.ts');
const { CheckoutRenderer } = loadModule('rendering/CheckoutRenderer.ts');
const { characterRootPosition } = loadModule('CharacterTransform.ts');

/** 读取独立 APK 变换证据或运行资源，不以运行挂点数据反向生成预期值。 */
function json(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}

const evidence = json('../fidelity-audit/checkout-container/mount-source-evidence.json');
const presentation = json('../cocos-first/assets/resources/mm/characters/presentation.json');
const checkoutData = json('../cocos-first/assets/resources/mm/characters/checkout.json');

/** 逐分量比较矩阵与顶点，容忍 JSON 导出的浮点取整而保留真实横向偏移。 */
function close(actual, expected, message, tolerance = 0.000002) {
  assert.equal(actual.length, expected.length);

  for (let index = 0; index < actual.length; index++)
    assert(Math.abs(actual[index] - expected[index]) < tolerance, `${message}: ${index}`);
}

/** 把 APK 证据的行主序矩阵转换为测试引擎的列主序，不重新推算槽位角度。 */
function sourceMatrix(rows) {
  const values = [];

  for (let column = 0; column < 4; column++)
    for (let row = 0; row < 4; row++) values.push(rows[row][column]);

  return Mat4.fromArray(new Mat4(), values);
}

test(
  'all 22 native customer matrices retain the authored lateral offset and quarter turn',
  /** 同时核对小店八人与大店十四人，防止把原版非居中槽位误改成通用零偏移挂点。 */
  () => {
    assert.equal(evidence.stores.level1.length, 8);
    assert.equal(evidence.stores.level21.length, 14);

    for (const entries of Object.values(evidence.stores))
      for (const entry of entries) {
        close(
          presentation.anchors.customer.box.matrix,
          entry.normalizedMatrix.flat(),
          '原完整矩阵',
        );

        close(entry.chain[0].position, [0.45, 2.15, 1.86], 'Unity 原槽位');
        close(entry.chain[1].position, [0, 0, -0.5], '原导航根与身体偏移');
        close(entry.chain[0].scale, [1, 1, 1], '原槽位缩放');
      }

    close(presentation.anchors.customer.box.position, [-0.45, 2.15, 1.86], '规范模型根槽位');
  },
);

test(
  'sealed paper mesh stays centered on its own pivot without the prefab scene placement',
  /** 对照原 mesh879 独立边界，排除复用活动篮 pivot 或重复烘焙预制体摆放造成的歪斜。 */
  () => {
    const part = checkoutData.states.closed.parts[0];
    const minimum = [Infinity, Infinity, Infinity];
    const maximum = [-Infinity, -Infinity, -Infinity];

    assert.equal(part.sourceMeshId, evidence.box.meshId);
    assert.equal(part.sourceTransformId, evidence.box.closedTransformId);
    close(evidence.box.root.scale, [1, 1, 1], '原预制体根缩放');

    for (let index = 0; index < part.positions.length; index++) {
      const axis = index % 3;

      minimum[axis] = Math.min(minimum[axis], part.positions[index]);
      maximum[axis] = Math.max(maximum[axis], part.positions[index]);
    }

    close(minimum, evidence.box.bounds.minimum, '原封箱最小边界');
    close(maximum, evidence.box.bounds.maximum, '原封箱最大边界');
    assert(Math.abs(evidence.box.bounds.center[0]) < 0.001);
    assert(Math.abs(evidence.box.bounds.center[2]) < 0.001);
    assert(Math.abs(evidence.box.root.position[0]) > 4, '原场景摆放不应成为箱体顶点偏移');
  },
);

test(
  'pickup endpoint and mounted paper box stay centered and level at every heading',
  /** 覆盖转身与非零导航位置；只修正原始横向偏移，保持其余姿态及接取连续。 */
  () => {
    for (const yaw of [0, 0.37, Math.PI / 2, Math.PI, -2.4]) {
      const root = new Node('scene');
      const assets = { presentation, checkoutData };

      const space = {
        root,
        /** 该测试设施不做编辑器重排，使原收银台锚点直接用于世界坐标。 */
        point: (_id, position) => [...position],
        /** 复制原设施旋转，避免测试修改运行资源中的四元数。 */
        rotation: (_id, rotation) => rotation.clone(),
      };

      const factory = {
        /** 以不同初始位置和缩放建立箱节点，要求真实接取分支显式恢复其最终姿态。 */
        package: () => {
          const node = new Node('paper-box');

          node.setPosition(42, -8, 6);
          node.setScale(3, 3, 3);

          return node;
        },
        /** 当前用例只检查封箱根变换，开合网格已由独立资源与生命周期测试覆盖。 */
        setPackageClosed: () => {},
      };

      const actors = new ActorRenderer(assets, space, factory, {});
      const renderer = new CheckoutRenderer(assets, space, actors, factory);
      const entity = { role: 'customer', x: -17, y: 1.25, z: 9, yaw };
      const actor = { node: new Node('customer'), yaw };

      root.addChild(actor.node);
      actor.node.setPosition(...characterRootPosition(entity, yaw));
      actor.node.setRotationFromEuler(0, 180 - (yaw * 180) / Math.PI, 0);
      actors.actors.set('buyer', actor);

      const checkout = { customerId: 'buyer', phase: 'pickup', timer: 0.5, duration: 0.5 };

      const state = {
        time: 10,
        customers: [{ id: 'buyer' }],
        stations: [{ id: 'cashierA', checkout }],
      };

      renderer.sync(state);
      const visual = renderer.checkoutVisuals.get('cashierA');
      const before = visual.box.worldMatrix.a;
      const original = evidence.stores.level1[0].normalizedMatrix;

      const centeredRows = original.map(
        /** 清除原矩阵的横向偏移，分别保留原朝向、高度和前伸距离。 */
        (row, index) => (index === 0 ? [...row.slice(0, 3), 0] : row),
      );

      const centered = sourceMatrix(centeredRows);
      const expected = Mat4.multiply(new Mat4(), actor.node.worldMatrix, centered).a;
      const old = Mat4.multiply(new Mat4(), actor.node.worldMatrix, sourceMatrix(original)).a;

      assert(Math.hypot(before[12] - old[12], before[14] - old[14]) > 0.4);
      close(before, expected, '取箱终点应在顾客躯干正前方，保持水平');
      checkout.phase = 'payment-wait';
      checkout.timer = 0;
      renderer.sync(state);
      assert.equal(visual.box.parent, actor.node);
      assert.equal(actor.package, visual.box);
      close(visual.box.worldMatrix.a, before, '换父过程不得跳变');

      close(
        [visual.box.scale.x, visual.box.scale.y, visual.box.scale.z],
        [1, 1, 1],
        '箱子单位缩放',
      );

      actor.node.setPosition(11, 2, -7);
      actor.node.setRotation(Quat.fromEuler(new Quat(), 0, -35, 0));
      const followed = Mat4.multiply(new Mat4(), actor.node.worldMatrix, centered);
      const pivot = Vec3.transformMat4(new Vec3(), new Vec3(), followed);

      close(visual.box.worldMatrix.a, followed.a, '离店转身继续保持居中挂点');

      close(
        [visual.box.worldPosition.x, visual.box.worldPosition.y, visual.box.worldPosition.z],
        [pivot.x, pivot.y, pivot.z],
        '移动后箱根不应留在旧取箱位置',
      );
    }
  },
);
