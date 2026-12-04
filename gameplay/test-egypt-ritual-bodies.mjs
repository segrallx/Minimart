import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';
import { validateRitualDefinition } from '../cocos-first/assets/scripts/simulation/RitualSystem.ts';

const source = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 夹具只明确初始布库存和操作员位置，尸体必须由正式配送系统到达，不在更新中补库存。 */
function fixture({ initial = 2, stock = 0, preloaded = true, operator = false, cap = true } = {}) {
  const definition = structuredClone(source);

  // 本夹具隔离尸体或金币容量状态机；新增风险组合由正式三系统浏览器验收覆盖。
  definition.workerFatigue = false;
  definition.carryDecay = false;
  definition.thief = false;
  const events = [];

  definition.ritual.bodySupply = { capacity: 3, initial };
  definition.ritual.firstBodyLoaded = preloaded;

  if (!cap) delete definition.ritual.cashCapacity;

  const game = new Game({
    levelDefinition: definition,
    /** 记录真实配送和消费事件，用稳定ID检查读档是否重复入库。 */
    onEvent: (event) => events.push(event),
  });

  game.station('u11').stock = stock;
  Object.assign(game.state.player, operator ? game.station('u145').usePoint : { x: 0, y: 0, z: 0 });

  return { game, events };
}

/** 只推进祭祀模拟，避免站在台上的测试操作员自动领取金币掩盖MAX边界。 */
function tick(game, seconds) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    game.state.time += 0.05;
    game.ritualSystem.update(0.05);
    conserved(game);
  }
}

/** 预载体与队列分开守恒，入库前的单车货物不提前记为已送达库存。 */
function conserved(game) {
  const definition = game.levelDefinition.ritual;
  const state = game.ritualSystem.state;
  const initial = definition.bodySupply.initial + (definition.firstBodyLoaded === false ? 0 : 1);

  assert(Number.isInteger(state.queuedBodies));
  assert(state.queuedBodies >= 0 && state.queuedBodies <= definition.bodySupply.capacity);
  assert(Number.isInteger(state.bodyDelivered) && state.bodyDelivered >= 0);
  assert(Number.isInteger(state.bodyConsumed) && state.bodyConsumed >= 0);

  assert.equal(
    initial + state.bodyDelivered,
    state.queuedBodies + (state.bodyPreloadedAvailable ? 1 : 0) + state.bodyConsumed,
  );

  assert(state.bodyDelivery.progress >= 0 && state.bodyDelivery.progress <= 1);
}

/** 首具预载对象算一次真实消费但不占队列，下一单必须从队列中明确减去一具。 */
test('预载尸体与真实队列分别消费，棺材离场不会把库存重置成三', () => {
  const { game } = fixture({ stock: 4, operator: true });
  const state = game.ritualSystem.state;

  assert.equal(state.queuedBodies, 2);
  assert.equal(state.bodyPreloadedAvailable, true);
  tick(game, 0.05);
  assert.equal(state.bodyConsumed, 1);
  assert.equal(state.bodyPreloadedAvailable, false);
  assert.equal(state.queuedBodies, 2);
  assert.equal(game.station('u11').stock, 2);

  for (let frame = 0; frame < 200 && !state.dispatched; frame++) tick(game, 0.05);

  assert.equal(state.dispatched, 1);
  assert.equal(state.queuedBodies, 2, '首棺离场不能凭空补满第三具');
  tick(game, 0.05);
  assert.equal(state.bodyConsumed, 2);
  assert.equal(state.queuedBodies, 1);
  assert.equal(state.phase, 'load-body');
  assert.equal(game.station('u11').stock, 0);
  conserved(game);
});

/** 空仓即使有布和员工也不能加工，配送必须真实经过完整5.2秒再变成可消费库存。 */
test('空仓暂停服务，单车按常规5.2秒到货后才扣尸体和布', () => {
  const { game, events } = fixture({ initial: 0, stock: 5, preloaded: false, operator: true });
  const state = game.ritualSystem.state;

  assert(Math.abs(game.ritualSystem.bodyDeliverySeconds - 5.2) < 1e-8);
  tick(game, 0.05);
  assert.equal(state.bodyDelivery.active, true);
  assert.equal(state.bodyDelivery.progress, 0);
  tick(game, 5.15);
  assert.equal(state.phase, 'idle');
  assert.equal(state.bodyConsumed, 0);
  assert.equal(state.bodyDelivered, 0);
  assert.equal(game.station('u11').stock, 5);
  tick(game, 0.05);
  assert.equal(state.bodyDelivered, 1);
  assert.equal(state.bodyConsumed, 1);
  assert.equal(state.queuedBodies, 0);
  assert.equal(game.station('u11').stock, 3);
  assert.equal(state.phase, 'load-body');

  const departure = events.find(
    /** 定位首辆真实出发事件。 */ (e) => e.type === 'ritual-body-depart',
  );

  const arrival = events.find(
    /** 定位同辆车第一次真正入库。 */ (e) => e.type === 'ritual-body-arrived',
  );

  assert.equal(departure.deliveryId, arrival.deliveryId);
  assert(Math.abs(arrival.time - departure.time - 5.2) < 1e-8);
  assert.equal(arrival.queuedBodies, 1, '事件先记录真实到货，再由同帧开单消耗');
  assert.equal(state.bodyDelivery.sequence, 2, '空仓持续存在缺口时只派下一辆，不瞬间补三具');
});

/** 首单包裹快慢不影响常规供应速率，仓库满三具后没有继续循环派车的隐藏库存。 */
test('初始缺一先运入，满仓停止派车且首单时长不改变运输率', () => {
  const { game, events } = fixture();

  game.levelDefinition.ritual.firstWrapSeconds = 0.2;
  assert(Math.abs(game.ritualSystem.bodyDeliverySeconds - 5.2) < 1e-8);
  tick(game, 0.05);
  tick(game, 5.2);
  assert.equal(game.ritualSystem.state.queuedBodies, 3);
  assert.equal(game.ritualSystem.state.bodyDelivery.active, false);
  tick(game, 60);
  assert.equal(game.ritualSystem.state.bodyDelivered, 1);

  assert.equal(
    events.filter(/** 满仓后不应再有北门出车。 */ (e) => e.type === 'ritual-body-depart').length,
    1,
  );

  assert.equal(
    events.filter(/** 一辆到货只入库一次。 */ (e) => e.type === 'ritual-body-arrived').length,
    1,
  );
});

/** 正式序列化保留在途ID和已用秒数；恢复只走剩余路程，不重发或多入库一具。 */
test('车辆途中和到货后的存档恢复都不重复入库', () => {
  const { game } = fixture();

  tick(game, 0.05);
  tick(game, 2);
  const before = structuredClone(game.ritualSystem.state.bodyDelivery);
  const restored = fixture();

  assert(restored.game.load(game.serialize()));
  assert.deepEqual(restored.game.ritualSystem.state.bodyDelivery, before);
  tick(restored.game, 3.15);
  assert.equal(restored.game.ritualSystem.state.bodyDelivered, 0);
  tick(restored.game, 0.05);
  assert.equal(restored.game.ritualSystem.state.bodyDelivered, 1);
  assert.equal(restored.game.ritualSystem.state.queuedBodies, 3);

  const arrivals = restored.events.filter(
    /** 用稳定配送ID排除重载重新生成另一单的假到货。 */ (e) => e.type === 'ritual-body-arrived',
  );

  assert.equal(arrivals.length, 1);
  assert.equal(arrivals[0].deliveryId, 'body-delivery-1');
  const afterArrival = fixture();

  assert(afterArrival.game.load(restored.game.serialize()));
  tick(afterArrival.game, 30);
  assert.equal(afterArrival.game.ritualSystem.state.bodyDelivered, 1);
  assert.equal(afterArrival.game.ritualSystem.state.queuedBodies, 3);

  assert.equal(
    afterArrival.events.filter(
      /** 满仓到货档不重复播放入库交易。 */ (e) => e.type === 'ritual-body-arrived',
    ).length,
    0,
  );
});

/** 正常员工连做三十余单仍有真实供给，单车间隔不快于常规消费周期，库存逐帧守恒。 */
test('常规配送匹配员工持续消费，没有队列负数或无限补满', () => {
  const { game, events } = fixture({ stock: 100, cap: false });
  const altar = game.station('u145');

  game.state.workers.push({
    id: 'body-fixture-worker',
    role: 'cashier',
    jobId: 'worker-4',
    cashierStationId: altar.id,
    ...altar.staffPoint,
    yaw: 0,
    inventory: [],
    task: null,
  });

  tick(game, 180);
  const state = game.ritualSystem.state;

  const arrivals = events.filter(
    /** 只测实际到达，不把每帧progress采样当作新的供货。 */ (e) => e.type === 'ritual-body-arrived',
  );

  assert(state.bodyConsumed >= 30);
  assert(state.bodyDelivered >= 30);
  assert.equal(state.bodyConsumed, state.sequence);
  assert(state.dispatched >= 30);
  assert.equal(game.station('u11').stock, 100 - state.sequence * 2, '每具实际开单尸体都消耗两卷布');

  for (let index = 1; index < arrivals.length; index++)
    assert(arrivals[index].time - arrivals[index - 1].time >= 5.2 - 1e-8);

  assert.equal(
    new Set(arrivals.map(/** 每辆车只能贡献一次入库。 */ (e) => e.deliveryId)).size,
    arrivals.length,
  );

  conserved(game);
});

/** MAX不新派车，已经上路的一具仍正常落到最后一个空位，随后有界等待。 */
test('金币MAX阻止新派车但在途完成不会丢货或溢出三具', () => {
  const stopped = fixture();

  stopped.game._spawnCash(300, stopped.game.station('u145'));
  tick(stopped.game, 30);
  assert.equal(stopped.game.ritualSystem.state.queuedBodies, 2);
  assert.equal(stopped.game.ritualSystem.state.bodyDelivery.sequence, 0);
  const incoming = fixture();

  tick(incoming.game, 0.05);
  incoming.game._spawnCash(300, incoming.game.station('u145'));
  tick(incoming.game, 5.2);
  assert.equal(incoming.game.ritualSystem.state.queuedBodies, 3);
  assert.equal(incoming.game.ritualSystem.state.bodyDelivered, 1);
  assert.equal(incoming.game.ritualSystem.state.bodyDelivery.active, false);
  tick(incoming.game, 30);
  assert.equal(incoming.game.ritualSystem.state.bodyDelivery.sequence, 1);
  assert.equal(incoming.game.ritualSystem.pendingCash, 300);
});

/** 新功能接旧档时保留原队列、已消费首体和历史数量，不回到初始2+1也不强补三具。 */
test('旧档迁入真实库存不重新赠送预载体或重置仓库', () => {
  const { game } = fixture();
  const state = game.ritualSystem.state;

  Object.assign(state, { sequence: 4, completed: 4, dispatched: 4, queuedBodies: 2 });

  for (const key of ['bodyDelivery', 'bodyDelivered', 'bodyConsumed', 'bodyPreloadedAvailable'])
    delete state[key];

  const loaded = fixture();

  assert(loaded.game.load(game.serialize()));
  assert.equal(loaded.game.ritualSystem.state.queuedBodies, 2);
  assert.equal(loaded.game.ritualSystem.state.bodyPreloadedAvailable, false);
  assert.equal(loaded.game.ritualSystem.state.bodyConsumed, 4);
  assert.equal(loaded.game.ritualSystem.state.bodyDelivered, 3);
  tick(loaded.game, 0.05);
  assert.equal(loaded.game.ritualSystem.state.queuedBodies, 2);
  assert.equal(loaded.game.ritualSystem.state.bodyDelivery.progress, 0);
  conserved(loaded.game);
});

/** 校验直接覆盖与原生编译共同读取的定义，非法库存或没有路线必须明确失败。 */
test('尸体供应配置拒绝负库存、超容量、非整数和缺失作者路线', () => {
  for (const bodySupply of [
    { capacity: 0, initial: 0 },
    { capacity: 3, initial: -1 },
    { capacity: 3, initial: 4 },
    { capacity: 3, initial: 1.5 },
    { capacity: Infinity, initial: 2 },
  ]) {
    const definition = structuredClone(source);

    definition.ritual.bodySupply = bodySupply;

    assert.throws(
      /** 原定义入口和Game构造都必须拒绝同一非法场内库存。 */
      () => validateRitualDefinition(definition.ritual),
      /bodySupply/,
    );

    assert.throws(
      /** 统一关卡校验也不能放过非法作者配置。 */
      () => new Game({ levelDefinition: definition }),
      /bodySupply/,
    );
  }

  for (const bodyDeliveryRoute of [
    undefined,
    [],
    [{ x: 1, z: 2 }],
    [
      { x: 1, z: 2 },
      { x: NaN, z: 3 },
    ],
  ]) {
    const definition = structuredClone(source);

    definition.ritual.bodySupply = { capacity: 3, initial: 2 };
    definition.ritual.bodyDeliveryRoute = bodyDeliveryRoute;

    assert.throws(
      /** 运行不能以无路径加库存替代作者运入动画。 */
      () => new Game({ levelDefinition: definition }),
      /bodyDeliveryRoute/,
    );
  }
});
