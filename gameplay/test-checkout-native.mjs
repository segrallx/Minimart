import assert from 'node:assert/strict';
import test from 'node:test';
import { Game } from './Game.ts';
import {
  customerTargetCount,
  activeCustomerCount,
} from '../cocos-first/assets/scripts/CustomerSpawnRules.ts';

/** 构造开局三设施并将玩家移开，隔离自动交互对收银时序的影响。 */
function opening(config = { maxCustomers: 0 }) {
  const g = new Game({ config });

  g.teleport(5, -23.45);
  g.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(g.unlock(id));

  g.teleport(-60, -50);

  return g;
}

const tick = /** 按固定步长推进模拟，精确核对 APK 收银阶段的时间边界。 */ (g, s) => {
  for (let i = 0; i < Math.round(s / 0.05); i++) g.update(0.05);
};

/** 创建带指定商品的顾客并放到真实队列槽位，构造可立即收银的状态。 */
function queued(g, items = ['tomato', 'egg', 'bread']) {
  const c = g._spawnCustomer();

  c.basket = [...items];

  c.demand = items.map(
    /** 按篮中商品生成需求记录，使测试交易保持相同商品数量。 */ (product) => ({
      product,
      quantity: items.filter(
        /** 统计当前商品在购物篮中的数量，用于构造匹配的需求。 */ (p) => p === product,
      ).length,
    }),
  );

  g._queue(c);

  const s = g.station('cashierA'),
    p = s.queueSlots[s.queue.indexOf(c.id)];

  c.x = p.x;
  c.z = p.z;
  c.path = [];

  return { c, s };
}

test(
  [
    'APK visible three-item service follows appear, LIFO packing, pickup, ',
    'payment, cash landing and release times',
  ].join(''),
  /** 验证三件商品的显示、后进先出装箱、付款、现金落地与队列释放时刻。 */ () => {
    const events = [],
      g = opening();

    g.onEvent = /** 记录收银事件及模拟时间，用于比较销售、落币和完成回调的间隔。 */ (e) =>
      events.push({ type: e.type, time: g.state.time, product: e.product });

    const { c, s } = queued(g),
      start = g.state.time;

    assert(g._pay(s));
    assert.equal(s.checkout.phase, 'appearing');
    assert.equal(c.phase, 'checkout');
    assert.equal(g.state.served, 0);
    tick(g, 0.25);
    assert.equal(s.checkout.phase, 'packing');
    assert.equal(c.checkoutPacked, 0);
    tick(g, 0.3);
    assert.equal(c.checkoutPacked, 1);
    assert.equal(s.checkout.lastProduct, 'bread');
    assert.equal(s.checkout.transfers[0].duration, 0.5);
    tick(g, 0.6);
    assert.equal(c.checkoutPacked, 3);
    assert.equal(s.checkout.phase, 'packing', 'one empty GetObject interval still remains');
    assert.equal(s.checkout.total, 8);

    assert.deepEqual(
      s.checkout.transfers.map(
        /** 提取搬运记录的商品顺序，验证装箱采用后进先出。 */ (t) => t.product,
      ),
      ['bread', 'egg', 'tomato'],
    );

    tick(g, 0.3);
    assert.equal(s.checkout.phase, 'closing');
    assert.equal(g.state.served, 0);
    tick(g, 0.75);
    assert.equal(s.checkout.phase, 'pickup');
    tick(g, 0.5);
    assert.equal(s.checkout.phase, 'payment-wait');
    assert.equal(c.phase, 'checkout');
    tick(g, 0.5);
    assert.equal(s.checkout.phase, 'cash-flight');
    assert.equal(c.phase, 'exit');
    assert.equal(g.state.served, 1);
    assert.equal(g.state.checkoutRevenue, 8);
    assert.equal(g.state.cashPickups.length, 0);
    assert(Math.abs(g.state.time - start - 3.2) < 1e-6);
    assert.equal(s.queue[0], c.id, 'cashier queue remains reserved during the final cash callback');
    tick(g, 0.3);
    assert.equal(g.state.cashPickups.length, 0);
    tick(g, 0.05);
    assert.equal(g.state.cashPickups.length, 8);

    assert.equal(
      g.config.coinPickupDelay,
      0,
      'landing must not add the former invented .25 second delay',
    );

    tick(g, 0.15);
    assert.equal(s.checkout, null);
    assert.equal(s.queue.length, 0);
    assert(Math.abs(g.state.time - start - 3.7) < 1e-6);

    const sale = events.find(
        /** 寻找销售确认事件，作为付款后回调时间的基准。 */ (e) => e.type === 'sale',
      ),
      land = events.find(
        /** 寻找现金落地事件，验证收入延迟生成的准确时长。 */ (e) => e.type === 'coin-spawn',
      ),
      finish = events.find(
        /** 寻找收银完成事件，验证队列保留到最终回调结束。 */ (e) => e.type === 'checkout-complete',
      );

    assert(Math.abs(land.time - sale.time - 0.35) < 1e-6);
    assert(Math.abs(finish.time - sale.time - 0.5) < 1e-6);
  },
);

test(
  [
    'repeated servicing calls do not advance time, and leaving the cashier ',
    'does not cancel a started box',
  ].join(''),
  /** 验证重复服务请求不会推进时间，且玩家离开不会取消已开始的装箱。 */ () => {
    const g = opening(),
      { c, s } = queued(g, ['tomato']);

    assert(g._pay(s));
    const co = s.checkout;

    for (let i = 0; i < 100; i++) assert(g._pay(s));

    assert.strictEqual(s.checkout, co);
    assert.equal(co.timer, 0);
    assert.equal(g.state.served, 0);
    g.teleport(-70, -40);
    tick(g, 3.2);
    assert.equal(g.state.served, 1);
    assert.equal(g.state.checkoutRevenue, 1);
    assert.equal(g.state.cashPickups.length, 1);
    assert.equal(s.checkout, null);
    assert.equal(c.phase, 'exit');
  },
);

test(
  'manual and hired cashier share one service lifecycle without double charges',
  /** 验证玩家与雇佣收银员共用同一交易生命周期，避免重复计费。 */ () => {
    const g = opening(),
      { c, s } = queued(g, ['tomato', 'tomato']);

    g.state.workers = [
      {
        id: 'worker-cashierA',
        jobId: 'cashierA',
        role: 'cashier',
        x: s.usePoint.x,
        z: s.usePoint.z,
        inventory: [],
        clock: 0,
      },
    ];

    g.teleport(s.usePoint.x, s.usePoint.z);
    g.update(0.05);
    assert(s.checkout);
    assert.equal(g.state.workers[0].working, true);
    const co = s.checkout;

    g._pay(s);
    assert.strictEqual(s.checkout, co);
    tick(g, 4);
    assert.equal(g.state.served, 1);
    assert.equal(g.state.checkoutRevenue, 2);
    assert.equal(g.state.workers[0].working, false);
    assert.equal(g.state.earned, 2);
  },
);

test(
  [
    'saving in packing or after payment resumes the pending transaction ',
    'without losing or duplicating revenue',
  ].join(''),
  /** 验证装箱中和付款后的存档都可恢复，收入与现金不会丢失或重复。 */ () => {
    const g = opening(),
      { s } = queued(g);

    g._pay(s);
    tick(g, 0.85);
    assert.equal(s.checkout.packed, 2);
    const resumed = new Game({ config: { maxCustomers: 0 } });

    assert(resumed.load(g.serialize()));
    assert.equal(resumed.station('cashierA').checkout.packed, 2);
    tick(resumed, 4);
    assert.equal(resumed.state.served, 1);
    assert.equal(resumed.state.checkoutRevenue, 8);
    assert.equal(resumed.state.cashPickups.length, 8);

    const pending = opening(),
      q = queued(pending);

    pending._pay(q.s);
    tick(pending, 3.4);
    assert.equal(q.s.checkout.phase, 'cash-flight');
    assert.equal(q.s.checkout.cashLanded, false);
    assert.equal(pending.state.served, 1);
    const afterPay = new Game({ config: { maxCustomers: 0 } });

    assert(afterPay.load(pending.serialize()));
    tick(afterPay, 0.5);
    assert.equal(afterPay.state.served, 1);
    assert.equal(afterPay.state.checkoutRevenue, 8);
    assert.equal(afterPay.state.cashPickups.length, 8);
  },
);

test(
  [
    'ordinary APK population starts at two unlocked slots and replaces paid ',
    'customers while old customers are exiting',
  ].join(''),
  /** 验证普通顾客数量由解锁槽位决定，付款顾客离店时即可补充新顾客。 */ () => {
    const g = opening({ maxCustomers: null });

    g.update(0.05);
    assert.equal(customerTargetCount(g.state), 2);
    assert.equal(g.state.customers.length, 2);

    assert(
      g.state.customers.every(
        /** 确认初始激活的顾客都处于入场阶段，避免跳过原始入场流程。 */ (c) =>
          c.phase === 'entering',
      ),
    );

    const first = g.state.customers[0];

    assert.equal(first.x, -37.900001525878906);
    assert.equal(first.z, 10.400001525878906);
    tick(g, 0.95);
    assert.equal(first.demand, null);
    tick(g, 0.05);
    assert(first.demand?.length);
    g.state.customers = [];
    g.state.customerActivatedSlots = ['customer-slot-1', 'customer-slot-2'];
    const { c, s } = queued(g, ['tomato']);

    g._pay(s);
    g.update(0.05);
    assert.equal(activeCustomerCount(g.state), 2);
    tick(g, 2.55);
    assert.equal(c.phase, 'exit');
    assert.equal(activeCustomerCount(g.state), 2);

    assert.equal(
      g.state.customers.length,
      3,
      'the old exiting shopper and immediate replacement coexist',
    );

    const before = g.state.customers.length;

    g.config.maxCustomers = 0;

    g.state.customers.forEach(
      /** 将现有顾客切换为离场，验证测试专用零上限确实阻止补员。 */ (c) => (c.phase = 'exit'),
    );

    g.update(0.05);
    assert(g.state.customers.length <= before, 'test override zero disables ordinary replacements');
  },
);
