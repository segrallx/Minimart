import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { Game } from './Game.ts';
import { INTERACTION_TIMING } from '../cocos-first/assets/scripts/InteractionPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Mat4, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');
const { SceneView } = loadModule('SceneView.ts');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');

const point =
  /** 将引擎向量转换为坐标数组，统一飞行动画的几何断言输入。 */
  (value) => [value.x, value.y, value.z];

const near =
  /** 以空间距离容差比较坐标，允许浮点变换产生的微小误差。 */
  (actual, expected) =>
    assert(
      Math.hypot(
        ...actual.map(
          /** 逐轴求坐标差，用于距离容差断言。 */
          (value, index) => value - expected[index],
        ),
      ) < 0.0001,
      `${actual} != ${expected}`,
    );

const distance =
  /** 计算两点间距离，以比较飞行物是否逐步靠近目标。 */
  (a, b) =>
    Math.hypot(
      ...a.map(/** 逐轴计算位移，供两点距离计算使用。 */ (value, index) => value - b[index]),
    );

const scene = new Node('interaction fixture');
const view = new SceneView(scene);

await view.load();
await view.loadCharacters();
await view.loadProps();
await view.loadAccessories();
const game = new Game({ config: { maxCustomers: 0 } });

for (const id of ['tomato1', 'tomatoShelf', 'chicken1', 'cashierA']) game.station(id).active = true;

const field = game.station('tomato1'),
  shelf = game.station('tomatoShelf'),
  chicken = game.station('chicken1');

field.stock = 3;

const renderer = new InteractionTransferRenderer(
  view.assets,
  view.space,
  view.factory,
  view.actorRenderer,
  view.stockRenderer,
);

game.onEvent =
  /** 把真实游戏事件交给搬运渲染器，验证业务到视觉的完整连接。 */
  (event) => renderer.feedback(event);

const draw =
  /** 按给定时刻同步游戏、常驻物件与临时飞行物，复现完整渲染顺序。 */
  (time) => {
    game.state.time = time;
    renderer.beforeSync(time);
    view.sync(game.state, game);
    renderer.sync(game.state);
  };

const totals =
  /** 保存经济、库存和统计快照，检测纯视觉更新是否意外修改业务状态。 */
  () =>
    JSON.stringify({
      money: game.state.money,
      inventory: game.state.player.inventory,
      stock: game.state.stations.map(
        /** 提取设施库存及原料状态，让业务快照覆盖搬运涉及的各项库存。 */
        (station) => [station.id, station.stock, station.inputs],
      ),
      stats: game.state.stats,
    });

test(
  [
    'a real pickup event flies from the old original stock slot to a moving ',
    'hand without duplicating goods',
  ].join(''),
  /** 验证真实拾取从原库存槽飞向移动手部，并在到达时恢复唯一商品显示。 */
  () => {
    game.teleport(field.usePoint.x, field.usePoint.z);
    draw(0);
    const source = point(view.stock.get('tomato1')[2].worldPosition);

    game._act(game.state.player, { s: field, kind: 'harvest' });
    const business = totals();

    draw(0);
    assert.equal(game.state.player.inventory.length, 1);
    assert.equal(field.stock, 2);
    const transfer = renderer.transfers[0];

    near(point(transfer.node.position), source);

    assert.equal(
      view.actors.get('player').carry.children[0].active,
      false,
      'logical arrival mesh is concealed while flying',
    );

    game.state.player.x += 3;
    draw(INTERACTION_TIMING.pickup / 2);
    const hand = view.actors.get('player').carry.children[0];

    assert(distance(point(transfer.node.position), source) > 0.1);

    assert(
      distance(point(transfer.node.position), point(hand.worldPosition)) <
        distance(source, point(hand.worldPosition)),
    );

    draw(INTERACTION_TIMING.pickupVisual + 0.001);
    assert.equal(renderer.activeCount, 0);
    assert.equal(renderer.transfers.length, 0);
    assert(hand.active, 'normal carry node is restored at arrival');
    assert.equal(totals(), business, 'render callbacks never mutate the economy or inventory');
  },
);

test(
  [
    'real shelf and ingredient deliveries have continuous source/arrival and ',
    'restore destination visibility',
  ].join(''),
  /** 验证上架及原料投递的起终点连续，抵达后恢复目标库存显示。 */
  () => {
    game.teleport(shelf.usePoint.x, shelf.usePoint.z);
    draw(1);
    const source = point(view.actors.get('player').carry.children[0].worldPosition);

    game._act(game.state.player, { s: shelf, kind: 'stock' });
    const business = totals();

    draw(1);
    const transfer = renderer.transfers[0];

    near(point(transfer.node.position), source);
    assert.equal(view.stock.get('tomatoShelf')[0].active, false);
    draw(1 + INTERACTION_TIMING.stock / 2);
    assert(transfer.node.active);
    draw(1 + INTERACTION_TIMING.stock + 0.001);
    assert(view.stock.get('tomatoShelf')[0].active);
    assert.equal(totals(), business);
    game.state.player.inventory.push('tomato');
    game.teleport(chicken.inputPoint.x, chicken.inputPoint.z);
    draw(2);
    game._act(game.state.player, { s: chicken, kind: 'input', product: 'tomato' });
    draw(2);
    const ingredient = view.stock.get('chicken1:input:tomato')[0];

    assert.equal(ingredient.active, false);
    draw(2 + INTERACTION_TIMING.stock + 0.001);
    assert(ingredient.active);
    assert.equal(chicken.inputs.tomato, 1);
  },
);

test(
  [
    'real paper collection jumps to the original fixed cash-slot snapshot ',
    'without changing credited funds',
  ].join(''),
  /** 验证领取钞票沿固定现金槽快照跳跃，且视觉更新不会重复增加余额。 */
  () => {
    game.teleport(5, -23.45);
    draw(3);
    game._updateInitialCash(0.05);
    const money = game.state.money;

    assert.equal(money, 10);
    draw(3);

    assert.equal(
      renderer.transfers.filter(
        /** 筛选现金飞行实例，以核对每张已领取钞票都有视觉反馈。 */
        (transfer) => transfer.kind === 'cash',
      ).length,
      10,
    );

    const transfer = renderer.transfers[0],
      original = point(transfer.node.position);

    const target = [...transfer.destination.fallback.position];

    game.state.player.x += 10;
    draw(3.1);
    near(transfer.destination.fallback.position, target);

    assert(
      transfer.node.position.y > Math.max(original[1], target[1]),
      'original jump height gives visible collection feedback',
    );

    assert.equal(transfer.node.scale.x, 1, 'new default cash animation has no shrink tween');
    draw(4);
    assert.equal(renderer.activeCount, 0);
    assert.equal(game.state.money, money);
    assert.equal(game.state.initialCash.length, 0);
  },
);

test(
  'milk placement uses the original zero-jump move and longer half-second rotation',
  /** 验证牛奶按原始无跳跃轨迹移动，并在较长旋转完成后恢复库存网格。 */
  () => {
    const milk = game.station('milkShelf');

    milk.active = true;
    game.state.player.inventory.push('milk');
    game.teleport(milk.usePoint.x, milk.usePoint.z);
    draw(4.1);
    game._act(game.state.player, { s: milk, kind: 'stock' });
    draw(4.1);
    const transfer = renderer.transfers[0];

    assert.equal(transfer.moveDuration, INTERACTION_TIMING.stock);
    assert.equal(transfer.rotateDuration, 0.5);
    near(transfer.jumpVector, [0, 0, 0]);
    draw(4.46);
    near(point(transfer.node.position), point(view.stock.get('milkShelf')[0].worldPosition));

    assert.equal(
      view.stock.get('milkShelf')[0].active,
      false,
      'one animated instance remains during the final rotation',
    );

    draw(4.601);
    assert(view.stock.get('milkShelf')[0].active);
    assert.equal(renderer.activeCount, 0);
  },
);

test(
  'reset and fast substeps release transient visuals; reused pools remain bounded',
  /** 验证高频反馈、时间回退和销毁都会释放临时显示，且对象池容量受限。 */
  () => {
    for (let index = 0; index < 240; index++) {
      renderer.feedback({
        type: 'coin-collected',
        time: 5 + index * 0.001,
        product: 'cash',
        from: { x: 0, y: 1, z: 0 },
        to: { x: 1, y: 2.4, z: 1 },
      });
    }

    draw(5.24);
    assert(renderer.transfers.length <= 96);
    assert(renderer.activeCount <= 96);
    draw(7);
    assert.equal(renderer.activeCount, 0);
    draw(0);
    assert.equal(renderer.transfers.length, 0);
    renderer.destroy();
    assert.equal(renderer.pools.size, 0);
  },
);

test(
  [
    'authored facility rotation, nonuniform scale and translation apply once ',
    'to the flight source',
  ].join(''),
  /** 验证编辑器设施的平移、旋转和非均匀缩放只应用一次到拾取起点。 */
  async () => {
    const delta = Mat4.fromRTS(
      new Mat4(),
      Quat.fromEuler(new Quat(), 0, 90, 0),
      new Vec3(10, 3, -4),
      new Vec3(2, 1.5, 3),
    );

    const matrix = Mat4.toArray([], delta);

    const authored = new Game({
      config: { maxCustomers: 0 },
      levelDefinition: { facilityTransforms: { tomato1: matrix } },
    });

    const station = authored.station('tomato1');

    station.active = true;
    station.stock = 3;
    authored.teleport(station.usePoint.x, station.usePoint.z);
    const localView = new SceneView(new Node('authored interaction'));

    await localView.load();
    await localView.loadCharacters();
    await localView.loadProps();
    await localView.loadAccessories();

    const local = new InteractionTransferRenderer(
      localView.assets,
      localView.space,
      localView.factory,
      localView.actorRenderer,
      localView.stockRenderer,
    );

    localView.sync(authored.state, authored);
    const source = point(localView.stock.get('tomato1')[2].worldPosition);

    authored.onEvent =
      /** 把带编辑器变换的真实拾取事件送入对应局部渲染器。 */
      (event) => local.feedback(event);

    authored._act(authored.state.player, { s: station, kind: 'harvest' });
    local.beforeSync(0);
    localView.sync(authored.state, authored);
    local.sync(authored.state);
    near(point(local.transfers[0].node.position), source);
    assert(localView.actors.get('player').carry.children[0].active === false);
    local.destroy();
    localView.destroy();
  },
);

test(
  'real Game event timestamps survive delayed rendering and several simulation substeps',
  /** 验证渲染延迟和多个模拟子步不会丢失事件时刻或让新搬运提前过期。 */
  async () => {
    const delayed = new Game({ config: { maxCustomers: 0 } });
    const station = delayed.station('tomato4');

    station.active = true;
    station.stock = 3;
    const localView = new SceneView(new Node('delayed interaction timestamps'));

    await localView.load();
    await localView.loadCharacters();
    await localView.loadProps();
    await localView.loadAccessories();

    const local = new InteractionTransferRenderer(
      localView.assets,
      localView.space,
      localView.factory,
      localView.actorRenderer,
      localView.stockRenderer,
    );

    local.beforeSync(0);
    localView.sync(delayed.state, delayed);
    local.sync(delayed.state);
    const emitted = [];

    delayed.onEvent =
      /** 记录真实拾取事件及发生时刻，同时转发视觉反馈以核对时钟一致性。 */
      (event) => {
        if (event.type === 'pickup')
          emitted.push({ eventTime: event.time, gameTime: delayed.state.time });

        local.feedback(event);
      };

    // 保持渲染时刻为零，让真实模拟先推进超过完整搬运动画时长，
    // 复现加速验证中的延迟渲染。
    for (let step = 0; step < 20; step++) delayed.update(0.05);

    assert(delayed.state.time > INTERACTION_TIMING.pickupVisual);
    delayed.teleport(station.usePoint.x, station.usePoint.z);

    for (let step = 0; step < 3; step++) delayed.update(0.05);

    assert.equal(
      emitted.length,
      3,
      'three genuine auto-harvest events occur before the next render',
    );

    emitted.forEach(
      /** 逐个确认事件时间取自真实模拟时钟，避免使用过期的渲染时刻。 */
      (event) => assert.equal(event.eventTime, event.gameTime),
    );

    assert(
      emitted[0].eventTime < emitted[1].eventTime && emitted[1].eventTime < emitted[2].eventTime,
    );

    const arrivals = local.transfers.filter(
      /** 筛出拾取飞行记录，以核对延迟渲染前积累的搬运事件。 */
      (transfer) => transfer.kind === 'pickup',
    );

    assert.deepEqual(
      Array.from(
        arrivals,
        /** 提取飞行开始时刻，与真实游戏事件时间逐项比较。 */
        (transfer) => transfer.startedAt,
      ),
      emitted.map(
        /** 提取事件发生时的模拟时间，作为飞行开始时间的期望值。 */
        (event) => event.gameTime,
      ),
    );

    local.beforeSync(delayed.state.time);
    localView.sync(delayed.state, delayed);
    local.sync(delayed.state);
    assert.equal(local.activeCount, 3, 'new events must not expire using the stale renderer clock');
    const newest = arrivals.at(-1);

    assert.equal(newest.startedAt, delayed.state.time);
    assert.equal(newest.progress, 0);
    assert(newest.node?.active);
    near(point(newest.node.position), newest.from.position);
    local.destroy();
    localView.destroy();
  },
);
