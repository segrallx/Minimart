import assert from 'node:assert/strict';
import test from 'node:test';
import { Game } from './Game.ts';

/** 创建指定数量的收银台钞票并隔离顾客与开局资金，为各拾取阈值提供纯净样本。 */
function fixture(count) {
  const events = [];

  const game = new Game({
    config: { maxCustomers: 0 },
    onEvent:
      /** 记录实际领钱事件，核对金额、顺序与交接参数而非只检查余额。 */
      (event) => events.push(event),
  });

  game.state.initialCash = [];
  const cashier = game.station('cashierA');

  game.teleport(cashier.usePoint.x, cashier.usePoint.z);
  game._spawnCash(count, cashier);

  return { game, cashier, events };
}

/** 显式推进模拟时间后只执行拾钞系统，用精确时间步测试同帧守卫与冷却边界。 */
function step(game, dt = 0.01) {
  game.state.time += dt;
  game._updateCashPickups(dt);
}

/** 从事件记录中提取领钱事件，统一后续金额和交接断言的输入。 */
const collected = (events) =>
  events.filter(
    /** 只保留领钱事件，排除生成钞票等非领取事件。 */
    (event) => event.type === 'coin-collected',
  );

test(
  'native cash counts 0..9 take one immediately, then wait .1 seconds without catch-up',
  /** 验证不足十张时每次领取一张并遵守0.1 秒间隔，禁止同帧重复或长帧追补。 */
  () => {
    for (let count = 0; count <= 9; count++) {
      const { game, cashier, events } = fixture(count);

      step(game);
      assert.equal(game.state.money, Math.min(1, count), `pile=${count}`);
      game._updateCashPickups(1);
      assert.equal(game.state.money, Math.min(1, count), 'same-frame calls cannot collect again');
      step(game, 0.099);
      assert.equal(game.state.money, Math.min(1, count));
      step(game, 0.001);
      assert.equal(game.state.money, Math.min(2, count), 'deadline equality permits pickup');
      step(game, 5);
      assert.equal(game.state.money, Math.min(3, count), 'long frame never catches up');
      assert.equal(collected(events).length, game.state.money);

      if (count) assert(cashier.cashPickupNextAt > 0);
    }
  },
);

test(
  'native 10..20 piles ignore .1 timer but still take only one per frame',
  /** 验证十至二十张分支暂时忽略小钱堆冷却，但跌回九张后立即恢复截止时间限制。 */
  () => {
    for (let count = 10; count <= 20; count++) {
      const { game, cashier, events } = fixture(count);

      cashier.cashPickupNextAt = 100;
      step(game, 0.001);
      assert.equal(game.state.money, 1, `pile=${count}`);

      assert.equal(
        cashier.cashPickupNextAt,
        100,
        'large piles do not update the small-pile deadline',
      );

      game._updateCashPickups(0.1);
      assert.equal(game.state.money, 1, 'same frame remains guarded even above nine');
      step(game, 0.001);
      assert.equal(game.state.money, count === 10 ? 1 : 2, 'now-small pile obeys prior deadline');
      assert.equal(game.state.earned, game.state.money);
      assert.equal(game.state.stats.coinCollected, game.state.money);
      assert.equal(collected(events).length, game.state.money);
    }
  },
);

test(
  'native 21+ takes two LIFO notes and emits individual original positions and actor metadata',
  /** 验证超过二十张时每帧领取末尾两张，并保留每张钞票的起点与玩家交接姿态。 */
  () => {
    for (const count of [21, 22, 30, 80]) {
      const { game, events } = fixture(count);

      game.state.player.yaw = 1.2;
      game.state.player.y = 0.4;

      const expected = game.state.cashPickups
        .slice(-2)
        .reverse()
        .map(
          /** 复制预期领取的末尾钞票，防止实际拾取修改对象后污染比较基准。 */
          (coin) => ({ ...coin }),
        );

      step(game, 0.001);
      const transfers = collected(events);

      assert.equal(game.state.money, 2, `pile=${count}`);
      assert.equal(game.state.cashPickups.length, count - 2);

      assert.deepEqual(
        transfers.map(
          /** 提取事件中的钞票编号，核对双张领取的后进先出顺序。 */
          (e) => e.coinId,
        ),
        expected.map(
          /** 提取预期钞票编号，与实际事件逐张对应。 */
          (c) => c.id,
        ),
      );

      assert.deepEqual(
        transfers.map(
          /** 提取每次交接起点，检查动画数据仍指向各自钞票位置。 */
          (e) => e.from,
        ),
        expected.map(
          /** 把预期钞票位置投影为交接坐标，避免额外状态字段影响比较。 */
          (c) => ({ x: c.x, y: c.y, z: c.z }),
        ),
      );

      assert(
        transfers.every(
          /** 逐条检查面值和玩家朝向、高度，确保双张领取都携带完整动画目标。 */
          (e) => e.amount === 1 && e.to.yaw === 1.2 && e.to.rootY === 0.4,
        ),
      );

      game._updateCashPickups(0.1);
      assert.equal(game.state.money, 2, 'two notes are one guarded batch');
      step(game, 0.001);
      assert.equal(game.state.money, count >= 23 ? 4 : 3, '21/22 falls below double threshold');
    }
  },
);

test(
  'crossing 21/20 and 10/9 preserves native deadlines and note identities through saves',
  /** 验证钱堆跨越二十张与十张阈值、反复读档时仍保留同帧守卫和小钱堆冷却。 */
  () => {
    const { game } = fixture(23);

    /** 通过真实序列化重新创建模拟，验证冷却和帧状态跨存档恢复而非沿用内存对象。 */
    const reload = (original) => {
      const restored = new Game({ config: { maxCustomers: 0 } });

      assert(restored.load(original.serialize()));

      return restored;
    };

    step(game);
    assert.equal(game.state.cashPickups.length, 21);
    let resumed = reload(game);

    resumed._updateCashPickups(0.01);
    assert.equal(resumed.state.cashPickups.length, 21, 'save at same frame does not repeat batch');
    step(resumed);
    assert.equal(resumed.state.cashPickups.length, 19);

    while (resumed.state.cashPickups.length > 10) step(resumed);

    resumed = reload(resumed);
    step(resumed);
    assert.equal(resumed.state.cashPickups.length, 9);
    step(resumed);
    assert.equal(resumed.state.cashPickups.length, 8, 'first <=9 call starts timer');
    const nextAt = resumed.station('cashierA').cashPickupNextAt;

    resumed = reload(resumed);
    assert.equal(resumed.station('cashierA').cashPickupNextAt, nextAt);
    step(resumed, 0.099);
    assert.equal(resumed.state.cashPickups.length, 8);
    step(resumed, 0.001);
    assert.equal(resumed.state.cashPickups.length, 7);
    assert.equal(resumed.state.money + resumed.state.cashPickups.length, 23);
  },
);

test(
  'small-pile timer survives trigger exit and replenishment bypass until count falls to nine',
  /** 验证离开再进入不重置冷却；补货到十张可临时走大堆分支，跌回九张继续受限。 */
  () => {
    const { game, cashier } = fixture(9);

    step(game);
    assert.equal(game.state.money, 1);
    game.teleport(-60, -50);
    step(game, 0.02);
    game.teleport(cashier.usePoint.x, cashier.usePoint.z);
    step(game, 0.02);
    assert.equal(game.state.money, 1, 'leaving trigger does not reset deadline');
    game._spawnCash(2, cashier);
    step(game, 0.001);
    assert.equal(game.state.money, 2, 'ten bypasses active small-pile cooldown');
    step(game, 0.001);
    assert.equal(game.state.money, 2, 'nine resumes that same deadline');
    step(game, 0.1);
    assert.equal(game.state.money, 3);
  },
);

test(
  'each cashier owns an independent frame guard and small-pile deadline',
  /** 验证同帧重叠拾取区域的收银台各自独立计时，既不互相阻挡也不重复领取。 */
  () => {
    const { game, cashier } = fixture(2);
    const second = game.station('cashierB');

    // 原始拾取区域重叠时，同一帧会分别调用两台收银台的输出控制器。
    second.cashPickupArea = cashier.cashPickupArea.map(
      /** 复制首个收银台的拾取区域，使两台输出控制器在同一玩家位置接受测试。 */
      (p) => ({ ...p }),
    );

    game._spawnCash(2, second);
    step(game);
    assert.equal(game.state.money, 2);

    assert(
      game.state.cashPickups.some(
        /** 检查第一收银台仍有剩余钞票，确认本轮只领取该台的一张。 */
        (c) => c.cashierId === cashier.id,
      ),
    );

    assert(
      game.state.cashPickups.some(
        /** 检查第二收银台仍有剩余钞票，确认它有独立的领取节奏。 */
        (c) => c.cashierId === second.id,
      ),
    );

    game._updateCashPickups(0.1);
    assert.equal(game.state.money, 2);
    step(game, 0.1);
    assert.equal(game.state.money, 4);
  },
);
