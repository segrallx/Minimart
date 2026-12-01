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

test(
  'delivery task HUD navigates to the current authored point without consuming carried goods',
  /** 任务按钮只提出寻路请求，编辑位置立即生效，锁定或已完成的任务不能导航和扣货。 */
  () => {
    const { game, hud, moves } = fixture();

    game.levelDefinition.deliveryTasks = [
      {
        id: 'supply',
        name: '补给任务台',
        product: 'tomato',
        amount: 3,
        x: 12,
        z: 7,
        radius: 4,
        requires: [],
      },
    ];

    game.state.player.inventory = ['tomato', 'tomato'];

    hud.toast = /** 导航提示不影响模拟库存与任务进度。 */ () => {};

    const button = { dataset: { deliveryTask: 'supply' }, disabled: false };

    const event = {
      target: { closest: /** 模拟任务按钮点击，使真实委托处理器执行。 */ () => button },
    };

    hud.onClick(event);
    assert.deepEqual(moves.at(-1), { x: 12, z: 7 });
    assert.deepEqual(game.state.player.inventory, ['tomato', 'tomato']);
    assert.equal(game.state.deliveryTaskProgress.supply || 0, 0);

    game.levelDefinition.deliveryTasks[0].x = 19;
    hud.onClick(event);
    assert.deepEqual(moves.at(-1), { x: 19, z: 7 });
    game.state.deliveryTaskProgress.supply = 3;
    hud.onClick(event);
    assert.equal(moves.length, 2);
    game.state.deliveryTaskProgress.supply = 0;
    game.levelDefinition.deliveryTasks[0].requires = ['not-open'];
    hud.onClick(event);
    assert.equal(moves.length, 2);
  },
);

test(
  'delivery task panel reveals only unlocked targets and preserves completed records across stage changes',
  /** 真实阶段门槛控制任务行；全部锁定时收起面板，已完成记录和任务统计不因 UI 过滤而丢失。 */
  () => {
    const { game, hud } = fixture();
    const panel = { hidden: false };
    const list = { innerHTML: '' };

    hud.productIcons = {};

    hud.q =
      /** 只提供目标面板与列表容器，执行真实渲染方法以检查用户能看到的任务内容。 */
      (selector) => {
        assert(['.mm-delivery-tasks', '.mm-delivery-task-list'].includes(selector));

        return selector === '.mm-delivery-tasks' ? panel : list;
      };

    game.levelDefinition.deliveryTasks = [
      {
        id: 'supply',
        name: '补给任务台',
        product: 'tomato',
        amount: 3,
        x: 1,
        z: 1,
        requires: [],
      },
      {
        id: 'resin',
        name: '树脂祭祀区域',
        product: 'milk',
        amount: 5,
        x: 2,
        z: 2,
        requires: ['area2'],
        requiredForCompletion: true,
      },
      {
        id: 'balm',
        name: '香膏祭祀区域',
        product: 'butter',
        amount: 5,
        x: 3,
        z: 3,
        requires: ['butter'],
        requiredForCompletion: true,
      },
    ];

    game.state.unlockedStages = [];
    game.state.deliveryTaskProgress.balm = 5;
    hud.renderDeliveryTasks();

    assert.equal(panel.hidden, false);
    assert.match(list.innerHTML, /data-delivery-task="supply"/);
    assert.match(list.innerHTML, /data-delivery-task="balm"/);
    assert.match(list.innerHTML, /已完成/);
    assert.doesNotMatch(list.innerHTML, /树脂祭祀区域|data-delivery-task="resin"|待解锁/);
    assert.equal(game.deliveryTasks.length, 3);

    assert.equal(
      game.deliveryTasks.filter(/** 完成统计仍读取未过滤的真实任务。 */ (task) => task.complete)
        .length,
      1,
    );

    game.levelDefinition.deliveryTasks[0].requires = ['supply-gate'];
    game.state.deliveryTaskProgress.balm = 0;
    hud.renderDeliveryTasks();
    assert.equal(panel.hidden, true);
    assert.equal(list.innerHTML, '');
    assert.equal(game.deliveryTasks.length, 3);

    game.state.unlockedStages.push('area2');
    hud.renderDeliveryTasks();
    assert.equal(panel.hidden, false);
    assert.match(list.innerHTML, /data-delivery-task="resin"/);
    assert.match(list.innerHTML, /前往提交/);
    assert.doesNotMatch(list.innerHTML, /data-delivery-task="supply"|data-delivery-task="balm"/);
    assert.equal(game.state.deliveryTaskProgress.balm, 0);
  },
);
