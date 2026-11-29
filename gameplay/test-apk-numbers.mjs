import assert from 'node:assert/strict';
import { Game, PRODUCTS } from './Game.ts';
import { AUTHORED_DEMANDS } from '../cocos-first/assets/scripts/SlotData.ts';

/** 收取原始开局资金并开放前三个设施，为价格与存档测试建立一致的初始商店。 */
const opening = () => {
  const game = new Game({ config: { maxCustomers: 0 } });

  game.teleport(5.2, -23.45);

  for (let frame = 0; frame < 20; frame++) game.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(game.unlock(id));

  return game;
};

{
  const game = opening(),
    station = game.station('cashierA'),
    point = station.queueSlots[0];

  const customer = {
    id: 'fixture-single-tomato',
    x: point.x,
    z: point.z,
    basket: ['tomato'],
    phase: 'queue',
    path: [],
    yaw: 0,
  };

  game.state.customers.push(customer);
  station.queue.push(customer.id);
  assert(game._pay(station));

  for (let i = 0; i < 100 && station.checkout; i++) game.update(0.05);

  assert.equal(game.state.checkoutRevenue, 1);
  assert.equal(game.state.cashPickups.length, 1);
  assert.equal(game.state.cashPickups[0].value, 1);

  assert.equal(
    game.state.currentDemandIndex,
    1,
    'completion advances during checkout, not during shelf pickup',
  );

  game.teleport(station.usePoint.x, station.usePoint.z);

  for (let i = 0; i < 20; i++) game.update(0.05);

  assert.equal(game.state.money, 1);

  assert.deepEqual(
    Object.fromEntries(
      Object.entries(PRODUCTS).map(
        /** 把商品定义转换为价格表，逐项对照 APK 的默认售价。 */
        ([id, p]) => [id, p.price],
      ),
    ),
    {
      tomato: 1,
      wheat: 1,
      egg: 2,
      milk: 2,
      sauce: 3,
      flour: 3,
      bread: 5,
    },
  );

  console.log(
    [
      'PASS APK price defaults produce one coin for one tomato and advance ',
      'demand only at checkout',
    ].join(''),
  );
}

{
  const game = new Game();

  assert.equal(game.upgrade('speed'), false, 'no invented permanent player speed upgrade');

  assert(
    !game.upgrades.some(
      /** 查找永久速度选项，确保菜单没有添加 APK 不存在的玩家升级。 */
      (u) => u.id === 'speed',
    ),
  );

  const prices = [15, 50, 250, 999],
    ranks = [0, 2, 4, 6];

  for (let level = 0; level < 4; level++) {
    const option = game.upgrades.find(
      /** 定位当前容量升级，逐级核对价格、门槛和购买上限。 */
      (u) => u.id === 'capacity',
    );

    assert.equal(option.cost, prices[level]);
    assert.equal(option.legacyRankRequired, ranks[level]);

    assert.equal(
      option.rankGateImplemented,
      false,
      'legacy XP gates are not called by APK new player menu',
    );

    assert.equal(option.available, true, 'legacy XP zero does not incorrectly lock new menu');
    game.state.money = prices[level] - 1;
    assert.equal(game.upgrade('capacity'), false);
    game.state.money = prices[level];
    assert(game.upgrade('capacity'));
    assert.equal(game.state.money, 0);
    assert.equal(game.state.player.capacity, 4 + level);
  }

  assert.equal(game.upgrade('capacity'), false);
  assert.equal(game.state.player.capacity, 7);
  assert.equal(game.upgrades[0].complete, true);
  game.state.upgrades.speed = 99;

  const p = game.state.player,
    x = p.x;

  game.update(0.1, { x: 1, z: 0 });
  assert(Math.abs(p.x - x - 2.3) < 1e-9, 'legacy speed state cannot alter APK player speed 23');

  console.log(
    [
      'PASS APK capacity prices 15/50/250/999 cap at seven and permanent speed ',
      'upgrades remain absent',
    ].join(''),
  );
}

{
  const game = new Game({ config: { maxCustomers: 0 } });

  for (let i = 0; i < 8; i++) game._spawnCustomer();

  assert.deepEqual(
    game.state.customers.map(
      /** 提取连续顾客的需求总量，核对 APK 原始订单顺序。 */
      (c) => c.desired,
    ),
    [1, 1, 3, 4, 3, 4, 3, 2],
  );

  assert.deepEqual(
    game.state.customers.map(
      /** 提取顾客绑定的原始订单编号，防止顺序正确但订单身份错配。 */
      (c) => c.authoredDemandId,
    ),
    AUTHORED_DEMANDS.slice(0, 8).map(
      /** 提取原始订单编号作为前八位顾客的匹配基准。 */
      (d) => d.id,
    ),
  );

  assert.equal(
    game.state.currentDemandIndex,
    0,
    'spawning and shopping do not mark orders completed',
  );

  assert.equal(game.state.temporaryDemandIndex, 8);
  game.state.temporaryDemandIndex = 45;

  for (let i = 0; i < 100; i++) {
    const c = { basket: [], demand: null };

    game._assignDemand(c);
    assert(c.authoredDemandIndex >= 45 && c.authoredDemandIndex < 61);
  }

  console.log(
    [
      'PASS authored APK orders follow Section1 child order and retain the ',
      'original 45..60 random tail',
    ].join(''),
  );
}

{
  const game = new Game({ config: { maxCustomers: 0 } });

  game.state.money = 100000;

  for (let turn = 0; turn < 30; turn++) {
    for (const pad of game.unlocks.filter(
      /** 筛出前置条件已满足且未完成的地贴，以开放随机订单所需商品。 */
      (p) => p.available && !p.complete,
    ))
      game.unlock(pad.id);

    for (const job of game.jobs.filter(
      /** 筛出已开放且未雇用的岗位，建立完整经营状态。 */
      (j) => j.available && !j.hired,
    ))
      game.hire(job.id);
  }

  game.state.currentDemandIndex = 61;
  const seen = new Set();

  for (let i = 0; i < 500; i++) {
    const c = { basket: [], demand: null };

    game._assignDemand(c);
    const k = c.demand.length;

    seen.add(k);
    assert(k >= 1 && k <= 5);

    assert.equal(
      new Set(
        c.demand.map(
          /** 提取订单行的商品类型，用集合验证同一随机订单不重复商品。 */
          (l) => l.product,
        ),
      ).size,
      k,
    );

    for (const line of c.demand)
      assert(line.quantity >= 1 && line.quantity <= (k === 3 || k === 4 ? 3 : 2));
  }

  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);
  console.log('PASS APK procedural order type-count, uniqueness and per-type quantity branches');
}

{
  const game = new Game({ config: { maxCustomers: 0 } });

  for (const station of game.state.stations) station.active = true;

  const tomato = game.station('tomato1'),
    wheat = game.station('wheat1');

  tomato.stock = 0;
  tomato.regrow = 0;
  wheat.stock = 0;
  wheat.regrow = 0;
  game._updateProduction(1.19);
  assert.equal(tomato.stock, 0);
  assert.equal(wheat.stock, 0);
  game._updateProduction(0.02);
  assert.equal(tomato.stock, 1);
  assert.equal(wheat.stock, 0);
  game._updateProduction(0.8);
  assert.equal(wheat.stock, 1);

  for (const [id, duration] of [
    ['chicken1', 2.5],
    ['chicken2', 2.5],
    ['cow', 3],
    ['blender', 4],
    ['mill', 4],
    ['oven', 5],
  ]) {
    const station = game.station(id);

    assert.equal(station.duration, duration);
    station.stock = 0;
    station.processing = false;
    station.processingProgress = 0;

    for (const product of Object.keys(station.inputs))
      station.inputs[product] = station.recipe[product];

    game._updateProduction(duration - 0.01);
    assert.equal(station.stock, 0, id + ' does not finish before its APK base duration');
    game._updateProduction(0.02);
    assert.equal(station.stock, 1, id + ' finishes at its APK base duration');
  }

  console.log(
    [
      'PASS APK base production durations for both crops, two chicken coops, ',
      'cow and three machines',
    ].join(''),
  );
}

{
  const game = opening();

  game.state.money = 100000;

  for (let turn = 0; turn < 30; turn++) {
    for (const pad of game.unlocks.filter(
      /** 筛出可完成地贴，构造包含旧版设施参数的完整存档。 */
      (p) => p.available && !p.complete,
    ))
      game.unlock(pad.id);

    for (const job of game.jobs.filter(
      /** 筛出可雇用岗位，使迁移测试覆盖完整员工状态。 */
      (j) => j.available && !j.hired,
    ))
      game.hire(job.id);
  }

  const old = JSON.parse(game.serialize());

  old.state.stations.find(
    /** 定位旧存档中的烤箱，注入待迁移的错误生产时长。 */
    (s) => s.id === 'oven',
  ).duration = 3.5;

  old.state.stations.find(
    /** 定位旧存档中的烤箱，保留已有库存以验证迁移不会扣货。 */
    (s) => s.id === 'oven',
  ).stock = 5;

  old.state.stations.find(
    /** 定位旧存档番茄货架，注入需要校正的容量。 */
    (s) => s.id === 'tomatoShelf',
  ).capacity = 18;

  old.state.stations.find(
    /** 定位旧存档番茄货架，保留超出校正容量的既有库存。 */
    (s) => s.id === 'tomatoShelf',
  ).stock = 18;

  old.state.stations.find(
    /** 定位旧存档番茄货架，清空站位以验证加载时重建原始站位。 */
    (s) => s.id === 'tomatoShelf',
  ).customerSlots = [];

  delete old.state.playerLevelXP;
  const restored = new Game();

  assert(restored.load(old));
  assert.equal(restored.station('oven').duration, 5);
  assert.equal(restored.station('oven').stock, 5);
  assert.equal(restored.station('tomatoShelf').capacity, 15);

  assert.equal(
    restored.station('tomatoShelf').stock,
    18,
    'legacy owned stock is preserved even above corrected capacity',
  );

  assert.equal(restored.station('tomatoShelf').customerSlots.length, 4);
  assert.equal(restored.state.playerLevelXP, 0);
  assert.equal(restored.rank, 1);

  console.log(
    [
      'PASS save migration refreshes corrected APK static values while ',
      'retaining stock and construction progress',
    ].join(''),
  );
}

{
  const fresh = new Game({ config: { maxCustomers: 0 } });

  assert.equal(fresh.state.money, 0);
  assert.deepEqual({ x: fresh.state.player.x, z: fresh.state.player.z }, { x: 5, z: -45 });
  assert.equal(fresh.state.initialCash.length, 10);

  assert.equal(
    fresh.state.initialCash.reduce(
      /** 累计开局钞票面值，验证初始资金总额为十且不计营业收入。 */
      (sum, c) => sum + c.value,
      0,
    ),
    10,
  );

  fresh.update(0.016);
  assert.equal(fresh.state.money, 0, 'spawn does not overlap original cash triggers');
  fresh.teleport(5, -33.61);
  fresh.update(0.016);
  assert.equal(fresh.state.money, 0, 'outside exact first-row trigger');
  fresh.teleport(5, -33.6);
  fresh.update(0.016);
  assert.equal(fresh.state.money, 5, 'first row five triggers fire immediately at original edge');
  fresh.teleport(5, -31.3);
  fresh.update(0.016);
  assert.equal(fresh.state.money, 10, 'second row is collected separately');
  assert.equal(fresh.state.initialCash.length, 0);
  assert.equal(fresh.state.earned, 0, 'initial funds are not shop revenue');

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(fresh.unlock(id));

  assert.equal(fresh.state.money, 0);
  const legacy = JSON.parse(fresh.serialize());

  delete legacy.state.initialCash;
  legacy.state.money = 27;
  const restored = new Game();

  assert(restored.load(legacy));
  assert.equal(restored.state.money, 27);
  assert.deepEqual(restored.state.initialCash, []);
  restored.teleport(5, -23.45);
  restored.update(0.016);
  assert.equal(restored.state.money, 27, 'legacy saves never receive duplicate initial cash');

  const corner = new Game({ config: { maxCustomers: 0 } }),
    cash = corner.state.initialCash[0];

  corner.state.initialCash = [cash];
  corner.teleport(cash.x + 8.8, cash.z + 8.8);
  corner.update(0.016);
  assert.equal(corner.state.money, 0, 'outside rounded corner does not pick up');
  corner.teleport(cash.x + 8.7, cash.z + 8.7);
  corner.update(0.016);
  assert.equal(corner.state.money, 1, 'inside radius-one rounded corner picks up immediately');

  console.log(
    [
      'PASS fresh zero wallet, exact original cash trigger geometry, 4+3+3 ',
      'opening and legacy-save no-duplicate migration',
    ].join(''),
  );
}

{
  const game = new Game();

  for (const station of game.state.stations) {
    if (station.kind === 'plant')
      assert.equal(station.capacity, station.product === 'tomato' ? 3 : 1);

    if (station.recipe) {
      const limit = 4;

      assert.equal(station.capacity, limit, station.id + ' output limit');
      assert.equal(station.inputCapacity, limit, station.id + ' input limit');
    }
  }

  const oven = game.station('oven');

  oven.active = true;
  oven.inputs = { flour: 4, egg: 4 };
  oven.stock = 4;
  game._updateProduction(10);
  assert.equal(oven.stock, 4, 'production stops at APK output limit');
  assert.equal(oven.processing, false);

  assert.deepEqual(
    oven.inputs,
    { flour: 4, egg: 4 },
    'a full output does not consume more ingredients',
  );

  console.log('PASS APK default production/input limits and full-output production backpressure');
}

{
  const game = new Game({ config: { maxCustomers: 0 } });

  assert(
    game.state.stations
      .filter(
        /** 只检查种植设施，避免机器与货架的库存规则干扰初始作物断言。 */
        (s) => s.kind === 'plant',
      )
      .every(
        /** 确认所有初始农田为空，防止新游戏跳过首个生产周期。 */
        (s) => s.stock === 0,
      ),
    'new fields do not start prefilled',
  );

  game.state.money = 10;

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(game.unlock(id));

  assert.equal(game.station('tomato1').stock, 0);
  game._updateProduction(1.19);
  assert.equal(game.station('tomato1').stock, 0);
  game._updateProduction(0.02);
  assert.equal(game.station('tomato1').stock, 1, 'first production cycle yields one item');
  const fresh = new Game();

  for (let i = 0; i < 200; i++) fresh.update(0.05);

  assert.equal(fresh.state.customers.length, 0, 'unbuilt store does not spawn customer wave');
  const legacy = JSON.parse(fresh.serialize());

  legacy.state.customers = [
    { id: 'obsolete-prototype-customer', phase: 'waiting', basket: [], path: [] },
  ];

  legacy.state.stations.find(
    /** 定位旧存档收银台并写入过期排队编号，验证无货架时一并清理。 */
    (s) => s.id === 'cashierA',
  ).queue = ['obsolete-prototype-customer'];

  legacy.state.temporaryDemandIndex = 10;
  legacy.spawnClock = -1;
  const restored = new Game();

  assert(restored.load(legacy));
  assert.equal(restored.state.customers.length, 0);
  assert.deepEqual(restored.station('cashierA').queue, []);
  assert.equal(restored.state.temporaryDemandIndex, restored.state.currentDemandIndex);
  restored.update(0.05);

  assert.equal(
    restored.state.customers.length,
    0,
    'negative legacy timer cannot bypass no-shelf spawning gate',
  );

  console.log('PASS zero initial crop output and no-shelf legacy customer/queue cleanup');
}

{
  const game = new Game({ config: { maxCustomers: 0 } });

  game.state.money = 100000;

  for (let turn = 0; turn < 30; turn++) {
    for (const pad of game.unlocks.filter(
      /** 筛出当前可建设地贴，开放所有岗位以核对默认员工参数。 */
      (p) => p.available && !p.complete,
    ))
      game.unlock(pad.id);

    for (const job of game.jobs.filter(
      /** 筛出当前可雇用岗位，取得完整的移动员工与固定收银员样本。 */
      (j) => j.available && !j.hired,
    ))
      game.hire(job.id);
  }

  const mobile = game.state.workers.filter(
      /** 保留移动员工，核对独立于玩家的速度和搬运容量。 */
      (w) => w.role !== 'cashier',
    ),
    cashiers = game.state.workers.filter(
      /** 保留固定收银员，确认其不使用移动员工的速度与容量字段。 */
      (w) => w.role === 'cashier',
    );

  assert.equal(mobile.length, 4);
  assert.equal(cashiers.length, 2);

  for (const worker of mobile) {
    assert.equal(worker.speed, 9);
    assert.equal(worker.capacity, 3);
    assert.equal(worker.currentStackLevel, 0);
    assert.equal(worker.currentSpeedLevel, 0);
  }

  for (const worker of cashiers) {
    assert.equal(worker.speed, undefined);
    assert.equal(worker.capacity, undefined);
  }

  const worker = mobile[0];

  worker.x = 0;
  worker.z = -60;
  worker.path = [{ x: 10, z: -60 }];

  worker.task = {
    phase: 'fetch',
    source: 'tomato1',
    dest: 'tomatoShelf',
    product: 'tomato',
    point: { x: 10, z: -60 },
    delivery: game.station('tomatoShelf').usePoint,
  };

  game.config.speed = 230;
  game._updateWorkers(0.1);

  assert(
    Math.abs(worker.x - 0.9) < 1e-9,
    'worker moves at its own speed 9, independent of player speed',
  );

  const old = JSON.parse(game.serialize());

  const previous = old.state.workers.find(
    /** 定位旧存档中的移动员工，注入旧版参数并保留已持有货物。 */
    (w) => w.role !== 'cashier',
  );

  previous.speed = 17.25;
  previous.capacity = 4;
  previous.inventory = ['tomato', 'tomato', 'tomato', 'tomato'];
  delete previous.currentStackLevel;
  delete previous.currentSpeedLevel;
  const restored = new Game();

  assert(restored.load(old));

  const migrated = restored.state.workers.find(
    /** 按原员工编号定位迁移结果，确保校正参数时仍保留该员工的库存。 */
    (w) => w.id === previous.id,
  );

  assert.equal(migrated.speed, 9);
  assert.equal(migrated.capacity, 3);

  assert.equal(
    migrated.inventory.length,
    4,
    'migration preserves already-owned inventory above corrected capacity',
  );

  console.log(
    [
      'PASS four APK mobile workers use capacity three and speed nine, ',
      'independently of player and fixed cashiers',
    ].join(''),
  );
}

console.log('10 APK numeric/order regression tests passed.');
