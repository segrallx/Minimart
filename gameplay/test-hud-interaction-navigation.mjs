import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const { loadModule } = require('./helpers/rendering-harness.cjs');
const { Hud } = loadModule('Hud.ts');

const big = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
    'utf8',
  ),
);

/** 隔离真实导航与交互，弹层关闭只记录调用，不依赖渲染设备或修改存档前置。 */
function fixture(definition) {
  const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

  for (const station of game.state.stations) station.active = true;

  const hud = Object.create(Hud.prototype);
  const moves = [];

  hud.game = game;
  hud.state = game.state;

  hud.handlers = {
    /** 保留用户将要寻路的真实目标，验证不是仍然前往旧员工槽。 */
    move: (x, z) => moves.push({ x, z }),
  };

  hud.setMenu = /** 窗口切换不参与本次交互区域落点断言。 */ () => {};

  return { game, hud, moves };
}

test(
  'Big milk navigation ends inside the actual output mat instead of the old worker point',
  /** 两个原工作点已证实落在奶输出盒外，真实 HUD 应调用统一玩家落点查询。 */ () => {
    for (const id of ['Animal_Cow', 'Animal_Cow02']) {
      const { game, hud, moves } = fixture(big);
      const station = game.station(id);

      assert(station, id);
      hud.goTo(station);
      assert.equal(moves.length, 1);
      const point = moves[0];

      assert(game.isWalkable(point.x, point.z));

      assert(
        game
          ._actions({ ...game.state.player, ...point })
          .some(
            /** 缺货时也应站在真实触发区，等待奶出现后无需再走动。 */ (action) =>
              action.s.id === id && action.kind === 'output',
          ),
      );
    }
  },
);

test(
  'HUD input navigation selects the newest carried ingredient for independent input mats',
  /** 两店四个双输入设备均向真实导航方法传递原料类型，而非默认按首配方送入错误输入。 */ () => {
    for (const definition of [undefined, big]) {
      const { game, hud, moves } = fixture(definition);
      const original = game.playerInteractions.navigationPoint.bind(game.playerInteractions);
      const requests = [];

      game.playerInteractions.navigationPoint =
        /** 记录传参后继续执行原查询，避免用桩造出“可导航”结果。 */ (...args) => {
          requests.push(args);

          return original(...args);
        };

      for (const station of game.state.stations.filter(
        /** 仅双原料设施需要验证最新件优先及独立接受类型。 */ (entry) =>
          entry.recipe && Object.keys(entry.recipe).length > 1,
      )) {
        const products = Object.keys(station.recipe);
        const latest = products.at(-1);

        game.state.player.inventory = [...products];
        hud.goTo({ ...station, usePoint: station.inputPoint, navigationSide: 'input' });
        const request = requests.at(-1);
        const point = moves.at(-1);

        assert.equal(request[0], station);
        assert.equal(request[1], 'input');
        assert.equal(request[3], latest);
        assert(game.isWalkable(point.x, point.z));

        assert(
          game
            ._actions({ ...game.state.player, ...point })
            .some(
              /** 当前最新原料必须能在这个落点接触到其对应输入 Mat。 */ (action) =>
                action.s.id === station.id && action.kind === 'input' && action.product === latest,
            ),
        );
      }

      assert.equal(requests.length, definition ? 3 : 1);
    }
  },
);
