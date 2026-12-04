import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';
import {
  WORKER_FATIGUE_DEFAULTS,
  validateWorkerFatigueDefinition,
} from '../cocos-first/assets/scripts/simulation/WorkerFatigueSystem.ts';

/** 使用独立工资配置隔离其它新机制，普通Game仍承担真实序列化、事件和钱包。 */
function fixture(workerFatigue = {}) {
  const events = [];

  let game;

  game = new Game({
    config: { maxCustomers: 0 },
    levelDefinition: { workerFatigue, carryDecay: false, thief: false },
    /** 记录交易时真实余额，验证每枚工资只在模拟层扣一次。 */
    onEvent: (e) => events.push({ ...e, moneyAfter: game?.state.money }),
  });

  return { game, events };
}

/** 建立无岗位白名单限制的普通员工，测试不需要创建额外设施或替代经营引擎。 */
function employee(game, id = 'fatigue-worker', x = 10, z = 10, role = 'shelf') {
  const worker = {
    id,
    jobId: id,
    name: id,
    role,
    x,
    y: 0,
    z,
    yaw: 0,
    inventory: [],
    capacity: 3,
    speed: 9,
    path: [],
    target: null,
    task: null,
  };

  game.state.workers.push(worker);

  return worker;
}

/** 共享模拟时钟按固定步长推进，锁控只阻止新付款，不改已在途交易。 */
function tick(game, seconds, locked = false) {
  for (let frame = 0; frame < Math.round(seconds / 0.05); frame++) {
    game.state.time += 0.05;
    game.workerFatigueSystem.update(0.05, locked);
  }
}

/** 完成十个明确不同的循环，模仿未来角色通过同一通用接口提交实际完成。 */
function exhaust(game, worker, start = 0) {
  for (let index = 1; index <= 10; index++)
    assert(game.workerFatigueSystem.recordCycle(worker, `${worker.id}:test-${start + index}`));
}

/** 九轮照常工作，第十轮结束立即停在原位置，停工不删除任何可能保留的物料。 */
test('所有角色共用十轮疲劳，原地停工且不会清空背包', () => {
  const { game } = fixture();
  const worker = employee(game, 'future-worker', 10, 10, 'future-role');

  for (let index = 1; index <= 9; index++)
    game.workerFatigueSystem.recordCycle(worker, `future-${index}`);

  assert.equal(game.workerFatigueSystem.isResting(worker), false);
  worker.path = [{ x: 20, z: 20 }];
  worker.target = { x: 20, z: 20 };
  worker.inventory = ['cotton'];
  game.workerFatigueSystem.recordCycle(worker, 'future-10');
  const state = game.workerFatigueSystem.state(worker);

  assert.equal(state.cycles, 10);
  assert.equal(state.totalCycles, 10);
  assert.equal(state.resting, true);
  assert.equal(worker.x, 10);
  assert.equal(worker.z, 10);
  assert.deepEqual(worker.path, []);
  assert.equal(worker.target, null);
  assert.deepEqual(worker.inventory, ['cotton']);
  assert.equal(game.workerFatigueSystem.recordCycle(worker, 'future-11'), false);
  assert.equal(state.totalCycles, 10);
});

/** 第九轮存档保持可工作，第十轮完成后才出现二十金币欠薪，不能因读档提前停工。 */
test('默认第九轮读档继续工作，第十轮才停工讨薪', () => {
  const original = fixture();
  const worker = employee(original.game);

  for (let cycle = 1; cycle <= 9; cycle++)
    assert(original.game.workerFatigueSystem.recordCycle(worker, `prior-${cycle}`));

  const restored = fixture();

  assert(restored.game.load(original.game.serialize()));
  const loaded = restored.game.state.workers[0];

  assert.equal(loaded.fatigue.cycles, 9);
  assert.equal(loaded.fatigue.resting, false);
  restored.game.state.money = 20;
  Object.assign(restored.game.state.player, { x: loaded.x, y: loaded.y, z: loaded.z });
  tick(restored.game, 1);
  assert.equal(restored.game.state.money, 20);
  assert(restored.game.workerFatigueSystem.recordCycle(loaded, 'tenth'));
  assert.equal(loaded.fatigue.cycles, 10);
  assert.equal(loaded.fatigue.resting, true);
  assert.equal(loaded.fatigue.wage, 20);
});

/** 老阈值已产生的部分工资不作废，补清二十枚后按新的十轮周期工作。 */
test('旧五轮欠薪迁移不退款或免薪，结清后接十轮新周期', () => {
  const original = fixture({ cyclesPerPayment: 5 });
  const worker = employee(original.game);

  for (let cycle = 1; cycle <= 5; cycle++)
    original.game.workerFatigueSystem.recordCycle(worker, `old-${cycle}`);

  Object.assign(original.game.state.player, { x: worker.x, y: worker.y, z: worker.z });
  original.game.state.money = 7;
  tick(original.game, 3);
  assert.equal(worker.fatigue.paid, 7);
  assert.equal(worker.fatigue.arrived, 7);
  const restored = fixture();

  assert(restored.game.load(original.game.serialize()));
  const loaded = restored.game.state.workers[0];

  assert.equal(loaded.fatigue.resting, true);
  assert.equal(loaded.fatigue.cycles, 5);
  assert.equal(loaded.fatigue.paid, 7);
  restored.game.state.money = 13;
  tick(restored.game, 2);
  assert.equal(restored.game.state.money, 0);
  assert.equal(restored.game.state.stats.workerWages, 20);
  assert.equal(loaded.fatigue.resting, false);
  assert.equal(loaded.fatigue.cycles, 0);

  for (let cycle = 1; cycle <= 9; cycle++)
    assert(restored.game.workerFatigueSystem.recordCycle(loaded, `new-${cycle}`));

  assert.equal(loaded.fatigue.resting, false);
  assert(restored.game.workerFatigueSystem.recordCycle(loaded, 'new-10'));
  assert.equal(loaded.fatigue.resting, true);
  assert.equal(loaded.fatigue.totalCycles, 15);
});

/** 工资逐枚扣背包，二十枚已扣仍需等待最后一枚抵达，不提前跑第十一轮。 */
test('二十工资逐枚交易且最后一枚抵达后才恢复十轮', () => {
  const { game, events } = fixture();
  const worker = employee(game);

  exhaust(game, worker);
  Object.assign(game.state.player, { x: worker.x, y: worker.y, z: worker.z });
  game.state.money = 20;
  tick(game, 0.4);
  assert.equal(game.state.money, 20, '连续驻留不足0.45秒不得扣工资');
  tick(game, 0.05);
  assert.equal(game.state.money, 19);
  tick(game, 1.9);
  const state = game.workerFatigueSystem.state(worker);

  const payments = events.filter(
    /** 每枚扣款必须对应唯一真实支付事件。 */ (e) => e.type === 'worker-wage-payment',
  );

  assert.equal(state.paid, 20);
  assert(state.arrived < 20);
  assert.equal(state.resting, true);
  assert.equal(game.state.money, 0);
  assert.equal(game.state.stats.workerWages, 20);
  assert.equal(game.state.stats.upgradeSpent, 0, '工资不计入建设支出');
  assert.equal(payments.length, 20);
  assert.equal(new Set(payments.map(/** 稳定币ID不得重用。 */ (p) => p.paymentId)).size, 20);

  assert(
    payments.every(
      /** 每个事件只代表一枚从玩家背包到员工的金币。 */ (p) =>
        p.amount === 1 && p.from.id === 'player' && p.to.id === worker.id,
    ),
  );

  assert.equal(payments[0].sourceIndex, 19);
  assert.equal(payments.at(-1).sourceIndex, 0);

  assert(
    payments.every(
      /** 飞行时长与模拟到账时刻保持一致。 */ (p) =>
        Math.abs(p.arrivesAt - p.startedAt - 0.35) < 1e-8,
    ),
  );

  tick(game, 0.3);
  assert.equal(state.resting, true);
  tick(game, 0.05);
  assert.equal(state.arrived, 20);
  assert.equal(state.resting, false);
  assert.equal(state.cycles, 0);
  assert.equal(state.totalCycles, 10);
  assert.equal(state.payments.length, 0);
  assert(game.workerFatigueSystem.recordCycle(worker, 'paid-next-cycle'));
  assert.equal(state.cycles, 1);
});

/** 员工自己的部分工资与冷却随正式存档保留，不能因为走近另一人就串款或重置欠款。 */
test('两名员工部分支付和读档相互独立，付款总额守恒', () => {
  const { game } = fixture();
  const first = employee(game, 'first', 10, 10);
  const second = employee(game, 'second', 30, 10);

  exhaust(game, first);
  exhaust(game, second);
  Object.assign(game.state.player, { x: first.x, y: 0, z: first.z });
  game.state.money = 7;
  tick(game, 3);
  assert.equal(first.fatigue.paid, 7);
  assert.equal(first.fatigue.arrived, 7);
  assert.equal(second.fatigue.paid, 0);
  const restored = fixture();

  assert(restored.game.load(game.serialize()));

  const a = restored.game.state.workers.find(
    /** 找到读档保留的第一位员工。 */ (w) => w.id === 'first',
  );

  const b = restored.game.state.workers.find(
    /** 找到第二位独立欠薪员工。 */ (w) => w.id === 'second',
  );

  assert.equal(a.fatigue.paid, 7);
  assert.equal(a.fatigue.resting, true);
  restored.game.state.money = 20;
  Object.assign(restored.game.state.player, { x: b.x, y: 0, z: b.z });
  tick(restored.game, 2.7);
  assert.equal(b.fatigue.resting, false);
  assert.equal(a.fatigue.paid, 7);
  assert.equal(a.fatigue.resting, true);
  restored.game.state.money = 13;
  Object.assign(restored.game.state.player, { x: a.x, y: 0, z: a.z });
  tick(restored.game, 2);
  assert.equal(a.fatigue.resting, false);
  assert.equal(restored.game.state.money, 0);
  assert.equal(restored.game.state.stats.workerWages, 40);
});

/** 途中读档恢复原币ID和剩余时长，不因为重新进入员工范围再次扣这二十枚工资。 */
test('最后工资币仍在途中时重载，到账一次且不重复扣款', () => {
  const { game, events } = fixture();
  const worker = employee(game);

  exhaust(game, worker);
  Object.assign(game.state.player, { x: worker.x, y: 0, z: worker.z });
  game.state.money = 20;
  tick(game, 2.35);
  assert.equal(worker.fatigue.paid, 20);
  assert(worker.fatigue.payments.length > 0);
  const before = structuredClone(worker.fatigue.payments);
  const loaded = fixture();

  assert(loaded.game.load(game.serialize()));
  const restored = loaded.game.state.workers[0];

  assert.deepEqual(restored.fatigue.payments, before);
  tick(loaded.game, 0.3);
  assert.equal(restored.fatigue.resting, true);
  tick(loaded.game, 0.05);
  assert.equal(restored.fatigue.resting, false);
  assert.equal(loaded.game.state.money, 0);
  assert.equal(loaded.game.state.stats.workerWages, 20);

  assert.equal(
    loaded.events.filter(
      /** 恢复在途只生成到账事件，不再生成扣款交易。 */ (e) => e.type === 'worker-wage-payment',
    ).length,
    0,
  );

  assert.equal(
    events.filter(/** 原局恰好提交二十枚。 */ (e) => e.type === 'worker-wage-payment').length,
    20,
  );
});

/** 已在途的工资可以在锁控中抵达，锁控和暂停都不能继续自动扣新钱。 */
test('锁控不扣新币且重算驻留，暂停冻结原有工资进度', () => {
  const { game } = fixture();
  const worker = employee(game);

  exhaust(game, worker);
  Object.assign(game.state.player, { x: worker.x, y: 0, z: worker.z });
  game.state.money = 20;
  tick(game, 5, true);
  assert.equal(game.state.money, 20);
  assert.equal(worker.fatigue.dwell, 0);
  tick(game, 0.45);
  assert.equal(game.state.money, 19);
  game.state.paused = true;
  const paused = JSON.stringify(worker.fatigue);

  game.workerFatigueSystem.update(10);
  assert.equal(JSON.stringify(worker.fatigue), paused);
  assert.equal(game.state.money, 19);
  game.state.paused = false;
  tick(game, 0.35, true);
  assert.equal(worker.fatigue.arrived, 1);
  assert.equal(game.state.money, 19);
  tick(game, 0.4);
  assert.equal(game.state.money, 19);
  tick(game, 0.05);
  assert.equal(game.state.money, 18);
});

/** 靠近只在进入范围时说话，再次进入受个人冷却限制，不按停留帧数刷屏。 */
test('员工近身台词有独立接近冷却，离开再进不会跳过冷却', () => {
  const { game, events } = fixture();
  const worker = employee(game);

  exhaust(game, worker);
  Object.assign(game.state.player, { x: worker.x + 5, y: 0, z: worker.z });
  tick(game, 1);

  assert.equal(
    events.filter(/** 第一次进入只说一次。 */ (e) => e.type === 'worker-wage-request').length,
    1,
  );

  game.state.player.x = worker.x + 7;
  tick(game, 0.05);
  game.state.player.x = worker.x + 5;
  tick(game, 3.1);

  assert.equal(
    events.filter(
      /** 未再次离开进入不会在冷却结束时自动刷话。 */ (e) => e.type === 'worker-wage-request',
    ).length,
    1,
  );

  game.state.player.x = worker.x + 7;
  tick(game, 0.05);
  game.state.player.x = worker.x + 5;
  tick(game, 0.05);

  const requests = events.filter(
    /** 第二次合法接近重新说话。 */ (e) => e.type === 'worker-wage-request',
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[1].text, '给我金币。。。');
  assert.equal(worker.fatigue.paid, 0, '说话范围比付币范围大，不能隔远扣款');
});

/** 两位员工站近时只给最近一位付币，另一位保留自己的欠款，不并发扣双份工资。 */
test('近身支付只选最近休息员工并分别计算连续驻留', () => {
  const { game } = fixture();
  const first = employee(game, 'first', 10, 10);
  const second = employee(game, 'second', 10.2, 10);

  exhaust(game, first);
  exhaust(game, second);
  Object.assign(game.state.player, { x: first.x, y: 0, z: first.z });
  game.state.money = 40;
  tick(game, 0.45);
  assert.equal(first.fatigue.paid, 1);
  assert.equal(second.fatigue.paid, 0);
  game.state.player.x = second.x;
  tick(game, 0.45);
  assert.equal(first.fatigue.paid, 1);
  assert.equal(second.fatigue.paid, 1);
  assert.equal(game.state.money, 38);
});

/** 工资接口去重跨轮次保留，未来岗位和新加入员工也无需配置白名单。 */
test('完整周期ID持久去重，新员工与未来角色自动初始化', () => {
  const { game } = fixture();
  const first = employee(game);

  assert(game.workerFatigueSystem.recordCycle(first, 'same-id'));
  assert(game.workerFatigueSystem.recordCycle(first, 'other-id'));
  assert.equal(game.workerFatigueSystem.recordCycle(first, 'same-id'), false);
  const added = employee(game, 'new-future-role', 30, 10, 'future-brewer');

  tick(game, 0.05);
  assert.equal(added.fatigue.cycles, 0);
  assert(game.workerFatigueSystem.recordCycle(added, 'same-id'));
  assert.equal(added.fatigue.cycles, 1);
  const loaded = fixture();

  assert(loaded.game.load(game.serialize()));

  assert.equal(
    loaded.game.workerFatigueSystem.recordCycle(loaded.game.state.workers[0], 'same-id'),
    false,
  );

  assert.equal(loaded.game.state.workers[0].fatigue.totalCycles, 2);
});

/** 最后棉花input回调中的存档保留待完成交易，读档后只补计一次完整批次。 */
test('已交出最后物料但尚未计循环的中断能恢复，不丢第十轮停工', () => {
  const { game } = fixture();
  const worker = employee(game, 'mower-interrupted', 10, 10, 'mower');

  for (let i = 0; i < 9; i++) game.workerFatigueSystem.recordCycle(worker, `prior-${i}`);

  worker.inventory = ['cotton'];
  game.workerFatigueSystem.beginCycle(worker);
  game.workerFatigueSystem.expectCycleCompletion(worker, 'cotton');
  worker.inventory.shift();
  const loaded = fixture();

  assert(loaded.game.load(game.serialize()));
  tick(loaded.game, 0.05);
  const restored = loaded.game.state.workers[0];

  assert.equal(restored.fatigue.cycles, 10);
  assert.equal(restored.fatigue.totalCycles, 10);
  assert.equal(restored.fatigue.resting, true);
  assert.equal(restored.fatigue.pendingCycleCompletion, false);
  tick(loaded.game, 3);
  assert.equal(restored.fatigue.totalCycles, 10);
});

/** 独立章节继承同一工资定义，旧APK默认和显式false均不创建或推进疲劳状态。 */
test('视频派生章节默认继承，旧关和显式false完全隔离', () => {
  const video = JSON.parse(
    fs.readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  delete video.workerFatigue;
  video.datasetRoot = 'mm/unity-egypt1201-video-chapter2';
  const derived = new Game({ levelDefinition: video });

  assert.deepEqual(derived.workerFatigueSystem.definition, WORKER_FATIGUE_DEFAULTS);
  assert.equal(derived.workerFatigueSystem.definition.cyclesPerPayment, 10);
  assert.equal(derived.workerFatigueSystem.definition.wage, 20);

  for (const game of [new Game(), fixture(false).game]) {
    const worker = employee(game);
    const before = JSON.stringify(worker);

    assert.equal(game.workerFatigueSystem.state(worker), undefined);
    assert.equal(game.workerFatigueSystem.recordCycle(worker, 'disabled'), false);
    tick(game, 3);
    assert.equal(JSON.stringify(worker), before);
  }
});

/** 作者可以省略默认值，但无效轮数、价格、范围和时长必须由正式配置校验拒绝。 */
test('疲劳工资配置校验拒绝非整数价格与非法范围时长', () => {
  validateWorkerFatigueDefinition({});
  validateWorkerFatigueDefinition(false);

  for (const values of [
    { wage: 0 },
    { wage: 1.5 },
    { cyclesPerPayment: 0 },
    { cyclesPerPayment: Infinity },
    { payRadius: -1 },
    { speechRadius: 0 },
    { payInterval: 0 },
    { arrivalSeconds: NaN },
    { payDwell: -1 },
    { speechCooldown: -1 },
  ])
    assert.throws(
      /** 正式校验不能靠运行时忽略字段消除错误配置。 */
      () => validateWorkerFatigueDefinition(values),
      /workerFatigue/,
    );
});
