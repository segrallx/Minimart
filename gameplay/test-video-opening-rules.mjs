import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';

const source = JSON.parse(
  readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 读取正式视频规则，仅提供指定有限供布库存并隔离工资、背负及小偷的非目标干扰。 */
function ritualFixture({ stock = 0, preloaded = true, legacyMaterial = false } = {}) {
  const definition = structuredClone(source);

  definition.workerFatigue = false;
  definition.carryDecay = false;
  definition.thief = false;
  definition.ritual.firstBodyLoaded = preloaded;

  if (legacyMaterial) delete definition.ritual.materialPerService;

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 冻结扣料当帧真实库存，避免后续开单改写此前事件中的设施引用。 */
    onEvent: (event) => events.push(structuredClone(event)),
  });

  game.station(definition.ritual.supplyStationId).stock = stock;
  Object.assign(game.state.player, game.station(definition.ritual.altarStationId).usePoint);
  game.groundSurfaces.update();

  return { game, events };
}

/** 按正常小步时钟推进已集成的祭台，不让普通自动拾取或生产隐藏扣料边界。 */
function tickRitual(game, seconds) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    const dt = Math.min(0.05, seconds - elapsed);

    game.state.time += dt;
    game.ritualSystem.update(dt);
  }
}

/** 等真实状态机到达目标阶段后再存档，不根据手写timer伪造加工进度。 */
function untilRitual(game, condition) {
  for (let frame = 0; frame < 600 && !condition(); frame++) tickRitual(game, 0.05);

  assert(condition(), '真实祭祀应在有限更新中达到被测边界');
}

/** 两卷仍是正式有限开局，只够一具；空料后等待也不能继续消费尸体或生成收益。 */
test('视频正式两卷配方只完成一具，供布剩一卷时不启动', () => {
  assert.equal(source.ritual.materialPerService, 2);

  assert.equal(
    source.stations.find(/** 原织布机必须保留两卷启动布。 */ (station) => station.id === 'u140')
      .stock,
    2,
  );

  const insufficient = ritualFixture({ stock: 1 });

  tickRitual(insufficient.game, 30);
  assert.equal(insufficient.game.station('u11').stock, 1);
  assert.equal(insufficient.game.ritualSystem.state.phase, 'idle');
  assert.equal(insufficient.game.ritualSystem.state.sequence, 0);
  assert.equal(insufficient.game.ritualSystem.state.bodyConsumed, 0);
  assert.equal(insufficient.game.ritualSystem.pendingCash, 0);
  const supplied = ritualFixture({ stock: 2 });

  tickRitual(supplied.game, 30);
  assert.equal(supplied.game.station('u11').stock, 0);
  assert.equal(supplied.game.ritualSystem.state.sequence, 1);
  assert.equal(supplied.game.ritualSystem.state.completed, 1);
  assert.equal(supplied.game.ritualSystem.state.dispatched, 1);
  assert.equal(supplied.game.ritualSystem.state.bodyConsumed, 1);
  assert.equal(supplied.game.ritualSystem.pendingCash, 20);
  assert.equal(supplied.game.state.money, 0);

  const starts = supplied.events.filter(
    /** 每次开单都必须有一次明确的真实扣料事件。 */ (event) => event.type === 'ritual-start',
  );

  assert.equal(starts.length, 1);
  assert.equal(starts[0].amount, 2);
});

/** 不因第二单恢复常规加载流程而漏扣或改单卷，六卷恰好支持三个完整业务循环。 */
test('连续三具每次开单都扣两卷，出棺与送走不再次扣料', () => {
  const { game, events } = ritualFixture({ stock: 6 });

  untilRitual(
    game,
    /** 必须实际送走第三具，不能把刚发币或已包裹当作完成。 */ () =>
      game.ritualSystem.state.dispatched === 3,
  );

  tickRitual(game, 10);

  const starts = events.filter(
    /** 扣料记录与产棺、运输记录分别核对。 */ (event) => event.type === 'ritual-start',
  );

  assert.deepEqual(
    starts.map(/** 逐单必须完整扣两卷。 */ (event) => event.amount),
    [2, 2, 2],
  );

  assert.deepEqual(
    starts.map(/** 扣后库存按六、四、二、零守恒。 */ (event) => event.from.stock),
    [4, 2, 0],
  );

  assert.equal(game.station('u11').stock, 0);
  assert.equal(game.ritualSystem.state.sequence, 3);
  assert.equal(game.ritualSystem.state.completed, 3);
  assert.equal(game.ritualSystem.state.dispatched, 3);
  assert.equal(game.ritualSystem.state.bodyConsumed, 3);
  assert.equal(game.ritualSystem.pendingCash, 60);
});

/** 全部已扣料中间阶段读档仅完成同一单，保留余下一卷，随后再次读档也不补扣或重发。 */
test('两卷开单在搬体、包裹、出棺和运输读档均保留余料且不重复交易', () => {
  for (const phase of ['load-body', 'wrapping', 'coffin-output', 'transport']) {
    const original = ritualFixture({ stock: 3, preloaded: false });

    untilRitual(
      original.game,
      /** 读取真实中间阶段及其正式扣料标志。 */ () =>
        original.game.ritualSystem.state.phase === phase,
    );

    const before = structuredClone(original.game.ritualSystem.state);

    assert.equal(original.game.station('u11').stock, 1);
    assert.equal(before.materialConsumed, true);
    assert.equal(before.sequence, 1);
    const loaded = ritualFixture({ stock: 3, preloaded: false });

    assert(loaded.game.load(original.game.serialize()));
    assert.equal(loaded.game.ritualSystem.state.phase, phase);
    assert.equal(loaded.game.ritualSystem.state.serviceId, before.serviceId);
    assert.equal(loaded.game.station('u11').stock, 1);
    tickRitual(loaded.game, 20);
    assert.equal(loaded.game.station('u11').stock, 1);
    assert.equal(loaded.game.ritualSystem.state.sequence, 1);
    assert.equal(loaded.game.ritualSystem.state.completed, 1);
    assert.equal(loaded.game.ritualSystem.state.dispatched, 1);
    assert.equal(loaded.game.ritualSystem.state.bodyConsumed, 1);
    assert.equal(loaded.game.ritualSystem.pendingCash, 20);
    assert.equal(loaded.game.state.money, 0);

    assert.equal(
      loaded.events.filter(
        /** 恢复不能再次开单扣第二份布。 */ (event) => event.type === 'ritual-start',
      ).length,
      0,
    );

    const idle = ritualFixture({ stock: 3, preloaded: false });

    assert(idle.game.load(loaded.game.serialize()));
    tickRitual(idle.game, 20);
    assert.equal(idle.game.station('u11').stock, 1);
    assert.equal(idle.game.ritualSystem.state.sequence, 1);
    assert.equal(idle.game.ritualSystem.state.completed, 1);
    assert.equal(idle.game.ritualSystem.pendingCash, 20);

    assert.equal(
      idle.events.filter(
        /** 已完成存档不得重新发同一单收益。 */ (event) => event.type === 'ritual-coffin',
      ).length,
      0,
    );
  }
});

/** 未声明耗料数量的兼容配置保持一卷一次，不能把新视频的两卷规则改成全局默认。 */
test('省略materialPerService的旧配置继续一卷一具', () => {
  const { game, events } = ritualFixture({ stock: 1, legacyMaterial: true });

  assert.equal(game.levelDefinition.ritual.materialPerService, undefined);
  tickRitual(game, 20);
  assert.equal(game.ritualSystem.state.completed, 1);
  assert.equal(game.ritualSystem.state.dispatched, 1);
  assert.equal(game.station('u11').stock, 0);

  assert.equal(
    events.find(/** 兼容缺省仍由正式开单事件报告一卷。 */ (event) => event.type === 'ritual-start')
      .amount,
    1,
  );
});

/** 小偷门槛夹具明确预置开田、首岗和有限收益，计时不缩短、不改下一出场时间。 */
function thiefFixture({ expanded = false, legacyGate = false } = {}) {
  const definition = structuredClone(source);

  definition.workerFatigue = false;
  definition.carryDecay = false;

  if (legacyGate) {
    delete definition.thief.requiredStageId;
    delete definition.thief.requiredJobId;
    // 旧缺省门槛属于单门版本；不能继承新多章入口各自的第二章门槛。
    delete definition.thief.regions;
  }

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 记录真实门口生成事件，移动后的角色位置不能替代出生位置证据。 */
    onEvent: (event) => events.push(structuredClone(event)),
  });

  game.state.unlockedStages.push('build-142');

  if (expanded) game.state.unlockedStages.push('video-expansion');

  game.state.stage = game.state.unlockedStages.length;
  game.state.hired.push('worker-4');
  Object.assign(game.state.player, { x: -60, y: 0, z: -30 });
  game._spawnCash(20, game.station('u145'));
  const system = game.thiefSystem;
  const due = system.state.nextSpawnAt;

  return { game, system, due, events };
}

/** 只推进正常小偷时钟和真实现金落地年龄，不生成额外收益或调用私有spawn。 */
function tickThief(fixture, seconds) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    const dt = Math.min(0.05, seconds - elapsed);

    fixture.game.state.time += dt;

    for (const coin of fixture.game.state.cashPickups) coin.age += dt;

    fixture.system.update(dt);
  }
}

/** 用正式序列化跨规则版本恢复；记录迁移事件，首个归还事件内也截取真实原子存档。 */
function restoreThief(saved, { legacyGate = false } = {}) {
  const definition = structuredClone(source);

  definition.workerFatigue = false;
  definition.carryDecay = false;

  if (legacyGate) {
    delete definition.thief.requiredStageId;
    delete definition.thief.requiredJobId;
    // 旧缺省门槛属于单门版本；不能继承新多章入口各自的第二章门槛。
    delete definition.thief.regions;
  }

  const events = [];
  let returnedSave;
  let game;

  game = new Game({
    levelDefinition: definition,
    /** 归还先提交全部金币及角色移除，事件回调保存不能留下半只小偷或再掉一次币。 */
    onEvent(event) {
      events.push(structuredClone(event));

      if (!returnedSave && event.type === 'thief-drop') returnedSave = game.serialize();
    },
  });

  assert(game.load(saved));

  return {
    game,
    system: game.thiefSystem,
    events,
    returnedSave: /** 只读返回事件当帧快照。 */ () => returnedSave,
  };
}

/** 等待旧规则真实入场、取币或逃跑阶段，不直接编造已背币小偷及其总账。 */
function untilThief(fixture, condition) {
  for (let frame = 0; frame < 4000 && !condition(); frame++) tickThief(fixture, 0.05);

  assert(condition(), '小偷必须通过真实导航和偷取达到被测状态');
}

/** 现金只在落地、背负、钱包和已确认逃走损失之间流转，归还不新增收益或重扣历史。 */
function cashTotal(game) {
  return (
    game.state.money +
    game.state.cashPickups.reduce(
      /** 落地金币与普通祭台收益分别保留唯一面额。 */ (sum, coin) => sum + coin.value,
      0,
    ) +
    game.state.thieves.reduce(
      /** 在场背币尚未成为永久损失。 */ (sum, thief) => sum + thief.money,
      0,
    ) +
    game.thiefSystem.state.escapedLoss
  );
}

/** 第一章员工、落地收益和等待时间都充分时仍不进场；扩张后沿用已经到期的正常计时。 */
test('视频小偷必须第二章解锁后才出现，第一章开田雇人不再满足门槛', () => {
  assert.equal(source.thief.requiredStageId, 'video-expansion');
  const firstChapter = thiefFixture();

  assert.equal(firstChapter.due, source.thief.firstSpawnSeconds);
  tickThief(firstChapter, firstChapter.due + 10);
  assert.equal(firstChapter.game.state.thieves.length, 0);
  assert.equal(firstChapter.system.state.spawned, 0);
  assert.equal(firstChapter.system.state.nextSpawnAt, firstChapter.due);
  firstChapter.game.state.unlockedStages.push('video-expansion');
  firstChapter.game.state.stage = firstChapter.game.state.unlockedStages.length;
  tickThief(firstChapter, 0.05);
  assert.equal(firstChapter.game.state.thieves.length, 1);
  assert.equal(firstChapter.system.state.spawned, 1);
  assert.equal(firstChapter.game.state.thieves[0].phase, 'enter');
});

/** 提前解锁第二章也不跳过首次等待，省略阶段门槛的兼容配置仍按原开田与首岗门槛进场。 */
test('扩张不会提前小偷正常首次计时，旧缺省门槛继续有效', () => {
  const early = thiefFixture({ expanded: true });

  tickThief(early, early.due - 0.1);
  assert.equal(early.game.state.thieves.length, 0);
  tickThief(early, 0.15);
  assert.equal(early.game.state.thieves.length, 1);
  const legacy = thiefFixture({ legacyGate: true });

  tickThief(legacy, legacy.due + 0.1);
  assert.equal(legacy.game.state.unlockedStages.includes('video-expansion'), false);
  assert.equal(legacy.game.state.thieves.length, 1);
});

/** 第一章旧档的入场、已偷和逃跑小偷都退出，实际背币留地可拾，原账目及事件内读档不复制。 */
test('第一章旧档已有小偷按真实背币守恒退场，入场及偷取中途读档均不绕过新门槛', () => {
  for (const phase of ['enter', 'steal', 'flee']) {
    const old = thiefFixture({ legacyGate: true });

    untilThief(
      old,
      /** 已偷场景必须真实取得七枚；逃跑场景先让其背满并自行开始离开。 */ () => {
        const thief = old.game.state.thieves[0];

        return thief?.phase === phase && (phase !== 'steal' || thief.money === 7);
      },
    );

    const thief = old.game.state.thieves[0];
    const held = thief.money;
    const ledger = structuredClone(old.system.state);

    assert.equal(cashTotal(old.game), 20);
    const loaded = restoreThief(old.game.serialize());

    assert.equal(loaded.game.state.unlockedStages.includes('video-expansion'), false);
    assert.equal(loaded.game.state.thieves.length, 1);
    tickThief(loaded, 0.05);
    assert.equal(loaded.game.state.thieves.length, 0);
    assert.equal(cashTotal(loaded.game), 20);
    assert.equal(loaded.system.state.stolen, ledger.stolen);
    assert.equal(loaded.system.state.caught, ledger.caught);
    assert.equal(loaded.system.state.escaped, ledger.escaped);
    assert.equal(loaded.system.state.escapedLoss, ledger.escapedLoss);
    assert.equal(loaded.system.state.recovered, ledger.recovered);
    assert.equal(loaded.system.state.dropped, ledger.dropped + held);

    const returned = loaded.game.state.cashPickups.filter(
      /** 返还仍使用正式可拾取币协议，不直接添加玩家钱包。 */ (coin) =>
        coin.source === 'thief-drop',
    );

    assert.equal(returned.length, held);
    assert.equal(loaded.game.state.money, 0);

    const disappearance = loaded.events.filter(
      /** 迁移不是玩家抓获或正常逃走，表现只收到无烟退出事件。 */ (event) =>
        event.type === 'thief-disappeared',
    );

    assert.equal(disappearance.length, 1);
    assert.equal(disappearance[0].reason, 'stage-locked');
    assert.equal(disappearance[0].smoke, false);
    const due = loaded.system.state.nextSpawnAt;

    assert(due - loaded.game.state.time >= source.thief.respawnMinSeconds);
    assert(due - loaded.game.state.time <= source.thief.respawnMaxSeconds);
    const stable = restoreThief(loaded.returnedSave() || loaded.game.serialize());

    tickThief(stable, 1);
    assert.equal(stable.game.state.thieves.length, 0);
    assert.equal(stable.system.state.dropped, ledger.dropped + held);
    assert.equal(stable.system.state.nextSpawnAt, due);
    assert.equal(cashTotal(stable.game), 20);

    assert.equal(
      stable.events.filter(
        /** 事件内旧档恢复不能重复归还。 */ (event) => event.type === 'thief-drop',
      ).length,
      0,
    );

    if (returned.length) {
      Object.assign(stable.game.state.player, {
        x: returned[0].x,
        y: returned[0].groundHeight,
        z: returned[0].z,
      });

      tickThief(stable, 3);
      assert.equal(stable.game.state.money, held);
      assert.equal(stable.system.state.recovered, ledger.recovered + held);
      assert.equal(cashTotal(stable.game), 20);
    }
  }
});

/** 旧小偷退出后使用常规再入场截止时间，提前开第二章也不能立即重生，未解锁则一直不出现。 */
test('旧档小偷退出后保留正常再入场计时，第二章到时才重新出现', () => {
  const old = thiefFixture({ legacyGate: true });

  untilThief(
    old,
    /** 入场未拿钱时迁移，保留真实祭台收益供下一次正常选目标。 */ () =>
      old.game.state.thieves.length === 1,
  );

  const loaded = restoreThief(old.game.serialize());

  tickThief(loaded, 0.05);
  const due = loaded.system.state.nextSpawnAt;

  loaded.game.state.unlockedStages.push('video-expansion');
  loaded.game.state.stage = loaded.game.state.unlockedStages.length;
  tickThief(loaded, 0.05);
  assert.equal(loaded.game.state.thieves.length, 0);
  tickThief(loaded, due - loaded.game.state.time - 0.1);
  assert.equal(loaded.game.state.thieves.length, 0);
  tickThief(loaded, 0.15);
  assert.equal(loaded.game.state.thieves.length, 1);
  assert.equal(loaded.system.state.spawned, 2);
  assert.equal(cashTotal(loaded.game), 20);
  assert.notEqual(loaded.game.state.thieves[0].id, old.game.state.thieves[0].id);
});

/** 已开第二章的存档及旧缺省开田门槛均保持正常在场角色，不擅自归还或消除有效追逐。 */
test('第二章已解锁旧小偷与旧缺省门槛恢复均继续活动，不错误迁移', () => {
  for (const legacyGate of [false, true]) {
    const old = thiefFixture({ legacyGate: true, expanded: !legacyGate });

    untilThief(
      old,
      /** 先取得真实金币再保存，避免只检查一个空手外观。 */ () =>
        old.game.state.thieves[0]?.money === 7,
    );

    const thief = structuredClone(old.game.state.thieves[0]);
    const loaded = restoreThief(old.game.serialize(), { legacyGate });

    tickThief(loaded, 0.05);
    assert.equal(loaded.game.state.thieves.length, 1);
    assert.equal(loaded.game.state.thieves[0].id, thief.id);
    assert(loaded.game.state.thieves[0].money >= thief.money);
    assert.equal(loaded.system.state.dropped, old.system.state.dropped);
    assert.equal(loaded.system.state.nextSpawnAt, old.system.state.nextSpawnAt);
    assert.equal(cashTotal(loaded.game), 20);

    assert.equal(
      loaded.events.filter(
        /** 合法在场小偷不触发迁移离场。 */ (event) => event.reason === 'stage-locked',
      ).length,
      0,
    );
  }
});

/** 保留正式三章配置，仅预置有限落地本金和对应现金设施，不能把旧单门夹具冒充多章机制。 */
function formalRegionalThiefFixture(random, expanded = false) {
  const fixture = thiefFixture({ expanded });

  fixture.game._random = /** 固定章节抽样，实际门、现金身份和阶段前置均读取正式定义。 */ () =>
    random;

  for (const id of ['video-restaurant-cash', 'clinic-room-01']) {
    const cashier = fixture.game.station(id);

    // 仅诊断预置未来章节的有限现金，证明有钱不等于章节已开放。
    cashier.active = true;
    cashier.unlocked = true;
    fixture.game._spawnCash(20, cashier);
  }

  assert.deepEqual(fixture.game.levelDefinition.thief.regions, source.thief.regions);
  assert.equal(cashTotal(fixture.game), 60);

  return fixture;
}

/** 正式多章的总门槛和每章门槛均保留；未来章节即使预先有钱也不能绕过真实解锁。 */
test('正式三章配置第二章前全局不刷，扩张后只能从已开章节原门进场', () => {
  assert.deepEqual(
    source.thief.regions.map(
      /** 正式数组必须确实包括三章，不能删除regions后让兼容用例冒充新机制覆盖。 */
      (region) => region.id,
    ),
    ['chapter-1', 'chapter-2', 'chapter-3'],
  );

  for (const [random, expected] of [
    [0, 'chapter-1'],
    [0.999, 'chapter-2'],
  ]) {
    const fixture = formalRegionalThiefFixture(random);

    tickThief(fixture, fixture.due + 10);
    assert.equal(fixture.game.state.thieves.length, 0);
    assert.equal(fixture.system.state.spawned, 0);
    assert.equal(cashTotal(fixture.game), 60);
    fixture.game.state.unlockedStages.push('video-expansion');
    tickThief(fixture, 0.05);
    assert.equal(fixture.game.state.thieves.length, 1);
    const thief = fixture.game.state.thieves[0];

    const region = source.thief.regions.find(
      /** 只按正式稳定章节ID查找原生门定义。 */ (entry) => entry.id === expected,
    );

    assert.equal(thief.regionId, expected);
    assert(region.cashierIds.includes(thief.cashierId));
    assert.deepEqual([thief.x, thief.z], [region.spawnPoint.x, region.spawnPoint.z]);
    assert.equal(fixture.game.state.unlockedStages.includes('clinic-expansion'), false);
    assert.equal(cashTotal(fixture.game), 60);
  }
});

/** 医馆开放后真实三章都参与抽样；首次等待、原门和在场单实例不因增加章节而改变。 */
test('正式医馆解锁后原三章门随机可达，首次计时和全局单实例保持', () => {
  for (const [index, random] of [0, 0.5, 0.999].entries()) {
    const fixture = formalRegionalThiefFixture(random, true);

    fixture.game.state.unlockedStages.push('clinic-expansion');
    tickThief(fixture, fixture.due - 0.1);
    assert.equal(fixture.game.state.thieves.length, 0);
    tickThief(fixture, 0.15);
    assert.equal(fixture.game.state.thieves.length, 1);
    const thief = fixture.game.state.thieves[0];
    const region = source.thief.regions[index];

    const spawn = fixture.events.find(
      /** 小偷正常迈步不改变首次生成事件里的原门位置。 */ (event) => event.type === 'thief-spawn',
    );

    assert.equal(thief.regionId, region.id);
    assert(region.cashierIds.includes(thief.cashierId));
    assert.deepEqual([spawn.from.x, spawn.from.z], [region.spawnPoint.x, region.spawnPoint.z]);
    tickThief(fixture, 0.05);
    assert.equal(fixture.game.state.thieves.length, 1);
    assert.equal(fixture.system.state.spawned, 1);
    assert.equal(cashTotal(fixture.game), 60);
  }
});
