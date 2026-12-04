import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';
import {
  ThiefSystem,
  validateThiefDefinition,
} from '../cocos-first/assets/scripts/simulation/ThiefSystem.ts';

const source = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 明确提供既有落地币并关闭其它风险，仅隔离小偷和正式导航，不冒充自然开局。 */
function fixture(amount = 20, change) {
  const definition = structuredClone(source);

  definition.workerFatigue = false;
  definition.carryDecay = false;

  definition.thief = {
    spawnPoint: { x: 16, y: 0, z: 40 },
    entryPoint: { x: 16, y: 0, z: 36 },
    patrolBounds: { minX: 0, maxX: 72, minZ: 0, maxZ: 40 },
    firstSpawnSeconds: 0.1,
    respawnMinSeconds: 10,
    respawnMaxSeconds: 10,
    wanderSeconds: 60,
  };

  if (change) change(definition);

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 保留正式事件，所有钱款变化仍由两个正式系统执行。 */
    onEvent: (event) => events.push(event),
  });

  Object.assign(game.state.player, { x: -60, y: 0, z: -30 });
  game.state.unlockedStages.push('build-142');
  game.state.stage = game.state.unlockedStages.length;
  game.state.hired.push('worker-4');
  game._spawnCash(amount, game.station('u145'));

  return { game, system: new ThiefSystem(game), events };
}

/** 仅推进本专项，防止普通收款或加工自动加入夹具经济。 */
function tick(f, seconds, locked = false) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    const dt = Math.min(0.05, seconds - elapsed);

    f.game.state.time += dt;

    for (const coin of f.game.state.cashPickups) coin.age += dt;

    f.system.update(dt, locked);
  }
}

/** 等待正式状态经过指定边界，不直接造一个已背满钱的小偷。 */
function until(f, predicate, message) {
  for (let frame = 0; frame < 1600 && !predicate(); frame++) tick(f, 0.05);

  assert(predicate(), message);
}

/** 包含未领、追逐掉币、背币和永久损失，任何一枚钱都只能处于一个位置。 */
function wealth(f) {
  const state = f.game.state;

  return (
    state.money +
    state.cashPickups.reduce(
      /** 原金币与追逐金币同属真实现金数组，按金额而不是网格数量求和。 */
      (sum, coin) => sum + coin.value,
      0,
    ) +
    (state.thieves || []).reduce(
      /** 尚在背上的钱是风险金额，不提前算成永久损失。 */
      (sum, thief) => sum + thief.money,
      0,
    ) +
    (state.thief?.escapedLoss || 0)
  );
}

/** 完成真实入场偷取后才进入专项追逐，避免测试预先发放假背币。 */
function wander(f) {
  until(
    f,
    /** 只接受正式取币后的巡游阶段。 */
    () => f.game.state.thieves?.[0]?.phase === 'wander',
    '应正常走进并偷完金币',
  );

  return f.game.state.thieves?.[0];
}

/** 通过开局保护与真实现金两项门槛，仍从保存门口生成，而不是在现金旁传送。 */
test('小偷进场须开田招工且有真实落地币，禁用时保持旧关状态', () => {
  const f = fixture();

  f.game.state.hired = [];
  tick(f, 1);
  assert.equal(f.game.state.thieves.length, 0);
  f.game.state.hired.push('worker-4');
  tick(f, 0.05);
  const thief = f.game.state.thieves?.[0];

  assert.equal(thief.phase, 'enter');
  assert.equal(thief.money, 0);
  assert.deepEqual([thief.x, thief.z], [16, 40]);
  assert.equal(wealth(f), 20);
  const empty = fixture(0);

  tick(empty, 2);
  assert.equal(empty.game.state.thieves.length, 0);

  const disabled = fixture(
    20,
    /** 明确禁用不能初始化新风险状态。 */
    (definition) => {
      definition.thief = false;
    },
  );

  tick(disabled, 100);
  assert.equal(disabled.game.state.thief, undefined);
});

/** 从门口到真实收款点后逐枚拿币，钱包不动，二十封顶，巡游确实改变世界坐标。 */
test('小偷真实寻路偷二十枚并背着巡游，钱款守恒且未计入玩家收入', () => {
  const f = fixture(25);

  f.game.state.money = 7;
  const thief = wander(f);

  assert.equal(thief.money, 20);
  assert.equal(f.system.state.stolen, 20);
  assert.equal(f.game.state.money, 7);
  assert.equal(f.game.state.earned, 0);
  assert.equal(wealth(f), 32);

  const steals = f.events.filter(
    /** 每枚转移都来自正式偷取事件。 */
    (event) => event.type === 'thief-steal',
  );

  assert.equal(steals.length, 20);
  assert(steals[0].time > 1);
  const before = { x: thief.x, z: thief.z };

  tick(f, 0.5);
  assert(Math.hypot(before.x - thief.x, before.z - thief.z) > 1);
  assert(f.game.isWalkable(thief.x, thief.z));
  assert.equal(wealth(f), 32);
});

/** 先受惊再跑十秒，落下的币保留可捡，烟雾只带走剩余背币。 */
test('发现后逃跑掉钱，超时仅丢剩余余额，落地币仍可正常拾回', () => {
  const f = fixture();
  const thief = wander(f);

  Object.assign(f.game.state.player, { x: thief.x + 5, y: thief.y, z: thief.z });
  tick(f, 0.05);
  assert.equal(thief.phase, 'surprised');
  Object.assign(f.game.state.player, { x: -60, y: 0, z: -30 });
  tick(f, 0.4);
  assert.equal(thief.phase, 'flee');
  tick(f, 9.9);
  assert.equal(f.game.state.thieves.length, 1);
  assert(f.system.state.dropped > 0);
  assert.equal(wealth(f), 20);
  tick(f, 0.15);
  assert.equal(f.game.state.thieves.length, 0);
  assert.equal(f.system.state.escaped, 1);
  assert(f.system.state.escapedLoss > 0);
  assert.equal(f.system.state.dropped + f.system.state.escapedLoss, 20);
  assert.equal(wealth(f), 20);

  const gone = f.events.find(
    /** 唯一表现事件决定烟雾，不能同一消失反复生成多层烟雾。 */
    (event) => event.type === 'thief-disappeared',
  );

  assert.equal(gone.smoke, true);

  const coin = f.game.state.cashPickups.find(
    /** 已逃小偷的掉币仍保留在真实现金数组。 */
    (entry) => entry.source === 'thief-drop',
  );

  Object.assign(f.game.state.player, { x: coin.x, y: coin.groundHeight, z: coin.z });
  tick(f, 0.25);
  assert(f.game.state.money > 0);
  assert.equal(f.game.state.earned, f.game.state.money);
  assert.equal(f.system.state.recovered, f.game.state.money);
  assert.equal(wealth(f), 20);
});

/** 捕获不直接发钱，余额全落地；真正保存重载后仍只能收回一次。 */
test('追近捕获后剩余全掉落，保存重载不复制金币', () => {
  const f = fixture();
  const thief = wander(f);

  Object.assign(f.game.state.player, { x: thief.x + 4, y: thief.y, z: thief.z });
  tick(f, 0.45);
  assert.equal(thief.phase, 'flee');
  Object.assign(f.game.state.player, { x: thief.x, y: thief.y, z: thief.z });
  tick(f, 0.05);
  assert.equal(f.game.state.thieves.length, 0);
  assert.equal(f.system.state.caught, 1);
  assert.equal(f.system.state.escapedLoss, 0);
  assert.equal(f.system.state.dropped, 20);
  assert.equal(f.game.state.money, 0);
  const loaded = fixture(0);

  assert(loaded.game.load(f.game.serialize()));
  tick(loaded, 3);
  assert.equal(loaded.game.state.money, 20);
  assert.equal(loaded.system.state.recovered, 20);
  assert.equal(wealth(loaded), 20);
});

/** 部分取币和正在逃跑分别真实读档，恢复后保持同一背币与原十秒截止时间。 */
test('部分取币与追逐中途存档保持钱量、角色编号和截止时间', () => {
  const f = fixture();

  until(
    f,
    /** 正式逐枚偷到七枚时保存。 */
    () => f.game.state.thieves?.[0]?.money === 7,
    '应经过部分盗取',
  );

  const loaded = fixture(0);

  assert(loaded.game.load(f.game.serialize()));
  assert.equal(loaded.game.state.thieves?.[0].money, 7);
  const thief = wander(loaded);

  Object.assign(loaded.game.state.player, { x: thief.x + 5, y: thief.y, z: thief.z });
  tick(loaded, 0.45);
  Object.assign(loaded.game.state.player, { x: -60, y: 0, z: -30 });
  tick(loaded, 3);
  const startedAt = thief.fleeStartedAt;
  const again = fixture(0);

  assert(again.game.load(loaded.game.serialize()));
  assert.equal(again.game.state.thieves?.[0].fleeStartedAt, startedAt);
  assert.equal(again.system.state.stolen, 20);

  for (let frame = 0; frame < 150; frame++) {
    tick(again, 0.05);
    assert.equal(wealth(again), 20);
  }

  assert.equal(again.game.state.thieves.length, 0);
  assert.equal(again.system.state.escaped, 1);
});

/** 锁控期间玩家无法反应，平移截止时间；不同高度不隔层发现，非法作者配置报错。 */
test('锁控暂停不吞追逐时间，不隔层发现并拒绝非法配置', () => {
  const f = fixture();
  const thief = wander(f);

  Object.assign(f.game.state.player, { x: thief.x, y: (thief.y || 0) + 2.5, z: thief.z });
  tick(f, 0.05);
  assert.equal(thief.phase, 'wander');
  Object.assign(f.game.state.player, { x: thief.x + 5, y: thief.y, z: thief.z });
  tick(f, 0.45);
  Object.assign(f.game.state.player, { x: -60, y: 0, z: -30 });
  tick(f, 2);
  const elapsed = f.game.state.time - thief.fleeStartedAt;

  tick(f, 20, true);
  assert(Math.abs(f.game.state.time - thief.fleeStartedAt - elapsed) < 1e-6);
  assert.equal(f.game.state.thieves.length, 1);
  f.game.state.paused = true;
  const before = JSON.stringify(f.game.state.thief);

  f.system.update(100);
  assert.equal(JSON.stringify(f.game.state.thief), before);
  f.game.state.paused = false;
  tick(f, 8.1);
  assert.equal(f.game.state.thieves.length, 0);

  for (const change of [
    /** 不完整入口无法形成真实入场路径。 */ (definition) => delete definition.spawnPoint,
    /** 无限追逐时间会破坏十秒逃走规则。 */ (definition) => {
      definition.fleeSeconds = Infinity;
    },
    /** 无效矩形会产生非法随机走路目标。 */ (definition) => {
      definition.patrolBounds.maxX = -1;
    },
  ]) {
    const definition = structuredClone(f.game.levelDefinition.thief);

    change(definition);

    assert.throws(
      /** 所有错误都应由正式配置校验拒绝。 */
      () => validateThiefDefinition(definition),
    );
  }
});

/** 在对外事件内立即保存并真实载入，不能再次结算同一逃跑余额或重新开始被捕掉币。 */
test('消失与抓获掉币事件回调只看到完整提交后的状态', () => {
  const escaped = fixture();
  const runaway = wander(escaped);

  Object.assign(escaped.game.state.player, { x: runaway.x + 5, y: runaway.y, z: runaway.z });
  tick(escaped, 0.45);
  Object.assign(escaped.game.state.player, { x: -60, y: 0, z: -30 });
  const escapeSaves = [];
  const previousEscapeEvent = escaped.game.onEvent;

  escaped.game.onEvent =
    /** 烟雾、记损和移除都可能触发自动保存，任何一个时点必须具有相同完整归属。 */
    (event) => {
      previousEscapeEvent(event);

      if (['thief-smoke', 'thief-escaped', 'thief-disappeared'].includes(event.type))
        escapeSaves.push(escaped.game.serialize());
    };

  tick(escaped, 10.05);
  assert.equal(escapeSaves.length, 3);

  for (const save of escapeSaves) {
    const restored = fixture(0);

    assert(restored.game.load(save));
    assert.equal(restored.game.state.thieves.length, 0);
    assert.equal(restored.system.state.escaped, 1);
    const loss = restored.system.state.escapedLoss;

    assert(loss > 0);
    tick(restored, 0.1);
    assert.equal(restored.system.state.escapedLoss, loss, '事件内读档不能再损失同一余额');
    assert.equal(restored.system.state.escaped, 1);
    assert.equal(wealth(restored), 20);
  }

  const caught = fixture();
  const target = wander(caught);

  Object.assign(caught.game.state.player, { x: target.x + 5, y: target.y, z: target.z });
  tick(caught, 0.45);
  Object.assign(caught.game.state.player, { x: -60, y: 0, z: -30 });
  tick(caught, 9.9);
  let caughtSave;
  const previousCaughtEvent = caught.game.onEvent;

  caught.game.onEvent =
    /** 第一枚抓获掉币发出时也应已清空角色并生成全部余额，而非只完成循环中的一枚。 */
    (event) => {
      previousCaughtEvent(event);

      if (!caughtSave && event.type === 'thief-drop') caughtSave = caught.game.serialize();
    };

  Object.assign(caught.game.state.player, { x: target.x, y: target.y, z: target.z });
  tick(caught, 0.05);
  assert(caughtSave);
  const restored = fixture(0);

  assert(restored.game.load(caughtSave));
  assert.equal(restored.game.state.thieves.length, 0);
  assert.equal(restored.system.state.caught, 1);
  assert.equal(restored.system.state.dropped, 20);
  tick(restored, 0.15);
  assert.equal(restored.system.state.escapedLoss, 0, '越过旧逃跑截止时刻也不能把已抓获余额再记损');
  assert.equal(restored.system.state.caught, 1);
  assert.equal(wealth(restored), 20);
});

/** 跑中单枚掉币发出的同帧保存也必须记住下一个间隔，不能读档后马上又掉一枚。 */
test('单枚掉币事件回调保存包含下一次掉币期限', () => {
  const f = fixture();
  const thief = wander(f);

  Object.assign(f.game.state.player, { x: thief.x + 5, y: thief.y, z: thief.z });
  tick(f, 0.45);
  Object.assign(f.game.state.player, { x: -60, y: 0, z: -30 });
  let save;
  const previous = f.game.onEvent;

  f.game.onEvent =
    /** 抓取真实单枚落地事件，不手工伪造中间阶段。 */
    (event) => {
      previous(event);

      if (!save && event.type === 'thief-drop') save = f.game.serialize();
    };

  tick(f, 0.85);
  assert(save);
  const restored = fixture(0);

  assert(restored.game.load(save));
  assert.equal(restored.system.state.dropped, 1);
  assert.equal(restored.game.state.thieves[0].money, 19);
  tick(restored, 0.1);
  assert.equal(restored.system.state.dropped, 1);
  assert.equal(restored.game.state.thieves[0].money, 19);
  assert.equal(wealth(restored), 20);
});

/** 两个柜台不在同一处时，目标自己的cashApproachPoint或cashPoint必须压过祭台旧锚点。 */
test('小偷选中另一更富柜台后必须走到该柜台取币，不在旧祭台隔空偷', () => {
  for (const approach of [true, false]) {
    const f = fixture(
      5,
      /** 在另一处添加有独立真实领币点的柜台，保留旧祭台作者fallback用于复现风险。 */
      (definition) => {
        const cashier = structuredClone(
          definition.stations.find(
            /** 只复用通用柜台字段，位置、现金槽和高度重新设置成另一真实地点。 */
            (station) => station.id === 'u145',
          ),
        );

        Object.assign(cashier, {
          id: 'second-cashier',
          x: 5,
          y: 0,
          z: 12,
          usePoint: { x: 5, y: 0, z: 4 },
          cashPoint: { x: 5, y: 0, z: 3 },
          cashApproachPoint: approach ? { x: 5, y: 0, z: 3 } : undefined,
          navigationObstacles: [],
          platformHeight: 0,
          cashOutputSlots: [{ id: 'second-cash', x: 5, y: 0.2, z: 3 }],
        });

        definition.stations.push(cashier);
        definition.thief.stealPoint = { x: 60, y: 0, z: 13 };
      },
    );

    f.game._spawnCash(25, f.game.station('second-cashier'));
    const thief = wander(f);

    assert.equal(thief.cashierId, 'second-cashier');
    assert.equal(thief.money, 20);

    const transfers = f.events.filter(
      /** 每一笔真实盗取都必须在该柜台实际工作点发生。 */
      (event) => event.type === 'thief-steal',
    );

    assert.equal(transfers.length, 20);

    for (const event of transfers) {
      assert(Math.hypot(event.to.x - 5, event.to.z - 3) <= 0.6);
      assert(Math.hypot(event.to.x - 60, event.to.z - 13) > 40);
    }

    assert.equal(
      f.game.state.cashPickups.filter(
        /** 旧祭台的五枚不能因另一柜台更富而被误拿。 */
        (coin) => coin.cashierId === 'u145',
      ).length,
      5,
    );

    assert.equal(wealth(f), 30);
  }
});

/** 三章诊断仅配置原生已存在的门和现金点，允许指定开放阶段与有限本金以验证风险归属。 */
function regionalFixture({
  chapter2 = true,
  chapter3 = true,
  amounts = [5, 7, 9],
  random = 0,
} = {}) {
  const regions = [
    {
      id: 'chapter-1',
      requiresStage: 'video-expansion',
      spawnPoint: { x: 16, y: 0, z: 40 },
      entryPoint: { x: 16, y: 0, z: 36 },
      exitPoint: { x: 16, y: 0, z: 40 },
      cashierIds: ['u145'],
      patrolBounds: { minX: 0, maxX: 70, minZ: -2, maxZ: 35 },
    },
    {
      id: 'chapter-2',
      requiresStage: 'video-expansion',
      spawnPoint: source.restaurant.spawnPoint,
      entryPoint: { x: -78, y: 0, z: -2 },
      exitPoint: source.restaurant.exitPoint,
      cashierIds: [source.restaurant.cashStationId],
      patrolBounds: { minX: -78, maxX: -7, minZ: -43, maxZ: 43 },
    },
    {
      id: 'chapter-3',
      requiresStage: 'clinic-expansion',
      spawnPoint: source.clinic.spawnPoint,
      entryPoint: source.clinic.spawnPoint,
      exitPoint: source.clinic.exitPoint,
      cashierIds: ['clinic-room-01'],
      patrolBounds: source.clinic.bounds,
    },
  ];

  const f = fixture(
    0,
    /** 诊断显式缩短首次等待，但总开放门槛保持第二章解锁，不因第三章有钱就提前刷。 */
    (definition) => {
      definition.thief.regions = structuredClone(regions);
      definition.thief.requiredStageId = 'video-expansion';
      definition.thief.fleeSeconds = 0.2;
      definition.thief.dropInterval = 0.2;
      definition.thief.fleeSpeed = 10;

      if (chapter2) definition.initialUnlockedStages.push('video-expansion');

      if (chapter3) definition.initialUnlockedStages.push('clinic-expansion');
    },
  );

  Object.assign(f.game.state.player, { x: 75, y: 0, z: 40 });
  f.game._random = /** 固定候选章节抽样，巡游仍使用正式寻路和可走边界。 */ () => random;

  for (const [index, region] of regions.entries()) {
    const cashier = f.game.station(region.cashierIds[0]);

    // 本金与现金设施只用于独立专项，不写正式开局或浏览器存档。
    cashier.active = true;
    f.game._spawnCash(amounts[index], cashier);
  }

  return {
    ...f,
    regions,
    issued: amounts.reduce(/** 所有章本金共用同一个守恒总额。 */ (sum, amount) => sum + amount, 0),
  };
}

/** 随机按章节抽取而非全场选最富柜台，同一角色从本章门进入且只在本章实际现金点偷币。 */
test('三章有真实收益时可控随机覆盖各章，门口及取币归属不跨章且全场只一只', () => {
  for (const [index, random] of [0, 0.5, 0.999].entries()) {
    const f = regionalFixture({ random });

    tick(f, 0.2);
    const thief = f.game.state.thieves[0];
    const region = f.regions[index];

    assert.equal(thief.regionId, region.id);
    assert.equal(thief.cashierId, region.cashierIds[0]);

    const spawn = f.events.find(
      /** 角色已经正常迈步时仍按首次事件核对真实出生门。 */ (event) => event.type === 'thief-spawn',
    );

    assert.deepEqual([spawn.from.x, spawn.from.z], [region.spawnPoint.x, region.spawnPoint.z]);
    assert.deepEqual(thief.exitPoint, region.exitPoint);
    const otherSystem = new ThiefSystem(f.game);

    otherSystem.update(0);
    assert.equal(f.game.state.thieves.length, 1);
    const moving = wander(f);

    assert.equal(moving.money, [5, 7, 9][index]);
    assert.equal(f.game.state.thief.spawned, 1);
    const point = f.game.station(region.cashierIds[0]).cashApproachPoint;

    for (const event of f.events.filter(
      /** 盗取事件必须来自本章真实现金点的近距离。 */ (event) => event.type === 'thief-steal',
    )) {
      assert(Math.hypot(event.to.x - point.x, event.to.z - point.z) <= 0.6);
    }

    assert.equal(wealth(f), f.issued);
  }
});

/** 第一章本就开放也必须等第二章总门槛；医馆锁着时即使有钱也不进入候选。 */
test('第二章前全局不刷，第三章未开放不刷，空章收益与掉落币不构成候选', () => {
  const locked = regionalFixture({ chapter2: false, chapter3: false, random: 0.999 });

  tick(locked, 2);
  assert.equal(locked.game.state.thieves.length, 0);
  locked.game.state.unlockedStages.push('video-expansion');
  tick(locked, 0.05);
  assert.equal(locked.game.state.thieves[0].regionId, 'chapter-2');
  const onlyClinic = regionalFixture({ amounts: [0, 0, 9], random: 0 });

  tick(onlyClinic, 0.2);
  assert.equal(onlyClinic.game.state.thieves[0].regionId, 'chapter-3');
  const noIncome = regionalFixture({ amounts: [0, 0, 0] });

  noIncome.game.state.cashPickups.push({
    id: 'old-drop',
    cashierId: 'thief-loot',
    source: 'thief-drop',
    value: 1,
    x: 0,
    y: 0.2,
    z: 0,
    age: 1,
    droppedAt: 0,
    groundHeight: 0,
  });

  tick(noIncome, 1);
  assert.equal(noIncome.game.state.thieves.length, 0);
});

/** 各章追逐使用同一真钱、掉币和离场事务，十秒窗口后仍须沿路径走到本章离开点。 */
test('三章小偷沿真实路径从各自门离场，途中掉币守恒且不会在计时到点远程消失', () => {
  for (const [index, random] of [0, 0.5, 0.999].entries()) {
    const f = regionalFixture({ random });
    const thief = wander(f);

    Object.assign(f.game.state.player, { x: thief.x + 5, y: thief.y, z: thief.z });
    tick(f, 0.45);
    assert.equal(thief.phase, 'flee');
    Object.assign(f.game.state.player, { x: 75, y: 0, z: -115 });
    tick(f, 0.3);
    assert.equal(f.game.state.thieves.length, 1, '追逐计时到点但还没走到门时不能原地消失');
    assert.equal(thief.exiting, true);

    until(
      f,
      /** 只接受真实到门后的正式离场事件。 */ () => f.game.state.thieves.length === 0,
      '应走回本章离开点',
    );

    const disappeared = f.events.find(
      /** 该轮唯一离场必须提交真实门口位置。 */ (event) => event.type === 'thief-disappeared',
    );

    const exit = f.regions[index].exitPoint;

    assert(Math.hypot(disappeared.from.x - exit.x, disappeared.from.z - exit.z) <= 0.35);
    assert.equal(f.game.state.thief.spawned, 1);
    assert.equal(f.game.state.thief.escaped, 1);

    assert(
      f.events.some(/** 逃跑中确实经过正式掉币分支。 */ (event) => event.type === 'thief-drop'),
    );

    assert.equal(wealth(f), f.issued);
  }
});

/** 新区域标识持久保存；旧单门档以真实柜台映射章节，不重随机、不补发钱、不重开计时。 */
test('多章小偷途中读档保留门与背币，旧无章节档按目标迁移且兼容单门关', () => {
  const f = regionalFixture({ random: 0.5 });
  const thief = wander(f);
  const before = structuredClone(thief);
  const loaded = regionalFixture({ random: 0.999, amounts: [0, 0, 0] });

  assert(loaded.game.load(f.game.serialize()));
  tick(loaded, 0.05);
  const restored = loaded.game.state.thieves[0];

  assert.equal(restored.id, before.id);
  assert.equal(restored.regionId, 'chapter-2');
  assert.equal(restored.money, before.money);
  assert.deepEqual(restored.exitPoint, before.exitPoint);
  assert.equal(restored.phaseAt, before.phaseAt);
  assert.equal(wealth(loaded), f.issued);
  const legacy = fixture();
  const oldThief = wander(legacy);
  const migrated = regionalFixture({ amounts: [0, 0, 0] });

  assert.equal(oldThief.regionId, undefined);
  assert(migrated.game.load(legacy.game.serialize()));
  migrated.game.state.unlockedStages.push('video-expansion');
  const prior = structuredClone(migrated.game.state.thieves[0]);

  tick(migrated, 0.05);
  assert.equal(migrated.game.state.thieves[0].regionId, 'chapter-1');
  assert.equal(migrated.game.state.thieves[0].money, prior.money);
  assert.equal(migrated.game.state.thieves[0].phaseAt, prior.phaseAt);
  assert.equal(wealth(migrated), wealth(legacy));
});

/** 多门作者输入若错配就拒绝，不能静默借用全场最富柜台或无限范围。 */
test('多章入口拒绝重复标识、缺失门点及缺失现金目标', () => {
  const f = regionalFixture();

  for (const change of [
    /** 重复ID会让旧档无法稳定恢复出生章。 */ (regions) => {
      regions[1].id = regions[0].id;
    },
    /** 有限坐标检查必须覆盖新增每一章入口。 */ (regions) => {
      regions[2].exitPoint.x = Infinity;
    },
    /** 空现金列表不能自动扩大为全场偷取。 */ (regions) => {
      regions[0].cashierIds = [];
    },
    /** 没有作者巡游边界时不能回退成整场任意乱跑。 */ (regions) => {
      delete regions[1].patrolBounds;
    },
  ]) {
    const definition = structuredClone(f.game.levelDefinition.thief);

    change(definition.regions);
    assert.throws(/** 只核对明确非法的新增区域配置。 */ () => validateThiefDefinition(definition));
  }
});

/** 修复旧异常多实例档只移走多余角色，其实际背币落地待拾，不修改历史抓获和永久损失。 */
test('异常旧档多只小偷收敛为全局一只且多余背币真实落地守恒', () => {
  const f = regionalFixture();
  const thief = wander(f);

  const extra = {
    ...structuredClone(thief),
    id: 'thief-legacy-extra',
    regionId: 'chapter-3',
    money: 3,
  };

  // 构造旧异常档中的第二笔真实盗取：现金少三枚、额外角色多三枚，不能给测试虚增总财富。
  for (let index = 0; index < 3; index++) {
    const coin = f.game.state.cashPickups.find(
      /** 第二笔盗取只扣医馆已落地的有限诊断本金。 */ (entry) =>
        entry.cashierId === 'clinic-room-01',
    );

    coin.value--;

    if (!coin.value) f.game.state.cashPickups.splice(f.game.state.cashPickups.indexOf(coin), 1);
  }

  f.game.state.thieves.push(extra);
  f.game.state.thief.spawned++;
  f.game.state.thief.stolen += 3;
  f.game.state.thief.nextId++;
  assert.equal(wealth(f), f.issued);
  const loaded = regionalFixture({ amounts: [0, 0, 0] });

  assert(loaded.game.load(f.game.serialize()));
  tick(loaded, 0.05);
  assert.equal(loaded.game.state.thieves.length, 1);
  assert.equal(loaded.game.state.thieves[0].id, thief.id);
  assert.equal(loaded.game.state.thieves[0].money, thief.money);
  assert.equal(loaded.game.state.thief.dropped, 3);
  assert.equal(loaded.game.state.thief.escapedLoss, 0);
  assert.equal(loaded.game.state.thief.caught, 0);
  assert.equal(loaded.game.state.thief.escaped, 0);
  assert.equal(loaded.game.state.money, 0);
  assert.equal(wealth(loaded), f.issued);
});
