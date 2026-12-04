import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { Game } from './Game.ts';
import { videoWalletPlacement } from '../cocos-first/assets/scripts/VideoPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node } = require('./helpers/rendering-harness.cjs');
const { ActorRenderer } = loadModule('rendering/ActorRenderer.ts');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
const { PuffRenderer } = loadModule('rendering/PuffRenderer.ts');
const { SceneView } = loadModule('SceneView.ts');

/** 使用真实角色、工资与交接模块，空身体拓扑只隔离无关的GPU上传。 */
function fixture({ money = 20, saved } = {}) {
  const clips = {
    Idle_Happy: { frames: [[]], duration: 1 },
    Sit_Caught: { frames: [[]], duration: 1 },
  };

  const assets = {
    datasetRoot: 'mm/unity-egypt1201-video',
    sceneData: { characterScales: { player: 1.25, worker1: 1.1 } },
    characterData: {
      player: { clips, topology: [], bounds: [] },
      worker1: { clips, topology: [], bounds: [] },
    },
    presentation: {},
    gold: { gold: true },
    /** 记录共享程序网格，星点无需额外资源下载或真实GPU才能核对。 */
    mesh(geometry) {
      return geometry;
    },
  };

  const factory = {
    /** 保留实际产品身份，工资不能借用商品节点当作金币。 */
    product(name) {
      return new Node(name);
    },
    /** 所有工资飞币必须从已有金币工厂创建。 */
    currencyCoin() {
      return new Node('原金币');
    },
  };

  const space = { root: new Node('工资视觉验收世界') };
  const puffs = new PuffRenderer(assets, space);

  puffs.puffs = Array.from(
    { length: 32 },
    /** 复用与运行时相同的定长池，检查复工反馈不分配另一套效果节点。 */ () => ({
      node: new Node('已有反馈池'),
      life: 0,
    }),
  );

  const actors = new ActorRenderer(assets, space, factory, puffs);

  const transfer = new InteractionTransferRenderer(assets, space, factory, actors, {
    stock: new Map(),
  });

  const events = [];

  const view = {
    actorRenderer: actors,
    puffRenderer: puffs,
    interactionRenderer: transfer,
    carryDecayRenderer: {
      /** 工资视觉不触发背负衰减，此处仅保留真实SceneView的分发接口。 */
      feedback() {},
    },
  };

  const game = new Game({
    config: { maxCustomers: 0 },
    levelDefinition: { workerFatigue: {}, carryDecay: false, thief: false },
    /** 只有真实模拟事件可以触发飞币与复工特效，不从动画回调结算工资。 */
    onEvent(event) {
      events.push(event);
      SceneView.prototype.feedback.call(view, event);
    },
  });

  if (saved) assert(game.load(saved));
  else {
    Object.assign(game.state.player, { x: 10, y: 2.5, z: -8, yaw: 0.7, inventory: ['tomato'] });
    game.state.money = money;

    game.state.workers = [
      {
        id: 'wage-worker',
        jobId: 'shelf',
        visualRole: 'worker1',
        role: 'shelf',
        x: 12,
        y: 2.5,
        z: -8,
        yaw: 0,
        inventory: [],
      },
    ];
  }

  actors.sync(game.state, 0);
  transfer.sync(game.state);

  /** 按正式帧顺序推进工资、角色和交接，飞抵时刻始终由真实工资模块控制。 */
  const tick = () => {
    game.state.time += 0.05;
    game.workerFatigueSystem.update(0.05);
    transfer.beforeSync(game.state.time);
    actors.sync(game.state, 0.05);
    transfer.sync(game.state);
    puffs.update(0.05);
  };

  return { game, actors, transfer, puffs, tick, view, events };
}

/** 容许浮点矩阵尾差，逐轴核对实际飞币端点而非仅检查出现了金币节点。 */
function nearPoint(actual, expected) {
  assert.equal(actual.length, expected.length);

  for (let axis = 0; axis < expected.length; axis++)
    assert(Math.abs(actual[axis] - expected[axis]) < 1e-6);
}

/** 有物料、非单位模型比例及朝向下，支付仍从玩家真实背包最后一枚代表币开始。 */
test('工资从实际背包币片起飞，代表币正确映射金额且同一付款不重复', () => {
  const f = fixture({ money: 150 });
  const player = f.actors.actors.get('player');
  const coin = player.walletCoins.children.at(-1).worldPosition;

  const payment = {
    type: 'worker-wage-payment',
    paymentId: 'visible-source',
    sourceIndex: 149,
    startedAt: 0,
    arrivesAt: 0.35,
    arrivalSeconds: 0.35,
    from: { ...f.game.state.player, id: 'player', walletMoney: 150 },
    to: { ...f.game.state.workers[0] },
  };

  f.transfer.feedback(payment);
  f.transfer.feedback(payment);
  assert.equal(f.transfer.transfers.length, 1);
  nearPoint(Array.from(f.transfer.transfers[0].from.position), [coin.x, coin.y, coin.z]);
  assert.equal(f.transfer.transfers[0].destination.kind, 'body');
  assert.equal(f.transfer.transfers[0].goldCurrency, true);
});

/** 读档后钱包可能已经扣空且玩家移动，旧飞币必须继续从原背包快照出发。 */
test('重载在途工资仍保留原背包起点、朝向和高台高度，不退到底部或当前玩家处', () => {
  const f = fixture();
  const source = f.actors.actors.get('player').walletCoins.children[19].worldPosition;

  const payment = {
    id: 'restore-source',
    paymentId: 'restore-source',
    workerId: 'wage-worker',
    amount: 1,
    sourceIndex: 19,
    startedAt: 0,
    arrivesAt: 0.35,
    arrivalSeconds: 0.35,
    from: { ...f.game.state.player, id: 'player', walletMoney: 20 },
    to: { ...f.game.state.workers[0] },
  };

  f.game.state.workers[0].fatigue = { resting: true, payments: [payment] };
  f.game.state.money = 0;
  f.game.state.time = 0.2;
  Object.assign(f.game.state.player, { x: 40, y: 0, z: 15, yaw: 2 });
  f.transfer.beforeSync(0.2);
  f.actors.sync(f.game.state, 0);
  f.transfer.sync(f.game.state);

  assert.equal(f.transfer.transfers.length, 1);
  nearPoint(Array.from(f.transfer.transfers[0].from.position), [source.x, source.y, source.z]);

  assert(
    f.transfer.transfers[0].from.position[1] > 2.5 + videoWalletPlacement(0, true).position[1],
  );

  assert.equal(f.transfer.transfers[0].duration, 0.35);
  assert(f.transfer.transfers[0].progress > 0, '读档继续原飞行进度，不能从头重播');
});

/** 未创建角色视图时也用模型原比例和付款快照还原背包位置，避免从玩家脚下起飞。 */
test('角色尚未创建时工资后备起点仍在实际背包顶部', () => {
  const f = fixture();
  const coin = f.actors.actors.get('player').walletCoins.children[19].worldPosition;

  f.actors.actors.clear();

  f.transfer.feedback({
    type: 'worker-wage-payment',
    paymentId: 'no-actor-source',
    sourceIndex: 19,
    startedAt: 0,
    arrivalSeconds: 0.35,
    from: { ...f.game.state.player, id: 'player', walletMoney: 20 },
    to: { ...f.game.state.workers[0] },
  });

  nearPoint(Array.from(f.transfer.transfers[0].from.position), [coin.x, coin.y, coin.z]);
});

/** 仅最后一枚工资真正抵达发出复工事件，部分支付、途中读档及单枚到账均无提前特效。 */
test('实际末币到账才触发员工原位金色反馈，途中读档守恒且重复通知不叠播', () => {
  const initial = fixture();
  const worker = initial.game.state.workers[0];

  for (let cycle = 0; cycle < 10; cycle++) initial.game.workerFatigueSystem.recordCycle(worker);

  for (let frame = 0; frame < 100 && worker.fatigue.paid < 20; frame++) initial.tick();

  assert.equal(worker.fatigue.paid, 20);
  assert(worker.fatigue.arrived < 20);
  assert.equal(initial.puffs.puffCursor, 0);
  assert.equal(initial.actors.actors.get(worker.id).action, 'Sit_Caught');
  const restored = fixture({ saved: initial.game.serialize() });
  const loadedWorker = restored.game.state.workers[0];

  assert.equal(restored.puffs.puffCursor, 0);
  assert.equal(restored.actors.actors.get(worker.id).action, 'Sit_Caught');

  for (let frame = 0; frame < 20 && loadedWorker.fatigue.resting; frame++) restored.tick();

  assert.equal(loadedWorker.fatigue.arrived, 20);
  assert.equal(loadedWorker.fatigue.resting, false);
  assert.equal(restored.game.state.money, 0);
  assert.equal(restored.game.state.stats.workerWages, 20);
  assert.equal(restored.puffs.puffCursor, 0, '复工星环不占用容易被采收顶掉的普通烟雾池');

  const stars = restored.puffs.resumeStars.filter(
    /** 只读取本次实际激活的独立星点，不把未使用的池节点算成效果。 */ (star) => star.node.active,
  );

  assert.equal(stars.length, 12);

  assert(
    stars.every(
      /** 星点位于高台员工上半身及头侧，不再被脚边物件挡住。 */ (star) =>
        star.node.position.y >= 6.5,
    ),
  );

  const resumed = restored.events.find(
    /** 使用唯一真实复工事件检查表现去重。 */ (event) => event.type === 'worker-fatigue-resumed',
  );

  SceneView.prototype.feedback.call(restored.view, resumed);
  assert.equal(restored.puffs.resumeStars.length, 24, '复工仅使用固定小池，重复通知不增加节点');

  assert.equal(
    restored.puffs.resumeStars.filter(/** 重复通知不叠播星点。 */ (star) => star.node.active)
      .length,
    12,
  );

  const startingY = stars[0].node.position.y;

  for (let frame = 0; frame < 18; frame++) restored.tick();

  assert(
    stars.every(
      /** 接近一秒仍保持清晰可见，不能像原脚边烟雾提前消失。 */ (star) => star.node.active,
    ),
  );

  assert(stars[0].node.position.y > startingY + 1.5);
  assert(stars.every(/** 前一秒仍有接近原始大小的星点。 */ (star) => star.node.scale.x > 0.8));

  for (let burst = 0; burst < 64; burst++) restored.puffs.emitPuff(0, 0, 0);

  assert(
    stars.every(/** 繁忙采收不应覆盖复工效果，两个池互不抢节点。 */ (star) => star.node.active),
  );

  for (let frame = 0; frame < 10; frame++) restored.tick();

  assert(
    stars.every(
      /** 星点在一点二五秒后回收，不遗留常驻节点或改变员工站位。 */ (star) => !star.node.active,
    ),
  );
});
