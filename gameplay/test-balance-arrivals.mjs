import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 用真正首店设施准备三个明确人口槽，第三槽继续受未开放的建设阶段限制。 */
function definition(arrival = { mode: 'timed', interval: 2, replacementDelay: 3, firstDelay: 1 }) {
  const level = createDefaultLevelDefinition();

  if (arrival) level.balance = { customerArrival: arrival };

  level.simulation = { maxCustomers: 3 };

  level.customerActivationSlots = [
    { id: 'slot-a', stage: 'tomato1', initialPosition: { x: -25, z: 20 } },
    { id: 'slot-b', stage: 'tomato1', initialPosition: { x: -15, z: 20 } },
    { id: 'slot-c', stage: 'tomato2', initialPosition: { x: -5, z: 20 } },
  ];

  return level;
}

/** 建设夹具只开放真实收银、货架和产出，不直接插入顾客或跳过运行时人口更新。 */
function gameFor(level = definition()) {
  const game = new Game({ levelDefinition: level });

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) game._openStage(id);

  game._updateCustomerPopulation();

  return game;
}

/** 按普通游戏帧推进模拟时钟，覆盖真实 Game.update 调用和暂停早退行为。 */
function advance(game, duration) {
  let remaining = duration;

  while (remaining > 1e-9) {
    const step = Math.min(0.05, remaining);

    game.update(step);
    remaining -= step;
  }
}

/** 只统计仍在营业的顾客，与实际人口限制使用相同的离店释放语义。 */
function live(game) {
  return game.state.customers.filter(
    /** 已离店或等待删除的角色不占新顾客的营业名额。 */
    (customer) => customer.phase !== 'exit' && !customer.remove,
  );
}

test(
  'timed arrivals honor the first delay, successful interval and independent replacement delay',
  /** 用连续游戏帧核对首位、第二位和离店后补员的准确时刻，未开放槽始终不能进人。 */
  () => {
    const game = gameFor();

    assert.equal(live(game).length, 0);
    advance(game, 0.95);
    assert.equal(live(game).length, 0);
    advance(game, 0.05);
    assert.equal(live(game).length, 1);
    advance(game, 1.95);
    assert.equal(live(game).length, 1);
    advance(game, 0.05);
    assert.equal(live(game).length, 2);

    assert(
      !live(game).some(/** 未解锁的第三槽不得提前开放。 */ (c) => c.populationSlot === 'slot-c'),
    );

    const first = live(game)[0];

    first.phase = 'exit';
    advance(game, 0.05);
    assert.equal(live(game).length, 1);
    advance(game, 2.95);
    assert.equal(live(game).length, 1);
    advance(game, 0.05);
    assert.equal(live(game).length, 2);
    assert.notEqual(live(game)[1].id, first.id);
    assert.equal(live(game)[1].populationSlot, 'slot-a');
  },
);

test(
  'an occupied entrance does not spend an arrival interval, a customer id or activation',
  /** 门口拥挤失败后下一帧即可重试，成功时钟与首次激活只在真实出生后前进。 */
  () => {
    const level = definition({ mode: 'timed', interval: 1, replacementDelay: 0, firstDelay: 0 });

    level.simulation.customerSpawnMinDistance = 100;
    const game = gameFor(level);

    assert.equal(live(game).length, 1);
    const firstId = game._nextId;

    advance(game, 1.2);
    assert.equal(live(game).length, 1);
    assert.equal(game._nextId, firstId);
    assert.equal(game.state.customerArrivalState.lastArrivalAt, 0);
    assert.deepEqual(game.state.customerActivatedSlots, ['slot-a']);
    live(game)[0].x = 500;
    advance(game, 0.05);
    assert.equal(live(game).length, 2);
    assert(Math.abs(game.state.customerArrivalState.lastArrivalAt - 1.25) < 1e-8);
    assert.deepEqual(game.state.customerActivatedSlots, ['slot-a', 'slot-b']);
  },
);

test(
  'short intervals still admit one customer per simulation frame and respect the explicit cap',
  /** 小于帧长的间隔也不能同帧补齐，不能越过人数上限或把未开放槽当成额外名额。 */
  () => {
    const level = definition({
      mode: 'timed',
      interval: 0.001,
      replacementDelay: 0,
      firstDelay: 0,
    });

    level.simulation.maxCustomers = 1;
    const game = gameFor(level);

    assert.equal(live(game).length, 1);
    advance(game, 0.5);
    assert.equal(live(game).length, 1);
    game.config.maxCustomers = 3;
    game._updateCustomerPopulation();
    assert.equal(live(game).length, 2);
    game._openStage('tomato2');
    game._updateCustomerPopulation();
    assert.equal(live(game).length, 2, '同一模拟时刻不可重复出生');
    advance(game, 0.05);
    assert.equal(live(game).length, 3);
  },
);

test(
  'group arrivals keep their own cashier and replacement entrance',
  /** 分区出生仍遵守供应链开放条件，补员只回到原人口槽对应的分区入口。 */
  () => {
    const level = definition({
      mode: 'timed',
      interval: 0.2,
      replacementDelay: 0.3,
      firstDelay: 0,
    });

    level.customerGroups = [
      {
        id: 'left',
        products: ['tomato'],
        cashierStationId: 'cashierA',
        requires: ['tomato1'],
        spawnPoint: { x: -40, z: 35 },
      },
      {
        id: 'right',
        products: ['tomato'],
        cashierStationId: 'cashierA',
        requires: ['tomato2'],
        spawnPoint: { x: 40, z: 35 },
      },
    ];

    level.customerActivationSlots[0].customerGroupId = 'left';
    level.customerActivationSlots[1].customerGroupId = 'right';
    level.customerActivationSlots[2].customerGroupId = 'right';
    const game = gameFor(level);

    advance(game, 0.4);
    assert.equal(live(game).length, 1);
    assert.equal(live(game)[0].customerGroupId, 'left');
    const left = live(game)[0];

    left.phase = 'exit';
    advance(game, 0.05);
    advance(game, 0.3);
    const replacement = live(game)[0];

    assert.equal(replacement.populationSlot, 'slot-a');
    assert.equal(replacement.customerGroupId, 'left');
    assert.equal(replacement.cashierStationId, 'cashierA');
    assert.equal(replacement.x, -40);
    assert.equal(replacement.z, 35);
    game._openStage('tomato2');
    advance(game, 0.2);

    assert(
      live(game).some(/** 右区开放后才允许出现对应客群。 */ (c) => c.customerGroupId === 'right'),
    );
  },
);

test(
  'saving during a wait preserves absolute arrival time and a changed interval uses elapsed time',
  /** 半途读档继续首延迟与成功间隔，调整当前配置时按已过去时间计算而非重新计时。 */
  () => {
    const game = gameFor();

    advance(game, 0.6);
    const resumed = new Game({ levelDefinition: definition() });

    assert.equal(resumed.load(JSON.parse(game.serialize())), true);
    advance(resumed, 0.35);
    assert.equal(live(resumed).length, 0);
    advance(resumed, 0.05);
    assert.equal(live(resumed).length, 1);
    advance(resumed, 0.5);
    const saved = JSON.parse(resumed.serialize());
    const changed = definition({ mode: 'timed', interval: 1, replacementDelay: 3, firstDelay: 1 });
    const modified = new Game({ levelDefinition: changed });

    assert.equal(modified.load(saved), true);
    advance(modified, 0.45);
    assert.equal(live(modified).length, 1);
    advance(modified, 0.05);
    assert.equal(live(modified).length, 2);
  },
);

test(
  'old saves start a safe delay and pausing does not spend simulation time',
  /** 没有定时状态的旧档从载入时刻等待，暂停期间不按墙钟偷跑，也不瞬间补满。 */
  () => {
    const old = gameFor(definition(null));

    advance(old, 0.6);
    const saved = JSON.parse(old.serialize());

    saved.state.customers = [];
    delete saved.state.customerArrivalState;
    const game = new Game({ levelDefinition: definition() });

    assert.equal(game.load(saved), true);
    game.state.paused = true;
    advance(game, 2);
    assert.equal(game.state.time, 0.6);
    game.state.paused = false;
    advance(game, 0.95);
    assert.equal(live(game).length, 0);
    advance(game, 0.05);
    assert.equal(live(game).length, 0, '已有激活槽还需满足离店补员延迟');
    advance(game, 2);
    assert.equal(live(game).length, 1);
  },
);

test(
  'absent and explicit population mode keep the original immediate population behavior',
  /** 不配置或选择原版补位时仍一次补齐开放槽，保留原首次激活与随机补员路线。 */
  () => {
    const absent = gameFor(definition(null));

    const explicit = gameFor(
      definition({ mode: 'population', interval: 10, replacementDelay: 10, firstDelay: 10 }),
    );

    assert.equal(live(absent).length, 2);
    assert.equal(live(explicit).length, 2);
    assert.deepEqual(absent.state.customers, explicit.state.customers);
    absent.state.customers[0].phase = 'exit';
    explicit.state.customers[0].phase = 'exit';
    absent._updateCustomerPopulation();
    explicit._updateCustomerPopulation();
    assert.equal(live(absent).length, 2);
    assert.deepEqual(absent.state.customers, explicit.state.customers);
  },
);

test(
  'replacement waits survive save and load without resetting the vacancy clock',
  /** 离店后只等待了一半即存档，重开应继续剩余补员时间而非重新计时或立即出生。 */
  () => {
    const game = gameFor();

    advance(game, 3);
    live(game)[0].phase = 'exit';
    advance(game, 0.05);
    advance(game, 1.5);
    const resumed = new Game({ levelDefinition: definition() });

    assert.equal(resumed.load(JSON.parse(game.serialize())), true);

    assert.equal(
      resumed.state.customerArrivalState.slots['slot-a'].vacantSince,
      game.state.customerArrivalState.slots['slot-a'].vacantSince,
    );

    advance(resumed, 1.45);
    assert.equal(live(resumed).length, 1);
    advance(resumed, 0.05);
    assert.equal(live(resumed).length, 2);
  },
);

test(
  'the first delay starts only after an eligible population slot can admit guests',
  /** 未开放人口槽或明确关闭客流时不偷跑首延迟，后续开放仍完整等待首位顾客。 */
  () => {
    const level = definition();
    const game = new Game({ levelDefinition: level });

    advance(game, 2);
    assert.equal(live(game).length, 0);
    assert.equal(game.state.customerArrivalState.startedAt, null);
    game.config.maxCustomers = 0;

    for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) game._openStage(id);

    advance(game, 2);
    assert.equal(game.state.customerArrivalState.startedAt, null);
    game.config.maxCustomers = 3;
    advance(game, 0.05);
    advance(game, 0.95);
    assert.equal(live(game).length, 0);
    advance(game, 0.05);
    assert.equal(live(game).length, 1);
  },
);
