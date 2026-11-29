import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Game } from './Game.ts';
import { transformLogicalPoint } from '../cocos-first/assets/scripts/level/LevelDefinition.ts';

const geometry = JSON.parse(
  readFileSync(
    new URL('../fidelity-audit/chicken-interaction/chicken-trigger-geometry.json', import.meta.url),
  ),
);

const before = JSON.parse(
  readFileSync(
    new URL(
      '../fidelity-audit/chicken-interaction/before-fix-counterexamples.json',
      import.meta.url,
    ),
  ),
);

const big = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
  ),
);

/** 隔离单鸡舍及原几何，生产设为已经进行中的长周期以只观察玩家交接，不改经营源码。 */
function fixture(original = geometry.facilities[0], authored = {}) {
  const events = [];
  const levelDefinition = original.dataset === 'mm' ? authored : { ...big, ...authored };

  const game = new Game({
    levelDefinition,
    config: { maxCustomers: 0 },
    onEvent: /** 记录真实输入输出事件及模拟时刻，禁止直接调用交接替代正常Update。 */ (event) =>
      events.push(event),
  });

  events.length = 0;
  game.state.initialCash = [];
  game.state.workers = [];

  for (const station of game.state.stations) station.active = station.id === original.id;

  const chicken = game.station(original.id);

  chicken.stock = 0;
  chicken.inputs.tomato = 0;
  chicken.processing = true;
  chicken.processingProgress = 0;
  chicken.duration = Infinity;
  game.obstacles = game.navigation.buildObstacles();
  game.state.player.x = chicken.x;
  game.state.player.z = chicken.z;

  return { game, chicken, events };
}

/** 以普通0.01秒帧推进，支持真实方向输入及外层锁控；不执行瞬移和内部交接。 */
function tick(game, seconds, input = {}) {
  for (let frame = 0; frame < Math.round(seconds / 0.01); frame++) game.update(0.01, input);
}

/** 只提取玩家交接，排除构造和无关经营反馈。 */
function transfers(events) {
  return events.filter(
    /** 投料、上架和收取都是原 Mat 上发生的真实一件转移。 */ (event) =>
      ['input', 'stock', 'pickup'].includes(event.type),
  );
}

/** 读取独立修复前记录的可走漏判点，不由运行时新盒反推期望位置。 */
function counterexample(original, side) {
  return before.rows.find(
    /** 对齐关卡、设施和输入输出侧，避免同名或相邻设施混淆。 */ (row) =>
      row.id === original.id && row.dataset === original.dataset && row.side === side,
  );
}

/** 将两座原鸡舍根移动到可重叠位置，仅构造输入进入次序，不依赖两个旧工作点。 */
function overlappingInputs() {
  const result = fixture();
  const { game, chicken } = result;
  const second = game.station('chicken2');

  chicken.x = 0;
  chicken.z = 0;
  second.x = 8;
  second.z = 0;
  second.active = true;
  second.stock = 0;
  second.inputs.tomato = 0;
  second.processing = true;
  second.processingProgress = 0;
  second.duration = Infinity;
  game.state.player.x = -3;
  game.state.player.z = 0;
  game.state.player.capacity = 20;
  game.state.player.inventory = Array(10).fill('tomato');

  return { ...result, second };
}

test(
  'all six original chicken input and output mats accept the twelve reachable old misses after 0.05 seconds',
  /** 两店每舍两侧均在原可走反例验收首件，不能只修某个中心或扩大全局交互圆。 */ () => {
    for (const original of geometry.facilities)
      for (const side of ['input', 'output']) {
        const { game, chicken, events } = fixture(original);
        const row = counterexample(original, side);

        assert.equal(row.oldActionPresent, false);
        assert(row.distanceToOldPoint > 5.2);
        assert(game.isWalkable(row.point.x, row.point.z));
        Object.assign(game.state.player, row.point);
        game.state.player.inventory = side === 'input' ? ['tomato'] : [];
        chicken.stock = side === 'output' ? 1 : 0;
        tick(game, 0.04);
        assert.equal(transfers(events).length, 0, original.id + side + ' first item is delayed');
        tick(game, 0.01);
        const actual = transfers(events);

        assert.equal(actual.length, 1, original.id + side);
        assert.equal(actual[0].type, side === 'input' ? 'input' : 'pickup');
        assert.equal(side === 'input' ? actual[0].to.id : actual[0].from.id, original.id);
      }
  },
);

test(
  'original centers and capsule corners are contact while points outside the real box are rejected',
  /** 用APK独立角点和半径1边界检查所有盒，旧点、距离圆和设施外部不得成为后门。 */ () => {
    for (const original of geometry.facilities)
      for (const side of ['input', 'output']) {
        const { game } = fixture(original);
        const collider = original[side][0];
        const center = { x: collider.centerWorldUnity[0], z: collider.centerWorldUnity[2] };

        for (const corner of collider.horizontalCornersUnity) {
          const length = Math.hypot(corner[0] - center.x, corner[2] - center.z);

          const direction = {
            x: (corner[0] - center.x) / length,
            z: (corner[2] - center.z) / length,
          };

          for (const radius of [0, 0.99, 1.01]) {
            const actor = {
              x: radius ? corner[0] + direction.x * radius : center.x,
              z: radius ? corner[2] + direction.z * radius : center.z,
              inventory: [],
            };

            const found = game
              ._actions(actor)
              .some(
                /** 输入和输出可能重叠，因此只断言当前核验侧。 */ (action) =>
                  action.s.id === original.id && action.kind === side,
              );

            assert.equal(found, radius < 1, original.id + side + radius);
          }
        }
      }
  },
);

test(
  'normal movement through both stores native chicken corners transfers without repeated reentry',
  /** 以真实移动逐帧经过可走原盒边角，首件在一次接触内完成，不能靠反复瞬移进区过测。 */ () => {
    for (const original of geometry.facilities)
      for (const side of ['input', 'output']) {
        const { game, chicken, events } = fixture(original);
        const row = counterexample(original, side);
        const collider = original[side][0];
        const cx = collider.centerWorldUnity[0];
        const cz = collider.centerWorldUnity[2];
        const dx = cx - row.point.x;
        const dz = cz - row.point.z;
        const length = Math.hypot(dx, dz);
        const direction = length > 0.01 ? { x: dx / length, z: dz / length } : { x: 0, z: 1 };

        Object.assign(game.state.player, row.point);
        game.state.player.inventory = side === 'input' ? ['tomato'] : [];
        chicken.stock = side === 'output' ? 1 : 0;
        tick(game, 0.05, direction);
        assert.equal(transfers(events).length, 1, original.id + side + ' single normal pass');

        assert(
          Math.hypot(game.state.player.x - row.point.x, game.state.player.z - row.point.z) > 0.1,
          original.id + side + ' ordinary movement really happened',
        );
      }
  },
);

test(
  'input enter order survives nearer mats and single exits, with full first mat falling through',
  /** 进入后变近、首区满料、只退出一个区都不能改写共享计时或遮挡后一个可投区。 */ () => {
    const { game, chicken, second, events } = overlappingInputs();

    tick(game, 0.02);
    game.state.player.x = 3;
    tick(game, 0.03);
    assert.equal(transfers(events)[0].to.id, chicken.id);
    chicken.inputs.tomato = chicken.inputCapacity;
    tick(game, 0.05);
    assert.equal(transfers(events).at(-1).to.id, second.id);
    tick(game, 0.02);
    game.state.player.x = 10;
    tick(game, 0.03);
    assert.equal(transfers(events).length, 3, 'one exit retains shared input clock');
    game.state.player.x = 100;
    tick(game, 0.01);
    game.state.player.x = 10;
    tick(game, 0.04);
    assert.equal(transfers(events).length, 3, 'all exits reset the first input interval');
    tick(game, 0.01);
    assert.equal(transfers(events).length, 4);
  },
);

test(
  'input clock runs empty or full, resets after each unsuccessful attempt and freezes under control lock',
  /** 空手及满料保留当前周期相位但不无限积攒；镜头锁控不推进输入计时。 */ () => {
    for (const blocked of ['empty', 'full']) {
      const { game, chicken, events } = fixture();

      game.state.player.inventory = blocked === 'empty' ? [] : ['tomato'];
      chicken.inputs.tomato = blocked === 'full' ? chicken.inputCapacity : 0;
      tick(game, 0.06);
      game.state.player.inventory = ['tomato'];
      chicken.inputs.tomato = 0;
      tick(game, 0.03);
      assert.equal(transfers(events).length, 0, blocked + ' attempt at 0.05 cleared the clock');
      tick(game, 0.01);
      assert.equal(transfers(events).length, 1);
    }

    const { game, events } = fixture();

    tick(game, 0.04);
    game.state.player.inventory = ['tomato'];
    tick(game, 0.2, { controlsLocked: true });
    assert.equal(transfers(events).length, 0);
    tick(game, 0.01);
    assert.equal(transfers(events).length, 1, 'empty entry and camera lock do not restart clock');
  },
);

test(
  'dropoff tries newest carried goods before input enter order without reversing renderer inventory indices',
  /** 按模拟数组末尾映射原最新件，移除末尾重复品种，保持carry槽位及其余背包顺序。 */ () => {
    const { game, chicken, second, events } = overlappingInputs();

    // 该多原料夹具代表尚无原盒数据的自建设施，不伪造原鸡舍接受小麦。
    second.id = 'fixture-multiple-input';
    second.inputPoint = { x: 8, z: 0 };
    second.recipe = { wheat: 1, tomato: 1 };
    second.inputs = { wheat: 0, tomato: 0 };
    game.state.player.inventory = ['wheat', 'tomato', 'wheat'];
    tick(game, 0.02);
    game.state.player.x = 3;
    tick(game, 0.03);
    const first = transfers(events)[0];

    assert.equal(first.to.id, second.id, 'newest carried object wins over earlier tomato mat');
    assert.equal(first.product, 'wheat');
    assert.deepEqual(game.state.player.inventory, ['wheat', 'tomato']);
    tick(game, 0.05);

    assert.equal(
      transfers(events).at(-1).to.id,
      chicken.id,
      'first accepting input wins for next newest object',
    );

    assert.deepEqual(game.state.player.inventory, ['wheat']);
  },
);

test(
  'pickup animation rejects input attempts until the earliest independent 0.15 second callback',
  /** 连续收蛋各自回调；首件完成即可再喂，不能按最后收蛋时间不断后延，也不能阻止继续取蛋。 */ () => {
    const { game, chicken, events } = fixture();

    chicken.stock = 4;
    game.state.player.capacity = 10;
    game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
    tick(game, 0.05);

    assert.deepEqual(
      transfers(events).map(
        /** 第一帧仍遵守先投料后收蛋，门禁由收蛋后才设置。 */ (event) => event.type,
      ),
      ['input', 'pickup'],
    );

    tick(game, 0.1);

    assert.equal(
      transfers(events).filter(
        /** 三件蛋可连续取，收取移动只约束投料。 */ (event) => event.type === 'pickup',
      ).length,
      3,
    );

    assert.equal(
      transfers(events).filter(
        /** 0.10和0.15的投料尝试均被门禁拒绝。 */ (event) => event.type === 'input',
      ).length,
      1,
    );

    assert.equal(game._actionClock, 0, 'rejected DropOff still clears input clock');
    tick(game, 0.04);
    assert.equal(chicken.inputs.tomato, 1);
    tick(game, 0.01);
    assert.equal(chicken.inputs.tomato, 2, '0.20 earliest completion releases input');
    tick(game, 0.05);
    assert.equal(chicken.inputs.tomato, 3, '0.25 older callback clears newer pickup flag');
  },
);

test(
  'pickup callbacks elapse during camera locks while input clocks freeze, and pause freezes both',
  /** 原Tween不受玩家控制早退影响；全局暂停不推进模拟时钟，因此不能提前解除收取门禁。 */ () => {
    for (const mode of ['lock', 'pause']) {
      const { game, chicken, events } = fixture();

      chicken.stock = 1;
      tick(game, 0.05);
      game.state.player.inventory.push('tomato');

      if (mode === 'lock') tick(game, 0.2, { controlsLocked: true });
      else {
        game.state.paused = true;
        tick(game, 0.2);
        game.state.paused = false;
      }

      tick(game, 0.04);
      assert.equal(chicken.inputs.tomato, 0, mode + ' input clock is only 0.04');
      tick(game, 0.01);
      assert.equal(chicken.inputs.tomato, mode === 'lock' ? 1 : 0, mode);

      if (mode === 'pause') {
        tick(game, 0.1);

        assert.equal(
          chicken.inputs.tomato,
          1,
          'unpaused game time eventually completes original move',
        );
      }

      assert.equal(
        transfers(events).filter(
          /** 每种情况下只转移原来的一颗蛋，不重复制造物件。 */ (event) => event.type === 'pickup',
        ).length,
        1,
      );
    }
  },
);

test(
  'an empty output cannot block another output and a full stack uses the clock accumulated in contact',
  /** 输出仍按原进入次序跳过空槽，满包期间攒够后腾空即可取，不能套输入的失败清零规则。 */ () => {
    const { game, chicken, second, events } = overlappingInputs();

    game.state.player.inventory = [];
    game.state.player.capacity = 3;
    chicken.stock = 0;
    second.stock = 1;
    game.state.player.x = -3;
    tick(game, 0.02);
    game.state.player.x = 3;
    tick(game, 0.03);
    assert.equal(transfers(events)[0].from.id, second.id);
    game.state.player.inventory = ['egg', 'egg', 'egg'];
    second.stock = 1;
    tick(game, 0.2);
    game.state.player.inventory.pop();
    tick(game, 0.01);
    assert.equal(game.state.player.inventory.length, 3);
    assert.equal(transfers(events).length, 2);
  },
);

test(
  'authoring rotation and translation carry both original chicken mats once without old-position ghosts',
  /** 统一触发几何复用Editor设施增量，输入输出各自移动，不能附着在旧工作点或重复变换。 */ () => {
    for (const original of geometry.facilities) {
      const matrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 30, 0, -40, 1];
      const { game } = fixture(original, { facilityTransforms: { [original.id]: matrix } });

      for (const side of ['input', 'output']) {
        const center = original[side][0].centerWorldUnity;
        const moved = transformLogicalPoint(matrix, { x: center[0], z: center[2] });
        const movedActions = game._actions({ ...moved, inventory: [] });

        assert(
          movedActions.some(
            /** 新编排位置必须产生对应侧原盒接触。 */ (action) =>
              action.s.id === original.id && action.kind === side,
          ),
        );

        assert(
          !game
            ._actions({ x: center[0], z: center[2], inventory: [] })
            .some(
              /** 原位置不得留有同一设施的幽灵输入输出。 */ (action) =>
                action.s.id === original.id && action.kind === side,
            ),
        );
      }
    }
  },
);

test(
  'standing inside each empty egg mat collects immediately after stock appears without reentry',
  /** 原地等待出槽的共享输出clock已满，蛋成为可取库存后下一普通帧就应吸附。 */ () => {
    for (const original of geometry.facilities) {
      const { game, chicken, events } = fixture(original);
      const point = counterexample(original, 'output').point;

      Object.assign(game.state.player, point);
      tick(game, 0.2);
      assert.equal(transfers(events).length, 0);
      chicken.stock = 1;
      tick(game, 0.01);
      assert.equal(game.state.player.inventory.length, 1, original.id);
      assert.equal(transfers(events)[0].type, 'pickup');
      assert.equal(transfers(events)[0].from.id, original.id);
      assert.deepEqual({ x: game.state.player.x, z: game.state.player.z }, point);
    }
  },
);

test(
  'both stores feed before collecting eggs in one update when carrying capacity initially is full',
  /** 满背包的旧can为false，先喂出一件后必须刷新容量并同帧收蛋，不能等移动触发第二次检测。 */ () => {
    for (const original of geometry.facilities) {
      const { game, chicken, events } = fixture(original);

      game.state.player.inventory = ['tomato', 'tomato', 'tomato'];
      chicken.stock = 1;
      tick(game, 0.04);
      assert.equal(transfers(events).length, 0);
      tick(game, 0.01);

      assert.deepEqual(
        transfers(events).map(
          /** 两种原clock独立达到周期后，处理顺序固定输入在先。 */ (event) => event.type,
        ),
        ['input', 'pickup'],
        original.id,
      );

      assert.equal(chicken.inputs.tomato, 1);
      assert.equal(game.state.player.inventory.length, 3);
    }
  },
);

test(
  'ready cashier still takes the existing immediate service branch over overlapping ingredient input',
  /** 构造真实首槽顾客，并让收银工作点与鸡舍重叠，统一输入区后不能抢掉原即时服务分支。 */ () => {
    const { game, chicken, events } = fixture();
    const cashier = game.station('cashierA');

    cashier.active = true;
    cashier.usePoint = { x: chicken.x, z: chicken.z };
    game._spawnCustomer();
    const customer = game.state.customers.at(-1);

    assert(customer);
    customer.phase = 'queue';
    customer.basket = ['tomato'];
    customer.cashier = cashier.id;
    customer.path = [];
    customer.x = cashier.queueSlots[0].x;
    customer.z = cashier.queueSlots[0].z;
    cashier.queue = [customer.id];
    game.state.player.inventory = ['tomato'];
    assert(game._cashierReady(cashier));
    tick(game, 0.01);
    assert(cashier.checkout, 'service starts immediately before any 0.05 input interval');
    assert.equal(transfers(events).length, 0);
    assert.equal(chicken.inputs.tomato, 0);
    assert.deepEqual(game.state.player.inventory, ['tomato']);
  },
);

test(
  'all existing chicken QA work points project to walkable native contact with every facility built',
  /** 两个自然通关driver仍走旧工作点，常规导航投影后必须在原触发盒内，不能留到长跑才暴露站错点。 */ () => {
    for (const original of geometry.facilities) {
      const { game, chicken } = fixture(original);

      for (const station of game.state.stations) station.active = true;

      game.obstacles = game.navigation.buildObstacles();

      for (const side of ['input', 'output']) {
        const point = game._nearestFree(chicken[side + 'Point']);

        assert(game.isWalkable(point.x, point.z), original.id + side);

        assert(
          game
            ._actions({ ...point, inventory: [] })
            .some(
              /** 仅要求指定鸡舍及指定侧，不能误用邻舍重叠交接当作通过。 */ (action) =>
                action.s.id === original.id && action.kind === side,
            ),
        );
      }
    }
  },
);

test(
  'feeding a repeated carried product uses the same newest source mesh and preserves remaining carry indices',
  /** 原最新优先用数组逆序适配，真实输入飞行必须仍从最后匹配持物出发，不能删旧件却飞新件。 */ async () => {
    const require = createRequire(import.meta.url);
    const { loadModule, Node } = require('./helpers/rendering-harness.cjs');
    const { SceneView } = loadModule('SceneView.ts');
    const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
    const view = new SceneView(new Node('chicken newest carried item'));

    await view.load();
    await view.loadCharacters();
    await view.loadProps();
    await view.loadAccessories();
    const { game, events } = fixture();

    game.state.player.inventory = ['tomato', 'wheat', 'tomato'];

    const renderer = new InteractionTransferRenderer(
      view.assets,
      view.space,
      view.factory,
      view.actorRenderer,
      view.stockRenderer,
    );

    renderer.beforeSync(game.state.time);
    view.sync(game.state, game);
    renderer.sync(game.state);
    const source = view.actors.get('player').carry.children[2].worldPosition;
    const expected = { x: source.x, y: source.y, z: source.z };

    game.onEvent = /** 转发实际自动投料事件到原渲染器，记录同一业务帧中的唯一交接。 */ (event) => {
      events.push(event);
      renderer.feedback(event);
    };

    tick(game, 0.05);
    assert.equal(transfers(events).length, 1);
    assert.equal(transfers(events)[0].type, 'input');
    assert.deepEqual(game.state.player.inventory, ['tomato', 'wheat']);
    renderer.beforeSync(game.state.time);
    view.sync(game.state, game);
    renderer.sync(game.state);
    const actual = renderer.transfers[0].node.position;

    assert(Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z) < 1e-6);

    assert.deepEqual(
      Array.from(
        view.actors.get('player').carry.children,
        /** 剩余旧番茄和小麦仍按原数组顺序对应carry槽位。 */ (node) => node.name,
      ),
      ['tomato', 'wheat'],
    );

    renderer.destroy();
    view.destroy();
  },
);
