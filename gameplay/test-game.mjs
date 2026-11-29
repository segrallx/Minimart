import assert from 'node:assert/strict';
import { Game, STAGES, JOBS, PRODUCTS } from './Game.ts';

/** 以固定0.05 秒步长推进模拟，让生产、耐心和收银按正常帧节奏运行。 */
const idle = (g, seconds) => {
  for (let i = 0; i < Math.ceil(seconds / 0.05); i++) g.update(0.05);
};

/** 移动到原始开局钱堆并收完十元，核对资金与钞票清空状态。 */
const collectInitialCash = (g) => {
  g.teleport(5.2, -23.45);
  idle(g, 1);
  assert.equal(g.state.money, 10);
  assert.equal(g.state.initialCash.length, 0);
};

/** 沿寻路结果持续更新直到到达目标，并限制帧数以使路径卡死能失败退出。 */
const walk = (g, x, z) => {
  assert(g.moveTo(x, z), `path to ${x},${z}`);

  for (let i = 0; i < 3000 && g._playerPath.length; i++) g.update(0.05);

  assert(
    Math.hypot(g.state.player.x - x, g.state.player.z - z) < 4,
    `arrived ${x},${z} got ${g.state.player.x},${g.state.player.z}`,
  );
};

const tests = [];

/** 同步运行单项回归并记录通过名称；断言失败时直接中止，避免误报通过。 */
const test = (name, fn) => {
  fn();
  tests.push(name);
  console.log('PASS', name);
};

test(
  'original opening chain spends exactly initial 10',
  /** 验证零资金开局、原始十元拾取和前三个设施的解锁依赖及费用。 */
  () => {
    const g = new Game();

    assert.equal(g.state.money, 0);
    assert.equal(g.state.initialCash.length, 10);
    collectInitialCash(g);

    assert.equal(
      g.state.stations.filter(
        /** 统计建设前已激活设施，确保开局没有提前开放内容。 */
        (s) => s.active,
      ).length,
      0,
    );

    assert.equal(g.unlock('tomato1'), false);

    for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) assert(g.unlock(id));

    assert.equal(g.state.money, 0);

    assert.equal(
      g.state.stations.filter(
        /** 统计依次解锁后的设施，确认开局三次建设全部生效。 */
        (s) => s.active,
      ).length,
      3,
    );
  },
);

test(
  'keyboard movement normalizes diagonal and click movement has collision',
  /** 验证斜向输入保持原始移动速度，并在开放农田后能通过寻路到达。 */
  () => {
    const g = new Game();

    const x = g.state.player.x,
      z = g.state.player.z;

    g.update(0.1, { x: 1, z: 1 });
    assert(Math.abs(Math.hypot(g.state.player.x - x, g.state.player.z - z) - 2.3) < 1e-8);
    collectInitialCash(g);

    for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) g.unlock(id);

    walk(g, 16, -25);
    assert(g.isWalkable(g.state.player.x, g.state.player.z));
  },
);

test(
  'harvest, stock, customer purchase, manual checkout, ground money pickup',
  /** 贯通玩家采收、补货、顾客购物、手动收银和地面领钱，防止单系统通过但经营链断裂。 */
  () => {
    const g = new Game({ config: { customerInterval: 2, customerSpeed: 30 } });

    collectInitialCash(g);

    for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) g.unlock(id);

    walk(g, 16, -25);
    idle(g, 4);
    assert.equal(g.state.player.inventory.length, 3);
    walk(g, 16.5, 10.39);
    idle(g, 0.4);
    assert(g.state.stats.stocked >= 3);
    walk(g, 5, -7.36);
    idle(g, 30);
    assert(g.state.served > 0, 'customer paid');
    assert(g.state.checkoutRevenue > 0);
    assert(g.state.money > 0, 'ground money collected at cashier');
    assert(g.state.earned > 0);
  },
);

test(
  'all serialized unlock branches and six hires expose all 31 facilities',
  /** 按可用依赖逐轮建设与雇用，验证全部设施、岗位和完成状态均可到达。 */
  () => {
    const g = new Game();

    g.state.money = 100000;
    let guard = 0;

    while (g.state.unlockedStages.length < STAGES.length && guard++ < 100) {
      for (const u of g.expansions.filter(
        /** 只建设当前可用且未解锁的地贴，避免绕过依赖链或重复付款。 */
        (x) => x.available && !x.unlocked,
      ))
        assert(g.unlock(u.id));

      for (const j of g.jobs.filter(
        /** 只雇用当前可用且未入职的岗位，避免重复雇用影响全链数量。 */
        (x) => x.available && !x.hired,
      ))
        assert(g.hire(j.id));
    }

    assert.equal(g.state.unlockedStages.length, STAGES.length);

    assert.equal(
      g.state.stations.filter(
        /** 统计激活设施，核对全部三十一项建设已生效。 */
        (s) => s.active,
      ).length,
      31,
    );

    assert.equal(g.state.workers.length, 6);
    assert(g.state.completed);

    assert.equal(
      new Set(
        g.state.workers.map(
          /** 提取员工职责并去重，确认完整通关包含三类员工。 */
          (w) => w.role,
        ),
      ).size,
      3,
    );
  },
);

test(
  'all production chains and hired roles run without direct inventory injection',
  /** 验证全部员工长期自动经营时能生产加工品、补齐全部商品并完成顾客结账。 */
  () => {
    const g = new Game({ config: { customerInterval: 2, customerSpeed: 30 } });

    g.state.money = 100000;

    for (let k = 0; k < 20; k++) {
      for (const u of g.expansions.filter(
        /** 筛出可用且未解锁地贴，逐轮开放自动经营的完整生产链。 */
        (x) => x.available && !x.unlocked,
      ))
        g.unlock(u.id);

      for (const j of g.jobs.filter(
        /** 筛出可用且未雇用岗位，补齐自动生产与上货所需员工。 */
        (x) => x.available && !x.hired,
      ))
        g.hire(j.id);
    }

    g.teleport(-60, -50);

    const produced = new Set(),
      stocked = new Set();

    g.onEvent =
      /** 分别记录生产和上货商品，检验自动经营确实经过每条商品链。 */
      (e) => {
        if (e.type === 'produced') produced.add(e.product);

        if (e.type === 'stock') stocked.add(e.product);
      };

    idle(g, 360);

    for (const product of ['egg', 'milk', 'sauce', 'flour', 'bread'])
      assert(produced.has(product), `${product} produced`);

    for (const product of Object.keys(PRODUCTS)) assert(stocked.has(product), `${product} stocked`);

    assert(g.state.served > 0, 'cashiers checked out autonomously');
  },
);

test(
  'partial pad payments survive save, continue, and reset',
  /** 验证地贴部分付款、读档续付、存储适配、坏档拒绝及重置，防止进度丢失或资金重复。 */
  () => {
    const g = new Game();

    collectInitialCash(g);
    g.teleport(5, -10);
    idle(g, 0.5);
    assert(g.expansions[0].paid > 0);
    assert(!g.station('cashierA').active);

    const saved = g.serialize(),
      restored = new Game();

    assert(restored.load(saved));
    assert.equal(restored.expansions[0].paid, g.expansions[0].paid);
    idle(restored, 1);
    assert(restored.station('cashierA').active);
    assert.equal(restored.state.money, 6);

    const mem = new Map(),
      storage = {
        setItem:
          /** 把存档字符串写入内存映射，模拟浏览器存储的写入接口。 */
          (k, v) => mem.set(k, v),
        getItem:
          /** 从内存映射读取原存档，验证恢复流程使用实际保存的数据。 */
          (k) => mem.get(k),
      };

    assert(restored.save(storage));
    const next = new Game();

    assert(next.restore(storage));
    assert.deepEqual(next.state, restored.state);
    assert.equal(next.load('{bad'), false);
    next.reset();
    assert.equal(next.state.money, 0);
    assert.equal(next.state.initialCash.length, 10);
    assert.equal(next.state.hired.length, 0);

    assert.equal(
      next.state.stations.filter(
        /** 统计重置后仍激活的设施，确保新局不沿用原建设状态。 */
        (s) => s.active,
      ).length,
      0,
    );
  },
);

console.log(`${tests.length} meaningful simulation tests passed.`);
