import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 读取独立原生证据，避免用生产付款实现生成自己的预期。 */
function evidence(name) {
  return JSON.parse(
    readFileSync(new URL('../fidelity-audit/pad-payment/' + name, import.meta.url)),
  );
}

const native = evidence('native-first-six.json');
const profiles = evidence('player-profiles.json').profiles;

/** 隔离一个真实建设地贴；钱包与费用仅为测试夹具，不写回生产关卡。 */
function fixture({ cost = 3200, wallet = 100000, fps = 60 } = {}) {
  const definition = createDefaultLevelDefinition();

  definition.stages = [
    {
      ...definition.stages[0],
      id: 'native-pad',
      name: '原生付款夹具',
      cost,
      x: 0,
      z: 0,
      requires: [],
      requiresAny: [],
      stations: [],
    },
  ];

  definition.jobs = [];
  definition.initialUnlockedStages = [];
  definition.initialCash = [];
  const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });
  const payments = [];
  let frame = 0;

  Object.assign(game.state.player, { x: 0, z: 0, moving: false });
  game.state.money = wallet;

  game.onEvent = /** 只捕获实际业务发出的付款事件，并记录独立帧序号。 */ (event) => {
    if (event.type === 'expansion-payment') payments.push({ ...event, frame });
  };

  /** 按固定帧率推进实际付款入口，避免其他经营系统干扰本组原生边界。 */
  function advance(count = 1) {
    for (let index = 0; index < count; index++) {
      frame++;
      game.state.time = frame / fps;
      game._updateExpansionPads(1 / fps);
    }
  }

  /** 有界等待实际支付，防止错误实现让测试无限挂起。 */
  function untilPayments(count) {
    for (let index = 0; index < 1000 && payments.length < count; index++) advance();

    assert.equal(payments.length, count, '应在有界时间内产生指定笔数');
  }

  return { game, payments, advance, untilPayments };
}

for (const run of native.runs) {
  test(
    `native ${run.fps} FPS pays the first six exact frame amounts`,
    /** 对照从独立 ARM64 公式算出的原生帧号与整笔金额，拒绝逐元或追帧补付。 */ () => {
      const { game, payments, untilPayments } = fixture({ fps: run.fps });

      untilPayments(6);

      assert.deepEqual(
        payments.map(
          /** 从实际事件提取可审计时序，金额直接取业务结果。 */ (event) => ({
            frame: event.frame,
            time: event.time,
            amount: event.amount,
          }),
        ),
        run.events,
      );

      const total = payments.reduce(
        /** 每张纸币代表整笔金额，钱包与统计必须扣同一个总数。 */ (sum, event) =>
          sum + event.amount,
        0,
      );

      assert.equal(game.state.money, 100000 - total);
      assert.equal(game.state.stats.upgradeSpent, total);
      assert.equal(game.state.expansionPaid['native-pad'], total);
    },
  );
}

test(
  'native tail of ten cash is paid one by one',
  /** 尾款阈值含等号，不因之前的金额加速跳过最后十元。 */ () => {
    const { game, payments, untilPayments } = fixture({ cost: 10, wallet: 100 });

    untilPayments(10);
    assert(payments.every(/** 原生小尾款每次只投一元。 */ (event) => event.amount === 1));
    assert.equal(game.state.money, 90);
    assert.equal(game.state.expansionPaid['native-pad'], 10);
  },
);

test(
  'empty wallet continues native timers and amount acceleration',
  /** 缺钱不提前退出累计；补款后沿用同一次停留已经增长的单笔金额。 */ () => {
    const { game, payments, advance, untilPayments } = fixture({ wallet: 0 });

    advance(40);
    assert.equal(payments.length, 0);
    assert.equal(game._expansionCashAmount, 93);
    assert(game._expansionMultiplier > 1.38);
    game.state.money = 1000;
    untilPayments(1);
    assert.equal(payments[0].frame, 44);
    assert.equal(payments[0].amount, 109);
  },
);

test(
  'native whole bill clips to wallet and never overdraws',
  /** 第一笔已超过小额余额时仅支付现有钱，保留原金额停止增长标记。 */ () => {
    const { game, payments, untilPayments } = fixture({ wallet: 7 });

    untilPayments(1);
    assert.equal(payments[0].amount, 7);
    assert.equal(game.state.money, 0);
    assert.equal(game._expansionCashAmount, 7);
    assert.equal(game._expansionStopIncrease, true);
  },
);

test(
  'native whole bill clips against current remaining amount',
  /** 入场后余款变化仍以支付当帧为准，禁止沿用入场余额导致超额付款。 */ () => {
    const { game, payments, advance, untilPayments } = fixture({ wallet: 100 });

    advance();
    game.state.expansionPaid ??= {};
    game.state.expansionPaid['native-pad'] = 3185;
    untilPayments(1);
    assert.equal(payments[0].amount, 15);
    assert.equal(game.state.money, 85);
    assert.equal(game.state.expansionPaid['native-pad'], 3200);
  },
);

test(
  'last native bill completes only after its original .45 second flight',
  /** 预留全款立即扣钱包，但最后纸币落地前不能提前开设施或重复投币。 */ () => {
    const { game, payments, untilPayments } = fixture({ cost: 1, wallet: 1 });

    untilPayments(1);
    const last = payments[0];

    assert.equal(game.state.money, 0);
    assert.equal(game.state.padCashInFlight.length, 1);
    assert(!game.state.unlockedStages.includes('native-pad'));
    assert.equal(game.expansions[0].visibleRemaining, 1);
    game.state.time = last.time + 0.45 - 0.001;
    game._updateExpansionPads(0);
    assert(!game.state.unlockedStages.includes('native-pad'));
    assert.equal(payments.length, 1);
    game.state.time = last.time + 0.45 + 0.001;
    game._updateExpansionPads(0);
    assert(game.state.unlockedStages.includes('native-pad'));
    assert.equal(game.state.padCashInFlight.length, 0);
    assert.equal(game.state.money, 0);
    assert.equal(payments.length, 1);
  },
);

test(
  'existing native bill settles while camera controls remain locked',
  /** 镜头锁控阻止新交互但不冻结此前已经扣款并起飞的原生回调。 */ () => {
    const { game, payments, untilPayments } = fixture({ cost: 1, wallet: 1 });

    untilPayments(1);

    for (let frame = 0; frame < 6; frame++) game.update(0.1, { controlsLocked: true });

    assert(game.state.unlockedStages.includes('native-pad'));
    assert.equal(game.state.padCashInFlight.length, 0);
    assert.equal(game.state.money, 0);
    assert.equal(payments.length, 1);
  },
);

test(
  'save and load settle partially paid native bills without charging twice',
  /** 部分付款的在途记录随实际存档恢复，落地只改变显示进度而不重复扣款。 */ () => {
    const original = fixture({ wallet: 100 });

    original.untilPayments(1);
    const saved = original.game.serialize();
    const restored = fixture({ wallet: 100 });

    assert.equal(restored.game.load(saved), true);
    assert.equal(restored.game.state.money, 75);
    assert.equal(restored.game.state.padCashInFlight.length, 1);
    assert.equal(restored.game.expansions[0].visibleRemaining, 3200);

    for (let frame = 0; frame < 8; frame++) restored.game.update(0.1, { controlsLocked: true });

    assert.equal(restored.game.state.money, 75);
    assert.equal(restored.game.state.stats.upgradeSpent, 25);
    assert.equal(restored.game.state.expansionPaid['native-pad'], 25);
    assert.equal(restored.game.expansions[0].visibleRemaining, 3175);
    assert.equal(restored.game.state.padCashInFlight.length, 0);
    assert.equal(restored.payments.length, 0);
    assert(!restored.game.state.unlockedStages.includes('native-pad'));
  },
);

test(
  'new game reset discards native cash in flight and its completion callback',
  /** 重开清除上一局已排队落地的纸币，不能让旧回调在新局凭空开设施。 */ () => {
    const { game, untilPayments } = fixture({ cost: 1, wallet: 1 });

    untilPayments(1);
    assert.equal(game.state.padCashInFlight.length, 1);
    game.reset();
    assert.equal(game.state.padCashInFlight.length, 0);

    for (let frame = 0; frame < 8; frame++) game.update(0.1, { controlsLocked: true });

    assert(!game.state.unlockedStages.includes('native-pad'));
    assert.equal(game.state.stats.upgradeSpent, 0);
    assert.equal(game.state.padCashInFlight.length, 0);
  },
);

test(
  'leaving and reentering preserves native delay and payment clocks only',
  /** 原退出只重置单笔、增额时钟与频率倍率，重新进入按当前余款重算增量。 */ () => {
    const { game, advance } = fixture();

    advance(24);
    const delay = game._expansionDwell;
    const payment = game._expansionClock;

    assert(payment > 0);
    game.state.player.x = 30;
    advance();
    assert.equal(game._expansionDwell, delay);
    assert.equal(game._expansionClock, payment);
    assert.equal(game._expansionCashAmount, 1);
    assert.equal(game._expansionIncreaseClock, 0);
    assert.equal(game._expansionMultiplier, 1);
    assert.equal(game._expansionStopIncrease, false);
    game.state.expansionPaid['native-pad'] = 2200;
    game.state.player.x = 0;
    advance();
    assert.equal(game._expansionIncreaseAmount, 1);
    assert.equal(game._expansionCashAmount, 2);
    assert(game._expansionDwell > delay);
    assert(game._expansionClock > payment);
  },
);

test(
  'movement within a pad does not restart native payment',
  /** 原付款检查触发区域而非行走动画状态，框内移动不重置金额或停留。 */ () => {
    const { game, payments, advance, untilPayments } = fixture();

    advance(20);
    game.state.player.moving = true;
    game.state.player.x = 0.1;
    untilPayments(2);

    assert.deepEqual(
      payments.map(
        /** 验证移动后仍保持原第23与29帧的付款，而非重新开始等待。 */ (event) => [
          event.frame,
          event.amount,
        ],
      ),
      [
        [23, 25],
        [29, 49],
      ],
    );
  },
);

test(
  'all four complete native player profiles use the shared payment defaults',
  /** 四关均核对完整类型树字段，禁止把旧错位解码或构造器备用值当作实际参数。 */ () => {
    assert.deepEqual(
      profiles.map(/** 保留四个已核实的原场景身份。 */ (profile) => profile.scene),
      ['level1', 'level21', 'level3', 'level18'],
    );

    for (const profile of profiles) {
      assert.deepEqual(profile.fields, profiles[0].fields);
      assert.equal(profile.rawSHA256.length, 64);
    }

    const definitions = [
      undefined,
      ...['big-store1', 'store03', 'store13'].map(
        /** 每关都经过真实定义合并，防止某个关卡覆盖共享的正确默认参数。 */ (root) =>
          JSON.parse(
            readFileSync(
              new URL(
                `../cocos-first/assets/resources/mm/${root}/level-definition.json`,
                import.meta.url,
              ),
            ),
          ),
      ),
    ];

    for (const levelDefinition of definitions) {
      const game = new Game({ levelDefinition, config: { maxCustomers: 0 } });

      assert.equal(game.config.padDwell, profiles[0].fields.cashDelayDropOff);
      assert.equal(game.config.padPaymentInterval, profiles[0].fields.cashDropOffRate);
      assert.equal(game.config.padCashIncreaseInterval, profiles[0].fields.increaseDropAmountRate);

      assert.equal(
        game.config.padCashPaymentSpeedIncrease,
        profiles[0].fields.cashDropOffMultiplyOneSecondBy,
      );

      assert.equal(game._expansionCashAmount, 1);
    }
  },
);
