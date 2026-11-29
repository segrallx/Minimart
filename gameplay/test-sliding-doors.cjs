const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadModule, Node, Quat } = require('./helpers/rendering-harness.cjs');

const { SlidingDoorMotion, overlapsDoor, NATIVE_DOOR } = loadModule('rendering/SlidingDoor.ts');
const { StaticSceneRenderer } = loadModule('rendering/StaticSceneRenderer.ts');

/** 原生浮点参数和多帧积分允许极小误差，但不能把整段时间偏差藏在宽松断言中。 */
function close(actual, expected) {
  assert(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
}

test(
  '原门缩放按 OutQuad 开一秒，空门延时两秒半后关两秒半',
  /** 独立对照 APK 的中点和端点，确保没有残留瞬移平移或错误线性曲线。 */ () => {
    const door = new SlidingDoorMotion();
    const player = new Set(['player']);
    const empty = new Set();

    close(door.sync(player, 0.5), 1 + (NATIVE_DOOR.openScale - 1) * 0.75);
    close(door.sync(player, 0.5), NATIVE_DOOR.openScale);
    close(door.sync(empty, 2.5), NATIVE_DOOR.openScale);
    close(door.sync(empty, 1.25), NATIVE_DOOR.openScale + (1 - NATIVE_DOOR.openScale) * 0.75);
    close(door.sync(empty, 1.25), 1);
  },
);

test(
  '新的角色每次进入都会重开，关闭途中重入从当前缩放连续反向',
  /** 覆盖多人交替离开和关门中途重入，不能只用是否非空替代原 OnTriggerEnter。 */ () => {
    const door = new SlidingDoorMotion();

    const halfway = door.sync(new Set(['player']), 0.5);
    const restarted = door.sync(new Set(['player', 'customer']), 0.5);

    close(restarted, halfway + (NATIVE_DOOR.openScale - halfway) * 0.75);
    close(door.sync(new Set(['customer']), 0.5), NATIVE_DOOR.openScale);
    const closing = door.sync(new Set(), 3.5);

    assert(closing > NATIVE_DOOR.openScale);
    close(door.sync(new Set(['worker']), 0), closing);
    close(door.sync(new Set(['worker']), 0.5), closing + (NATIVE_DOOR.openScale - closing) * 0.75);
    close(door.sync(new Set(['worker']), 2), NATIVE_DOOR.openScale);
  },
);

test(
  '快速穿门不会把开门补间冻结，原延迟关门与开门可同时存在',
  /** 原 CloseDoor 未调用 DOKill，提前离开后仍应完成开门，再从开到底的位置关闭。 */ () => {
    const door = new SlidingDoorMotion();

    assert(door.sync(new Set(['player']), 0.1) > NATIVE_DOOR.openScale);
    close(door.sync(new Set(), 0.9), NATIVE_DOOR.openScale);
    close(door.sync(new Set(), 1.6), NATIVE_DOOR.openScale);
    close(door.sync(new Set(), 1.25), NATIVE_DOOR.openScale + (1 - NATIVE_DOOR.openScale) * 0.75);

    const cancelling = new SlidingDoorMotion();

    cancelling.sync(new Set(['player']), 0.1);
    cancelling.sync(new Set(), 0.2);
    cancelling.sync(new Set(['worker']), 0.1);
    close(cancelling.sync(new Set(['worker']), 5), NATIVE_DOOR.openScale);
  },
);

test(
  '门触发使用原胶囊与带偏移的旋转角色盒，而不是导航半径或圆形距离',
  /** 角落、前偏购物顾客及旋转员工都有不同边界；触发不能受门片当前缩放影响。 */ () => {
    const trigger = {
      x: 0,
      z: 0,
      axisX: { x: 1, z: 0 },
      axisZ: { x: 0, z: 1 },
      halfX: 15,
      halfZ: 15,
    };

    assert(overlapsDoor(trigger, { x: 15.7, z: 15.7, kind: 'player' }));
    assert(!overlapsDoor(trigger, { x: 15.8, z: 15.8, kind: 'player' }));
    assert(overlapsDoor(trigger, { x: 0, z: -19.8, kind: 'customer', yaw: 0 }));
    assert(!overlapsDoor(trigger, { x: 0, z: -19.8, kind: 'customer', yaw: Math.PI }));
    assert(overlapsDoor(trigger, { x: 19, z: 0, kind: 'worker', yaw: Math.PI / 4 }));
    assert(!overlapsDoor(trigger, { x: 19, z: 0, kind: 'worker', yaw: 0 }));
    assert(!overlapsDoor(trigger, { x: 18, z: 0, kind: 'cashier', yaw: 0 }));
  },
);

/** 载入两店真实静态导出，保留平铺叶片节点并执行真实渲染器的分组与同步。 */
function sceneFixture(datasetRoot, authored = false) {
  const dataPath = path.resolve(
    __dirname,
    `../cocos-first/assets/resources/${datasetRoot}/scene.json`,
  );

  const all = JSON.parse(fs.readFileSync(dataPath, 'utf8')).nodes;

  const nodes = all.filter(
    /** 只过滤独立受测门网格，原路径、位置、旋转及显隐元数据保持原样。 */ (source) =>
      source.name.includes('Door_Sliding'),
  );

  const root = new Node('runtime');
  const authoredRoot = new Node('编辑器自定位置');

  authoredRoot.setPosition(300, 0, -120);
  authoredRoot.setRotationFromEuler(0, 37, 0);
  authoredRoot.setScale(1.5, 1, 1.5);
  const bindings = new Map();

  if (authored)
    for (const source of nodes) {
      const node = new Node(source.name);

      node.setPosition(...source.translation);

      if (source.rotation) node.setRotation(new Quat(...source.rotation));

      if (source.scale) node.setScale(...source.scale);

      authoredRoot.addChild(node);
      bindings.set(source.name, node);
    }

  const renderer = new StaticSceneRenderer(
    {
      datasetRoot,
      sceneData: { nodes },
      sceneMeshes: {},
      animatedPaths: new Set(),
      groundMaterial: {},
      groundMesh: {},
    },
    {
      root,
      /** 门网格没有设施归属，测试仍执行真实初始化入口。 */
      registerSources() {},
      /** 原门没有额外设施归属，不把叶片挂到任何经营设施。 */
      facilityId() {},
      /** 无编辑器绑定时回退到共享运行时根，复用正常初始化路径。 */
      facilityRoot: () => root,
      bindings: {
        /** 作者节点保留完整原路径，验证按路径而非直接父节点重建门组。 */
        getSourceNode: (name) => bindings.get(name),
      },
    },
  );

  renderer.initialize();

  return { renderer, bindings };
}

for (const dataset of ['mm', 'mm/big-store1']) {
  for (const authored of [false, true]) {
    test(
      `${dataset} ${authored ? '编辑变换' : '原位'}门组共用触发，全部门方向均保留原位和缩放`,
      /** 真实两店导出含小店侧向门与扩建门；作者整体移动旋转缩放后触发盒必须一同变化。 */ () => {
        const { renderer } = sceneFixture(dataset, authored);
        const groups = [...renderer.doors.values()];

        assert.equal(groups.length, dataset === 'mm' ? 3 : 1);

        const state = {
          player: { x: 10000, z: 10000 },
          customers: [],
          workers: [],
          unlockedStages: ['tile1', 'tile2'],
        };

        const game = {
          /** 门本身没有工作站，不额外引入设施显隐副作用。 */
          station() {},
        };

        for (const group of groups) {
          const left = group.left.node.worldPosition;
          const right = group.right.node.worldPosition;

          state.player.x = (left.x + right.x) / 2;
          state.player.z = -(left.z + right.z) / 2;
          renderer.sync(state, game, 0.5);

          for (const source of [group.left, group.right]) {
            close(source.node.scale.x / source.baseScale.x, 0.33400000259280205);
            close(source.node.position.x, source.base.x);
            close(source.node.position.z, source.base.z);
          }

          // 玩家保持原位时门片缩小不能让触发范围自行缩小或左右失配。
          renderer.sync(state, game, 1);
          close(group.left.node.scale.x / group.left.baseScale.x, NATIVE_DOOR.openScale);
          close(group.right.node.scale.x / group.right.baseScale.x, NATIVE_DOOR.openScale);
          state.player.x = 10000;
          state.player.z = 10000;
          renderer.sync(state, game, 5);
          close(group.left.node.scale.x / group.left.baseScale.x, 1);
        }

        renderer.destroy();

        for (const group of groups)
          if (authored) close(group.left.node.scale.x, group.left.baseScale.x);
      },
    );
  }
}
