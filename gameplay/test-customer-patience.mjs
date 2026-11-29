import assert from 'node:assert/strict';
import { Game } from './Game.ts';

const tick = /** 按固定步长推进耐心计时，便于核对等待显示与超时的时间边界。 */ (game, seconds) => {
  for (let i = 0; i < Math.round(seconds / 0.05); i++) game.update(0.05);
};

/** 构造已到空货架且需要六个番茄的顾客，隔离耐心与部分购买行为。 */
function fixture() {
  const game = new Game({ config: { maxCustomers: 0 } });

  game.teleport(5, -23.45);
  game.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(game.unlock(id));

  game.teleport(-60, -50);
  game._spawnCustomer();
  const c = game.state.customers[0];

  c.demand = [{ product: 'tomato', quantity: 6 }];
  c.desired = 6;
  game._selectShelf(c);
  assert.equal(c.phase, 'browse');
  c.x = c.target.x;
  c.z = c.target.z;
  c.path = [];

  return { game, c };
}

{
  const { game, c } = fixture();

  tick(game, 2.9);
  assert(!c.patienceVisible);
  tick(game, 0.2);
  assert(c.patienceVisible);
  assert(c.patienceProgress > 0);
  tick(game, 9.8);
  assert.equal(c.phase, 'browse');
  tick(game, 0.2);
  assert.equal(c.phase, 'exit');
  assert.equal(c.demand[0].quantity, 0);
  assert(c.angry);
  assert.equal(game.station('cashierA').queue.length, 0);
  assert.equal(game.state.served, 0);

  assert.equal(
    game.state.currentDemandIndex,
    0,
    'empty-handed turnback never completes a paid demand',
  );

  console.log('PASS APK three-second wait and ten-second patience end an empty active-shelf visit');
}

{
  const { game, c } = fixture();

  tick(game, 7);
  game.station('tomatoShelf').stock = 1;
  tick(game, 0.7);
  assert.deepEqual(c.basket, ['tomato']);

  assert(
    c.itemStageElapsed > 7,
    'successful single-item pickup does not reset the commodity timer',
  );

  tick(game, 5.5);
  assert.equal(c.phase, 'queue');
  assert.equal(c.demand[0].quantity, 1);
  assert.equal(c.desired, 1);
  assert.equal(c.patienceVisible, false, 'going to checkout resets timer');

  for (let i = 0; i < 1000 && c.path.length; i++) game.update(0.05);

  const cashier = game.station('cashierA');

  assert(game._pay(cashier));

  for (let i = 0; i < 100 && cashier.checkout; i++) game.update(0.05);

  assert.equal(game.state.checkoutRevenue, 1);
  assert.equal(game.state.currentDemandIndex, 1);

  console.log(
    'PASS successful pickups preserve elapsed patience; partial goods are kept and billed once',
  );
}

{
  const { game, c } = fixture();

  game.state.money = 100000;

  for (let turn = 0; turn < 20; turn++) {
    for (const pad of game.unlocks.filter(
      /** 筛选可解锁未完成地贴，构造多商品耐心切换测试所需设施。 */ (p) =>
        p.available && !p.complete,
    ))
      game.unlock(pad.id);

    for (const job of game.jobs.filter(
      /** 筛选可雇佣未雇佣岗位，完成多商品场景的解锁依赖。 */ (j) => j.available && !j.hired,
    ))
      game.hire(job.id);
  }

  game.state.workers = [];

  c.demand = [
    { product: 'tomato', quantity: 6 },
    { product: 'egg', quantity: 2 },
  ];

  c.desired = 8;
  game._random = /** 固定商品选择顺序，使耐心耗尽后的下一商品断言可重复。 */ () => 0;
  game._selectShelf(c);
  c.x = c.target.x;
  c.z = c.target.z;
  c.path = [];
  tick(game, 13.1);
  assert.equal(c.currentProduct, 'egg');
  assert.equal(c.demand[0].quantity, 0);
  assert.equal(c.phase, 'browse');
  assert.equal(c.itemStageElapsed, 0, 'changing commodity resets the old timer');
  console.log('PASS patience exhaustion moves to the next demanded commodity with a fresh timer');
}

console.log('3 customer patience regression tests passed.');
