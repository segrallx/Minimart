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
