import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 用空旷真实导航测试顾客避让，关闭自动人口补位，避免业务设施掩盖运动几何。 */
function movementGame(spacing = 2.5) {
  const game = new Game({ config: { maxCustomers: 0, customerMinDistance: spacing } });

  game.obstacles = [];
  game.levelDefinition.navigation.bounds = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };

  return game;
}

/** 创建带有路径的移动夹具；只用于几何验证，不冒充自然顾客订单或通关。 */
function actor(id, x, z, target = null, phase = 'browse') {
  return { id, x, z, phase, path: target ? [{ ...target }] : [], target };
}

/** 检查每个逐客更新后的实际间距，连续扫掠另由大步长穿越案例覆盖。 */
function assertSpacing(game, minimum = 2.5) {
  for (let index = 0; index < game.state.customers.length; index++) {
    const first = game.state.customers[index];

    for (const second of game.state.customers.slice(index + 1))
      assert(
        Math.hypot(first.x - second.x, first.z - second.z) >= minimum - 1e-6,
        `${first.id}/${second.id} 净距不足`,
      );
  }
}

/** 按游戏同样的逐客顺序推进，并确认每一步都不会穿人；不直接修改顾客位置。 */
function walkFrames(game, frames = 160, dt = 0.05) {
  for (let frame = 0; frame < frames; frame++)
    for (const customer of game.state.customers) {
      game._walk(customer, dt, 10);
      assertSpacing(game);
    }
}

test(
  'explicit customer spacing lets opposing shoppers pass without overlap or deadlock',
  /** 两位对向角色各自沿右侧连续绕行，并最终精确回到原目标。 */
  () => {
    const game = movementGame();
    const left = actor('left', -10, 0, { x: 10, z: 0 });
    const right = actor('right', 10, 0, { x: -10, z: 0 });

    game.state.customers = [left, right];
    walkFrames(game);
    assert(Math.hypot(left.x - 10, left.z) < 1e-7);
    assert(Math.hypot(right.x + 10, right.z) < 1e-7);
    assert.equal(left.path.length, 0);
    assert.equal(right.path.length, 0);
  },
);

test(
  'crossing and following customers retain spacing through intersections and stationary shoppers',
  /** 横穿、追随与收银静止者都参与避让，不只检查同方向移动者。 */
  () => {
    for (const crossing of [true, false]) {
      const game = movementGame();
      const first = actor('first', -10, 0, { x: 10, z: 0 });

      const second = crossing
        ? actor('second', 0, -10, { x: 0, z: 10 })
        : actor('second', -14, 0, { x: 14, z: 0 });

      game.state.customers = [first, second, actor('cashier-guest', 0, 0, null, 'checkout')];
      walkFrames(game, 240);
      assert.equal(first.path.length, 0);
      assert.equal(second.path.length, 0);
      assert.equal(game.state.customers[2].x, 0);
      assert.equal(game.state.customers[2].z, 0);
    }
  },
);

test(
  'large frame steps sweep the route and do not tunnel through shopping or departing guests',
  /** 单帧移动远大于净距时仍逐短步绕行，离店状态不丢掉物理占地。 */
  () => {
    for (const phase of ['browse', 'checkout', 'exit']) {
      const game = movementGame();
      const moving = actor('moving', -12, 0, { x: 12, z: 0 });
      const stationary = actor('stationary', 0, 0, null, phase);

      game.state.customers = [moving, stationary];
      game._walk(moving, 3, 10);
      assertSpacing(game);
      assert(moving.x > 10, '完整大步帧应完成避让而不是穿过或永远停下');
      assert.equal(stationary.x, 0);
      assert.equal(stationary.z, 0);
    }
  },
);

test(
  'customer detours still respect walls and fixed navigation obstacles',
  /** 在有足够宽度的有限通道交会时同时检查静态边界与双方净距。 */
  () => {
    const game = movementGame();

    game.levelDefinition.navigation.bounds = { minX: -25, maxX: 25, minZ: -6, maxZ: 6 };
    const first = actor('first', -12, 0, { x: 12, z: 0 });
    const second = actor('second', 12, 0, { x: -12, z: 0 });

    game.state.customers = [first, second];
    walkFrames(game, 240);
    assert.equal(first.path.length, 0);
    assert.equal(second.path.length, 0);

    for (const customer of game.state.customers)
      assert(game.isWalkable(customer.x, customer.z), '最终停点不能绕到墙外');
  },
);

test(
  'old overlapping positions separate gradually at normal speed instead of teleporting or pushing',
  /** 完全重合和相距一单位的旧位置均按正常速度逐帧疏开，保留静止角色原坐标。 */
  () => {
    for (const initialDistance of [0, 1]) {
      const game = movementGame();
      const moving = actor('a', initialDistance, 0);
      const stationary = actor('b', 0, 0, null, 'checkout');

      game.state.customers = [moving, stationary];
      let previousDistance = initialDistance;

      for (let frame = 0; frame < 20; frame++) {
        const before = { x: moving.x, z: moving.z };

        game._walk(moving, 0.05, 10);
        const currentDistance = Math.hypot(moving.x, moving.z);

        assert(currentDistance >= previousDistance - 1e-7);
        assert(Math.hypot(moving.x - before.x, moving.z - before.z) <= 0.5 + 1e-7);
        assert.equal(stationary.x, 0);
        assert.equal(stationary.z, 0);
        previousDistance = currentDistance;
      }

      assertSpacing(game);
    }
  },
);

test(
  'omitted movement spacing retains original traversal and spawning cannot bypass explicit spacing',
  /** 原关不启用时保持旧行走；只启用行走净距也必须阻止在已占入口直接生成。 */
  () => {
    const game = movementGame(0);
    const moving = actor('moving', -10, 0, { x: 10, z: 0 });
    const stationary = actor('stationary', 0, 0);

    game.state.customers = [moving, stationary];
    game._walk(moving, 1, 10);
    assert.equal(moving.x, 0);
    assert.equal(moving.z, 0);
    game.config.customerMinDistance = 2.5;
    const slot = { id: 'test', stage: 'tomatoShelf', initialPosition: { x: 0, z: 0 } };
    const nextId = game._nextId;

    assert.equal(game._spawnCustomer(slot), null);
    assert.equal(game._nextId, nextId);

    for (const invalid of [-1, NaN, Infinity]) {
      const level = createDefaultLevelDefinition();

      level.simulation = { customerMinDistance: invalid };

      assert.throws(
        /** 定义中的非法净距必须在载入时拒绝，不能悄悄关闭安全规则。 */
        () => new Game({ levelDefinition: level }),
        /Invalid customer movement spacing/,
      );
    }
  },
);

/** 准备真实首树首架和三个合法到访者，关闭自动补员只为单独验证预约及读档。 */
function shelfGame() {
  const game = new Game({ config: { maxCustomers: 0, customerMinDistance: 2.5 } });

  for (const id of ['cashierA', 'tomatoShelf', 'tomato1']) game._openStage(id);

  const shelf = game.station('tomatoShelf');

  shelf.customerSlots = shelf.customerSlots.slice(0, 2);

  for (let index = 0; index < 3; index++) {
    const customer = game._spawnCustomer({
      id: `test-${index}`,
      stage: 'tomatoShelf',
      initialPosition: { x: -60, z: 10 + index * 5 },
    });

    customer.phase = 'browse';
    customer.demand = [{ product: 'tomato', quantity: 2 }];
    customer.desired = 2;
    customer.proceduralDemandReleased = true;
    game._selectShelf(customer);
  }

  return game;
}

test(
  'full shelves wait for a unique reservation and resume after a shopper releases its slot',
  /** 三客竞争两槽时第三客等空位，不随机复用；释放后按真实选架入口继续购物。 */
  () => {
    const game = shelfGame();
    const [first, second, waiting] = game.state.customers;

    assert.notEqual(first.shelfSlot, second.shelfSlot);
    assert.equal(waiting.phase, 'waiting');
    assert.equal(waiting.shelf, null);
    assert.equal(waiting.path.length, 0);
    game._releaseShelf(first);
    first.phase = 'exit';
    game._selectShelf(waiting);
    assert.equal(waiting.phase, 'browse');
    assert.notEqual(waiting.shelfSlot, second.shelfSlot);
  },
);

test(
  'saved shopping routes retain spacing and duplicate legacy shelf reservations are rebound',
  /** 存档读回保留订单和购物篮，旧档重复预约让后登记者换空位而非重合走到同一点。 */
  () => {
    const source = shelfGame();
    const [first, second] = source.state.customers;

    source.state.customers.splice(2);
    second.shelfSlot = first.shelfSlot;
    second.shelfSlotId = first.shelfSlotId;
    second.basket = ['tomato'];
    const restored = shelfGame();

    assert.equal(restored.load(source.serialize()), true);
    restored._updateCustomers(0.05);
    const [savedFirst, savedSecond] = restored.state.customers;

    assert.notEqual(savedFirst.shelfSlot, savedSecond.shelfSlot);
    assert.deepEqual(savedSecond.basket, ['tomato']);
    assert.deepEqual(savedSecond.demand, [{ product: 'tomato', quantity: 2 }]);
    assertSpacing(restored);
  },
);

test(
  'authored Wenxiong four-person corner and both cashier routes keep serving without overlap',
  /** 显式满货与自动收银夹具只压测真实路径，覆盖旧拐点四客死锁，不作为自然经营或经济证据。 */
  () => {
    const level = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/wenxiong1/level-definition.json',
          import.meta.url,
        ),
      ),
    );

    const spacing = level.simulation.customerMinDistance;

    assert.equal(spacing, 4.2, '真实关卡按顾客模型、描边及转向偏移保留净距');
    const game = new Game({ levelDefinition: level });

    for (const stage of level.stages) {
      for (const required of stage.requires)
        if (required.startsWith('job:') && !game.state.hired.includes(required.slice(4)))
          assert.equal(game._applyHire(required.slice(4)), true);

      if (stage.id !== 'base') assert.equal(game._openStage(stage.id), true);
    }

    game.state.workers = [];

    game.state.player.x = -90;
    game.state.player.z = 0;
    const queueSince = new Map();
    const servedByGroup = new Map();

    game.onEvent = /** 每区至少有真实付款，避免另一边正常营业掩盖右区卡死。 */ (event) => {
      if (event.type === 'sale')
        servedByGroup.set(
          event.from.customerGroupId,
          (servedByGroup.get(event.from.customerGroupId) || 0) + 1,
        );
    };

    let longestQueue = 0;

    for (let frame = 0; frame < 2400; frame++) {
      for (const station of game.state.stations) {
        if (station.kind === 'shelf') station.stock = 1000;
        else if (station.kind === 'cashier') game._pay(station);
      }

      game.update(0.05);
      assertSpacing(game, spacing);

      for (const customer of game.state.customers) {
        if (customer.phase !== 'queue') {
          queueSince.delete(customer.id);
          continue;
        }

        if (!queueSince.has(customer.id)) queueSince.set(customer.id, game.state.time);

        longestQueue = Math.max(longestQueue, game.state.time - queueSince.get(customer.id));
      }
    }

    assert(game.state.served >= 25, '两区真实路线必须持续完成收银');
    assert((servedByGroup.get('left') || 0) >= 10);
    assert((servedByGroup.get('right') || 0) >= 5);
    assert(longestQueue < 30, `收银队列不应持续卡住：${longestQueue}`);
  },
);

test(
  'temporary crowd searches bypass static cached paths without modifying the shared navigation cache',
  /** 共享静态路径先缓存，再两次移动阻挡顾客；每次都应重新绕行，且缓存内容原样保留。 */
  () => {
    const game = movementGame();

    game.config.radius = 1;
    game.obstacles = [{ id: 'wall', x1: -2, x2: 2, z1: -2, z2: 2 }];
    const moving = actor('moving', -10, 0, { x: 10, z: 0 });
    const staticPath = game.findPath(moving, moving.target);

    assert(game._navCache.size > 0, '夹具必须实际命中需要A*的静态缓存路线');
    const cached = JSON.stringify([...game._navCache.entries()]);
    const blocker = actor('blocker', staticPath[0].x, staticPath[0].z, null, 'checkout');

    game.state.customers = [moving, blocker];
    moving.path = structuredClone(staticPath);
    moving.customerRepathElapsed = 0.5;
    game._walk(moving, 0, 10);
    assert.notDeepEqual(moving.path, staticPath);
    assert.equal(JSON.stringify([...game._navCache.entries()]), cached);
    const firstDetour = structuredClone(moving.path);

    blocker.x = firstDetour[0].x;
    blocker.z = firstDetour[0].z;
    moving.customerRepathElapsed = 0.5;
    game._walk(moving, 0, 10);
    assert.notDeepEqual(moving.path, firstDetour, '占地变化必须生成新路线');
    assert.equal(JSON.stringify([...game._navCache.entries()]), cached);
    assert.equal(game.navigation.routingCustomer, null, '临时搜索上下文不得泄漏到下一角色');
  },
);

test(
  'explicit exit areas remove departing guests after walking outside without requiring a shared exact point',
  /** 只有显式退出半径启用后才在触发区离场，未启用时继续走向原来的精确出口。 */
  () => {
    for (const radius of [0, 2.5]) {
      const game = movementGame();

      game.config.customerExitRadius = radius;
      game.levelDefinition.customerExits = [{ x: 5, z: 0 }];
      const leaving = actor('leaving', 2.6, 0, { x: 5, z: 0 }, 'exit');

      game.state.customers = [leaving];
      game._updateCustomers(0.05);
      assert.equal(game.state.customers.length, radius ? 0 : 1);

      if (!radius) assert(leaving.x > 2.6 && leaving.x < 5);
    }

    const level = createDefaultLevelDefinition();

    level.simulation = { customerExitRadius: -1 };

    assert.throws(
      /** 作者出口范围不能接受负数来反向扩大或禁用退出判定。 */
      () => new Game({ levelDefinition: level }),
      /Invalid customer exit radius/,
    );
  },
);

test(
  'legacy shelf positions with 2.8 spacing migrate to current wider authored slots through normal movement',
  /** 真实货架旧档三客相距2.8，读回新版作者点后按原步速疏开到4.2，不瞬移、不丢商品和订单。 */
  () => {
    const currentLevel = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/wenxiong1/level-definition.json',
          import.meta.url,
        ),
      ),
    );

    const oldLevel = structuredClone(currentLevel);

    oldLevel.simulation.customerMinDistance = 2.5;
    oldLevel.simulation.customerSpawnMinDistance = 3;

    const oldShelf = oldLevel.stations.find(
      /** 只重建明确旧版的首架槽距，其他设施、门口和需求保留真实关卡定义。 */
      (station) => station.id === 'Shelf02_Tomato',
    );

    for (const [index, point] of oldShelf.customerSlots.entries())
      point.x = oldShelf.x + (index - 1) * 2.8;

    const old = new Game({ levelDefinition: oldLevel, config: { maxCustomers: 0 } });

    for (const id of ['firstHarvest', 'tomatoShelf']) assert.equal(old._openStage(id), true);

    const slots = oldLevel.customerActivationSlots
      .filter(
        /** 旧档只保留首架实际三位左区顾客，不用新增右区客流帮助疏开。 */
        (slot) => slot.customerGroupId === 'left',
      )
      .slice(0, 3);

    for (const slot of slots) {
      const customer = old._spawnCustomer(slot);

      customer.phase = 'browse';
      old._selectShelf(customer);
      const point = old.station('Shelf02_Tomato').customerSlots[customer.shelfSlot];

      customer.x = point.x;
      customer.z = point.z;
      customer.path = [];
    }

    old.state.customers[1].basket = ['tomato'];
    const restored = new Game({ levelDefinition: currentLevel, config: { maxCustomers: 0 } });

    assert.equal(restored.load(old.serialize()), true);

    const sourcePositions = old.state.customers.map(
      /** 读档初帧仍应是原存档位置，不能靠载入时传送消除可见重叠。 */
      (customer) => [customer.x, customer.z],
    );

    assert.deepEqual(
      restored.state.customers.map(
        /** 对照每位顾客的旧坐标，而非只比较整体包围范围。 */
        (customer) => [customer.x, customer.z],
      ),
      sourcePositions,
    );

    for (let frame = 0; frame < 80; frame++) {
      const positions = restored.state.customers.map(
        /** 保存每帧起点，约束任何恢复动作都不能超过正常步速。 */
        (customer) => ({ x: customer.x, z: customer.z }),
      );

      restored._updateCustomers(0.025);

      for (const [index, customer] of restored.state.customers.entries())
        assert(
          Math.hypot(customer.x - positions[index].x, customer.z - positions[index].z) <=
            0.25 + 1e-6,
        );
    }

    assertSpacing(restored, 4.2);
    assert.deepEqual(restored.state.customers[1].basket, ['tomato']);
    assert.deepEqual(restored.state.customers[1].demand, [{ product: 'tomato', quantity: 2 }]);
  },
);
