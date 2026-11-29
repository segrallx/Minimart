import assert from 'node:assert/strict';
import test from 'node:test';
import { Game } from './Game.ts';

/** 以普通帧步推进真实经营，锁控只作为公开输入传入，不调用或替换内部业务实现。 */
function tick(game, seconds, controlsLocked) {
  for (let frame = 0; frame < Math.ceil(seconds / 0.05); frame++)
    game.update(0.05, { controlsLocked });
}

/** 通过原始拾钞和前三次真实建设准备开局，关闭自动客流以隔离玩家反馈。 */
function opening() {
  const game = new Game({ config: { maxCustomers: 0 } });

  game.teleport(5.2, -23.45);
  game.update(0.05);
  assert.equal(game.state.money, 10);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert.equal(game.unlock(id), true);

  return game;
}

/** 按真实前置关系完成建设招聘，再移除员工以单独验证玩家和机器。 */
function openedStore() {
  const game = opening();

  game.state.money = 100000;

  for (let pass = 0; pass < 40; pass++) {
    for (const pad of game.unlocks) {
      if (pad.available && !pad.complete) game.unlock(pad.id);
    }

    for (const job of game.jobs) {
      if (job.available && !job.hired) game.hire(job.id);
    }
  }

  game.state.workers = [];

  return game;
}

/** 将真实顾客放到有效首队列槽，保留结算系统对顾客状态、订单及队列的检查。 */
function queueCustomer(game, items = ['tomato']) {
  game._spawnCustomer();
  const customer = game.state.customers.at(-1);
  const cashier = game.station('cashierA');

  assert(customer);
  customer.basket = [...items];
  customer.phase = 'queue';
  customer.path = [];
  customer.cashier = cashier.id;
  customer.x = cashier.queueSlots[0].x;
  customer.z = cashier.queueSlots[0].z;
  cashier.queue = [customer.id];

  return { customer, cashier };
}

test(
  'camera control lock blocks harvesting and movement and normal input resumes afterward',
  /** 玩家站在可采农田仍不能搬运，键盘及旧寻路都停止；解锁后继续普通采集。 */ () => {
    const game = opening();
    const plant = game.station('tomato1');

    plant.stock = plant.capacity;
    game.teleport(plant.usePoint.x, plant.usePoint.z);
    assert(game.moveTo(16.5, 10.39));
    const before = { x: game.state.player.x, z: game.state.player.z };

    game.update(0.05, { x: 1, z: 1, controlsLocked: true });
    tick(game, 0.5, true);
    assert.equal(game._playerPath.length, 0);
    assert.equal(game.state.player.moving, false);
    assert.deepEqual({ x: game.state.player.x, z: game.state.player.z }, before);
    assert.deepEqual(game.state.player.inventory, []);
    assert.equal(game.state.stats.harvested, 0);
    assert.equal(plant.stock, plant.capacity);
    tick(game, 0.25, false);
    assert(game.state.player.inventory.length > 0);
    assert(game.state.stats.harvested > 0);
    assert(plant.stock < plant.capacity);
  },
);

test(
  'camera control lock blocks shelf replenishment and machine feeding until release',
  /** 同一锁控规则覆盖背包到货架及原料槽转移，机器不能在锁定期间偷取玩家原料。 */ () => {
    for (const mode of ['stock', 'input']) {
      const game = openedStore();
      const station = game.station(mode === 'stock' ? 'tomatoShelf' : 'blender');
      const point = mode === 'stock' ? station.usePoint : station.inputPoint;

      station.stock = 0;

      if (mode === 'input') {
        station.inputs.tomato = 0;
        station.processing = false;
      }

      game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
      game.teleport(point.x, point.z);
      tick(game, 1, true);
      assert.deepEqual(game.state.player.inventory, ['tomato', 'tomato', 'tomato'], mode);
      assert.equal(mode === 'stock' ? station.stock : station.inputs.tomato, 0, mode);
      const events = [];

      game.onEvent = /** 只记录恢复后的真实商品转移事件。 */ (event) => events.push(event.type);
      game.update(0.05, { controlsLocked: false });
      assert.equal(game.state.player.inventory.length, 2, mode);
      assert(events.includes(mode), mode);
      assert.equal(mode === 'stock' ? station.stock : station.inputs.tomato, 1, mode);
    }
  },
);

test(
  'camera lock pauses construction and hiring payments and restores ordinary dwell payment',
  /** 站在建设或招聘地贴时锁控不扣钱、不积累付款；恢复后仍按原站定节奏投币。 */ () => {
    for (const kind of ['build', 'hire']) {
      const game = kind === 'build' ? new Game({ config: { maxCustomers: 0 } }) : opening();

      game.state.initialCash = [];
      game.state.money = 1000;

      if (kind === 'hire') {
        for (const id of ['tomato2', 'eggShelf', 'chicken1']) assert(game.unlock(id));
      }

      const pad =
        kind === 'build'
          ? game.unlocks[0]
          : game.jobs.find(
              /** 使用前置已满足的首位理货员，避免不可用岗位造成假通过。 */ (job) =>
                job.id === 'shelfA',
            );

      const money = game.state.money;

      assert.equal(pad.available, true);
      game.teleport(pad.x, pad.z);
      tick(game, 1, true);

      const lockedPad =
        kind === 'build'
          ? game.unlocks[0]
          : game.jobs.find(
              /** 读取实时派生状态而非进入测试前的旧快照。 */ (job) => job.id === 'shelfA',
            );

      assert.equal(game.state.money, money, kind);
      assert.equal(lockedPad.paid, 0, kind);
      assert.equal(lockedPad.complete, false, kind);
      tick(game, 0.5, false);
      assert(game.state.money < money, kind);
      assert(game.state.stats.upgradeSpent > 0, kind);
    }
  },
);

test(
  'camera control lock blocks earned cash pickup but leaves initial cash collision independent',
  /** 营业钞票领取由玩家 Update 控制；开局纸钞保留独立碰撞入口，不能一起被锁掉。 */ () => {
    const game = opening();
    const cashier = game.station('cashierA');

    game._spawnCash(4, cashier);

    for (const cash of game.state.cashPickups) cash.age = 10;

    game.teleport(cashier.usePoint.x, cashier.usePoint.z);
    tick(game, 1, true);
    assert.equal(game.state.cashPickups.length, 4);
    assert.equal(game.state.money, 0);
    assert.equal(game.state.earned, 0);
    tick(game, 0.5, false);
    assert.equal(game.state.cashPickups.length, 0);
    assert.equal(game.state.money, 4);
    assert.equal(game.state.earned, 4);

    const fresh = new Game({ config: { maxCustomers: 0 } });

    fresh.teleport(5.2, -23.45);
    fresh.update(0.05, { controlsLocked: true });
    assert.equal(fresh.state.money, 10);
    assert.equal(fresh.state.initialCash.length, 0);
    assert.equal(fresh.state.stats.initialCashCollected, 10);
  },
);

test(
  'locked player cannot start checkout but an already started checkout and production keep running',
  /** 禁止的是玩家触发服务，独立打包付款动画和已投料机器在镜头期间照常完成。 */ () => {
    const game = openedStore();
    const { cashier } = queueCustomer(game, ['tomato', 'tomato']);
    const blender = game.station('blender');

    game.teleport(cashier.usePoint.x, cashier.usePoint.z);
    assert(game._cashierReady(cashier));
    tick(game, 0.5, true);
    assert.equal(cashier.checkout, undefined);
    assert.equal(game.state.served, 0);
    game.update(0.05, { controlsLocked: false });
    assert(cashier.checkout, 'ordinary player interaction starts the existing native sequence');
    blender.stock = 0;
    blender.inputs.tomato = 1;
    blender.processing = false;
    const before = game.state.money;

    tick(game, 6, true);
    assert.equal(game.state.served, 1);
    assert.equal(game.state.checkoutRevenue, 2);
    assert.equal(cashier.checkout, null);
    assert.equal(game.state.cashPickups.length, 2);
    assert.equal(game.state.money, before, 'locked player does not collect newly landed income');
    assert.equal(blender.stock, 1);
    assert.equal(blender.inputs.tomato, 0);
    assert(game.state.stats.produced > 0);
  },
);

test(
  'worker AI still gathers and delivers while the player is camera-locked',
  /** 员工补货与玩家锁控相互独立，避免把镜头展示误实现为整个经营暂停。 */ () => {
    const game = opening();

    game.state.money = 100;

    for (const id of ['tomato2', 'eggShelf', 'chicken1']) assert(game.unlock(id));

    assert(game.hire('shelfA'));
    let collected = 0;

    game.onEvent = /** 员工采集不计入玩家 harvested 统计，按真实目标演员识别取货事件。 */ (
      event,
    ) => {
      if (event.type === 'pickup' && event.to?.jobId === 'shelfA') collected++;
    };

    game.teleport(-60, -50);
    tick(game, 40, true);
    assert(collected > 0, 'worker collects actual crop stock');
    assert(game.state.stats.stocked > 0, 'worker completes an actual delivery');
    assert(game.station('tomatoShelf').stock > 0);
    assert.deepEqual(game.state.player.inventory, []);
  },
);
