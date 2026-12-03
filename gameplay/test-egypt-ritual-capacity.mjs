import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';
import { validateRitualDefinition } from '../cocos-first/assets/scripts/simulation/RitualSystem.ts';

const source = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 单元夹具只提供明确数量的真实布库存，祭祀收入仍必须由正式加工和发币系统产生。 */
function fixture(capacity = 300) {
  const definition = structuredClone(source);

  // 本夹具隔离尸体或金币容量状态机；新增风险组合由正式三系统浏览器验收覆盖。
  definition.workerFatigue = false;
  definition.carryDecay = false;
  definition.thief = false;

  if (capacity === undefined) delete definition.ritual.cashCapacity;
  else definition.ritual.cashCapacity = capacity;

  const game = new Game({ levelDefinition: definition });

  game.station(definition.ritual.supplyStationId).stock = 30;
  stand(game);

  return game;
}

/** 操作员使用当前作者高台站位，台下领币后仍须真正回到合法工作高度才继续。 */
function stand(game) {
  Object.assign(
    game.state.player,
    game.station(game.levelDefinition.ritual.altarStationId).usePoint,
  );
}

/** 只推进祭祀及其真实现金产出，避免单位测试中的操作员意外自动领取台上金币。 */
function tick(game, seconds) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    game.state.time += 0.05;
    game.ritualSystem.update(0.05);
  }
}

/** 从正式台前现金Mat按原领取节拍收指定数量，不直接减落地币或改钱包。 */
function collect(game, amount) {
  const altar = game.station(game.levelDefinition.ritual.altarStationId);
  const before = game.state.money;

  Object.assign(game.state.player, altar.cashApproachPoint);

  for (let frame = 0; frame < 600 && game.state.money < before + amount; frame++) {
    game.state.time += 0.05;
    game._updateCashPickups(0.05);
  }

  assert.equal(game.state.money, before + amount);
}

/** 使用真实阶段变化定位存档点，避免用硬编码timer假设当前已经扣料或发钱。 */
function untilPhase(game, phase) {
  for (let frame = 0; frame < 600 && game.ritualSystem.state.phase !== phase; frame++)
    tick(game, 0.05);

  assert.equal(game.ritualSystem.state.phase, phase);
}

/** 十五单二十金币真实落地到300后停，不再消耗第十六份布，收20后恰好再产一单。 */
test('cashCapacity300在真实20乘15后暂停，领取后恢复且钱布守恒', () => {
  const game = fixture();
  const supply = game.station(game.levelDefinition.ritual.supplyStationId);

  tick(game, 120);
  assert.equal(game.ritualSystem.pendingCash, 300);
  assert.equal(game.state.cashPickups.length, 300);
  assert.equal(game.ritualSystem.state.completed, 15);
  assert.equal(game.ritualSystem.state.dispatched, 15);
  assert.equal(game.ritualSystem.state.phase, 'idle');
  assert.equal(supply.stock, 15);
  assert.equal(game.state.money, 0);
  assert.equal(game.ritualSystem.cashBlocked, true);
  assert.equal(game.ritualSystem.state.cashCapacity, 300);
  tick(game, 60);
  assert.equal(supply.stock, 15);
  assert.equal(game.ritualSystem.state.sequence, 15);
  collect(game, 20);
  assert.equal(game.ritualSystem.pendingCash, 280);
  stand(game);
  tick(game, 8);
  assert.equal(game.ritualSystem.pendingCash, 300);
  assert.equal(game.ritualSystem.state.dispatched, 16);
  assert.equal(supply.stock, 14);
  assert.equal(game.state.money + game.ritualSystem.pendingCash, 320);
});

/** 剩余十个位置装不下完整下一单时不扣布，也不把二十收益截成十。 */
test('不足一单空间时预检阻止扣料，只计算本祭台落地金额', () => {
  const game = fixture();
  const altar = game.station('u145');

  game._spawnCash(290, altar);
  game._spawnCash(100, { ...altar, id: 'other-cashier' });
  tick(game, 20);
  assert.equal(game.ritualSystem.state.sequence, 0);
  assert.equal(game.station('u11').stock, 30);
  assert.equal(game.ritualSystem.pendingCash, 290);
  assert.equal(game.state.cashPickups.length, 390);
  collect(game, 10);
  stand(game);
  tick(game, 9);
  assert.equal(game.ritualSystem.pendingCash, 300);
  assert.equal(game.ritualSystem.state.completed, 1);
  assert.equal(game.station('u11').stock, 29);
});

/** 三个已扣料中间阶段都要保留本单等待空位，存档重载及长等待不累加后续运送时间。 */
test('已满旧档在各加工阶段等待，读档和释放后不重复扣料或瞬间送棺', () => {
  for (const phase of ['load-body', 'wrapping', 'coffin-output']) {
    const game = fixture();

    game.levelDefinition.ritual.firstBodyLoaded = false;
    untilPhase(game, phase);
    game._spawnCash(300, game.station('u145'));
    tick(game, 60);
    assert.equal(game.ritualSystem.state.phase, phase);
    const timing = game.levelDefinition.ritual;

    const expected =
      phase === 'load-body'
        ? (timing.loadSeconds ?? 0.65)
        : phase === 'wrapping'
          ? (timing.firstWrapSeconds ?? timing.wrapSeconds ?? 1.5)
          : (timing.outputSeconds ?? 0.45);

    assert(Math.abs(game.ritualSystem.state.timer - expected) < 1e-7);
    const loaded = fixture();

    loaded.levelDefinition.ritual.firstBodyLoaded = false;
    assert(loaded.load(game.serialize()));
    tick(loaded, 60);
    assert.equal(loaded.ritualSystem.state.phase, phase);
    assert.equal(loaded.ritualSystem.pendingCash, 300);
    assert.equal(loaded.station('u11').stock, 29);
    assert.equal(loaded.ritualSystem.state.rewardCreated, false);
    collect(loaded, 20);
    stand(loaded);
    untilPhase(loaded, 'transport');
    assert.equal(loaded.ritualSystem.pendingCash, 300);
    assert.equal(loaded.ritualSystem.state.completed, 1);
    assert.equal(loaded.ritualSystem.state.dispatched, 0);
    tick(loaded, 0.8);
    assert.equal(loaded.ritualSystem.state.dispatched, 0, 'MAX等待不累计成瞬间运送');
    tick(loaded, 1);
    assert.equal(loaded.ritualSystem.state.dispatched, 1);
    assert.equal(loaded.station('u11').stock, 29);
    assert.equal(loaded.ritualSystem.pendingCash, 300);
  }
});

/** 最后一单已发币的运输仍正常离场；新旧存档不因达到MAX重发同一笔收益。 */
test('满额已发币运输读档仍送走，超容量旧存档不会截断金币', () => {
  const game = fixture();

  game._spawnCash(280, game.station('u145'));
  untilPhase(game, 'transport');
  assert.equal(game.ritualSystem.pendingCash, 300);
  const loaded = fixture();

  assert(loaded.load(game.serialize()));
  tick(loaded, 4);
  assert.equal(loaded.ritualSystem.state.dispatched, 1);
  assert.equal(loaded.ritualSystem.pendingCash, 300);
  assert.equal(loaded.station('u11').stock, 29);
  const over = fixture();

  over._spawnCash(320, over.station('u145'));
  tick(over, 30);
  assert.equal(over.ritualSystem.pendingCash, 320);
  assert.equal(over.ritualSystem.state.sequence, 0);
  assert.equal(over.station('u11').stock, 30);
  collect(over, 40);
  stand(over);
  tick(over, 9);
  assert.equal(over.ritualSystem.pendingCash, 300);
  assert.equal(over.state.money, 40);
  assert.equal(over.ritualSystem.state.completed, 1);
});

/** 缺省容量的独立祭祀夹具延续旧行为，设置容量则拒绝小数、无穷和装不下一单的值。 */
test('省略cashCapacity不封顶，错误容量配置显式拒绝', () => {
  const game = fixture();

  delete game.levelDefinition.ritual.cashCapacity;
  tick(game, 120);
  assert(game.ritualSystem.pendingCash > 300);
  assert.equal(game.ritualSystem.state.cashCapacity, undefined);

  for (const cashCapacity of [0, -1, 1, 19, 20.5, NaN, Infinity])
    assert.throws(
      /** 只修改容量，错误必须由正式定义校验定位。 */
      () => validateRitualDefinition({ ...game.levelDefinition.ritual, cashCapacity }),
      /cashCapacity.*有限正整数/,
    );
});
