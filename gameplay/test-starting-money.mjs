import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';

/** 建立两项各五元建设的独立本金夹具，不借用场景纸钞或营业收入补账。 */
function customDefinition() {
  return {
    id: 'starting-money-regression',
    startingMoney: 10,
    playerSpawn: { x: 0, z: 0 },
    initialCash: [],
    stages: [
      { id: 'first', name: '首产出', cost: 5, x: 10, z: 0, requires: [], stations: [] },
      { id: 'second', name: '首货架', cost: 5, x: 20, z: 0, requires: ['first'], stations: [] },
    ],
    jobs: [],
    stations: [],
    initialUnlockedStages: [],
    customerSpawns: [{ x: 0, z: 0 }],
    customerExits: [{ x: 0, z: 0 }],
    customerActivationSlots: [],
    navigation: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 }, obstacles: [] },
    completionStageId: 'second',
  };
}

test(
  'all four existing stores keep zero wallet and zero starting capital by default',
  /** 原普通、大店、竖屏、十字店均不因新增开局本金配置而获得额外现金。 */
  () => {
    const definitions = [
      undefined,
      ...['big-store1', 'store03', 'store13'].map(
        /** 使用真实原店数据核对缺省配置，不在测试里复制原经营参数。 */
        (name) =>
          JSON.parse(
            readFileSync(
              new URL(
                `../cocos-first/assets/resources/mm/${name}/level-definition.json`,
                import.meta.url,
              ),
            ),
          ),
      ),
    ];

    for (const levelDefinition of definitions) {
      const game = new Game({ levelDefinition });

      assert.equal(game.state.money, 0);
      assert.equal(game.state.stats.startingMoney, 0);
      assert.equal(game.state.stats.coinCollected, 0);
      assert.equal(game.state.earned, 0);
    }
  },
);

test(
  'starting capital pays real builds once, survives saving and resets without being counted as revenue',
  /** 本金直接进入钱包并独立记账，存档继续不重复赠送，重开恢复定义的十元。 */
  () => {
    const levelDefinition = customDefinition();
    const game = new Game({ levelDefinition });

    assert.equal(game.state.money, 10);
    assert.equal(game.state.stats.startingMoney, 10);
    assert.equal(game.unlock('first'), true);
    assert.equal(game.state.money, 5);
    const save = game.serialize();
    const restored = new Game({ levelDefinition });

    assert.equal(restored.load(save), true);
    assert.equal(restored.state.money, 5);
    assert.equal(restored.state.stats.startingMoney, 10);
    assert.equal(restored.unlock('second'), true);
    assert.equal(restored.state.money, 0);
    assert.equal(restored.state.stats.upgradeSpent, 10);

    assert.equal(
      restored.state.stats.startingMoney,
      restored.state.money + restored.state.stats.upgradeSpent,
    );

    assert.equal(restored.state.stats.initialCashCollected, 0);
    assert.equal(restored.state.stats.coinCollected, 0);
    assert.equal(restored.state.earned, 0);
    restored.reset();
    assert.equal(restored.state.money, 10);
    assert.equal(restored.state.stats.startingMoney, 10);
    assert.equal(restored.state.stats.upgradeSpent, 0);
    assert.deepEqual(restored.state.unlockedStages, []);

    assert.throws(
      /** 无效负数本金应在开局前报错，不能通过钱包归一化掩盖配置错误。 */
      () => new Game({ levelDefinition: { ...customDefinition(), startingMoney: -1 } }),
      /Invalid starting money/,
    );
  },
);
