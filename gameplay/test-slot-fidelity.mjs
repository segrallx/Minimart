import assert from 'node:assert/strict';
import { Game } from './Game.ts';
import { SLOT_DATA } from '../cocos-first/assets/scripts/SlotData.ts';

const tick = /** 以固定步长推进指定时长，让交互和寻路在真实更新流程中完成。 */ (game, seconds) => {
  for (let i = 0; i < Math.ceil(seconds / 0.05); i++) game.update(0.05);
};

const opening = /** 构造仅开放首批设施的场景，隔离货架与队列槽位验证。 */ () => {
  const game = new Game({ config: { maxCustomers: 0 } });

  game.teleport(5.2, -23.45);

  for (let frame = 0; frame < 20; frame++) game.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(game.unlock(id));

  return game;
};

const all = /** 逐步解锁并雇佣全部可用内容，为所有 APK 槽位检查提供完整场景。 */ () => {
  const game = new Game({ config: { maxCustomers: 0 } });

  game.state.money = 100000;

  for (let turn = 0; turn < 30; turn++) {
    for (const pad of game.unlocks.filter(
      /** 选择当前可解锁且未完成的地贴，按依赖顺序开放设施。 */ (p) => p.available && !p.complete,
    ))
      assert(game.unlock(pad.id));

    for (const job of game.jobs.filter(
      /** 选择当前可雇佣且未雇佣的岗位，构造完整员工配置。 */ (j) => j.available && !j.hired,
    ))
      assert(game.hire(job.id));
  }

  return game;
};

{
  const game = all(),
    capacity = {
      tomatoShelf: 15,
      eggShelf: 9,
      sauceShelf: 12,
      wheatShelf: 15,
      flourShelf: 12,
      breadShelf: 12,
      milkShelf: 12,
    };

  for (const [id, count] of Object.entries(capacity)) {
    const station = game.station(id);

    assert.equal(station.capacity, count, id + ' APK input slots determine capacity');
    assert.equal(station.inputSlots.length, count);

    assert.deepEqual(
      station.customerSlots,
      SLOT_DATA[id].customerSlots,
      id + ' keeps original child ordering',
    );

    for (const slot of station.customerSlots)
      assert(game.isWalkable(slot.x, slot.z), id + ' transaction foot position remains walkable');
  }

  for (const id of ['cashierA', 'cashierB']) {
    const station = game.station(id);

    assert.equal(station.queueSlots.length, 6);
    assert.equal(station.cashOutputSlots.length, 10);

    for (const slot of station.queueSlots)
      assert(game.isWalkable(slot.x, slot.z), id + ' exact queue position remains walkable');
  }

  console.log('PASS all seven APK shelf capacities and exact customer/queue slots are navigable');
}

{
  const game = opening();

  game.station('tomatoShelf').stock = 15;

  for (let i = 0; i < 5; i++) {
    game._spawnCustomer();
    game.state.customers.at(-1).desired = 1;
    game.state.customers.at(-1).demand = [{ product: 'tomato', quantity: 1 }];
    game.state.customers.at(-1).currentRequired = 1;
  }

  const browsing = game.state.customers.filter(
    /** 筛出已分配站位的顾客，核对原生槽满后仍允许共享站位。 */ (c) => c.phase === 'browse',
  );

  assert.equal(browsing.length, 5);

  assert.equal(
    new Set(
      browsing.map(/** 提取货架槽位标识，以去重验证顾客不会占用同一位置。 */ (c) => c.shelfSlotId),
    ).size,
    4,
    'first four customers fill the original slots before the fifth shares one',
  );

  const first = browsing[0];

  assert(
    Math.abs(first.shelfRequestedPoint.x - 24) <= 1.0001 &&
      Math.abs(first.shelfRequestedPoint.z - 18.5) <= 1.0001,
    'first tomato customer uses the original right-side slot with native world X/Z jitter',
  );

  assert.equal(
    game.state.customers[4].phase,
    'browse',
    'native GetSlotTransformCanOverlap allows the fifth customer to share a slot',
  );

  const sales = [];

  game.onEvent = /** 检查实际取货点接近顾客并记录交易，防止远距离凭空取货。 */ (event) => {
    if (event.type === 'customer-pickup') {
      assert(Math.hypot(event.to.x - event.point.x, event.to.z - event.point.z) < 0.3);
      sales.push(event);
    }
  };

  tick(game, 60);
  assert(sales.length >= 4, 'customers purchase at their assigned physical transaction slots');

  assert(
    sales.every(
      /** 逐笔确认取货事件引用原始 APK 货架槽位。 */ (event) =>
        SLOT_DATA.tomatoShelf.customerSlots.some(
          /** 按槽位标识匹配原始配置，拒绝运行时新增的交易位置。 */ (slot) =>
            slot.id === event.slotId,
        ),
    ),
  );

  console.log(
    [
      'PASS tomato customers prefer free slots, reuse a slot when full, ',
      'and transact at their actual jittered navigation point',
    ].join(''),
  );
}

{
  const game = opening(),
    cashier = game.station('cashierA');

  for (let i = 0; i < 7; i++) {
    const customer = {
      id: 'fixture' + i,
      x: -60 + i * 2,
      z: -30,
      basket: ['tomato'],
      path: [],
      wait: 0,
      yaw: 0,
      shelf: null,
    };

    game.state.customers.push(customer);
    game._queue(customer);
  }

  assert.equal(cashier.queue.length, 6);
  assert.equal(game.state.customers[6].phase, 'checkout-wait');

  const queued = game.state.customers.filter(
    /** 筛出已排入收银队列的顾客，验证队列容量限制。 */ (c) => c.phase === 'queue',
  );

  assert.equal(
    new Set(
      queued.map(/** 提取队列槽位标识，检查六名顾客分别占用六个位置。 */ (c) => c.queueSlotId),
    ).size,
    6,
  );

  queued.forEach(
    /** 逐位核对顾客的队列编号和目标坐标，确保沿用 APK 原始顺序。 */ (customer, index) => {
      assert.equal(customer.queueSlot, index);
      assert.deepEqual(customer.target, { ...SLOT_DATA.cashierA.queueSlots[index] });
    },
  );

  game._spawnCash(23, cashier);
  assert.equal(game.state.cashPickups.length, 23);

  assert(
    game.state.cashPickups.every(
      /** 验证每个现金实体只代表一枚货币，避免用面值合并改变堆叠布局。 */ (c) => c.value === 1,
    ),
  );

  for (const [index, coin] of game.state.cashPickups.entries()) {
    const slot = SLOT_DATA.cashierA.cashOutputSlots[index % 10];

    assert.equal(coin.slotId, slot.id);
    assert.equal(coin.x, slot.x);
    assert.equal(coin.z, slot.z);
    assert(Math.abs(coin.y - slot.y - Math.floor(index / 10) * 0.18) < 1e-9);
  }

  console.log(
    'PASS checkout uses exactly six APK slots and money stacks across ten APK output slots',
  );
}

{
  const game = opening();

  game.state.money = 100;
  const before = game.state.money;

  game.teleport(-13.21, 26.2);
  tick(game, 5);
  assert.equal(game.state.money, before);
  game.teleport(-10.3, 34.6);
  tick(game, 5);
  assert.equal(game.state.money, before);
  assert.deepEqual(game.state.upgradePads, []);

  const option = game.upgrades.find(
    /** 定位容量升级选项，验证菜单购买仍按配置扣费并增加容量。 */ (u) => u.id === 'capacity',
  );

  assert(game.upgrade('capacity'));
  assert.equal(game.state.money, before - option.remaining);
  assert.equal(game.state.player.capacity, 4);

  console.log(
    [
      'PASS former invented upgrade-pad positions never deduct money;',
      ' menu upgrades remain functional',
    ].join(''),
  );
}

console.log('4 APK slot/menu regression tests passed.');
