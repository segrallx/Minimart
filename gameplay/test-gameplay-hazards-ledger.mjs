import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';

const source = JSON.parse(
  readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 诊断只缩短风险计时并注入明确本金；三套系统仍走正式Game顺序，不作为自然节拍证据。 */
function fixture({ startingMoney = 25, issued, saveOnEscape = false } = {}) {
  const definition = structuredClone(source);

  definition.startingMoney = startingMoney;
  definition.initialCash = [];
  definition.playerSpawn = { x: -60, y: 0, z: -30 };

  definition.jobs.push({
    id: 'ledger-worker',
    name: '组合账本诊断员工',
    role: 'shelf',
    x: 70,
    y: 0,
    z: -30,
    cost: 1,
    requires: [],
    spawnPoint: { x: 70, y: 0, z: -30 },
    sourceStations: [],
    targetStations: [],
  });

  definition.workerFatigue = {
    cyclesPerPayment: 5,
    wage: 20,
    payDwell: 0.05,
    payInterval: 0.05,
    arrivalSeconds: 1,
  };

  definition.carryDecay = {
    holdSeconds: 5,
    warningSeconds: 1,
    dropInterval: 0.5,
    dropLifetime: 0.2,
  };

  definition.thief = {
    spawnPoint: { x: 16, y: 0, z: 40 },
    entryPoint: { x: 16, y: 0, z: 36 },
    patrolBounds: { minX: 0, maxX: 72, minZ: 0, maxZ: 40 },
    firstSpawnSeconds: 8,
    respawnMinSeconds: 60,
    respawnMaxSeconds: 60,
    requiredStageId: 'build-145',
    requiredJobId: 'ledger-worker',
    maxLoot: 20,
    stealInterval: 0.05,
    walkSpeed: 24,
    noticeRadius: 6,
    catchRadius: 0.05,
    dropInterval: 0.2,
    pickupRadius: 1,
    pickupInterval: 0.05,
    wanderSeconds: 60,
    surpriseSeconds: 0.1,
    fleeSeconds: 1,
    fleeSpeed: 2,
  };

  const f = { issued: issued ?? startingMoney, events: [], escapeSave: null };

  f.game = new Game({
    levelDefinition: definition,
    /** 保存正式交易与烟雾事件当场的存档，复核回调读档也不会重扣或重复丢损失。 */
    onEvent: (event) => {
      f.events.push(event);

      if (saveOnEscape && event.type === 'thief-escaped') f.escapeSave = f.game.serialize();
    },
  });

  return f;
}

/** 通过正式招聘落地工厂建立诊断岗位，周期统一提交，空目标避免额外经营收入。 */
function restingEmployee(f) {
  assert(f.game._applyHire('ledger-worker'));

  const worker = f.game.state.workers.find(
    /** 诊断只跳过岗位建设费用，员工实体仍由正式招聘实现创建并可合法读档。 */
    (entry) => entry.jobId === 'ledger-worker',
  );

  for (let cycle = 1; cycle <= 5; cycle++)
    f.game.workerFatigueSystem.recordCycle(worker, 'diagnostic-cycle-' + cycle);

  assert.equal(worker.fatigue.resting, true);

  return worker;
}

/** 工资已经扣出钱包便计为支出，在途不再加一遍；偷走未逃的背币仍属于风险中的资产。 */
function wealth(game) {
  const state = game.state;

  return (
    state.money +
    state.cashPickups.reduce(
      /** 原金币与小偷掉币均读取实际面额，不按可见网格数量计算。 */
      (sum, coin) => sum + coin.value,
      0,
    ) +
    (state.thieves || []).reduce(
      /** 小偷尚未离场的持有额不是永久损失。 */ (sum, thief) => sum + thief.money,
      0,
    ) +
    (state.stats.workerWages || 0) +
    (state.carryDecay?.lostMoney || 0) +
    (state.thief?.escapedLoss || 0)
  );
}

/** 每帧只调用正式门面，所有工资、落地收款、小偷和过期损失都须共享同一钱包。 */
function step(f, frames = 1) {
  for (let frame = 0; frame < frames; frame++) {
    f.game.update(0.05);
    assert.equal(wealth(f.game), f.issued, '组合钱款守恒，time=' + f.game.state.time);
  }
}

/** 用真实事件状态寻找阶段，不改内部phase或把模拟时间直接跳到结果。 */
function until(f, predicate, message, frames = 2400) {
  for (let frame = 0; frame < frames && !predicate(); frame++) step(f);

  assert(predicate(), message);
}

/** 本夹具追加款是明确诊断注资，进入正式落地金币而非直接增加钱包。 */
function issue(f, amount) {
  f.issued += amount;
  f.game._spawnCash(amount, f.game.station('u145'));
  assert.equal(wealth(f.game), f.issued);
}

/** 先经真实收款拿到新币，再走到员工旁投工资，用不同取得时刻检验FIFO交互。 */
function payWithOldAndNewMoney(f, worker) {
  until(
    f,
    /** 先保留一秒旧本金年龄，再生成后一批新币。 */ () => f.game.state.time >= 1,
    '等待本金变老',
  );

  issue(f, 10);
  const point = f.game.station('u145').cashApproachPoint;

  f.game.teleport(point.x, point.z);

  until(
    f,
    /** 正式CashSystem必须把十枚新币全部收入钱包。 */ () => f.game.state.money === 35,
    '收取诊断新币',
  );

  f.game.teleport(worker.x, worker.z);

  until(
    f,
    /** 必须逐枚实际扣满二十工资，最后一枚尚在途中时才保存。 */ () => worker.fatigue.paid === 20,
    '付二十工资',
  );

  assert(worker.fatigue.payments.length > 0);
  assert.equal(worker.fatigue.resting, true);
  assert.equal(f.game.state.money, 15);
  assert.equal(f.game.state.stats.workerWages, 20);
}

/** 工资飞行读档只续交旧交易，剩余老币按原年龄到期，后收的币不会被一起提前丢掉。 */
test('正式Game工资与过期共享FIFO，途中读档不重扣且余币原龄掉落', () => {
  const f = fixture();
  const worker = restingEmployee(f);

  payWithOldAndNewMoney(f, worker);
  const payments = structuredClone(worker.fatigue.payments);
  const resumed = fixture({ issued: f.issued });

  assert(resumed.game.load(f.game.serialize()));
  const restored = resumed.game.state.workers[0];

  assert.deepEqual(restored.fatigue.payments, payments);
  assert.equal(wealth(resumed.game), 35);

  until(
    resumed,
    /** 旧工资币抵达后才复工，不再出现新扣款。 */ () => !restored.fatigue.resting,
    '工资到账复工',
  );

  assert.equal(resumed.game.state.money, 15);
  assert.equal(resumed.game.state.stats.workerWages, 20);

  assert.equal(
    resumed.events.filter(
      /** 读档续飞不重新支付。 */ (event) => event.type === 'worker-wage-payment',
    ).length,
    0,
  );

  until(
    resumed,
    /** 只观察正式时钟进入五秒警告阶段。 */ () => resumed.game.state.time >= 5,
    '旧币警告',
  );

  assert.equal(resumed.game.carryDecaySystem.warning.cash, 5);

  until(
    resumed,
    /** 六秒时只能有一枚旧金币损失。 */ () => resumed.game.state.carryDecay.lostMoney === 1,
    '首枚旧币过期',
  );

  assert.equal(resumed.game.state.money, 14);
  assert.equal(resumed.game.carryDecaySystem.warning.cash, 4);
  assert.equal(wealth(resumed.game), 35);
});

/** 同局实际发工资、衰减、偷取、掉币与拾回，拾回的钱是新取得批次而不是恢复已过期年龄。 */
test('三系统同局逐帧守恒，拾回小偷币重新计龄，超时只损失余款', () => {
  const f = fixture();
  const worker = restingEmployee(f);

  payWithOldAndNewMoney(f, worker);

  until(
    f,
    /** 让旧钱包通过正式衰减先丢掉一枚。 */ () => f.game.state.carryDecay.lostMoney === 1,
    '旧背币开始掉落',
  );

  issue(f, 20);

  until(
    f,
    /** 小偷必须正式走入并逐枚偷到全部真实未领收入。 */ () =>
      f.game.state.thieves?.[0]?.phase === 'wander',
    '小偷完成盗取',
  );

  const thief = f.game.state.thieves[0];

  assert.equal(thief.money, 20);
  assert.equal(f.game.thiefSystem.state.stolen, 20);

  until(
    f,
    /** 在未发现的小偷巡游期让旧钱包自然耗尽，隔离拾回金币的新取得年龄。 */ () =>
      f.game.state.money === 0,
    '旧钱包全部到期',
  );

  assert.equal(f.game.state.carryDecay.lostMoney, 15);
  f.game.teleport(thief.x + 5, thief.z);

  until(
    f,
    /** 玩家真实接近后才受惊，不手动切换逃跑状态。 */ () => thief.phase === 'surprised',
    '发现小偷',
  );

  f.game.teleport(70, -30);

  until(
    f,
    /** 逃跑时沿路真实生成可拾回金币。 */ () =>
      f.game.state.cashPickups.some(
        /** 不把祭台未领收入或背负过期表现当成可拾回追逐金币。 */
        (coin) => coin.source === 'thief-drop',
      ),
    '小偷开始掉币',
  );

  const coin = f.game.state.cashPickups.find(
    /** 先挑一枚已经生成但尚未被领取的真实追逐金币。 */ (entry) => entry.source === 'thief-drop',
  );

  while (f.game.state.time - coin.droppedAt < 0.25) step(f);

  f.game.teleport(coin.x, coin.z);

  until(
    f,
    /** 正式ThiefSystem领取并发coin-collected，触发CarryDecay观察收入。 */ () =>
      f.game.thiefSystem.state.recovered >= 1,
    '拾回首枚追逐金币',
  );

  assert.equal(f.game.carryDecaySystem.warning.cash, 0);

  const received = f.game.state.carryDecay.lots.filter(
    /** 已过期的旧钱包已清空，当前金币批次只能来自刚刚追回。 */ (lot) => lot.product === 'cash',
  );

  assert(received.length > 0);

  assert(
    received.every(
      /** 拾回时写入当前取得时间，不继承最早本金时刻。 */ (lot) =>
        f.game.state.time - lot.receivedAt < 0.1,
    ),
  );

  f.game.teleport(70, -30);

  until(
    f,
    /** 原逃跑截止时间后记录一次永久余款损失。 */ () => f.game.thiefSystem.state.escaped === 1,
    '小偷超时离开',
  );

  const escapedLoss = f.game.thiefSystem.state.escapedLoss;
  const recovered = f.game.thiefSystem.state.recovered;

  assert(escapedLoss > 0);
  assert.equal(f.game.thiefSystem.state.dropped + escapedLoss, 20);
  assert.equal(wealth(f.game), 55);
  const loaded = fixture({ issued: f.issued });

  assert(loaded.game.load(f.game.serialize()));

  until(
    loaded,
    /** 等追回的新币也按新年龄到期，不能因读档免于损失或反复损失。 */ () =>
      loaded.game.state.money === 0,
    '追回金币自己的计时到期',
  );

  assert.equal(loaded.game.state.carryDecay.lostMoney, 15 + recovered);
  assert.equal(loaded.game.thiefSystem.state.escapedLoss, escapedLoss);
  assert.equal(loaded.game.thiefSystem.state.escaped, 1);
  assert.equal(wealth(loaded.game), 55);
});

/** 在丢余款事件回调当场保存也须原子提交，恢复时不能再丢同一名小偷的余额。 */
test('逃跑事件回调中的正式存档不会重复计永久损失', () => {
  const f = fixture({ startingMoney: 0, saveOnEscape: true });

  restingEmployee(f);
  issue(f, 20);

  until(
    f,
    /** 同样经历门口进入与实际逐枚取币。 */ () => f.game.state.thieves?.[0]?.phase === 'wander',
    '小偷真实背币',
  );

  const thief = f.game.state.thieves[0];

  f.game.teleport(thief.x + 5, thief.z);

  until(
    f,
    /** 触发受惊后撤离，不在追逐中顺手拾走诊断余款。 */ () => thief.phase === 'surprised',
    '小偷受惊',
  );

  f.game.teleport(70, -30);
  until(f, /** 保存发生在正式escaped回调而非帧末安全点。 */ () => !!f.escapeSave, '逃跑事件内保存');
  const loaded = fixture({ startingMoney: 0, issued: f.issued });

  assert(loaded.game.load(f.escapeSave));
  assert.equal(wealth(loaded.game), 20, '回调快照不能同时保留小偷背币和同额永久损失');
  const loss = loaded.game.thiefSystem.state.escapedLoss;

  step(loaded, 30);
  assert.equal(loaded.game.thiefSystem.state.escapedLoss, loss);
  assert.equal(loaded.game.thiefSystem.state.escaped, 1);
  assert.equal(wealth(loaded.game), 20);
});
