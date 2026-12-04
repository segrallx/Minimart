import assert from 'node:assert/strict';
import test from 'node:test';
import { CashSystem } from '../cocos-first/assets/scripts/simulation/CashSystem.ts';

/** 独立组装现金系统输入，保留实际领取算法并观测触发区检测次数和事件顺序。 */
function fixture(piles, inside = ['a', 'b']) {
  const events = [];
  const contacts = [];
  const layouts = [];

  const stations = Object.keys(piles).map(
    /** 每个钱堆有独立的持久柜台冷却，避免测试把不同柜台合成一个状态。 */
    (id) => ({ id }),
  );

  const cashPickups = Object.entries(piles).flatMap(
    /** 保存各堆原列表顺序，较后的钞票仍必须优先被领取。 */
    ([cashierId, count], pile) =>
      Array.from(
        { length: count },
        /** 柜台越后生成的钱堆越靠近玩家，用于区分距离优先与数组优先。 */
        (_, index) => ({
          id: `${cashierId}-${index}`,
          cashierId,
          x: 100 - pile * 20,
          y: 2.4,
          z: 0,
          age: 1,
          value: 1,
        }),
      ),
  );

  const game = {
    state: {
      cashPickups,
      player: { x: 0, z: 0, yaw: 0.5, y: 0.2 },
      time: 1,
      money: 0,
      earned: 0,
      stats: { coinCollected: 0 },
      unlockedStages: [],
    },
    config: { coinPickupDelay: 0.2, cashPickupSmallInterval: 0.1 },
    levelDefinition: { continuousOperation: true },
    station:
      /** 柜台查询保留原对象，领取帧和截止时间写回真实测试状态。 */
      (id) =>
        stations.find(
          /** 按稳定标识查找柜台，调用顺序不应影响归属。 */
          (station) => station.id === id,
        ),
    _insideCashPickupTrigger:
      /** 记录实际接触判定，玩家横坐标变化使所有柜台立即退出触发区。 */
      (player, cashierId) => {
        contacts.push(cashierId);

        return player.x === 0 && inside.includes(cashierId);
      },
    _cashSlotLayout:
      /** 领取后仍应逐柜台重新排布一次，保留调用顺序供断言。 */
      (cashier) => layouts.push(cashier.id),
    _emit:
      /** 记录每枚金币的实际交接参数，验证优化没有合并领取事件。 */
      (type, message, payload) => events.push({ type, message, ...payload }),
  };

  return { game, system: new CashSystem(game), events, contacts, layouts };
}

/** 提取实际领取事件中的编号，保留跨柜台和柜台内部的原有顺序。 */
function collectedIds(events) {
  return events.map(
    /** 只提取标识便于逐项核对，不改变事件记录或金币对象。 */
    (event) => event.coinId,
  );
}

test(
  'thousands of notes test each mature cashier once including negative contact results',
  /** 大量钞票只减少重复接触判定，仍按最近柜台逐张后进先出并保留金额账本。 */
  () => {
    const { game, system, events, contacts, layouts } = fixture({ a: 1200, b: 1200, c: 1200 });

    system.updateCashPickups(0.01);

    assert.deepEqual(contacts, ['a', 'b', 'c']);
    assert.deepEqual(collectedIds(events), ['b-1199', 'b-1198', 'a-1199', 'a-1198']);
    assert.deepEqual(layouts, ['b', 'a']);
    assert.equal(game.state.money, 4);
    assert.equal(game.state.earned, 4);
    assert.equal(game.state.stats.coinCollected, 4);
    assert.equal(game.state.cashPickups.length, 3596);

    assert(
      game.state.cashPickups.every(
        /** 未领取钞票仍逐枚增长年龄，远处钱堆不能因接触去重而停止成熟。 */
        (coin) => coin.age === 1.01,
      ),
    );

    assert(
      events.every(
        /** 每枚领取事件仍带有完整玩家朝向与地面高度，供正常飞币动画使用。 */
        (event) => event.to.yaw === 0.5 && event.to.rootY === 0.2 && event.value === 1,
      ),
    );
  },
);

test(
  'immature notes do not trigger contact checks and maturity keeps the batch threshold',
  /** 新钞在延迟前不测接触；成熟后才计入二十一张门槛，末尾新钞不抢先被领取。 */
  () => {
    const { game, system, contacts, events } = fixture({ a: 22, b: 10 });

    for (const coin of game.state.cashPickups)
      if (coin.cashierId === 'b' || ['a-20', 'a-21'].includes(coin.id)) coin.age = 0;

    system.updateCashPickups(0.1);
    assert.deepEqual(contacts, ['a']);
    assert.deepEqual(collectedIds(events), ['a-19']);
    game.state.time += 0.1;
    system.updateCashPickups(0.1);
    assert.deepEqual(contacts, ['a', 'a', 'b']);
    assert.deepEqual(collectedIds(events), ['a-19', 'b-9', 'a-21', 'a-20']);
  },
);

test(
  'contact results expire on every invocation and never delay entering or leaving a cashier',
  /** 阴性与阳性结果都只留在单次调用，移动出入和同一时刻再次调用仍即时检查玩家位置。 */
  () => {
    const { game, system, contacts, events } = fixture({ a: 21 });

    game.state.player.x = 10;
    system.updateCashPickups(0.01);
    assert.equal(events.length, 0);
    game.state.player.x = 0;
    system.updateCashPickups(0.01);
    assert.equal(events.length, 2);
    system.updateCashPickups(0.01);
    assert.equal(events.length, 2, 'same-frame guard survives repeated invocations');
    game.state.time += 0.01;
    game.state.player.x = 10;
    system.updateCashPickups(0.01);
    assert.equal(events.length, 2);
    game.state.time += 0.01;
    game.state.player.x = 0;
    system.updateCashPickups(0.01);
    assert.equal(events.length, 3);
    assert.deepEqual(contacts, ['a', 'a', 'a', 'a', 'a']);
  },
);

test(
  'native 9/10 and 20/21 cutoffs retain pending small-pile deadlines',
  /** 单次接触去重不绕过既有冷却，不把十张或二十张钱堆误判为双张批次。 */
  () => {
    for (const [count, expected] of [
      [1, 0],
      [9, 0],
      [10, 1],
      [20, 1],
      [21, 2],
    ]) {
      const { game, system, contacts, events } = fixture({ a: count });

      game.station('a').cashPickupNextAt = 100;
      system.updateCashPickups(0.01);
      assert.equal(events.length, expected, `pile=${count}`);
      assert.equal(game.state.money, expected);
      assert.deepEqual(contacts, ['a']);
      assert.equal(game.station('a').cashPickupNextAt, 100);
    }
  },
);

test(
  'invalid maturity values stay ineligible without querying a cashier',
  /** 非数值年龄保持旧比较规则，不能因负向早退写法而被当作成熟钞票。 */
  () => {
    const { game, system, contacts, events } = fixture({ a: 1 });

    game.state.cashPickups[0].age = NaN;
    system.updateCashPickups(0.01);
    assert.deepEqual(contacts, []);
    assert.deepEqual(events, []);
    assert.equal(game.state.money, 0);
  },
);
