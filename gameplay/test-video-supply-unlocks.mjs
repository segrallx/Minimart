import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';

/** 只隔离餐桌与鸡舍建设阶段，付款仍调用正式经营逻辑，不代表浏览器自然通关。 */
function supplyGame() {
  const definition = JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  definition.initialUnlockedStages = definition.stages
    .filter(
      /** 留下首桌、后两鸡舍和医馆未建，验证玩家刚进入餐厅的供给发展顺序。 */
      (stage) =>
        !['build-video-coop-2', 'build-video-coop-3', 'clinic-expansion'].includes(stage.id) &&
        !stage.id.startsWith('build-video-table-') &&
        !stage.id.startsWith('build-clinic-'),
    )
    .map(/** 已开放基础供给仅用于缩短逻辑专项，不赠送给正式存档。 */ (stage) => stage.id);

  const game = new Game({ levelDefinition: definition });

  game.state.money = 2000;

  return game;
}

/** 首桌开放后即可连续建设第二、三鸡舍，仍实际扣款且不得绕过四桌开放第三章。 */
test('第二三鸡舍提前补足鸡蛋而医馆仍等待四桌', () => {
  const game = supplyGame();

  assert.equal(game.unlock('build-video-coop-2'), false);
  assert.equal(game.unlock('build-video-coop-3'), false);
  assert(game.unlock('build-video-table-1'));
  const before = game.state.money;

  assert(game.unlock('build-video-coop-2'));
  assert.equal(game.state.money, before - 180);
  assert(game.station('video-coop-2').active);
  assert(game.unlock('build-video-coop-3'));
  assert.equal(game.state.money, before - 420);
  assert(game.station('video-coop-3').active);
  assert.equal(game.unlock('clinic-expansion'), false);

  for (const index of [2, 3, 4]) assert(game.unlock('build-video-table-' + index));

  assert(game.unlock('clinic-expansion'));
});
