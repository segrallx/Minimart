import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game, createDefaultLevelDefinition } from './Game.ts';
import { SLOT_DATA } from '../cocos-first/assets/scripts/SlotData.ts';

const evidence = JSON.parse(
  readFileSync(
    new URL('../fidelity-audit/mobile-landscape-20261129/顾客推车证据.json', import.meta.url),
  ),
);

/** 构造仅有指定货架参与购物的场景，保持随机数可控以隔离槽位与朝向规则。 */
function fixture(stationId = 'tomatoShelf', levelDefinition = null) {
  const game = new Game({ config: { maxCustomers: 0 }, levelDefinition });

  for (const station of game.state.stations) station.active = station.id === stationId;

  game.obstacles = game.navigation.buildObstacles();
  game._random = /** 固定随机分位，避免朝向测试混入额外站位偏移。 */ () => 0.5;

  return { game, station: game.station(stationId) };
}

/** 创建同商品大量需求的顾客，使短时朝向测试不会提前转入收银。 */
function customer(game, station, index = 0) {
  const point = station.customerSlots[index];

  const buyer = {
    id: `fixture${game.state.customers.length}`,
    x: point.x,
    z: point.z,
    yaw: Math.PI,
    phase: 'browse',
    basket: [],
    desired: 99,
    demand: [{ product: station.product, quantity: 99 }],
    path: [],
    target: null,
    shelf: station.id,
    shelfSlot: index,
    shelfSlotId: point.id,
    shelfApproachPoint: { ...point },
    currentProduct: station.product,
    currentRequired: 99,
    wait: 0,
  };

  game.state.customers.push(buyer);

  return buyer;
}

/** 以圆周最短差比较朝向，允许同一角度采用正负两个等价表示。 */
function nearYaw(actual, expected) {
  assert(Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) < 1e-8);
}

test(
  'all 27 original shelf slots retain their verified component-bound look-at point',
  /** 逐项核对原组件引用证据和运行数据，避免依赖货架中心或错误数组顺序。 */ () => {
    let count = 0;

    for (const [stationId, records] of Object.entries(evidence.shelves)) {
      for (const record of records) {
        const slot = SLOT_DATA[stationId].customerSlots[record.index];
        const lookAt = SLOT_DATA[stationId].lookAtPoints[record.index];

        assert.equal(slot.id, record.slot.id);
        assert.equal(lookAt.id, record.lookAt.id);
        assert.equal(record.binding.serializedPathIdOffset, 60);
        assert.deepEqual(lookAt, record.lookAt);
        count++;
      }
    }

    assert.equal(count, 27);
  },
);

test(
  'shopping uses each native look-at in a one-second OutQuad turn rather than facing shelf center',
  /** 让七架全部站位经过真实购物更新，核对半程缓动和最终注视方向。 */ () => {
    for (const [stationId, records] of Object.entries(evidence.shelves)) {
      for (const record of records) {
        const { game, station } = fixture(stationId);
        const buyer = customer(game, station, record.index);
        const lookAt = station.lookAtPoints[record.index];
        const target = Math.atan2(lookAt.x - buyer.x, lookAt.z - buyer.z);
        const start = buyer.yaw;
        const shortest = Math.atan2(Math.sin(target - start), Math.cos(target - start));

        game._updateCustomers(0.5);
        nearYaw(buyer.yaw, start + shortest * 0.75);
        game._updateCustomers(0.5);
        nearYaw(buyer.yaw, target);
      }
    }
  },
);

test(
  'full shelves reuse a random original slot, preserve its shared occupancy and accumulate world jitter',
  /** 核对原空槽优先、满槽共享、累积扰动及最后一人离开才释放的规则。 */ () => {
    const { game, station } = fixture();
    const originals = JSON.stringify(station.customerSlots);
    const buyers = [];

    game._random = /** 固定为正半单位扰动，并在满槽分支确定选择第四站位。 */ () => 0.75;

    for (let index = 0; index < 5; index++) {
      const buyer = customer(game, station);

      game._selectShelf(buyer);
      buyers.push(buyer);
    }

    assert.deepEqual(
      buyers.map(
        /** 提取分配槽序，验证前四个空槽优先、第五个随机复用。 */ (buyer) => buyer.shelfSlot,
      ),
      [0, 1, 2, 3, 3],
    );

    assert.equal(
      JSON.stringify(station.customerSlots),
      originals,
      'APK static slots stay immutable',
    );

    assert.deepEqual(station.customerSlotOffsets[3], { x: 1, z: 1 });

    const point = station.customerSlots[3];
    const fifth = buyers[4];

    assert.equal(fifth.phase, 'browse');
    assert.equal(fifth.shelfRequestedPoint.x, point.x + 1);
    assert.equal(fifth.shelfRequestedPoint.z, point.z + 1);
    assert.equal(game._shelfSlotFree(station, 3, 'other'), false);

    game._releaseShelf(buyers[3]);

    assert.equal(
      game._shelfSlotFree(station, 3, 'other'),
      false,
      'second shopper still occupies slot',
    );

    game._releaseShelf(fifth);
    assert.equal(game._shelfSlotFree(station, 3, 'other'), true);
  },
);

test(
  'facility transforms carry the look-at target once and shared-slot jitter follows its child target',
  /** 核对 Editor 平移旋转后注视点和站位一起变换，动态扰动同步到子注视目标。 */ () => {
    const matrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 80, 0, -30, 1];

    const { game, station } = fixture('tomatoShelf', {
      facilityTransforms: { tomatoShelf: matrix },
    });

    const defaults = createDefaultLevelDefinition().stations.find(
      /** 定位原始番茄架，为编辑变换提供对照。 */ (candidate) => candidate.id === 'tomatoShelf',
    );

    assert.notEqual(station.lookAtPoints[0].x, defaults.lookAtPoints[0].x);
    station.customerSlotOffsets = [{ x: 0.75, z: -0.25 }];

    const buyer = customer(game, station);
    const offset = station.customerSlotOffsets[0];

    buyer.x += offset.x;
    buyer.z += offset.z;
    buyer.shelfApproachPoint = { ...station.customerSlots[0], x: buyer.x, z: buyer.z };
    game._updateCustomers(1);

    const lookAt = station.lookAtPoints[0];

    nearYaw(buyer.yaw, Math.atan2(lookAt.x + offset.x - buyer.x, lookAt.z + offset.z - buyer.z));
  },
);

test(
  'long-session slot drift cannot trap shoppers in a standable but disconnected grid island',
  /** 复现约七百客后的原累计漂移，让导航保留原请求并回退本槽可达投影而非逐帧死循环。 */ () => {
    const { game, station } = fixture('eggShelf');

    for (const active of game.state.stations) active.active = true;

    game.obstacles = game.navigation.buildObstacles();

    const buyer = customer(game, station);
    const original = station.customerSlots[0];
    const requested = { x: -28.45019581368046, z: 16.24677509778163 };

    buyer.x = 38.972369504398415;
    buyer.z = 6.311174478914186;
    station.customerSlotOffsets = [{ x: requested.x - original.x, z: requested.z - original.z }];

    const island = game._nearestFree(requested);

    assert(game.isWalkable(island.x, island.z));

    assert.equal(
      game.findPath(buyer, island).length,
      0,
      'existing rectangle map has a disconnected pocket',
    );

    game._selectShelf(buyer);
    assert.equal(buyer.shelfNavigationFallback, true);

    assert.equal(
      buyer.shelfRequestedPoint.x,
      requested.x,
      'native accumulated drift is not clamped',
    );

    assert.equal(buyer.shelfRequestedPoint.z, requested.z);

    assert(
      game.findPath(buyer, buyer.shelfApproachPoint).length > 0,
      'assigned arrival point is connected',
    );

    assert(buyer.path.length > 0);
  },
);

const cashierEvidence = JSON.parse(
  readFileSync(
    new URL(
      '../fidelity-audit/mobile-landscape-20261129/cashier-lookat-evidence.json',
      import.meta.url,
    ),
  ),
);

/** 创建停在指定原队列槽的顾客，直接经过业务更新核对等待姿态。 */
function queuedCustomer(game, station, index) {
  const point = station.queueSlots[index];

  const buyer = {
    id: 'queue-fixture',
    x: point.x,
    z: point.z,
    yaw: 0.3,
    phase: 'queue',
    cashier: station.id,
    basket: ['tomato'],
    desired: 1,
    demand: [{ product: 'tomato', quantity: 1 }],
    target: { ...point },
    path: [],
  };

  station.queue = Array.from(
    { length: index },
    /** 用前方占位标识保持真实队列索引，不创建额外参与更新的顾客。 */ (_, previous) =>
      `previous${previous}`,
  ).concat(buyer.id);

  game.state.customers = [buyer];

  return buyer;
}

test(
  'all 12 cashier waiting slots follow their original component-bound look-at point',
  /** 核对两台十二个原引用，并让排队真实更新完成一秒等待转向。 */ () => {
    let count = 0;

    for (const [stationId, records] of Object.entries(cashierEvidence)) {
      for (const record of records) {
        const { game, station } = fixture(stationId);
        const point = station.queueSlots[record.index];
        const lookAt = station.lookAtPoints[record.index];

        assert.equal(point.id, record.slot.id);
        assert.equal(lookAt.id, record.lookAt.id);
        assert.equal(record.binding.pathIdOffset, 56);

        const buyer = queuedCustomer(game, station, record.index);
        const start = buyer.yaw;
        const target = Math.atan2(lookAt.x - buyer.x, lookAt.z - buyer.z);
        const shortest = Math.atan2(Math.sin(target - start), Math.cos(target - start));

        game._updateCustomers(0.5);
        nearYaw(buyer.yaw, start + shortest * 0.75);
        game._updateCustomers(0.5);
        nearYaw(buyer.yaw, target);
        count++;
      }
    }

    assert.equal(count, 12);
  },
);

test(
  'advancing to a new queue index resets its look-at tween without touching payment snapshots',
  /** 让第二位前移到首位，验证新槽重建转向且原付款坐标快照完全保留。 */ () => {
    const { game, station } = fixture('cashierA');
    const buyer = queuedCustomer(game, station, 1);
    const snapshot = { x: 5, z: 3 };

    station.checkout = { cashFrom: snapshot };
    game._updateCustomers(1);

    nearYaw(
      buyer.yaw,
      Math.atan2(station.lookAtPoints[1].x - buyer.x, station.lookAtPoints[1].z - buyer.z),
    );

    assert.equal(buyer.queueSlot, 1);
    station.queue.shift();
    game._queueTarget(buyer, station);
    assert.equal(buyer.queueSlot, 0);
    assert.equal(buyer.queueFacingTarget, null);
    assert.equal(buyer.queueFacingElapsed, 0);

    const first = station.queueSlots[0];

    buyer.x = first.x;
    buyer.z = first.z;
    buyer.path = [];
    game._updateCustomers(1);

    nearYaw(
      buyer.yaw,
      Math.atan2(station.lookAtPoints[0].x - buyer.x, station.lookAtPoints[0].z - buyer.z),
    );

    assert.strictEqual(station.checkout.cashFrom, snapshot);
    assert.deepEqual(snapshot, { x: 5, z: 3 });
  },
);

test(
  'explicit authored display slots stop drift and replace stale saved approach targets',
  /** 自定义固定展示面保留作者槽，重复购物不漂移，旧存档背面目标会在移动前重算。 */
  () => {
    const { game, station } = fixture();

    game.config.customerSlotJitter = 0;
    game._random = /** 选择极值扰动，确保固定模式没有悄悄使用随机偏移。 */ () => 0.95;
    const buyer = customer(game, station);

    for (let attempt = 0; attempt < 20; attempt++) {
      game._selectShelf(buyer);
      assert.deepEqual(station.customerSlotOffsets[buyer.shelfSlot], { x: 0, z: 0 });
      assert.equal(buyer.shelfRequestedPoint.x, station.customerSlots[buyer.shelfSlot].x);
      assert.equal(buyer.shelfRequestedPoint.z, station.customerSlots[buyer.shelfSlot].z);
    }

    const expected = station.customerSlots[buyer.shelfSlot];

    buyer.shelfRequestedPoint = { x: expected.x, z: expected.z + 100 };
    buyer.shelfApproachPoint = { ...buyer.shelfRequestedPoint };
    buyer.path = [];
    buyer.target = null;
    game.customerAI.updateCustomers(0.05);
    assert.equal(buyer.shelfRequestedPoint.x, expected.x);
    assert.equal(buyer.shelfRequestedPoint.z, expected.z);
    assert(Math.abs(buyer.shelfApproachPoint.z - expected.z) < 3);
  },
);
