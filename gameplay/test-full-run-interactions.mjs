import assert from 'node:assert/strict';
import test from 'node:test';
import { Game } from './Game.ts';

/** 按指定步长推进完整模拟，让等待、耐心和交互节奏在正常更新中接受测试。 */
const tick = (g, seconds, dt = 0.05) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) g.update(dt);
};

/** 开放初始收银台、货架和农田后把玩家移走，隔离顾客与员工的自主交互。 */
function opening() {
  const g = new Game({ config: { maxCustomers: 0 } });

  g.teleport(5, -23.45);
  g.update(0.05);

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(g.unlock(id));

  g.teleport(-60, -50);

  return g;
}

/** 生成真实顾客并替换订单、背包与路径，为指定交互状态提供受控样本。 */
function customer(g, demand) {
  g._spawnCustomer();
  const c = g.state.customers.at(-1);

  c.demand = demand;
  c.basket = [];

  c.desired = demand.reduce(
    /** 累计订单各行数量，保持测试顾客的总需求与订单明细一致。 */
    (n, l) => n + l.quantity,
    0,
  );

  c.path = [];

  return c;
}

/** 沿真实解锁依赖开放所有设施并雇齐员工，为后期交互建立完整环境。 */
function all() {
  const g = opening();

  g.state.money = 200000;

  for (let i = 0; i < 30; i++) {
    for (const p of g.unlocks.filter(
      /** 只建设已开放且未完成的地贴，避免全量场景绕过解锁前置条件。 */
      (p) => p.available && !p.complete,
    ))
      g.unlock(p.id);

    for (const j of g.jobs.filter(
      /** 只雇用已开放且未入职的岗位，保持完整场景中的员工数量稳定。 */
      (j) => j.available && !j.hired,
    ))
      g.hire(j.id);
  }

  return g;
}

test(
  'expired shoppers with only locked goods leave or pay, and release their old shelf slot',
  /** 验证耐心耗尽且只剩锁定商品的顾客会离开或支付已有商品，同时释放旧货架站位。 */
  () => {
    const g = opening(),
      s = g.station('tomatoShelf'),
      c = customer(g, [
        { product: 'tomato', quantity: 0 },
        { product: 'egg', quantity: 2 },
      ]);

    c.angry = true;
    c.shelf = s.id;
    c.shelfSlot = 0;
    c.x = s.customerSlots[0].x;
    c.z = s.customerSlots[0].z;
    c.phase = 'waiting';
    g._selectShelf(c);
    assert.equal(c.phase, 'exit');
    assert(c.path.length);
    assert.equal(c.shelf, null);

    const partial = customer(g, [
      { product: 'tomato', quantity: 1 },
      { product: 'egg', quantity: 2 },
    ]);

    partial.angry = true;
    partial.basket = ['tomato'];
    g._selectShelf(partial);
    assert.equal(partial.phase, 'queue');
    assert.equal(partial.angry, false, 'the native GoToCashier callback closes the angry popup');
    assert.deepEqual(partial.basket, ['tomato']);
  },
);

test(
  'a locked-only order has finite patience while an active empty shelf is still visited',
  /** 验证仅含锁定商品的订单最终离开，而已开放但空货架仍需正常前往等待。 */
  () => {
    const g = opening(),
      c = customer(g, [
        { product: 'egg', quantity: 2 },
        { product: 'sauce', quantity: 1 },
      ]);

    g._selectShelf(c);
    assert.equal(c.phase, 'waiting');
    assert(c.waitingForLockedDemand);
    tick(g, 3.05);
    assert(c.patienceVisible);
    tick(g, 10.1);
    assert.equal(c.phase, 'exit');
    assert.equal(g.state.currentDemandIndex, 0);
    const active = customer(g, [{ product: 'tomato', quantity: 3 }]);

    g._selectShelf(active);
    assert.equal(active.phase, 'browse');
    assert(!active.waitingForLockedDemand, 'active zero-stock demand cannot be skipped');
  },
);

test(
  'long unattended opening and an old stuck save cannot fill the customer pool forever',
  /** 验证长时间无人经营与旧版卡住顾客都能让出名额，防止顾客池永久占满。 */
  () => {
    const g = opening();

    g.config.maxCustomers = 10;
    tick(g, 1200);

    assert(
      g._nextId > 20,
      'departures make room for later shoppers under the original two-slot opening population',
    );

    assert(g.state.customers.length <= 10);
    const old = JSON.parse(g.serialize());

    old.state.customers = old.state.customers.slice(0, 4);

    for (const c of old.state.customers) {
      c.phase = 'waiting';
      c.angry = true;
      c.basket = [];

      c.demand = [
        { product: 'tomato', quantity: 0 },
        { product: 'egg', quantity: 2 },
      ];

      c.shelf = null;
      c.path = [];
      delete c.waitingForLockedDemand;
    }

    const restored = new Game();

    assert(restored.load(old));

    const ids = restored.state.customers.map(
      /** 记录旧存档中的顾客编号，区分迁移后离开的旧顾客与后来生成的新顾客。 */
      (c) => c.id,
    );

    tick(restored, 40);

    assert(
      restored.state.customers.every(
        /** 确认等待足够久后所有旧顾客均已离场，防止仅人数下降掩盖残留卡死。 */
        (c) => !ids.includes(c.id),
      ),
      'legacy stuck customers are routed out',
    );
  },
);

test(
  'waiting customers retain an occupied shelf slot until they depart',
  /** 验证等待中的顾客继续占用货架站位，仅进入离场阶段后才释放。 */
  () => {
    const g = opening(),
      s = g.station('tomatoShelf'),
      c = customer(g, [{ product: 'tomato', quantity: 2 }]);

    c.shelf = s.id;
    c.shelfSlot = 0;
    c.phase = 'waiting';
    Object.assign(c, { x: s.customerSlots[0].x, z: s.customerSlots[0].z });
    assert.equal(g._shelfSlotFree(s, 0, 'other'), false);
    c.phase = 'exit';
    assert.equal(g._shelfSlotFree(s, 0, 'other'), true);
  },
);

test(
  'worker trips use carrying capacity, including collecting across crop fields',
  /** 验证员工按自身容量装货，升级后能跨农田继续收集再进入配送。 */
  () => {
    const g = all(),
      w = g.state.workers.find(
        /** 定位番茄上货员，隔离其他员工对采集和配送状态的影响。 */
        (w) => w.jobId === 'shelfA',
      ),
      s = g.station('tomato1'),
      s2 = g.station('tomato2'),
      dest = g.station('tomatoShelf');

    g.state.workers = [w];
    g.state.customers = [];

    for (const source of g._sources('tomato')) source.stock = 0;

    s.stock = 3;
    dest.stock = 0;

    Object.assign(w, {
      x: s.usePoint.x,
      z: s.usePoint.z,
      inventory: [],
      task: null,
      delivery: null,
      path: [],
      clock: 0,
    });

    for (let i = 0; i < 7; i++) g._updateWorkers(0.01);

    assert.equal(w.inventory.length, 3);
    assert.equal(w.task.phase, 'deliver');
    assert.equal(s.stock, 0);

    Object.assign(w, {
      x: s.usePoint.x,
      z: s.usePoint.z,
      capacity: 6,
      inventory: [],
      task: null,
      delivery: null,
      path: [],
      clock: 0,
    });

    s.stock = 3;
    s2.stock = 3;

    for (let i = 0; i < 2000 && w.inventory.length < 6; i++) g._updateWorkers(0.01);

    assert.equal(w.inventory.length, 6);
    assert.equal(w.task.phase, 'deliver');
    assert.equal(s.stock + s2.stock, 0);
  },
);

test(
  [
    'a destination filled during transit preserves worker goods and unloads ',
    'one item per cadence',
  ].join(''),

  /** 验证配送途中货架变满时员工保留货物，腾位后每次节奏仅卸一件且不远程退货。 */
  () => {
    const g = all(),
      w = g.state.workers.find(
        /** 定位上货员并构造持货抵达满货架的配送状态。 */
        (w) => w.jobId === 'shelfA',
      ),
      dest = g.station('tomatoShelf');

    g.state.workers = [w];
    g.state.customers = [];

    const before = g._sources('tomato').map(
      /** 记录配送前各来源库存，作为货物不会远程退回农田的比较基准。 */
      (s) => s.stock,
    );

    Object.assign(w, {
      x: dest.usePoint.x,
      z: dest.usePoint.z,
      inventory: ['tomato', 'tomato', 'tomato'],
      task: { phase: 'deliver', dest: dest.id, point: dest.usePoint, product: 'tomato' },
      delivery: { id: dest.id, point: dest.usePoint },
      path: [],
      target: dest.usePoint,
      clock: 0,
    });

    dest.stock = dest.capacity;
    g._updateWorkers(0.1);
    assert.equal(w.inventory.length, 3);

    assert.deepEqual(
      g._sources('tomato').map(
        /** 读取配送后的来源库存，检查满货架等待没有偷偷返还货物。 */
        (s) => s.stock,
      ),
      before,
      'no remote return of carried stock',
    );

    dest.stock--;
    g._updateWorkers(0.03);
    assert.equal(w.inventory.length, 2);
    assert.equal(dest.stock, dest.capacity);
    g._updateWorkers(0.1);
    assert.equal(w.inventory.length, 2);
  },
);

test(
  [
    'cashier employee has an idle/working lifecycle and customers use the ',
    'APK half-second pickup rate',
  ].join(''),

  /** 验证收银员空闲到工作的生命周期，以及顾客严格在半秒间隔后拿取商品。 */
  () => {
    const g = all(),
      w = g.state.workers.find(
        /** 定位固定收银员，核对队列到达前后的工作状态变化。 */
        (w) => w.jobId === 'cashierA',
      ),
      s = g.station('cashierA');

    g.state.workers = [w];
    g.state.customers = [];
    g._updateWorkers(0.1);
    assert.equal(w.working, false);
    const c = customer(g, [{ product: 'tomato', quantity: 1 }]);

    c.basket = ['tomato'];
    g._queue(c);
    Object.assign(c, { x: s.queueSlots[0].x, z: s.queueSlots[0].z });
    c.path = [];
    g._updateWorkers(0.01);
    assert.equal(w.working, true);
    assert.equal(c.phase, 'checkout');

    for (let i = 0; i < 100 && s.checkout; i++) g.update(0.05);

    assert.equal(c.phase, 'exit');
    g._updateWorkers(0.01);
    assert.equal(w.working, false);
    const buyer = customer(g, [{ product: 'tomato', quantity: 2 }]);

    g._selectShelf(buyer);
    const shelf = g.station(buyer.shelf);

    Object.assign(buyer, {
      x: shelf.customerSlots[buyer.shelfSlot].x,
      z: shelf.customerSlots[buyer.shelfSlot].z,
    });

    buyer.path = [];
    buyer.wait = 0;
    shelf.stock = 2;
    g._updateCustomers(0.49);
    assert.equal(buyer.basket.length, 0);
    g._updateCustomers(0.01);
    assert.equal(buyer.basket.length, 1);
  },
);

test(
  [
    'APK pressure fallback selects a basic help order and all nine native ',
    'customer skins are reachable',
  ].join(''),

  /** 验证经营压力会选择可完成的基础援助订单，并覆盖第九种原始顾客外观。 */
  () => {
    const g = opening();

    g.state.currentDemandIndex = 25;

    g.state.customers = Array.from(
      { length: 5 },
      /** 生成五名无法完成需求的等待顾客，触发 APK 的压力援助分支。 */
      (_, i) => ({
        id: 'pressure' + i,
        phase: 'waiting',
        demandUnachievable: true,
      }),
    );

    const c = { id: 'help', basket: [] };

    g.state.customers.push(c);

    g._random =
      /** 固定随机值为最小端点，使援助订单选择可重复并核对基础订单编号。 */
      () => 0;

    g._assignDemand(c);
    assert(c.demandToHelpPlayers);
    assert(c.authoredDemandIndex < 34);
    assert.equal(c.authoredDemandIndex, 0);
    const h = opening();

    h._random =
      /** 固定随机值接近最大端点，验证最后一种顾客外观不会被随机范围排除。 */
      () => 0.999999;

    h._spawnCustomer();
    assert.equal(h.state.customers[0].color, 8);
  },
);
