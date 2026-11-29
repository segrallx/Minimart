import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { BigStoreRunDriver } from '../cocos-first/assets/scripts/qa/BigStoreRunDriver.ts';

const big = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
  ),
);

const evidence = JSON.parse(
  readFileSync(new URL('../fidelity-audit/harvest/tomato-trigger-geometry.json', import.meta.url)),
);

/** 只启用指定成熟树，隔离顾客、员工和相邻产物对原拾取触发区的影响。 */
function fixture(id, levelDefinition) {
  const events = [];

  const game = new Game({
    levelDefinition,
    config: { maxCustomers: 0 },
    onEvent: /** 记录实际核心交接，确保测试没有直接向背包发放番茄。 */ (event) =>
      events.push(event),
  });

  events.length = 0;
  game.state.initialCash = [];

  for (const station of game.state.stations) station.active = station.id === id;

  const tree = game.station(id);

  tree.stock = tree.capacity;
  game.state.player.x = tree.x;
  game.state.player.z = tree.z;

  return { game, tree, events };
}

/** 用正常帧推进接触时间，不调用内部采摘或直接修改背包。 */
function tick(game, seconds, locked = false) {
  for (let frame = 0; frame < Math.round(seconds / 0.01); frame++)
    game.update(0.01, { controlsLocked: locked });
}

test(
  'all 4 Classic and 12 Big tomatoes collect at their real roots after the native first interval',
  /** 原反例中Big十二棵成熟树站根部两秒不采；现在按原0.05秒首件条件逐棵验收。 */ () => {
    for (const original of evidence.trees) {
      const { game, events } = fixture(original.id, original.dataset === 'mm' ? undefined : big);

      tick(game, 0.04);

      assert.deepEqual(
        game.state.player.inventory,
        [],
        original.id + ' first item is not immediate',
      );

      tick(game, 0.01);
      assert.deepEqual(game.state.player.inventory, ['tomato'], original.id);

      assert.equal(
        events.filter(/** 只统计玩家的真实取货事件。 */ (event) => event.type === 'pickup').length,
        1,
      );
    }
  },
);

test(
  'rotated trigger corners include capsule contact and reject positions outside the original contact',
  /** 使用原盒角与胶囊半径构造内外反例，不能把漏判修成无限扩大采集圆。 */ () => {
    for (const dataset of ['mm', 'mm/big-store1']) {
      const original = evidence.trees.find(
        /** 每种场景分别检查原旋转盒。 */ (row) => row.dataset === dataset,
      );

      const { game, tree } = fixture(original.id, dataset === 'mm' ? undefined : big);
      const corners = original.horizontalCornersUnity;
      const corner = corners[0];

      const center = corners.reduce(
        /** 由原序列化四角取得盒中心。 */ (sum, point) => ({
          x: sum.x + point[0] / 4,
          z: sum.z + point[2] / 4,
        }),
        { x: 0, z: 0 },
      );

      const length = Math.hypot(corner[0] - center.x, corner[2] - center.z);
      const direction = { x: (corner[0] - center.x) / length, z: (corner[2] - center.z) / length };

      game.state.player.x = corner[0] + direction.x * 0.99;
      game.state.player.z = corner[2] + direction.z * 0.99;

      assert(
        Math.hypot(game.state.player.x - tree.usePoint.x, game.state.player.z - tree.usePoint.z) >
          5.2,
      );

      tick(game, 0.05);
      assert.deepEqual(game.state.player.inventory, ['tomato'], dataset + ' native corner contact');
      game.state.player.x = corner[0] + direction.x * 1.01;
      game.state.player.z = corner[2] + direction.z * 1.01;

      assert(
        !game
          ._actions(game.state.player)
          .some(/** 超出原胶囊接触后该树不能继续采集。 */ (action) => action.s.id === tree.id),
      );
    }
  },
);

test(
  'enter order and the shared timer survive nearer trees, an empty first tree and a single exit',
  /** 相邻树交界移动不重等冷却，先进入的空树也不能挡住后进入的成熟树。 */ () => {
    const { game, tree, events } = fixture('tomato2');
    const second = game.station('tomato1');

    second.active = true;
    second.stock = 3;
    game.state.player.x = 25;
    tick(game, 0.02);
    game.state.player.x = 20.8;
    tick(game, 0.03);

    assert.equal(
      events.find(/** 找到首件番茄实际来自哪棵树。 */ (event) => event.type === 'pickup').from.id,
      tree.id,
    );

    tree.stock = 0;
    tick(game, 0.05);

    assert.equal(
      events
        .filter(/** 输出按触发进入次序尝试，但会跳过空树。 */ (event) => event.type === 'pickup')
        .at(-1).from.id,
      second.id,
    );

    tick(game, 0.02);
    game.state.player.x = 18;
    tick(game, 0.03);

    assert.equal(
      game.state.player.inventory.length,
      3,
      'leaving only the first tree keeps the timer',
    );

    game.state.player.inventory = [];
    game.state.player.x = 60;
    tick(game, 0.01);
    game.state.player.x = second.x;
    second.stock = 3;
    tick(game, 0.01);

    assert.equal(
      game.state.player.inventory.length,
      0,
      'leaving all outputs resets the first-item timer',
    );

    tick(game, 0.04);
    assert.equal(game.state.player.inventory.length, 1);
  },
);

test(
  'empty trees and full inventory keep elapsed pickup time while camera control locks freeze it',
  /** 成熟和腾出容量后下一帧即可取；镜头锁控期间既不采集，也不积累原Update计时。 */ () => {
    const { game, tree } = fixture('tomato1');

    tree.stock = 0;
    tick(game, 0.2);
    tree.stock = 1;
    tick(game, 0.01);
    assert.equal(game.state.player.inventory.length, 1, 'maturity does not restart 0.05 seconds');
    game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
    tree.stock = 1;
    tick(game, 0.2);
    game.state.player.inventory.pop();
    tick(game, 0.01);

    assert.equal(
      game.state.player.inventory.length,
      3,
      'free capacity uses the already elapsed timer',
    );

    const locked = fixture('tomato1');

    tick(locked.game, 0.2, true);
    tick(locked.game, 0.04);
    assert.equal(locked.game.state.player.inventory.length, 0);
    tick(locked.game, 0.01);
    assert.equal(locked.game.state.player.inventory.length, 1);
  },
);

test(
  'input releases a full inventory slot before output pickup during the same native Update',
  /** 在重叠投料和输出区使用真实背包，验证同帧先投料再重新检查容量取货。 */ () => {
    const { game, tree, events } = fixture('tomato1');
    const chicken = game.station('chicken1');

    chicken.active = true;
    // 移动设施根会移动原 Mat 盒，单改员工站位不能伪造投料范围。
    chicken.x = tree.x;
    chicken.z = tree.z;
    chicken.inputs.tomato = 0;
    game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
    tick(game, 0.04);
    assert.equal(events.length, 0);
    tick(game, 0.01);

    assert.deepEqual(
      events.map(/** 原顺序必须先投入一件，再从成熟输出中取一件。 */ (event) => event.type),
      ['input', 'pickup'],
    );

    assert.equal(chicken.inputs.tomato, 1);
    assert.equal(game.state.player.inventory.length, 3);
  },
);

test(
  'authored movement and rotation carry the original tomato trigger with the edited model',
  /** 绕Y旋转90度并移动设施，原触发盒角随模型一起变换，不能留在旧树根。 */ () => {
    const original = evidence.trees.find(
      /** 定位原第一棵小店树的独立角点证据。 */ (row) => row.id === 'tomato1',
    );

    const matrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 30, 0, -40, 1];
    const { game } = fixture('tomato1', { facilityTransforms: { tomato1: matrix } });
    const corner = original.horizontalCornersUnity[0];

    game.state.player.x = 30 - corner[2];
    game.state.player.z = 40 + corner[0];
    tick(game, 0.05);
    assert.deepEqual(game.state.player.inventory, ['tomato']);
    game.state.player.x = 16;
    game.state.player.z = -25;

    assert(
      !game
        ._actions(game.state.player)
        .some(/** 原树根处不应残留幽灵采集触发区。 */ (action) => action.kind === 'harvest'),
    );
  },
);

test(
  'Big natural QA plans player pickup inside every original tomato trigger instead of WorkerSlot',
  /** 所有Big树的QA取货点都通过真实玩家触发检测，员工站位不能再误用于玩家采摘。 */ () => {
    for (const original of evidence.trees.filter(
      /** 枚举大店全部十二棵原番茄树。 */ (row) => row.dataset === 'mm/big-store1',
    )) {
      const { game, tree } = fixture(original.id, big);
      const driver = new BigStoreRunDriver();
      const task = driver.supplyTask(game, 'tomato', { id: 'Shelf02_Tomato', sectionId: 1 });
      const actor = { ...task.point, inventory: [], capacity: 3 };

      assert(
        game
          ._actions(actor)
          .some(
            /** QA目标必须与原成熟树产生真实拾取候选。 */ (action) =>
              action.s.id === tree.id && action.can,
          ),
      );

      assert(game.isWalkable(task.point.x, task.point.z));
    }
  },
);
