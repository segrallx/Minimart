import assert from 'node:assert/strict';
import { Game } from './Game.ts';

const opening = /** 开放首批收银与番茄设施，构造真实门口和顾客购物路径。 */ () => {
  const game = new Game({ config: { maxCustomers: 0 } });

  game.teleport(5.2, -23.45);

  for (let frame = 0; frame < 20; frame++) game.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) {
    assert(game.unlock(id), `opening construction: ${id}`);
  }

  return game;
};

// 复现浏览器报告的门口卡住坐标和旧路径；首段擦过墙角时必须重新寻路，不能穿墙。
{
  const game = opening();

  const actor = {
    x: -25.087098,
    z: 4.000017,
    yaw: 0,
    path: [
      { x: 0, z: 4 },
      { x: 16, z: 12 },
      { x: 15.534, z: 12.941 },
    ],
  };

  assert(game.isWalkable(actor.x, actor.z), 'reported doorway position is walkable');

  for (let frame = 0; frame < 600 && actor.path.length; frame++) {
    game._walk(actor, 0.05, 11);
    assert(game.isWalkable(actor.x, actor.z), 'every recovery frame stays walkable');
  }

  assert.equal(actor.path.length, 0, 'reported legacy path recovers');
  assert(Math.hypot(actor.x - 15.534, actor.z - 12.941) < 1e-6, 'reaches shelf waypoint');
  console.log('PASS reported left doorway legacy path recovers and reaches shelf');
}

// 四个真实配置入口各生成五名顾客；持续补货并调用收银服务，以单独验证寻路、排队与离场，
// 测试夹具不会直接向顾客背包注入商品。
{
  const game = opening();

  for (let index = 0; index < 20; index++) {
    const spawnIndex = index % 4;

    game._random = /** 固定到轮流指定的出生点，确保四个入口各覆盖五名顾客。 */ () =>
      spawnIndex / 4 + 0.01;

    game.station('tomatoShelf').stock = 18;
    game._spawnCustomer();
    game.state.customers.at(-1).desired = 1;
    game.state.customers.at(-1).demand = [{ product: 'tomato', quantity: 1 }];
    game.state.customers.at(-1).currentRequired = 1;
  }

  assert.equal(
    new Set(
      game.state.customers.map(
        /** 生成出生坐标的唯一键，验证实际覆盖四个不同入口。 */ (c) => `${c.x},${c.z}`,
      ),
    ).size,
    4,
    'covers all four spawns',
  );

  const queued = new Set();
  const exited = new Set();

  for (let frame = 0; frame < 12000 && game.state.customers.length; frame++) {
    game.station('tomatoShelf').stock = 18;
    game.update(0.05);

    for (const customer of game.state.customers) {
      assert(game.isWalkable(customer.x, customer.z), `customer ${customer.id} remains walkable`);

      if (customer.phase === 'queue') {
        assert.equal(customer.basket.length, 1, 'queued customer bought the stocked item');
        queued.add(customer.id);
      }

      if (customer.phase === 'exit') exited.add(customer.id);
    }

    for (const cashier of game.state.stations.filter(
      /** 筛选已开放收银台持续服务，将回归测试聚焦购物、排队与离场导航。 */ (s) =>
        s.active && s.kind === 'cashier',
    )) {
      game._pay(cashier);
    }
  }

  assert.equal(game.state.customers.length, 0, 'all customers exit within simulated ten minutes');
  assert.equal(game.state.served, 20, 'all customers checked out');
  assert.equal(queued.size, 20, 'all customers visited the queue');
  assert.equal(exited.size, 20, 'all customers entered the exit phase');
  assert.equal(game.state.checkoutRevenue, 20 * 1, 'all twenty tomato purchases were charged');

  console.log(
    [
      'PASS 20 customers from all four configured spawns purchased, queued, ',
      'checked out and exited without collision',
    ].join(''),
  );
}

console.log('2 navigation regression tests passed.');
