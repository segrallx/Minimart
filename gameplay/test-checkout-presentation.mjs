import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game } from './Game.ts';
import * as presentation from '../cocos-first/assets/scripts/CheckoutPresentation.ts';
import * as character from '../cocos-first/assets/scripts/CharacterPresentation.ts';

const json =
  /** 读取原始资源快照，让结账参数断言直接对照提取数据。 */
  (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));

const original = json('../cocos-first/assets/resources/mm/characters/checkout.json');
const body = json('../cocos-first/assets/resources/mm/characters/presentation.json');
const { Quat } = createRequire(import.meta.url)('./helpers/rendering-harness.cjs');

test(
  [
    'the exact ordinary PackagingBox prefab open and sealed meshes and original ',
    'checkout slots are used',
  ].join(''),
  /** 验证普通纸箱网格、收银员位置与槽位均沿用原始资源且几何索引有效。 */
  () => {
    assert.equal(original.states.open.parts[0].sourceMeshId, 502);
    assert.equal(original.states.closed.parts[0].sourceMeshId, 879);
    assert.equal(original.states.open.parts[0].positions.length / 3, 72);
    assert.equal(original.states.closed.parts[0].positions.length / 3, 48);
    assert.deepEqual(original.cashiers.cashierA.position, [10.75, 2.01, 2.999989]);
    assert.deepEqual(original.cashiers.cashierB.position, [83.25, 2.01, 2.9]);
    assert.deepEqual(original.cashSlot.position, [0, 1.9, 0.32]);
    assert.equal(original.cashSlot.sourceTransformId, 10755);
    assert.equal(original.inputSlots.length, 4);

    for (const state of Object.values(original.states))
      for (const p of state.parts) {
        assert(p.positions.every(Number.isFinite));
        assert(Math.max(...p.indices) < p.positions.length / 3);
        assert.equal(p.uvs.length, (p.positions.length / 3) * 2);
      }
  },
);

test(
  [
    'remaining cargo follows LIFO packing while transaction records and ',
    'cart/box pose remain separate',
  ].join(''),
  /** 验证后进先出的装箱显示不修改交易篮，并区分推车收起与抱箱姿态。 */
  () => {
    const c = {
      role: 'customer',
      phase: 'checkout',
      basket: ['tomato', 'egg', 'bread'],
      checkoutPacked: 1,
      checkoutPhase: 'packing',
      desired: 3,
    };

    assert.deepEqual(presentation.visibleCustomerItems(c), ['tomato', 'egg']);
    assert.deepEqual(c.basket, ['tomato', 'egg', 'bread']);
    c.checkoutPacked = 3;
    assert.deepEqual(presentation.visibleCustomerItems(c), []);
    assert.equal(character.characterAction(c, false), 'Idle_Happy');
    c.checkoutPhase = 'pickup';
    assert(presentation.holdsCheckoutPackage(c));
    assert.equal(character.characterAction(c, false), 'Idle_Happy_Carry');

    const origin = presentation.cashDeparturePoint(
      { x: 5, y: 3, z: 6 },
      { x: 5, z: -3 },
      original.cashSlot.position,
    );

    assert.deepEqual(origin, [5, 1.9, -6.18]);
    assert.equal(presentation.checkoutCartScale('packing', 100), 1);
    assert.equal(presentation.checkoutCartScale('closing', 0), 1);

    assert(
      Math.abs(presentation.checkoutCartScale('closing', 0.1) - 0.25) < 1e-7,
      'native trolley DOScale uses default OutQuad',
    );

    assert.equal(presentation.checkoutCartScale('pickup', 0), 0);
  },
);

test(
  [
    'box appearance, native item jump power and real pickup waypoint are ',
    'continuous at endpoints',
  ].join(''),
  /** 验证箱体显现、商品跳跃和取箱路径在端点与中间接缝处连续。 */
  () => {
    assert(Math.abs(presentation.checkoutBoxScale('appearing', 0, 0.25)) < 1e-12);
    assert.equal(presentation.checkoutBoxScale('appearing', 0.25, 0.25), 1);

    assert(
      presentation.checkoutBoxScale('appearing', 0.15, 0.25) > 1,
      'native OutBack scale overshoot',
    );

    const from = [10, 2, 3],
      to = [4, 2.15, -1];

    assert.deepEqual(presentation.jumpPoint(from, to, 0), from);
    assert.deepEqual(presentation.jumpPoint(from, to, 1), to);
    assert(Math.abs(presentation.jumpPoint(from, to, 0.5)[1] - ((from[1] + to[1]) / 2 + 4)) < 1e-9);
    assert.deepEqual(presentation.pickupBoxPoint(from, to, 0), from);

    assert(
      Math.hypot(
        ...presentation
          .pickupBoxPoint(from, to, 1)
          .map(/** 逐轴计算取箱终点与目标的偏差，供距离容差断言使用。 */ (v, i) => v - to[i]),
      ) < 1e-9,
    );

    assert.equal(presentation.pickupBoxPoint(from, to, 0.5)[1], to[1] + 3);

    const a = presentation.pickupBoxPoint(from, to, 0.5 - 1e-6),
      b = presentation.pickupBoxPoint(from, to, 0.5 + 1e-6);

    assert(
      Math.hypot(
        ...a.map(/** 逐轴计算取箱路径接缝两侧的差值，以检查位置连续性。 */ (v, i) => v - b[i]),
      ) < 0.0001,
    );

    assert.equal(presentation.interpolateYaw(179, -179, 0.5), 180);
  },
);

class FakeNode {
  /** 建立最小节点状态，供结账渲染测试观察位置、显隐和父子关系。 */
  constructor(name = 'node') {
    this.name = name;
    this.children = [];
    this.active = true;
    this.parent = null;
    this.worldPosition = { x: 0, y: 0, z: 0 };
    this.position = [0, 0, 0];
    this.scale = [1, 1, 1];
  }

  /** 模拟节点换父操作，确保同一子节点不会同时残留在两个父节点。 */
  addChild(node) {
    if (node.parent)
      node.parent.children = node.parent.children.filter(
        /** 从旧父节点移除待迁移的子节点，保留其余兄弟节点。 */
        (c) => c !== node,
      );

    this.children.push(node);
    node.parent = this;
  }

  /** 同时记录局部位置与测试用世界位置，供飞行路径断言读取。 */
  setPosition(...p) {
    this.position = p;
    this.worldPosition = { x: p[0], y: p[1], z: p[2] };
  }

  /** 记录欧拉旋转参数，让渲染器可在无引擎环境下更新朝向。 */
  setRotationFromEuler(...r) {
    this.rotation = Quat.fromEuler(new Quat(), ...r);
  }

  /** 记录四元数旋转，保留渲染器传入的姿态供测试检查。 */
  setRotation(q) {
    this.rotation = q;
  }

  /** 记录缩放结果，用于检查箱体出现及推车收起动画。 */
  setScale(...s) {
    this.scale = s;
  }

  /** 标记节点销毁并解除父子关系，供临时物件清理断言检查。 */
  destroy() {
    this.destroyed = true;

    if (this.parent)
      this.parent.children = this.parent.children.filter(
        /** 从父节点中剔除已销毁节点，保留有效兄弟节点。 */
        (c) => c !== this,
      );

    this.parent = null;
  }
}

/** 组装真实结账和角色渲染器，以最小节点替身验证游戏状态驱动的视觉流程。 */
function sceneFixture() {
  const require = createRequire(import.meta.url),
    harness = require('./helpers/rendering-harness.cjs');

  const { CheckoutRenderer } = harness.loadModule('rendering/CheckoutRenderer.ts');
  const { ActorRenderer } = harness.loadModule('rendering/ActorRenderer.ts');
  const assets = { checkoutData: original, presentation: body };

  const space = {
    root: new FakeNode('root'),
    /** 复制槽位坐标作为测试空间结果，避免测试替身意外修改输入数组。 */
    point: (id, p) => [...p],
    /** 复制槽位旋转作为测试空间结果，隔离资源姿态与渲染器修改。 */
    rotation: (id, q) => q.clone(),
  };

  const factory = {
    /** 生成可追踪显隐和销毁状态的商品节点替身。 */
    product: (name) => new FakeNode(name),
    /** 生成包含开箱和封箱子状态的原始包装箱替身。 */
    package: () => {
      const node = new FakeNode('original-package');

      node.openState = new FakeNode('open');
      node.closedState = new FakeNode('closed');

      return node;
    },
    /** 切换包装箱的开合显示，确保两种网格状态互斥。 */
    setPackageClosed: (node, closed) => {
      node.openState.active = !closed;
      node.closedState.active = closed;
    },
  };

  const actorRenderer = new ActorRenderer(assets, space, factory, {});
  const view = new CheckoutRenderer(assets, space, actorRenderer, factory);

  view.root = space.root;
  view.actors = actorRenderer.actors;
  view.actorPoint = actorRenderer.actorPoint.bind(actorRenderer);
  view.syncCheckouts = view.sync.bind(view);

  return view;
}

test(
  [
    'real Game checkout state drives SceneView through flights, original ',
    'sealed pickup, cash landing and cleanup',
  ].join(''),
  /** 验证真实结账依次驱动商品飞行、封箱取走、钞票落地及临时节点清理。 */
  () => {
    const game = new Game({ config: { maxCustomers: 0 } });

    game.teleport(5, -23.45);
    game.update(0.05);

    for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(game.unlock(id));

    game.teleport(-60, -50);
    const c = game._spawnCustomer();

    c.basket = ['tomato', 'egg', 'bread'];
    c.desired = 3;

    c.demand = c.basket.map(
      /** 把篮中商品转换为单件需求，以构造可完成的真实结账交易。 */
      (product) => ({ product, quantity: 1 }),
    );

    game._queue(c);
    const station = game.station('cashierA');

    c.x = station.queueSlots[0].x;
    c.z = station.queueSlots[0].z;
    c.path = [];

    const view = sceneFixture(),
      actor = { node: new FakeNode('customer'), yaw: c.yaw, trolley: null };

    view.root.addChild(actor.node);
    view.actors.set(c.id, actor);

    const sync =
      /** 同步顾客位置与朝向后刷新结账视觉，模拟一帧渲染。 */
      () => {
        actor.node.setPosition(c.x, 0, -c.z);
        actor.yaw = c.yaw;
        actor.node.setRotationFromEuler(0, 180 - (c.yaw * 180) / Math.PI, 0);
        view.syncCheckouts(game.state);
      };

    const tick =
      /** 以固定模拟步长推进交易和渲染，使阶段与飞行重叠断言稳定复现。 */
      (seconds) => {
        for (let i = 0; i < Math.round(seconds / 0.05); i++) {
          game.update(0.05);
          sync();
        }
      };

    assert(game._pay(station));
    sync();

    const v = view.checkoutVisuals.get(station.id),
      box = v.box;

    assert(box.openState.active);
    assert(!box.closedState.active);
    assert(Math.abs(box.scale[0]) < 1e-9);
    tick(0.55);
    assert.equal(station.checkout.packed, 1);
    assert.equal(v.items.size, 1);
    assert.deepEqual(presentation.visibleCustomerItems(c), ['tomato', 'egg']);
    const first = v.items.get(2);

    assert(first.node.active);
    tick(0.3);
    assert.equal(v.items.size, 2);

    assert(
      game.state.time - station.checkout.transfers[0].startedAt < 0.5,
      'two item flights overlap',
    );

    tick(0.6);
    assert.equal(station.checkout.phase, 'closing');
    assert(box.openState.active);
    tick(0.75);
    assert.equal(station.checkout.phase, 'pickup');
    assert(box.closedState.active);
    assert(!box.openState.active);

    assert(
      [...v.items.values()].every(
        /** 检查装箱飞行商品在取箱阶段均已隐藏，避免重复显示。 */
        (i) => !i.node.active,
      ),
    );

    assert.strictEqual(box.parent, view.root);
    tick(0.25);
    const centered = [0, ...body.anchors.customer.box.position.slice(1)];
    const target = view.actorPoint(actor, centered);

    assert(Math.abs(box.position[1] - (target[1] + 3)) < 1e-5);
    tick(0.25);
    assert.equal(station.checkout.phase, 'payment-wait');
    assert.strictEqual(box.parent, actor.node);
    assert.strictEqual(actor.package, box);
    assert.deepEqual(box.position, centered);
    tick(0.5);
    assert.equal(station.checkout.phase, 'cash-flight');
    assert.equal(view.cashFlightNotes.length, 8);
    assert.equal(view.cashFlightNotes[0].y, 1.9);

    assert.equal(
      station.checkout.cashFrom.y,
      3,
      'render uses original slot without changing payment snapshot or ledger',
    );

    assert.equal(game.state.cashPickups.length, 0);
    tick(0.35);
    assert.equal(view.cashFlightNotes.length, 0);
    assert.equal(game.state.cashPickups.length, 8);

    game.state.cashPickups.forEach(
      /** 逐张核对收款落点与原始现金堆叠槽位一致。 */
      (cash, i) => {
        const expected = presentation.cashArrivalSlot(station, i);

        assert.equal(cash.x, expected.x);
        assert.equal(cash.y, expected.y);
        assert.equal(cash.z, expected.z);
      },
    );

    tick(0.15);
    assert.equal(view.checkoutVisuals.size, 0);
    assert.strictEqual(actor.package, box);
    assert(!box.destroyed);

    assert(
      [...v.items.values()].every(
        /** 检查交易结束后每个临时商品节点均已销毁。 */
        (i) => i.node.destroyed,
      ),
    );

    assert.deepEqual(c.basket, ['tomato', 'egg', 'bread']);
    assert.equal(game.state.served, 1);
    assert.equal(game.state.checkoutRevenue, 8);
  },
);
