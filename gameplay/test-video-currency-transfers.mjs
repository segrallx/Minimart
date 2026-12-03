import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  VIDEO_DATASET_ROOT,
  VIDEO_COIN_JUMP_HEIGHT,
  videoWalletPlacement,
  videoWalletValues,
} from '../cocos-first/assets/scripts/VideoPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Vec3, Mat4, Quat } = require('./helpers/rendering-harness.cjs');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');

/** 将实际节点世界位置复制为数组，断言不借用会变化的引擎对象。 */
function position(node) {
  const p = node.worldPosition;

  return [p.x, p.y, p.z];
}

/** 按逐轴容差检查实际世界坐标，允许矩阵计算中的浮点误差。 */
function near(actual, expected) {
  for (let axis = 0; axis < 3; axis++)
    assert(Math.abs(actual[axis] - expected[axis]) < 0.00001, `${actual} != ${expected}`);
}

/** 使用真实节点父链和非单位角色缩放复现背币，避免把局部槽误当世界终点。 */
function fixture(datasetRoot = VIDEO_DATASET_ROOT) {
  const root = new Node('测试世界'),
    actorNode = new Node('玩家'),
    walletCoins = new Node('后背金币'),
    pad = new Node('扩张地贴');

  root.addChild(actorNode);
  actorNode.addChild(walletCoins);
  root.addChild(pad);
  actorNode.setPosition(12, 2.5, 8);
  actorNode.setScale(1.7, 1.7, 1.7);
  actorNode.setRotation(Quat.fromEuler(new Quat(), 0, 123, 0));
  pad.setPosition(14, 0.18, 9);
  pad.setScale(4, 6, 3);
  pad.setRotation(Quat.fromEuler(new Quat(), 25, 90, 10));
  const actor = { node: actorNode, walletCoins, yaw: (57 * Math.PI) / 180 };

  const state = {
    time: 0,
    money: 0,
    player: { id: 'player', x: 12, y: 2.5, z: -8, yaw: actor.yaw, inventory: [] },
  };

  const actors = {
    actors: new Map([['player', actor]]),
    /** 通过实际角色世界矩阵取得槽位，不复制模拟层的逻辑坐标作为渲染坐标。 */
    actorPoint(current, local) {
      const p = Vec3.transformMat4(new Vec3(), new Vec3(...local), current.node.worldMatrix);

      return [p.x, p.y, p.z];
    },
  };

  const renderer = new InteractionTransferRenderer(
    { datasetRoot },
    {
      root,
      bindings: {
        /** 使用真实可缩放的作者节点，复现过去支付弧线被地贴放大的条件。 */
        getMarkerNode() {
          return pad;
        },
      },
      /** 保留非单位设施缩放，验证已经解析的金币世界坐标不会再应用一次设施变换。 */
      scale() {
        return new Vec3(2, 3, 4);
      },
      /** 返回设施旋转的副本，测试不会因共享对象变化而出现偶然通过。 */
      rotation(_id, rotation) {
        return rotation.clone();
      },
    },
    {
      /** 只建立飞行根节点；空间轨迹验证不依赖实际网格或材质加载。 */
      accessory() {
        return new Node('金币飞行副本');
      },
    },
    actors,
    { stock: new Map() },
  );

  /** 按当前真实钱包重建常驻币片，顺序与ActorRenderer的正式实现一致。 */
  function syncWallet() {
    walletCoins.destroyAllChildren();

    for (const [index, value] of videoWalletValues(state.money).entries()) {
      const coin = new Node(`金币${index}`);

      walletCoins.addChild(coin);
      coin.setPosition(...videoWalletPlacement(index, state.player.inventory.length > 0).position);
      coin.setScale(1 / 1.7, 1 / 1.7, 1 / 1.7);
      coin.representedValue = value;
    }
  }

  /** 按正式渲染顺序先恢复旧隐藏对象，再更新背币和飞行，模拟层状态保持原样。 */
  function draw(time) {
    state.time = time;
    renderer.beforeSync(time);
    syncWallet();
    renderer.sync(state);
  }

  renderer.sync(state);

  return { root, actor, pad, renderer, state, draw, syncWallet };
}

/** 每一枚收取金币绑定自己的后背槽，后续收入与玩家移动都不能把它拉向新的最高币。 */
test('视频并发收币逐枚飞向自己的真实后背世界槽，轨迹只抛高0.8', () => {
  const f = fixture();

  for (let index = 0; index < 20; index++) {
    f.state.money++;

    f.renderer.feedback({
      type: 'coin-collected',
      time: 0,
      amount: 1,
      coin: { cashierId: 'u145' },
      from: { x: 10, y: 3.1 + index * 0.23, z: -8 },
      to: { ...f.state.player, rootY: 2.5 },
    });
  }

  assert.deepEqual(
    Array.from(f.renderer.transfers).map(
      /** 每笔领取必须保留事件提交当时的槽号。 */ (t) => t.destination.index,
    ),
    Array.from({ length: 20 }, /** 二十枚币应分别落在二十个槽。 */ (_, index) => index),
  );

  const money = f.state.money;

  f.actor.node.setPosition(13, 2.5, 9);
  f.state.player.x = 13;
  f.state.player.z = -9;
  f.draw(0.25);

  for (const transfer of f.renderer.transfers) {
    const target = position(f.actor.walletCoins.children[transfer.destination.index]);

    const expected = transfer.from.position.map(
      /** 中点除世界Y短抛外只允许端点之间的线性位移。 */
      (value, axis) => (value + target[axis]) / 2 + (axis === 1 ? VIDEO_COIN_JUMP_HEIGHT : 0),
    );

    near(position(transfer.node), expected);
    near(transfer.jumpVector, [0, 0.8, 0]);
  }

  assert.equal(f.state.money, money, '渲染不能修改钱包或跳过真实领取');
  f.renderer.destroy();
});

/** 默认MiniMart正交视角采样以角色为中心，确认短弧全程留在源点与后背附近的可见画面。 */
test('默认MiniMart视角中的视频收币轨迹不会冲出屏幕', () => {
  const f = fixture();

  f.state.money = 20;

  f.renderer.feedback({
    type: 'coin-collected',
    time: 0,
    amount: 1,
    from: { x: 10, y: 3.1, z: -8 },
    to: { ...f.state.player, rootY: 2.5 },
  });

  const camera = Mat4.fromRTS(
    new Mat4(),
    // Cocos的欧拉顺序为YXZ；用单轴相乘避免测试替身对复合欧拉顺序的简化。
    Quat.multiply(
      new Quat(),
      Quat.fromEuler(new Quat(), 0, 13.9884916, 0),
      Quat.fromEuler(new Quat(), -38.4232333, 0, 0),
    ),
    new Vec3(12 + 77.379997, 253.929993, 8 + 310.619995),
    new Vec3(1, 1, 1),
  );

  const inverse = Mat4.invert(new Mat4(), camera);

  for (const aspect of [390 / 844, 1280 / 800]) {
    for (let step = 0; step < 20; step++) {
      f.draw((step / 20) * 0.5);
      const transfer = f.renderer.transfers[0];
      const p = Vec3.transformMat4(new Vec3(), transfer.node.worldPosition, inverse);
      const screen = [0.5 + p.x / (70 * aspect), 0.5 + p.y / 70];

      assert(
        screen.every(/** 横竖屏中所有采样点都留在画布内。 */ (value) => value > 0 && value < 1),
      );

      assert(
        transfer.node.position.y <=
          Math.max(transfer.from.position[1], position(f.actor.walletCoins.children[19])[1]) + 0.8,
      );
    }

    f.renderer.beforeSync(0);

    f.renderer.feedback({
      type: 'coin-collected',
      time: 0,
      from: { x: 10, y: 3.1, z: -8 },
      to: { ...f.state.player, rootY: 2.5 },
    });
  }

  f.renderer.destroy();
});

/** 支付起点必须就是扣款前的背币节点，落点不继承地贴旋转、局部负高或巨大Y缩放。 */
test('视频支付从真实背币短抛到作者地贴，不把地贴缩放乘进跳高', () => {
  const f = fixture();

  f.state.money = 20;
  f.draw(0);
  const source = position(f.actor.walletCoins.children[19]);

  f.state.money = 19;

  f.renderer.feedback({
    type: 'expansion-payment',
    time: 0,
    amount: 1,
    from: { ...f.state.player },
    to: { id: 'video-expansion', kind: 'build', x: 14, y: 0.18, z: -9 },
  });

  const transfer = f.renderer.transfers[0];
  const target = [14, 0.43, 9];

  near(transfer.from.position, source);
  near(transfer.destination.fallback.position, target);
  near(transfer.jumpVector, [0, 0.8, 0]);

  for (let step = 0; step < 20; step++) {
    f.draw((step / 20) * transfer.duration);
    const p = position(transfer.node);

    for (const axis of [0, 2])
      assert(
        p[axis] >= Math.min(source[axis], target[axis]) - 1e-6 &&
          p[axis] <= Math.max(source[axis], target[axis]) + 1e-6,
      );

    assert(p[1] <= Math.max(source[1], target[1]) + 0.8);
    assert.equal(f.state.money, 19, '支付飞行不再扣款、不退还，也不额外注入金币');
  }

  f.renderer.destroy();
});

/** 其它关卡继续采用已核验的原纸钞跳高，视频表现修正不改变原版还原规则。 */
test('旧1201的收款仍保留原纸钞八单位跳跃', () => {
  const f = fixture('mm/unity-egypt1201');

  f.renderer.feedback({
    type: 'coin-collected',
    time: 0,
    from: { x: 10, y: 3.1, z: -8 },
    to: { ...f.state.player, rootY: 2.5 },
  });

  near(f.renderer.transfers[0].jumpVector, [0, 8, 0]);
  f.renderer.destroy();
});
