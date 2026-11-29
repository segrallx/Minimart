import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';
import {
  addUnlockCash,
  currentUnlockCash,
} from '../cocos-first/assets/scripts/runtime/UnlockCash.ts';

const big = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
    'utf8',
  ),
);

/** 用真实两店开局建立独立经营，不让客流或自动付款改变当前可用地贴集合。 */
function fixture(levelDefinition) {
  return new Game({ levelDefinition, config: { maxCustomers: 0 } });
}

/** 按真实前置关系逐个建设，推进到同时存在建设和招聘余款的经营节点。 */
function parallelPads(game) {
  game.state.money = 1000000;

  for (let step = 0; step < 30; step++) {
    const unlock = game.unlocks.find(
      /** 只完成当前可建设地贴，避免直接篡改激活链制造假并行。 */ (option) =>
        option.available && !option.complete,
    );

    const job = game.jobs.find(
      /** 寻找当前原生前置条件已经满足、尚未招聘的岗位。 */ (option) =>
        option.available && !option.hired,
    );

    if (unlock && job) return { unlock, job };

    assert(unlock || job, '真实经营必须仍有可推进的地贴');

    if (unlock) assert(game.unlock(unlock.id));
    else assert(game.hire(job.id));
  }

  assert.fail('真实两店均应在前期出现建设与招聘并行');
}

test(
  'default Classic and Big openings grant only their current pad balance regardless of wallet',
  /** 两店开局分别只有4和2金币的收银地贴；已有钱包不能被用来抵扣本次增加额。 */ () => {
    for (const [definition, amount] of [
      [undefined, 4],
      [big, 2],
    ]) {
      const game = fixture(definition);

      game.state.money = 123;
      const before = structuredClone(game.state);

      assert.equal(currentUnlockCash(game), amount);
      assert.deepEqual(game.state, before, '计算金额必须保持整个经营存档不变');
      assert.equal(addUnlockCash(game), amount);
      assert.deepEqual(game.state, { ...before, money: 123 + amount });
    }
  },
);

test(
  'real partial construction and hiring balances repeat as wallet increments without earning revenue',
  /** 使用真实并行地贴和部分已付存档；重复点击只加余款，不支付、不解锁、不污染收入。 */ () => {
    for (const [definition, full, remaining] of [
      [undefined, 135, 130],
      [big, 45, 40],
    ]) {
      const game = fixture(definition);
      const { unlock, job } = parallelPads(game);

      assert.equal(currentUnlockCash(game), full);

      assert(
        game.unlocks.some(
          /** 已完成建设仍可能available，但必须从补款金额中排除。 */ (option) => option.complete,
        ),
      );

      assert(
        game.unlocks.some(
          /** 后续不可用地贴有正价，不能预支它们的解锁费用。 */ (option) =>
            !option.available && option.cost > 0,
        ),
      );

      game.state.expansionPaid = { [unlock.id]: 3 };
      game.state.jobPaid = { [job.id]: 2 };
      game.state.money = 7;
      game.state.earned = 19;
      game.state.checkoutRevenue = 23;
      game.state.upgradePads.push({ cost: 9999, remaining: 9999, available: true });
      const before = structuredClone(game.state);

      assert.equal(currentUnlockCash(game), remaining);
      assert.equal(addUnlockCash(game), remaining);
      assert.equal(addUnlockCash(game), remaining);
      assert.deepEqual(game.state, { ...before, money: 7 + remaining * 2 });
    }
  },
);

test(
  'only available unfinished pads with positive finite integer currency enter the total',
  /** 验证余款优先、缺省价格和整数金额，并拒绝完成标记、无效数值及非严格可用状态。 */ () => {
    const game = {
      unlocks: [
        { available: true, remaining: 7, cost: 100 },
        { available: true, cost: 4 },
        { available: true, remaining: null, cost: 3 },
        { available: true, remaining: 2.9 },
        { available: true, remaining: 0, cost: 50 },
        { available: true, remaining: -1 },
        { available: true, remaining: Infinity },
        { available: true, remaining: NaN },
        { available: true, remaining: '10' },
        { available: true, remaining: 30, complete: true },
        { available: true, remaining: 40, unlocked: true },
        { available: false, remaining: 50 },
        { available: 1, remaining: 60 },
        { remaining: 70 },
      ],
      jobs: [
        { available: true, remaining: 5 },
        { available: true, remaining: 80, hired: true },
      ],
      upgrades: [{ available: true, remaining: 900 }],
      state: { money: 9, earned: 11 },
    };

    assert.equal(currentUnlockCash(game), 21);
    assert.equal(addUnlockCash(game), 21);
    assert.deepEqual(game.state, { money: 30, earned: 11 });
    game.unlocks = [];
    game.jobs = [];
    assert.equal(addUnlockCash(game), 0);
    assert.deepEqual(game.state, { money: 30, earned: 11 });
  },
);
