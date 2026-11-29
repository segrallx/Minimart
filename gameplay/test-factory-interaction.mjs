import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { BigStoreRunDriver } from '../cocos-first/assets/scripts/qa/BigStoreRunDriver.ts';
import { transformLogicalPoint } from '../cocos-first/assets/scripts/level/LevelDefinition.ts';
import { NATIVE_INTERACTION_AREAS } from '../cocos-first/assets/scripts/simulation/InteractionTriggerData.ts';

const native = JSON.parse(
  readFileSync(
    new URL('../fidelity-audit/chicken-interaction/all-factory-typed-mats.json', import.meta.url),
  ),
);

const cases = JSON.parse(
  readFileSync(
    new URL(
      '../fidelity-audit/chicken-interaction/all-factory-contact-cases.json',
      import.meta.url,
    ),
  ),
).rows;

const workPoints = JSON.parse(
  readFileSync(
    new URL('../fidelity-audit/chicken-interaction/all-factory-work-points.json', import.meta.url),
  ),
).rows;

const big = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
  ),
);

/** 隔离单座原设施与交接，暂停其已有生产周期以避免测试库存被独立生产消费。 */
function fixture(mat, authored = {}) {
  const events = [];

  const game = new Game({
    levelDefinition: mat.dataset === 'mm' ? authored : { ...big, ...authored },
    config: { maxCustomers: 0 },
    onEvent: /** 保存真实Update发出的事件，不调用私有交接或直接向背包发货。 */ (event) =>
      events.push(event),
  });

  events.length = 0;
  game.state.initialCash = [];

  for (const station of game.state.stations) station.active = station.id === mat.stationId;

  const station = game.station(mat.stationId);

  station.stock = 0;

  for (const product of Object.keys(station.recipe)) station.inputs[product] = 0;

  station.processing = true;
  station.processingProgress = 0;
  station.duration = Infinity;
  game.obstacles = game.navigation.buildObstacles();

  return { game, station, events };
}

/** 用正常0.01秒帧推进原接触clock，不瞬移重入或替换Update。 */
function tick(game, seconds) {
  for (let frame = 0; frame < Math.round(seconds / 0.01); frame++) game.update(0.01);
}

/** 取得指定原Mat的当前候选，独立组件不能误由同设施的另一输入替代。 */
function actionFor(game, mat, actor) {
  return game
    ._actions(actor)
    .find(
      /** contactId直接来自原组件和dataset，不能只按stationId合并。 */ (action) =>
        action.contactId === mat.key,
    );
}

/** 只记录玩家输入输出，忽略构造、镜头及经营进度反馈。 */
function transfers(events) {
  return events.filter(
    /** 确认实际商品转移来自核心的普通交接事件。 */ (event) =>
      event.type === 'input' || event.type === 'pickup',
  );
}

test(
  'all 22 factories retain 48 unique mats, 44 boxes, four capsules and exact product bindings',
  /** 运行数据逐项对齐独立APK引用与几何，防止漏设施、空角点牛舍或双输入串货。 */ () => {
    assert.equal(Object.keys(NATIVE_INTERACTION_AREAS).length, 22);

    assert.equal(
      new Set(native.areas.map(/** 48个原组件必须各有唯一接触key。 */ (mat) => mat.key)).size,
      48,
    );

    assert.equal(
      native.areas.filter(
        /** 原牛舍输入是胶囊，不能概括成48个盒。 */ (mat) => mat.shape === 'CapsuleCollider',
      ).length,
      4,
    );

    for (const mat of native.areas) {
      const source = NATIVE_INTERACTION_AREAS[mat.stationId];

      const runtime = source[mat.role].find(
        /** 逐原组件查询，两个输入即使几何相同也不能丢一个。 */ (area) =>
          area.contactId === mat.key,
      );

      const { game, station } = fixture(mat);

      assert.equal(source.dataset, mat.dataset);
      assert.equal(runtime.product, mat.product);
      // 旧小店目录只保留商品键；有原枚举字段的大店目录还需逐项核原objectType。
      assert(game.product(mat.product).name);

      if (game.product(mat.product).objectType !== undefined)
        assert.equal(game.product(mat.product).objectType, mat.objectType);

      if (mat.role === 'input')
        assert(Object.prototype.hasOwnProperty.call(station.recipe, mat.product));
      else assert.equal(station.product, mat.product);

      if (mat.capsule) {
        assert.deepEqual(runtime.capsule, mat.capsule);
        assert.equal(runtime.corners.length, 0);
      } else {
        assert.equal(runtime.corners.length, 4);

        assert.deepEqual(
          runtime.corners.map(
            /** 测试保留原世界角点，不由运行时碰撞计算反推期望范围。 */ (point) => [
              point.x,
              point.z,
            ],
          ),
          mat.horizontalCornersUnity.map(
            /** Y只影响渲染和竖直重叠，经营地面判定读取原X/Z。 */ (point) => [point[0], point[2]],
          ),
        );
      }
    }
  },
);

test(
  'all 48 mats transfer one item at the native first interval from independent walkable points',
  /** 47处是旧5.2圆的真实可走漏判，余下一处也按原范围验收，所有首件均无需重入。 */ () => {
    assert.equal(cases.length, 48);

    assert.equal(
      cases.filter(
        /** 区分确有旧圆漏判与单纯核验原范围，不夸大反例数量。 */ (row) => !row.oldCircleContact,
      ).length,
      47,
    );

    for (const row of cases) {
      const mat = native.areas.find(
        /** 用原组件key重绑证据，不依赖节点或商品名称排序。 */ (candidate) =>
          candidate.key === row.key,
      );

      const { game, station, events } = fixture(mat);

      assert(game.isWalkable(row.point.x, row.point.z), row.key);
      Object.assign(game.state.player, row.point);
      game.state.player.inventory = mat.role === 'input' ? [mat.product] : [];
      station.stock = mat.role === 'output' ? 1 : 0;
      assert(actionFor(game, mat, game.state.player));
      tick(game, 0.04);
      assert.equal(transfers(events).length, 0, row.key + ' delayed first item');
      tick(game, 0.01);
      const result = transfers(events);

      assert.equal(result.length, 1, row.key);
      assert.equal(result[0].type, mat.role === 'input' ? 'input' : 'pickup');
      assert.equal(result[0].product, mat.product);
    }
  },
);

test(
  'original boxes and capsules accept contact and reject points outside the true boundary',
  /** 逐盒角和牛舍胶囊周向构造正反例，不能以兜底中心圆放大碰撞或漏掉整个牛舍输入。 */ () => {
    for (const mat of native.areas) {
      const { game } = fixture(mat);
      const center = { x: mat.centerWorldUnity[0], z: mat.centerWorldUnity[2] };

      if (mat.capsule) {
        for (let index = 0; index < 8; index++)
          for (const offset of [-0.01, 0.01]) {
            const radius = mat.capsule.radius + 1 + offset;

            const actor = {
              x: center.x + Math.cos((index * Math.PI) / 4) * radius,
              z: center.z + Math.sin((index * Math.PI) / 4) * radius,
              inventory: [],
            };

            assert.equal(!!actionFor(game, mat, actor), offset < 0, mat.key + index + offset);
          }
      } else
        for (const corner of mat.horizontalCornersUnity) {
          const length = Math.hypot(corner[0] - center.x, corner[2] - center.z);

          for (const radius of [0.99, 1.01]) {
            const actor = {
              x: corner[0] + ((corner[0] - center.x) / length) * radius,
              z: corner[2] + ((corner[2] - center.z) / length) * radius,
              inventory: [],
            };

            assert.equal(!!actionFor(game, mat, actor), radius < 1, mat.key + radius);
          }
        }
    }
  },
);

test(
  'four dual-input factories keep separate native contacts and enforce original product bindings',
  /** 即使两Mat原几何恰相同，产品门控、进入key及满槽fallback也必须各自独立。 */ () => {
    assert.equal(native.dualInputStations.length, 4);

    for (const group of native.dualInputStations) {
      const [first, second] = group.inputs;
      const { game, station, events } = fixture(first);
      const center = { x: first.centerWorldUnity[0], z: first.centerWorldUnity[2] };

      Object.assign(game.state.player, center);
      game.state.player.inventory = [first.product, second.product];
      const firstAction = actionFor(game, first, game.state.player);
      const secondAction = actionFor(game, second, game.state.player);

      assert.equal(firstAction.product, first.product);
      assert.equal(secondAction.product, second.product);
      assert.equal(firstAction.acceptedProduct, first.product);
      assert.equal(secondAction.acceptedProduct, second.product);
      assert.notEqual(firstAction.contactId, secondAction.contactId);
      const onlySecond = { ...center, inventory: [second.product] };

      assert.equal(actionFor(game, first, onlySecond).can, false);
      assert.equal(actionFor(game, second, onlySecond).can, true);
      tick(game, 0.05);

      assert.equal(
        transfers(events)[0].product,
        second.product,
        'newest carried goods go to their own Mat',
      );

      assert.deepEqual(
        new Set(game.playerInteractions.inputContacts),
        new Set([first.key, second.key]),
      );

      tick(game, 0.05);
      assert.equal(transfers(events)[1].product, first.product);
      assert.equal(station.inputs[first.product], 1);
      assert.equal(station.inputs[second.product], 1);
      game.state.player.inventory = [second.product, first.product];
      station.inputs[first.product] = station.inputCapacity;
      tick(game, 0.05);

      assert.equal(
        transfers(events).at(-1).product,
        second.product,
        'full newest product falls through to older acceptable one',
      );

      assert.deepEqual(game.state.player.inventory, [first.product]);
    }
  },
);

test(
  'inactive factories have no contacts and empty outputs resume standing pickup when stock appears',
  /** 原设施未建成时不启用其碰撞；原地等成品进入可取库存后直接取货，不要求走出去再进入。 */ () => {
    for (const mat of native.areas) {
      const { game, station, events } = fixture(mat);

      const row = cases.find(
        /** 使用独立原可走点，不借助新的导航选点帮助物理判定过测。 */ (candidate) =>
          candidate.key === mat.key,
      );

      Object.assign(game.state.player, row.point);
      station.active = false;
      assert.equal(actionFor(game, mat, game.state.player), undefined);
      station.active = true;

      if (mat.role === 'input') continue;

      tick(game, 0.2);
      station.stock = 1;
      tick(game, 0.01);
      assert.equal(transfers(events).length, 1, mat.key);
      assert.equal(transfers(events)[0].product, mat.product);
      assert.deepEqual({ x: game.state.player.x, z: game.state.player.z }, row.point);
    }
  },
);

test(
  'authoring transforms carry every mat once and retain the native maximum radial scale for cow capsules',
  /** 设施平移旋转带动44盒和4胶囊；胶囊径向非均匀缩放按最大值保持圆，不擅自变椭圆。 */ () => {
    const matrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 30, 0, -40, 1];

    for (const mat of native.areas) {
      const { game } = fixture(mat, { facilityTransforms: { [mat.stationId]: matrix } });

      const moved = transformLogicalPoint(matrix, {
        x: mat.centerWorldUnity[0],
        y: mat.centerWorldUnity[1],
        z: mat.centerWorldUnity[2],
      });

      assert(actionFor(game, mat, { ...moved, inventory: [] }), mat.key);

      assert(
        !actionFor(game, mat, {
          x: mat.centerWorldUnity[0],
          z: mat.centerWorldUnity[2],
          inventory: [],
        }),
        mat.key + ' old position',
      );
    }

    for (const mat of native.areas.filter(
      /** 每个牛舍输入分别验证原胶囊编辑缩放。 */ (area) => !!area.capsule,
    )) {
      const scaled = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0, 30, 0, -40, 1];
      const { game } = fixture(mat, { facilityTransforms: { [mat.stationId]: scaled } });
      const center = transformLogicalPoint(scaled, mat.capsule.start);

      for (const offset of [-0.01, 0.01])
        assert.equal(
          !!actionFor(game, mat, {
            x: center.x + mat.capsule.radius * 2 + 1 + offset,
            z: center.z,
            inventory: [],
          }),
          offset < 0,
          mat.key + ' maximum radial scale',
        );
    }
  },
);

test(
  'navigation targets are walkable native contacts for all 48 mats including product-specific dual inputs',
  /** 自动导航只查询原碰撞及正常nearestFree，不能通过改盒或借邻设施接触蒙混。 */ () => {
    for (const mat of native.areas) {
      const { game, station } = fixture(mat);

      for (const candidate of game.state.stations) candidate.active = true;

      game.obstacles = game.navigation.buildObstacles();
      const beforePosition = { x: game.state.player.x, z: game.state.player.z };

      const point = game.playerInteractions.navigationPoint(
        station,
        mat.role,
        undefined,
        mat.product,
      );

      assert(point, mat.key);
      assert(game.isWalkable(point.x, point.z), mat.key);
      assert(actionFor(game, mat, { ...point, inventory: [] }), mat.key);
      assert.deepEqual({ x: game.state.player.x, z: game.state.player.z }, beforePosition);
    }
  },
);

test(
  'Big natural QA uses true output contacts for both formerly wrong milk targets and every other factory',
  /** 保留两牛旧点落原盒外的反例，运行真实driver选点验证修复，没有改NPC工作槽或物理盒。 */ () => {
    const bad = workPoints.filter(
      /** 只将原审计明确失效的旧目标当反例，不把原本有效的点说成故障。 */ (row) =>
        !row.builtContact,
    );

    assert.deepEqual(
      bad
        .map(/** 两座牛舍原奶槽与旧员工点偏差导致QA会等待在盒外。 */ (row) => row.stationId)
        .sort(),
      ['Animal_Cow', 'Animal_Cow02'],
    );

    for (const mat of native.areas.filter(
      /** 大店十六座动物与机器的真实产出侧分别核验。 */ (area) =>
        area.dataset === 'mm/big-store1' && area.role === 'output',
    )) {
      const { game, station } = fixture(mat);

      for (const candidate of game.state.stations) candidate.active = true;

      game.obstacles = game.navigation.buildObstacles();
      const driver = new BigStoreRunDriver();
      const point = driver.pickupPoint(game, station);

      assert(game.isWalkable(point.x, point.z), mat.key);
      assert(actionFor(game, mat, { ...point, inventory: [] }), mat.key);
    }
  },
);
