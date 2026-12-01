import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { PosePlayback } from '../cocos-first/assets/scripts/AnimationPlayback.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, MeshRenderer, Quat } = require('./helpers/rendering-harness.cjs');
const { AnimatedPart } = loadModule('rendering/AnimatedMesh.ts');
const { StockRenderer } = loadModule('rendering/StockRenderer.ts');

/** 用独立简化片段覆盖静止、移动和显式非循环终点，不从生产结果推导预期。 */
function clips() {
  return {
    Idle: { duration: 1, frames: [[[0, 0, 0]], [[0, 0, 0]]], times: [0, 1] },
    Move: {
      duration: 1,
      loop: false,
      frames: [[[0, 0, 0]], [[10, 0, 0]]],
      times: [0, 1],
    },
  };
}

test(
  'pose sampling skips static and identical samples while retaining transitions and final frames',
  /** 检查数值与采样次数，不能以跳过工作为由丢失动作混合或非循环最后一帧。 */ () => {
    const pose = new PosePlayback(clips());

    assert.equal(pose.update('Move', 0.5, 0), true);
    assert.equal(pose.positions[0][0], 5);
    const movingRevision = pose.revision;

    assert.equal(pose.update('Move', 0.5, 0), false);
    assert.equal(pose.revision, movingRevision);
    assert.equal(pose.update('Move', 1, 0.1), true);
    assert.equal(pose.positions[0][0], 10);
    assert.equal(pose.update('Move', 5, 0), false);
    assert.equal(pose.update('Idle', 0.2, 0.06), true);
    assert.equal(pose.positions[0][0], 5);
    assert.equal(pose.update('Idle', 0.4, 0.06), true);
    assert.equal(pose.positions[0][0], 0);
    const idleRevision = pose.revision;

    for (let frame = 0; frame < 120; frame++)
      assert.equal(pose.update('Idle', frame / 60, 1 / 60), false);

    assert.equal(pose.revision, idleRevision);
    assert.equal(pose.update('Move', 0.75, 0), true);
    assert.equal(pose.positions[0][0], 0, '切换时保留混合起点');
    assert.equal(pose.update('Move', 0.75, 0.12), true);
    assert.equal(pose.positions[0][0], 7.5);
  },
);

test(
  'actions sharing one clip still refresh their changed blend origin',
  /** 相同片段、时间和权重也可能来自新的混合起点，动作切换必须使旧签名失效。 */ () => {
    const clip = clips().Move;
    const pose = new PosePlayback({ Move: clip, Alias: clip });

    pose.update('Move', 0.8, 0);
    pose.update('Alias', 0.1, 0.06);
    assert.equal(pose.positions[0][0], 4.5);
    assert.equal(pose.update('Move', 0.1, 0.06), true);
    assert.equal(pose.positions[0][0], 2.75);
  },
);

test(
  'flat accessory static clips share the same no-op behavior',
  /** 单网格帽子与多网格身体使用不同帧形状，静止判定不能把两者混淆。 */ () => {
    const pose = new PosePlayback(
      {
        Idle: {
          duration: 1,
          frames: [
            [1, 2, 3],
            [1, 2, 3],
          ],
          times: [0, 1],
        },
      },
      true,
    );

    assert.equal(pose.update('Idle', 0, 0), true);
    assert.equal(pose.update('Idle', 0.7, 0.1), false);
    assert.deepEqual([...pose.positions[0]], [1, 2, 3]);
  },
);

test(
  'animated meshes extrude their first silhouette and upload only changed vertices',
  /** 首次静止顶点仍要挤出轮廓；停帧不上传，恢复运动时基础面和轮廓同步更新且保留索引。 */ () => {
    const body = new Node('body').addComponent(MeshRenderer);
    const outline = new Node('outline').addComponent(MeshRenderer);

    const part = new AnimatedPart(
      body,
      outline,
      { positions: [0, 0, 0], normals: [0, 1, 0], uvs: [0, 0], indices: [0] },
      {},
      0.05,
    );

    assert.equal(part.update(new Float32Array([0, 0, 0])), true);
    assert(Math.abs(part.outlinePositions[1] - 0.05) < 1e-7);
    assert.equal(part.mesh.updates, 1);
    assert.equal(part.outline.updates, 1);

    for (let frame = 0; frame < 120; frame++)
      assert.equal(part.update(new Float32Array([0, 0, 0])), false);

    assert.equal(part.mesh.updates, 1);
    assert.equal(part.outline.updates, 1);
    assert.equal(part.update(new Float32Array([2, 3, 4])), true);
    assert.equal(part.mesh.updates, 2);
    assert.equal(part.outline.updates, 2);
    assert.deepEqual([...part.positions], [2, 3, 4]);
    assert(Math.abs(part.outlinePositions[1] - 3.05) < 1e-6);
    assert.deepEqual([...part.mesh.geometry.indices16], [0]);
    part.destroy();
  },
);

/** 用真实 Node 替身记录实际变换写入，变化值必须继续作用于本地节点。 */
function trackedNode() {
  const node = new Node('stock');
  const calls = { position: 0, rotation: 0, scale: 0 };

  for (const [method, key] of [
    ['setPosition', 'position'],
    ['setRotation', 'rotation'],
    ['setScale', 'scale'],
  ]) {
    const original = node[method].bind(node);

    node[method] = /** 记录 setter 后仍调用原替身，以核对后续世界坐标和外部改动。 */ (...args) => {
      calls[key]++;

      return original(...args);
    };
  }

  return { node, calls };
}

test(
  'stock transforms remain clean until a static or mutable delivery slot actually changes',
  /** 原地修改货槽数组和外部节点都必须被检测，不能仅比较槽对象引用或库存数量。 */ () => {
    const { node, calls } = trackedNode();
    const root = new Node('facility');

    const renderer = new StockRenderer(
      {},
      { root, facilityRoot: /** 复用同一设施父节点，避免测试中的换父影响变换计数。 */ () => root },
      { product: /** 返回带计数的商品，覆盖真实首次创建和后续复用路径。 */ () => node },
    );

    const slot = { position: [1, 2, 3], rotation: [0, 1, 0, 0], scale: [2, 3, 4] };
    const station = { id: 'fixture', x: 5, z: 6 };

    renderer.syncSlots('fixture', 'tomato', 1, [slot], station);
    assert.deepEqual(calls, { position: 1, rotation: 1, scale: 1 });

    for (let frame = 0; frame < 120; frame++)
      renderer.syncSlots('fixture', 'tomato', 1, [slot], station);

    assert.deepEqual(calls, { position: 1, rotation: 1, scale: 1 });
    slot.position[0] = 8;
    slot.rotation = [0, 0, 1, 0];
    slot.scale[2] = 7;
    renderer.syncSlots('fixture', 'tomato', 1, [slot], station);
    assert.deepEqual(calls, { position: 2, rotation: 2, scale: 2 });
    assert.equal(node.position.x, 8);
    assert.equal(node.rotation.z, 1);
    assert.equal(node.scale.z, 7);
    node.position.x = -99;
    node.rotation = new Quat();
    node.scale.z = 1;
    renderer.syncSlots('fixture', 'tomato', 1, [slot], station);
    assert.deepEqual(calls, { position: 3, rotation: 3, scale: 3 });
    renderer.syncSlots('fixture', 'tomato', 0, [slot], station);
    assert.equal(node.active, false);
    renderer.syncSlots('fixture', 'tomato', 1, [slot], station);
    assert.equal(node.active, true);
    assert.deepEqual(calls, { position: 3, rotation: 3, scale: 3 });
  },
);

test(
  'custom stock fallback follows changed output points without repeated identical writes',
  /** 没有原版槽位的自定义关卡仍使用模拟世界坐标，变更出口位置时必须更新。 */ () => {
    const { node, calls } = trackedNode();
    const root = new Node('world');

    const renderer = new StockRenderer(
      {},
      { root },
      { product: /** 复用同一商品节点观察无货槽的定位。 */ () => node },
    );

    const station = { id: 'fallback', x: 5, z: 6, outputPoint: { x: 7, y: 1, z: 9 } };

    renderer.syncSlots('fallback', 'tomato', 1, [], station);
    renderer.syncSlots('fallback', 'tomato', 1, [], station);
    assert.equal(calls.position, 1);
    assert.equal(node.position.y, 2.2);
    assert.equal(node.position.z, -9);
    station.outputPoint.x = 11;
    renderer.syncSlots('fallback', 'tomato', 1, [], station);
    assert.equal(calls.position, 2);
    assert.equal(node.position.x, 11);
  },
);
