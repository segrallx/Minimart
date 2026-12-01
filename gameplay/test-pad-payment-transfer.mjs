import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { Game, createDefaultLevelDefinition } from './Game.ts';
import {
  INTERACTION_TIMING,
  PLAYER_CASH_SLOT,
  PAD_CASH_TARGET,
  transferPosition,
  transferProgress,
  transferScale,
} from '../cocos-first/assets/scripts/InteractionPresentation.ts';
import {
  characterRootPosition,
  carriedPlacement,
} from '../cocos-first/assets/scripts/CharacterPresentation.ts';
import { transformPoint } from '../cocos-first/assets/scripts/CheckoutPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');
const { SceneView } = loadModule('SceneView.ts');
const bindings = new Map();

const markerBindings = {
  getSourceNode: /** 本组只编辑地贴，不替换原场景物件。 */ () => null,
  getMarkerNode: /** 按建造或招聘唯一键返回可编辑地贴节点。 */ (id, kind) =>
    bindings.get(kind === 'hire' ? 'job:' + id : id) || null,
};

const scene = new Node('pad payment fixture');
const view = new SceneView(scene, markerBindings);

await view.load();
await view.loadCharacters();
await view.loadProps();
await view.loadAccessories();

/** 将引擎向量复制为普通数组，避免持有可变坐标对象。 */
function point(vector) {
  return [vector.x, vector.y, vector.z];
}

/** 比较三维点或向量，容忍浮点矩阵计算的微小差异。 */
function near(actual, expected, tolerance = 0.0001) {
  assert(
    Math.hypot(
      ...actual.map(/** 逐坐标比较实际与期望偏移。 */ (value, index) => value - expected[index]),
    ) < tolerance,
    `${actual} != ${expected}`,
  );
}

/** 建立真实付款上下文，只在夹具中预置解锁前置，付款仍走原业务入口。 */
function paymentFixture(id, isJob = false, cost) {
  view.interactionRenderer.clear();
  const definition = createDefaultLevelDefinition();

  definition.initialUnlockedStages = definition.stages
    .filter(/** 仅保留当前目标地贴未开放，以隔离候选选择。 */ (stage) => isJob || stage.id !== id)
    .map(/** 提取已经开放的地贴标识。 */ (stage) => stage.id);

  const target = (isJob ? definition.jobs : definition.stages).find(
    /** 查找本次测试实际支付的原关卡配置。 */ (pad) => pad.id === id,
  );

  if (cost !== undefined) target.cost = cost;

  const game = new Game({ config: { maxCustomers: 0 }, levelDefinition: definition });
  const events = [];

  game.state.initialCash = [];
  game.state.money = 100;
  Object.assign(game.state.player, { x: target.x, y: 0.3, z: target.z, yaw: 0.8, moving: false });

  game.onEvent = /** 保留真实付款事件并通过SceneView完整反馈入口启动纸币表现。 */ (event) => {
    events.push(event);
    view.feedback(event);
  };

  game.state.time = 20;
  view.sync(game.state, game);

  for (
    let frame = 0;
    frame < 20 &&
    !events.some(
      /** 首张纸币产生后立即结束业务推进，隔离一次真实扣款。 */ (event) =>
        event.type === 'expansion-payment',
    );
    frame++
  ) {
    game.state.time += 0.05;
    game._updateExpansionPads(0.05);
  }

  const event = events.find(
    /** 取出业务系统实际发出的单张付款事件，不能用手造事件替代。 */ (event) =>
      event.type === 'expansion-payment',
  );

  assert(event);
  view.sync(game.state, game);

  return { game, event, target, transfer: view.interactionRenderer.transfers[0] };
}

/** 捕获付款相关资金和进度，确保动画播放不能推进任何经营数值。 */
function businessSnapshot(game) {
  return JSON.stringify({
    money: game.state.money,
    spent: game.state.stats.upgradeSpent,
    expansionPaid: game.state.expansionPaid,
    jobPaid: game.state.jobPaid,
    stages: game.state.unlockedStages,
    hires: game.state.hired,
  });
}

test(
  'actual build, hire and expansion payments fly one original bill for .45 seconds without changing finance',
  /** 验证三类真实地贴付款都有独立纸币，持续时长、起点及资金保持原业务结果。 */ () => {
    for (const [id, isJob] of [
      ['tomato2', false],
      ['cashierA', true],
      ['tile2', false],
    ]) {
      bindings.clear();
      const { game, event, target, transfer } = paymentFixture(id, isJob);
      const business = businessSnapshot(game);

      assert(Number.isInteger(event.amount) && event.amount > 0);
      assert.equal(game.state.money, 100 - event.amount);
      assert.equal(game.state[isJob ? 'jobPaid' : 'expansionPaid'][id], event.amount);
      assert.equal(event.to.kind, isJob ? 'hire' : 'build');
      assert.equal(transfer.kind, 'payment');
      assert.equal(transfer.product, 'cash');
      assert.equal(transfer.startedAt, event.time);
      assert.equal(transfer.duration, INTERACTION_TIMING.payment);

      near(
        point(transfer.node.position),
        transformPoint(
          PLAYER_CASH_SLOT,
          characterRootPosition({ ...event.from, role: 'player' }),
          180 - (event.from.yaw * 180) / Math.PI,
        ),
      );

      near(transfer.destination.fallback.position, [target.x, (target.y || 0) - 1, -target.z]);
      near(transfer.jumpVector, [0, 8, 0]);

      assert.equal(
        transferProgress('payment', 0.1125, 0.45),
        0.25,
        'cash uses explicit Linear ease',
      );

      assert.equal(transferScale('payment', 0.1), 1, 'no pickup pulse or shrink');
      game.state.time = event.time + transfer.duration / 4;
      view.sync(game.state, game);

      near(
        point(transfer.node.position),
        transferPosition(
          transfer.from.position,
          transfer.destination.fallback.position,
          0.25,
          [0, 8, 0],
        ),
      );

      const expectedRotation = Quat.multiply(
        new Quat(),
        Quat.fromEuler(new Quat(), 90, 90, 0),
        transfer.from.rotation,
      );

      for (const axis of ['x', 'y', 'z', 'w'])
        assert(Math.abs(transfer.node.rotation[axis] - expectedRotation[axis]) < 0.0001);

      assert.equal(transfer.node.scale.x, 1);
      game.state.time = event.time + transfer.duration + 0.001;
      view.sync(game.state, game);
      assert.equal(view.interactionRenderer.activeCount, 0);
      assert.equal(businessSnapshot(game), business, 'animation never double-charges or unlocks');
    }
  },
);

test(
  'edited pad complete world TRS maps native local target and jump vector once',
  /** 验证旋转与非均匀缩放地贴使用完整世界矩阵，不把落点简化为世界地面减一。 */ () => {
    bindings.clear();
    const pad = new Node('edited tomato payment pad');

    scene.addChild(pad);
    pad.setRTS(Quat.fromEuler(new Quat(), 35, 63, 12), new Vec3(34, 4, 20), new Vec3(2, 3, 4));
    bindings.set('tomato2', pad);
    const { transfer } = paymentFixture('tomato2');
    const expected = Vec3.transformMat4(new Vec3(), new Vec3(...PAD_CASH_TARGET), pad.worldMatrix);
    const origin = Vec3.transformMat4(new Vec3(), new Vec3(), pad.worldMatrix);
    const apex = Vec3.transformMat4(new Vec3(), new Vec3(0, 8, 0), pad.worldMatrix);

    near(transfer.destination.fallback.position, point(expected));
    near(transfer.jumpVector, [apex.x - origin.x, apex.y - origin.y, apex.z - origin.z]);
    near(transfer.from.scale, [1, 1, 1]);
    near(point(transfer.node.scale), [1, 1, 1]);
    pad.destroy();
    bindings.clear();
  },
);

test(
  'last payment completes the pad only after landing and keeps its original player cash slot',
  /** 验证尾款落地才解锁，移动玩家不会使已发出的纸币重新追踪起点。 */ () => {
    const { game, event, transfer } = paymentFixture('tomato2', false, 1);
    const business = businessSnapshot(game);
    const source = [...transfer.from.position];

    assert(!game.state.unlockedStages.includes('tomato2'));
    assert.equal(transfer.destination.kind, 'pad');
    game.state.player.x += 20;
    game.state.player.yaw += 1;
    game.state.time = event.time + 0.1;
    view.sync(game.state, game);
    near(transfer.from.position, source);
    assert(transfer.node.active);
    game.state.time = event.time + 0.451;
    view.sync(game.state, game);
    assert.equal(view.interactionRenderer.activeCount, 0);
    assert.equal(businessSnapshot(game), business);
    game.update(0, { controlsLocked: true });
    assert(game.state.unlockedStages.includes('tomato2'));
    assert.equal(game.state.money, 99);
    assert.equal(game.state.padCashInFlight.length, 0);
  },
);

test(
  'missing customer actor fallback includes original half-unit StickmanParent offset once',
  /** 验证顾客节点尚未创建时持物后备点保留共同父层偏移，不影响玩家或重复平移。 */ () => {
    const renderer = view.interactionRenderer;

    const customer = {
      id: 'unrendered-customer',
      role: 'customer',
      x: 12,
      y: 0.4,
      z: 24,
      yaw: 1.2,
      desired: 1,
    };

    const placement = carriedPlacement(view.assets.presentation, 'customer', 0, false);
    const pose = renderer.actorPose(customer, 0);

    near(
      pose.position,
      transformPoint(
        placement.position,
        characterRootPosition(customer),
        180 - (customer.yaw * 180) / Math.PI,
      ),
    );

    const withoutOffset = transformPoint(
      placement.position,
      [customer.x, customer.y, -customer.z],
      180 - (customer.yaw * 180) / Math.PI,
    );

    assert(
      Math.abs(
        Math.hypot(pose.position[0] - withoutOffset[0], pose.position[2] - withoutOffset[2]) - 0.5,
      ) < 0.0001,
    );

    const player = { ...customer, id: 'unrendered-player', role: 'player' };

    near(characterRootPosition(player), [player.x, player.y, -player.z]);
    view.destroy();
  },
);
