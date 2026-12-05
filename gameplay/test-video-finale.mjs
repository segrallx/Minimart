import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';

/** 专项只预置终点前已建设、已招聘的边界状态，最终三百金币仍由正式付款逐笔扣除。 */
function fixture(datasetRoot = 'mm/unity-egypt1201-video') {
  const definition = JSON.parse(
    fs.readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  definition.datasetRoot = datasetRoot;
  definition.startingMoney = 300;
  definition.initialCash = [];

  definition.initialUnlockedStages = definition.stages
    .filter(
      /** 终点保持未建设，前面的经营过程由浏览器贯通验收另行核对。 */ (stage) =>
        stage.id !== 'video-finale',
    )
    .map(/** 只为专项建立终点可付前置。 */ (stage) => stage.id);

  definition.restaurant.maxCustomers = 0;
  definition.clinic.maxCustomers = 0;
  definition.thief = false;
  definition.carryDecay = false;
  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 事件只观察正式支付与完成事实，不修改钱物或解锁状态。 */ onEvent: (event) =>
      events.push(event),
  });

  game.state.hired = definition.jobs.map(
    /** 专项不重跑招聘，只定位已雇佣终点边界。 */ (job) => job.id,
  );

  return { game, definition, events };
}

/** 使用正式帧更新等待真实支付或金币落地，不能直接写paid或调用完成事件。 */
function until(game, condition) {
  for (let frame = 0; frame < 2400 && !condition(); frame++) game.update(0.05);

  assert(condition());
}

/** 部分付款、途中金币和最终落地均走同一账本，只有最后一笔落地才结束且不重复收费。 */
test('区域四实付三百后先停止，取消重开可恢复移动和生产且不撤销通关', () => {
  const { game, definition, events } = fixture();

  const pad = game.unlocks.find(
    /** 只定位正式区域四地贴，不额外造收费入口。 */ (entry) => entry.id === 'video-finale',
  );

  assert.equal(pad.cost, 300);
  assert.equal(pad.available, true);
  assert.equal(game.state.completed, false);
  game.teleport(pad.x, pad.z);
  until(game, /** 付款必须确实减少钱包，不能把到达地贴当作已完成。 */ () => game.state.money < 280);
  assert(game.state.money > 0);
  assert.equal(game.state.completed, false);
  assert.equal(game.state.money + game.state.expansionPaid['video-finale'], 300);
  const loaded = new Game({ levelDefinition: definition });

  loaded.onEvent = /** 续档后的完成也必须只由真实最后一笔付款产生一次。 */ (event) =>
    events.push(event);

  assert(loaded.load(game.serialize()));
  assert.equal(loaded.state.money, game.state.money);

  assert.equal(
    loaded.state.expansionPaid['video-finale'],
    game.state.expansionPaid['video-finale'],
  );

  until(loaded, /** 余款逐笔投出后仍等待末笔金币落地。 */ () => loaded.state.money === 0);
  assert.equal(loaded.state.completed, false);
  assert(loaded.state.padCashInFlight.length > 0);
  assert.equal(loaded.state.expansionPaid['video-finale'], 300);
  until(loaded, /** 正式解锁在最后金币落地后提交一次。 */ () => loaded.state.completed);
  assert(loaded.state.unlockedStages.includes('video-finale'));
  assert.equal(loaded.state.stats.upgradeSpent, 300);
  const snapshot = loaded.serialize();

  loaded.update(0.1, { x: 1, z: 1 });
  assert.equal(loaded.serialize(), snapshot, '结束后顾客、生产、移动、工资和时钟全部停止');
  assert.equal(loaded.unlock('video-finale'), false);
  const restored = new Game({ levelDefinition: definition });

  assert(restored.load(snapshot));
  assert.equal(restored.state.completed, true);
  assert.equal(restored.state.money, 0);
  const restoredTime = restored.state.time;

  restored.update(0.1);
  assert.equal(restored.state.time, restoredTime);
  assert.equal(restored.state.stats.upgradeSpent, 300);

  const beforeResume = restored.serialize();

  restored.resumeVideoFinale();
  restored.resumeVideoFinale();
  assert.equal(restored.serialize(), beforeResume, '恢复经营不改余额、库存或通关账本');
  restored.state.paused = true;
  restored.update(0.1, { x: 1 });
  assert.equal(restored.state.time, restoredTime, '原有主动暂停继续有效');
  restored.state.paused = false;
  restored.teleport(31, -25);
  const startX = restored.state.player.x;
  const loom = restored.station('u140');

  loom.stock = 0;
  loom.inputs.cotton = 10;

  for (let frame = 0; frame < 40; frame++) restored.update(0.05, { x: 1 });

  assert(restored.state.time > restoredTime + 1.9);
  assert.notEqual(restored.state.player.x, startX, '正常方向输入确实移动玩家');
  assert(loom.stock > 0, '继续后织布机真实生产');
  assert.equal(restored.state.completed, true);
  assert.equal(restored.state.expansionPaid['video-finale'], 300);
  assert.equal(restored.unlock('video-finale'), false);
  assert.equal(restored.state.stats.upgradeSpent, 300);
  const continuedSave = restored.serialize();

  assert(restored.load(continuedSave));
  assert.equal(restored.videoFinaleStopped, true, '重新读档仍先显示结束提示，继续选择不入档');
  restored.reset();
  assert.equal(restored.videoFinaleStopped, false);

  assert.equal(
    events.filter(/** 重载与继续帧不能重发奖励或完成事务。 */ (event) => event.type === 'complete')
      .length,
    1,
  );

  assert(
    events.some(
      /** 原玩家确实经过正常地贴投入事件。 */ (event) => event.type === 'expansion-payment',
    ),
  );
});

/** 旧医馆成就和旧completed字段都不能替代区域四支付，其他持续经营关不套用新终点。 */
test('旧医馆成就不提前结束，其他关持续经营与同名地贴保持隔离', () => {
  const { game, definition } = fixture();

  game.state.clinic.completed = true;
  game.state.clinic.turnovers = 17;
  game.state.completed = true;
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  assert.equal(loaded.state.completed, false);
  assert.equal(loaded.state.clinic.completed, true);
  assert.equal(loaded.state.money, 300);
  const other = fixture('mm/unity-egypt1201').game;

  assert(other.unlock('video-finale'));
  assert.equal(other.state.completed, false);
  const time = other.state.time;

  other.update(0.05);
  assert(other.state.time > time);
});
