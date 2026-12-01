import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';
import { UnlockSystem } from '../cocos-first/assets/scripts/progression/UnlockSystem.ts';

const definition = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/store03/level-definition.json', import.meta.url),
    'utf8',
  ),
);

/** 在无顾客干扰的真实关卡中逐个完成可用建设，直到指定原生触发事件发生。 */
function reach(trigger, target = 'Mat_Activate_Plant_Wheat5') {
  const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

  game.state.money = 10000000;

  for (let step = 0; step < 60; step++) {
    const next = game.expansions.find(
      /** 使用真实可支付选项推进，不能跳过激活门槛直接伪造完成数组。 */
      (pad) => pad.available && !pad.unlocked,
    );

    if (!next) {
      game.state.time += 3;

      continue;
    }

    assert(game.unlock(next.id));

    const pad = getPad(game, target);

    if (game.state.unlockedStages.includes(trigger) && game._requirements(pad.requires))
      return game;
  }

  assert.fail(`未到达触发点 ${trigger}`);
}

/** 取得真实关卡选项，所有断言都使用同一可见性与付款入口。 */
function getPad(game, id) {
  return game.expansions.find(
    /** 使用稳定原地贴 ID 定位配置，避免按菜单顺序误断言别的节点。 */
    (pad) => pad.id === id,
  );
}

test(
  'Store03 三处原生延时地贴在来源完成三秒后才显露和接收付款',
  /** 固定原 delayForObjectToActivateList 的独立目标，检查边界和直接开放入口。 */
  () => {
    for (const [trigger, target] of [
      ['Mat_Activate_Plant_Wheat4', 'Mat_Activate_Plant_Wheat5'],
      ['Mat_Activate_Store3_Tile1', 'Mat_Activate_TomatoSauce_Shelf'],
      ['Mat_Activate_Store3_Tile2', 'Mat_Activate_Pizza_Shelf'],
    ]) {
      const game = reach(trigger, target);
      const origin = game.state.time;
      const before = game.state.money;

      assert.equal(getPad(game, target).visible, false);
      assert.equal(game.unlock(target), false);
      assert.equal(game._openStage(target), false);
      assert.equal(game.state.money, before);
      game.state.time = origin + 2.999;
      assert.equal(getPad(game, target).available, false);
      game.state.time = origin + 3;
      assert.equal(getPad(game, target).available, true);
      assert.equal(game.unlock(target), true);
    }
  },
);

test(
  '延时完成时间随存档保存，读档等待剩余秒数且重置不会继承旧时间',
  /** 防止重载后立即跳过余时，或先前经营的时间戳污染新开局。 */
  () => {
    const target = 'Mat_Activate_Plant_Wheat5';
    const game = reach('Mat_Activate_Plant_Wheat4');

    game.state.time += 1.25;
    const saved = game.serialize();
    const restored = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

    assert.equal(restored.load(saved), true);
    assert.equal(getPad(restored, target).visible, false);
    restored.state.time += 1.749;
    assert.equal(getPad(restored, target).available, false);
    restored.state.time += 0.001;
    assert.equal(getPad(restored, target).available, true);
    restored.reset();
    assert.equal(restored.state.progressionCompletedAt, undefined);
    assert.equal(getPad(restored, target).visible, false);
  },
);

test(
  '任一来源中无延时的支路可立即激活，旧档缺少时间记录不会重新等待',
  /** 激活延时属于来源边；不能把一个慢支路改成整个地贴的统一等待。 */
  () => {
    const state = {
      time: 1,
      unlockedStages: ['slow'],
      hired: [],
      progressionCompletedAt: { slow: 0 },
    };

    const system = new UnlockSystem({ state });
    const delayed = { slow: 3 };

    assert.equal(system.activationReady([], ['slow', 'fast'], delayed), false);
    state.unlockedStages.push('fast');
    assert.equal(system.activationReady([], ['slow', 'fast'], delayed), true);
    assert.equal(system.activationReady(['extra'], ['slow', 'fast'], delayed), false);
    delete state.progressionCompletedAt;
    assert.equal(system.activationReady([], ['slow'], delayed), true);
  },
);
