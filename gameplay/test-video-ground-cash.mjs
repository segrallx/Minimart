import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';

const source = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 保留已生成的视频区间和真实金币系统，只隔离其它自动顾客。 */
function fixture(transform) {
  const definition = structuredClone(source);

  if (transform) definition.facilityTransforms.u145 = transform;

  return new Game({ levelDefinition: definition });
}

/** 用户明确开放台前领币和指定地面供布，不代表台下其它位置可以操作祭台。 */
test('视频地面现金与明确供布Mat可交互，祭祀仍要求登台', () => {
  const game = fixture();
  const altar = game.station('u145');
  const supply = game.station('u11');
  const interactions = game.playerInteractions;
  const ground = { ...altar.cashApproachPoint, y: 0 };

  assert.equal(interactions.nativeContact(ground, altar, 'cash'), true);
  assert.equal(interactions.nativeContact({ ...ground, y: 2.5 }, altar, 'cash'), false);
  assert.equal(interactions.nativeContact({ ...altar.cashPoint, y: 0 }, altar, 'cash'), false);
  assert.equal(interactions.nativeContact({ ...altar.cashPoint, y: 2.5 }, altar, 'cash'), true);
  assert.equal(interactions.nativeContact({ ...altar.usePoint, y: 0 }, altar, 'service'), false);
  assert.equal(interactions.nativeContact({ ...altar.usePoint, y: 2.5 }, altar, 'service'), true);
  assert.equal(interactions.nativeContact({ ...supply.inputPoint, y: 0 }, supply, 'input'), true);

  assert.equal(
    interactions.nativeContact({ ...supply.inputPoint, y: 2.5 }, supply, 'input'),
    false,
  );

  assert.equal(interactions.nativeContact({ x: 47, z: 8, y: 0 }, altar, 'cash'), false);
  const reachable = interactions.navigationPoint(altar, 'cash', altar.cashApproachPoint);

  assert(reachable, '台前独立现金Mat必须有正常可走到的导航停留点');
  assert.equal(interactions.nativeContact({ ...reachable, y: 0 }, altar, 'cash'), true);
});

/** 真金币先落在台上，进入台前独立范围后沿正式领取节拍入钱包，离开范围不再领取。 */
test('台前范围通过真实现金系统收齐台上二十币，范围外不会吸取', () => {
  const game = fixture();
  const altar = game.station('u145');

  game._spawnCash(20, altar);
  game.state.player.x = 47;
  game.state.player.z = 8;
  game.groundSurfaces.update();

  for (let frame = 0; frame < 30; frame++) {
    game.state.time += 0.05;
    game._updateCashPickups(0.05);
  }

  assert.equal(game.state.money, 0);
  assert.equal(game.state.cashPickups.length, 20);
  Object.assign(game.state.player, altar.cashApproachPoint);
  game.groundSurfaces.update();

  for (let frame = 0; frame < 60; frame++) {
    game.state.time += 0.05;
    game._updateCashPickups(0.05);
  }

  assert.equal(game.state.player.y, 0);
  assert.equal(game.state.money, 20);
  assert.equal(game.state.stats.coinCollected, 20);
  assert.equal(game.state.cashPickups.length, 0);
});

/** 原生区域和领币提示点一起随祭台完整矩阵移动，高度只应用一次。 */
test('台前领币范围高度和提示点随设施作者变换一次', () => {
  const game = fixture([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 1, 2, 1]);
  const altar = game.station('u145');

  const original = source.stations.find(
    /** 从当前作者基准取得台前入口，平台北退后仍验证完整增量恰好作用一次。 */
    (station) => station.id === 'u145',
  ).cashApproachPoint;

  const moved = { x: original.x + 3, y: original.y + 1, z: original.z - 2 };

  assert.deepEqual(altar.cashApproachPoint, moved);
  assert.equal(game.playerInteractions.nativeContact(moved, altar, 'cash'), true);

  assert.equal(
    game.playerInteractions.nativeContact({ ...moved, y: moved.y - 1 }, altar, 'cash'),
    false,
  );
});

/** 即使误带同名自定义字段，旧店也不能继承本关台下收币许可。 */
test('独立地面领币与供布许可不会覆盖旧1201的高台高度规则', () => {
  const definition = structuredClone(source);

  definition.datasetRoot = 'mm/unity-egypt1201';
  definition.interactionAreas.u145.dataset = definition.datasetRoot;
  definition.interactionAreas.u11.dataset = definition.datasetRoot;
  const game = new Game({ levelDefinition: definition });
  const altar = game.station('u145');

  assert.equal(
    game.playerInteractions.nativeContact({ ...altar.cashApproachPoint, y: 0 }, altar, 'cash'),
    false,
  );

  const supply = game.station('u11');

  assert.equal(
    game.playerInteractions.nativeContact({ ...supply.inputPoint, y: 0 }, supply, 'input'),
    false,
  );
});
