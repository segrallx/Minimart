import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { Game } from './Game.ts';

const videoSource = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 视频夹具显式保留五轮诊断阈值，隔离完整工作交易；正式默认十轮由共享疲劳专项覆盖。 */
function videoGame() {
  const definition = structuredClone(videoSource);

  definition.workerFatigue = { cyclesPerPayment: 5 };
  definition.carryDecay = false;
  definition.thief = false;

  return new Game({ levelDefinition: definition });
}

/** 普通店显式启用五轮诊断阈值，按原版正式开局完成收银所需设施。 */
function checkoutGame() {
  const game = new Game({
    config: { maxCustomers: 0 },
    levelDefinition: { workerFatigue: { cyclesPerPayment: 5 }, carryDecay: false, thief: false },
  });

  game.teleport(5, -23.45);
  game.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(game.unlock(id));

  game.teleport(-60, -50);
  assert(game._applyHire('cashierA'));

  const worker = game.state.workers.find(
    /** 读取正式岗位工厂实例而非另造收银员。 */ (w) => w.jobId === 'cashierA',
  );

  const station = game.station('cashierA');

  Object.assign(worker, station.staffPoint || station.usePoint);

  return game;
}

/** 有限步数内只推进正常Game.update，避免通过直改阶段来伪造完成周期。 */
function until(game, predicate, maxFrames = 2400) {
  for (let frame = 0; frame < maxFrames && !predicate(); frame++) game.update(0.05);

  assert(predicate(), '真实更新应在有限时间内达到工作检查点');
}

/** 创建真实顾客和队列槽，仅指定本单携带的一件商品。 */
function queued(game) {
  const customer = game._spawnCustomer();

  customer.basket = ['tomato'];
  customer.demand = [{ product: 'tomato', quantity: 1 }];
  game._queue(customer);
  const station = game.station('cashierA');
  const slot = station.queueSlots[station.queue.indexOf(customer.id)];

  Object.assign(customer, { x: slot.x, z: slot.z, path: [] });

  return { customer, station };
}

/** 单批投料的测试准备只提供初始随身原料，实际转移仍走正式_act。 */
function cottonBatch(game, worker, amount) {
  const loom = game.station('u140');

  Object.assign(worker, loom.inputPoint);
  worker.y = game.groundSurfaces.heightAt(worker);
  worker.inventory = Array(amount).fill('cotton');
  worker.capacity = amount;
  worker.mowDeliveryStationId = loom.id;
  worker.mowDropClock = 0;
}

/** 直接调用现有单批搬运入口精确覆盖逐件边界，不绕过实际input交易。 */
function deliverCotton(game, worker) {
  return game.ritualSystem.deliverMowerCotton(worker, 0.05, [game.station('u142')]);
}

/** 搬运员真正取十五件、分五趟走完后应在地面交付点空包停工，逐件stock不能提前计轮。 */
test('shelf员工真实移动五趟，最后一件交完才记周期并原地休息', () => {
  const game = videoGame();
  const loom = game.station('u140');
  const supply = game.station('u11');

  game.teleport(0, 0);
  loom.stock = 15;
  assert(game._applyHire('worker-3'));

  const worker = game.state.workers.find(
    /** 使用当前视频运输员职责与原出生点。 */ (w) => w.jobId === 'worker-3',
  );

  worker.capacity = 3;
  const start = { x: worker.x, z: worker.z };
  const stocks = [];

  game.onEvent = /** 保存事件提交时的数量和周期，拒绝逐件卸货都算完整一趟。 */ (event) => {
    if (event.type === 'stock' && event.from.id === worker.id)
      stocks.push({
        bag: worker.inventory.length,
        cycles: worker.fatigue.cycles,
        resting: worker.fatigue.resting,
      });
  };

  until(
    game,
    /** 只有真实第五次整批交付才能触发休息。 */ () => game.workerFatigueSystem.isResting(worker),
  );

  assert(Math.hypot(worker.x - start.x, worker.z - start.z) > 1, '员工必须实际移动');
  assert.equal(stocks.length, 15);

  for (let index = 0; index < stocks.length; index++) {
    assert.equal(stocks[index].bag, 2 - (index % 3));
    assert.equal(stocks[index].cycles, Math.floor((index + 1) / 3));
    assert.equal(stocks[index].resting, index === 14);
  }

  assert.equal(worker.fatigue.totalCycles, 5);
  assert.equal(supply.stock, 15);
  assert.equal(loom.stock, 0);
  assert.deepEqual(worker.inventory, []);
  assert.deepEqual(worker.path, []);
  assert.equal(worker.target, null);
  assert.equal(worker.task, null);
  const stopped = { x: worker.x, z: worker.z };

  for (let frame = 0; frame < 100; frame++) game.update(0.05);

  assert.deepEqual({ x: worker.x, z: worker.z }, stopped);
  assert.equal(supply.stock, 15);
  assert.equal(worker.fatigue.totalCycles, 5);
});

/** feed也共用整趟计数，满入口保留半包等待，不得把失败交付或每件输入算成一轮。 */
test('feed逐件交付与满入口等待只在整包交完后累计一次', () => {
  const game = videoGame();
  const loom = game.station('u140');

  const worker = {
    id: 'fatigue-feed',
    jobId: 'future-feed',
    role: 'feed',
    x: 2,
    y: 0,
    z: 1,
    inventory: [],
    yaw: 0,
    speed: 9,
    capacity: 2,
    task: null,
    path: [],
    target: null,
  };

  game.state.workers.push(worker);
  const before = loom.inputs.cotton;

  for (let trip = 0; trip < 5; trip++) {
    worker.inventory = ['cotton', 'cotton'];
    worker.delivery = { id: loom.id, point: loom.inputPoint };
    worker.task = { phase: 'deliver', point: loom.inputPoint, dest: loom.id, product: 'cotton' };
    game.workerFatigueSystem.beginCycle(worker);
    const capacity = loom.inputCapacity;

    if (trip === 2) {
      loom.inputCapacity = loom.inputs.cotton;
      game.workerAI.deliver(worker, worker.task);
      assert.equal(worker.inventory.length, 2);
      assert.equal(worker.fatigue.cycles, trip);
      loom.inputCapacity = capacity;
    }

    game.workerAI.deliver(worker, worker.task);
    assert.equal(worker.inventory.length, 1);
    assert.equal(worker.fatigue.cycles, trip);
    game.workerAI.deliver(worker, worker.task);
    assert.equal(worker.inventory.length, 0);
    assert.equal(worker.fatigue.cycles, trip + 1);
  }

  assert.equal(loom.inputs.cotton, before + 10);
  assert.equal(worker.fatigue.resting, true);
  assert.equal(worker.fatigue.totalCycles, 5);
  assert.deepEqual(worker.path, []);
  assert.equal(worker.target, null);
});

/** 棉田工每次实际投一株，整批三株送完才记一轮，五批结束不再继续挥割。 */
test('mower完整五批真实input才停工，不按每株或每刀累计', () => {
  const game = videoGame();

  assert(game._applyHire('cotton-mower'));

  const worker = game.state.workers.find(
    /** 真实割棉岗位沿用当前来源和织布机目标。 */ (w) => w.jobId === 'cotton-mower',
  );

  const events = [];

  game.onEvent = /** 只记录真实input事件，避免把worker动画通知当作入机。 */ (e) => {
    if (e.type === 'input' && e.from.id === worker.id) events.push(e.type);
  };

  for (let batch = 0; batch < 5; batch++) {
    cottonBatch(game, worker, 3);

    for (let item = 0; item < 3; item++) {
      deliverCotton(game, worker);
      assert.equal(worker.inventory.length, 2 - item);
      assert.equal(worker.fatigue.cycles, batch + (item === 2 ? 1 : 0));
    }
  }

  assert.equal(events.length, 15);
  assert.equal(worker.fatigue.resting, true);
  assert.equal(worker.fatigue.totalCycles, 5);
  assert.deepEqual(worker.inventory, []);
  assert.equal(worker.mowDeliveryStationId, null);
  const input = game.station('u140').inputs.cotton;
  const position = { x: worker.x, z: worker.z };

  game.ritualSystem.updateMower(worker, 1);
  assert.equal(game.station('u140').inputs.cotton, input);
  assert.deepEqual({ x: worker.x, z: worker.z }, position);
});

/** 祭台员工出第五份收益时尚未完成第五轮，必须等金棺真正送走才休息。 */
test('祭台第五棺真正dispatched才停，玩家可接替且不增加员工周期', () => {
  const game = videoGame();
  const altar = game.station('u145');

  game.teleport(0, 0);
  game.station('u11').stock = 20;
  assert(game._applyHire('worker-4'));

  const worker = game.state.workers.find(
    /** 绑定真实祭台服务岗位。 */ (w) => w.jobId === 'worker-4',
  );

  Object.assign(worker, altar.staffPoint || altar.usePoint);

  until(
    game,
    /** 第五份收益已经生成，但最后一棺仍在运送。 */ () => game.state.ritual?.completed === 5,
  );

  assert.equal(game.state.ritual.dispatched, 4);
  assert.equal(worker.fatigue.cycles, 4);
  assert.equal(worker.fatigue.resting, false);
  until(game, /** 真实最后一段运棺完成后才进入第五轮休息。 */ () => worker.fatigue.resting);
  assert.equal(game.state.ritual.dispatched, 5);
  const stopped = { x: worker.x, z: worker.z };

  for (let frame = 0; frame < 80; frame++) game.update(0.05);

  assert.equal(game.state.ritual.dispatched, 5);
  assert.deepEqual({ x: worker.x, z: worker.z }, stopped);
  game.moveTo(altar.usePoint.x, altar.usePoint.z);

  until(
    game,
    /** 玩家只用正常走路和驻留接替被休息员工让出的祭台。 */ () =>
      game.state.ritual.dispatched === 6,
  );

  assert.equal(game.state.ritual.operatorId, 'player');
  assert.equal(worker.fatigue.cycles, 5);
  assert.equal(worker.fatigue.totalCycles, 5);
  assert.equal(worker.fatigue.resting, true);
});

/** 普通收银保存本单实际操作者，最终完成回调才记一轮，玩家自办不占员工额度。 */
test('checkout记录启动员工，五单最终完成才停且玩家手动结算不计员工', () => {
  const game = checkoutGame();

  const worker = game.state.workers.find(
    /** 正式普通首店收银岗位。 */ (w) => w.jobId === 'cashierA',
  );

  for (let cycle = 0; cycle < 5; cycle++) {
    const { station } = queued(game);

    game.update(0.05);
    assert.equal(station.checkout.operatorId, worker.id);
    assert(station.checkout.fatigueCycleId);

    until(
      game,
      /** 钱已进入付款阶段也不能提前算完整一单。 */ () => station.checkout?.phase === 'cash-flight',
    );

    assert.equal(worker.fatigue.cycles, cycle);
    until(game, /** 等正式checkout-complete清理本单。 */ () => !station.checkout);
    assert.equal(worker.fatigue.cycles, cycle + 1);
  }

  assert.equal(worker.fatigue.resting, true);
  const { station } = queued(game);

  assert.equal(game.checkoutSystem.pay(station, worker.id), false, '休息员工不能启动第六单');
  assert(game._pay(station), '玩家仍能手动接替普通收银');
  assert.equal(station.checkout.operatorId, undefined);
  until(game, /** 玩家完成第六笔真实服务后不追加员工周期。 */ () => !station.checkout);
  assert.equal(worker.fatigue.cycles, 5);
  assert.equal(worker.fatigue.totalCycles, 5);
});

/** 最后一件stock通知内存档必须已经记录第五轮，恢复后空包早退不能漏掉停工或多记一轮。 */
test('shelf最后一件stock回调保存的第五轮停工可直接恢复', () => {
  const game = videoGame();
  const supply = game.station('u11');

  assert(game._applyHire('worker-3'));

  const worker = game.state.workers.find(
    /** 使用可被正式存档重绑的岗位实例。 */ (w) => w.jobId === 'worker-3',
  );

  let saved;

  game.onEvent = /** 在最后一次stock事件同步保存，覆盖业务提交和表现通知的边界。 */ (event) => {
    if (event.type === 'stock' && event.from.id === worker.id && worker.fatigue.cycles === 5)
      saved = game.serialize();
  };

  for (let trip = 0; trip < 5; trip++) {
    worker.inventory = ['cloth', 'cloth'];
    worker.delivery = { id: supply.id, point: supply.usePoint };
    worker.task = { phase: 'deliver', point: supply.usePoint, dest: supply.id, product: 'cloth' };
    game.workerFatigueSystem.beginCycle(worker);
    game.workerAI.deliver(worker, worker.task);
    game.workerAI.deliver(worker, worker.task);
  }

  assert(saved);
  const loaded = videoGame();

  assert(loaded.load(saved));

  const restored = loaded.state.workers.find(
    /** 按稳定员工ID读取恢复后的独立账本。 */ (w) => w.id === worker.id,
  );

  assert.equal(restored.fatigue.cycles, 5);
  assert.equal(restored.fatigue.totalCycles, 5);
  assert.equal(restored.fatigue.resting, true);
  assert.deepEqual(restored.inventory, []);

  for (let frame = 0; frame < 60; frame++) loaded.update(0.05);

  assert.equal(restored.fatigue.totalCycles, 5);
  assert.equal(loaded.station(supply.id).stock, 10);
});

/** 最后一份input回调发生在mower收尾之前，保存的待计标志应在恢复后补记一次而非漏记。 */
test('mower末份input事件途中存档恢复补记第五批且不再投出原料', () => {
  const game = videoGame();

  assert(game._applyHire('cotton-mower'));

  const worker = game.state.workers.find(
    /** 复用正式割棉岗位和织布机输入绑定。 */ (w) => w.jobId === 'cotton-mower',
  );

  for (let batch = 0; batch < 4; batch++) {
    cottonBatch(game, worker, 2);
    deliverCotton(game, worker);
    deliverCotton(game, worker);
  }

  assert.equal(worker.fatigue.cycles, 4);
  let saved;

  game.onEvent = /** 在_act已经清空背包但整批收尾尚未执行时保存。 */ (event) => {
    if (event.type === 'input' && event.from.id === worker.id && !worker.inventory.length)
      saved = game.serialize();
  };

  cottonBatch(game, worker, 2);
  deliverCotton(game, worker);
  deliverCotton(game, worker);
  assert(saved);

  const snapshot = JSON.parse(saved).state.workers.find(
    /** 核对保存帧确实处于待计完成边界。 */ (w) => w.id === worker.id,
  );

  assert.equal(snapshot.fatigue.cycles, 4);
  assert.equal(snapshot.fatigue.pendingCycleCompletion, true);
  assert.equal(snapshot.fatigue.pendingProduct, 'cotton');
  assert.deepEqual(snapshot.inventory, []);
  const loaded = videoGame();
  const events = [];

  assert(loaded.load(saved));

  loaded.onEvent = /** 恢复期间不允许再发同批input，也不能重复完成周期。 */ (event) =>
    events.push(event.type);

  const restored = loaded.state.workers.find(
    /** 读取重建后的真实员工对象。 */ (w) => w.id === worker.id,
  );

  loaded.update(0.05);
  assert.equal(restored.fatigue.cycles, 5);
  assert.equal(restored.fatigue.totalCycles, 5);
  assert.equal(restored.fatigue.resting, true);
  assert.equal(restored.fatigue.pendingCycleCompletion, false);
  assert.equal(restored.fatigue.activeCycleId, null);

  for (let frame = 0; frame < 80; frame++) loaded.update(0.05);

  assert.equal(
    events.filter(/** 实际入机不能在读档恢复时重播交易。 */ (type) => type === 'input').length,
    0,
  );

  assert.equal(
    events.filter(/** 待计周期只补一次。 */ (type) => type === 'worker-cycle-complete').length,
    1,
  );

  assert.equal(
    events.filter(/** 第五批恢复只触发一次罢工。 */ (type) => type === 'worker-fatigue-rest')
      .length,
    1,
  );

  assert.equal(restored.fatigue.totalCycles, 5);
});

/** 员工第五单在付款飞行途中存档，恢复后仍归原员工且最终完成只计一次。 */
test('checkout第五单途中及完成回调存档不会丢失操作者或重复计周期', () => {
  const game = checkoutGame();

  const worker = game.state.workers.find(
    /** 取得将进行第五单的原收银员。 */ (w) => w.jobId === 'cashierA',
  );

  for (let cycle = 0; cycle < 4; cycle++) {
    const { station } = queued(game);

    game.update(0.05);
    until(game, /** 前四单均由完整生命周期真实结束。 */ () => !station.checkout);
  }

  const { station } = queued(game);

  game.update(0.05);
  const cycleId = station.checkout.fatigueCycleId;

  until(game, /** 在现金尚飞行时留下中间存档。 */ () => station.checkout?.phase === 'cash-flight');
  assert.equal(worker.fatigue.cycles, 4);
  assert.equal(station.checkout.operatorId, worker.id);
  const loaded = checkoutGame();

  assert(loaded.load(game.serialize()));

  const restored = loaded.state.workers.find(
    /** 不能按附近员工猜本单归属。 */ (w) => w.id === worker.id,
  );

  const restoredStation = loaded.station(station.id);

  assert.equal(restoredStation.checkout.operatorId, worker.id);
  assert.equal(restoredStation.checkout.fatigueCycleId, cycleId);
  let completedSave;

  loaded.onEvent = /** 完成通知内再次保存，必须已提交去重和第五轮休息。 */ (event) => {
    if (event.type === 'checkout-complete') completedSave = loaded.serialize();
  };

  until(loaded, /** 等最后现金飞行完整结束才休息。 */ () => restored.fatigue.resting);
  assert.equal(restored.fatigue.cycles, 5);
  assert.equal(restored.fatigue.totalCycles, 5);
  assert.equal(restoredStation.checkout, null);
  assert(completedSave);
  const after = checkoutGame();

  assert(after.load(completedSave));

  const finalWorker = after.state.workers.find(
    /** 完成后的存档继续持有相同员工账本。 */ (w) => w.id === worker.id,
  );

  for (let frame = 0; frame < 80; frame++) after.update(0.05);

  assert.equal(finalWorker.fatigue.totalCycles, 5);
  assert.equal(finalWorker.fatigue.cycles, 5);
  assert.equal(finalWorker.fatigue.resting, true);

  assert.equal(
    finalWorker.fatigue.completedCycleIds.filter(
      /** 相同收银稳定ID只能出现一次。 */ (id) => id === cycleId,
    ).length,
    1,
  );
});

/** 第五具棺材在出收益后但未送走时读档，只有末段运输真正完成才给该员工计数。 */
test('祭台第五棺运输途中读档不会提前或重复触发疲劳', () => {
  const game = videoGame();

  game.teleport(0, 0);
  game.station('u11').stock = 20;
  assert(game._applyHire('worker-4'));

  const worker = game.state.workers.find(
    /** 正式祭台员工绑定保留到途中存档。 */ (w) => w.jobId === 'worker-4',
  );

  const altar = game.station('u145');

  Object.assign(worker, altar.staffPoint || altar.usePoint);
  until(game, /** 第五次收益已发，尚未完成第五轮送棺。 */ () => game.state.ritual?.completed === 5);
  assert.equal(worker.fatigue.cycles, 4);
  assert.equal(game.state.ritual.dispatched, 4);
  const loaded = videoGame();

  assert(loaded.load(game.serialize()));

  const restored = loaded.state.workers.find(
    /** 从正式读档结果找到原操作者。 */ (w) => w.id === worker.id,
  );

  assert.equal(loaded.state.ritual.operatorId, restored.id);
  assert.equal(restored.fatigue.cycles, 4);
  until(loaded, /** 恢复后仅当同一棺材离场才给第五轮。 */ () => restored.fatigue.resting);
  assert.equal(loaded.state.ritual.dispatched, 5);
  assert.equal(restored.fatigue.totalCycles, 5);

  for (let frame = 0; frame < 80; frame++) loaded.update(0.05);

  assert.equal(loaded.state.ritual.dispatched, 5);
  assert.equal(restored.fatigue.totalCycles, 5);
});
