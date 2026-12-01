import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 在一个独立建设地贴附近驻留，观察真实付款入口是否扣款，不修改任何正式关卡数值。 */
function paysAt(distance, padRange) {
  const definition = createDefaultLevelDefinition();

  definition.stages = [
    {
      ...definition.stages[0],
      id: 'range-fixture',
      name: '付款范围夹具',
      x: 0,
      z: 0,
      cost: 100,
      requires: [],
      requiresAny: [],
      stations: [],
    },
  ];

  definition.jobs = [];
  definition.initialUnlockedStages = [];
  definition.initialCash = [];

  if (padRange !== undefined) definition.simulation = { padRange };

  // 故意保留全局config的历史值5，未配置的关卡不能因此扩大原4.5付款范围。
  const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0, padRange: 5 } });

  game.state.money = 100;
  Object.assign(game.state.player, { x: distance, z: 0, moving: false });

  for (let frame = 0; frame < 40; frame++) {
    game.state.time += 1 / 60;
    game._updateExpansionPads(1 / 60);
  }

  return game.state.money < 100;
}

test(
  '未覆盖付款范围的关卡严格保留原4.5边界，不读取全局默认5',
  /** 覆盖紧邻边界的内侧、边界和外侧，避免普通店经过邻近地贴时新增误扣款。 */
  () => {
    assert.equal(paysAt(4.49), true);
    assert.equal(paysAt(4.5), false);
    assert.equal(paysAt(4.75), false);
  },
);

test(
  '一权关可显式将付款范围收紧为2，范围外驻留不扣款',
  /** 只缩小本关真实付款判定，不能仅缩渲染图案而继续在远处自动投币。 */
  () => {
    assert.equal(paysAt(1.99, 2), true);
    assert.equal(paysAt(2, 2), false);
    assert.equal(paysAt(2.01, 2), false);
    assert.equal(paysAt(4, 2), false);
  },
);
