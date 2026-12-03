import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { loadModule } = require('./helpers/rendering-harness.cjs');
const { RitualRenderer } = loadModule('rendering/RitualRenderer.ts');

/** 只记录已存在节点的显隐与变换，表现测试不提供创建地图节点的接口。 */
function model() {
  return {
    active: true,
    position: [],
    rotation: [],
    /** 记录表现层对既有节点的世界位置写入。 */
    setWorldPosition(x, y, z) {
      this.position = [x, y, z];
    },
    /** 保存可见小车的路段朝向，确保过弯仍朝实际行驶方向。 */
    setWorldRotationFromEuler(...angles) {
      this.rotation = angles;
    },
  };
}

/** 使用真实队列协议和折线路线，不启动模拟层或凭表现代码生成库存。 */
function fixture() {
  const author = {
    queuedBodyModels: [model(), model(), model()],
    bodyDeliveryCart: model(),
    bodyDeliveryCargo: model(),
    body: model(),
    uncultivatedWeeds: [],
    /** 本测试只核对运尸车，保留既有运棺轨道同步入口。 */
    syncRouteVisuals() {},
  };

  const definition = {
    bodySupply: { capacity: 3, initial: 2 },
    bodyDeliveryRoute: [
      { x: 16, y: 0, z: 47 },
      { x: 16, y: 0, z: 42 },
      { x: 25, y: 0, z: 39 },
      { x: 52, y: 1, z: 39 },
    ],
    route: [],
    tablePoint: { x: 51, y: 4.8, z: 27 },
  };

  const state = {
    ritual: {
      phase: 'idle',
      queuedBodies: 2,
      bodyPreloadedAvailable: true,
      bodyDelivery: { active: true, progress: 0, sequence: 1 },
    },
  };

  const game = {
    levelDefinition: { ritual: definition },
    /** 库存表现仅需知道田块未开放，与供料设施无关。 */
    station() {
      return null;
    },
  };

  return { author, definition, state, game, renderer: new RitualRenderer(author) };
}

/** 开场台上预载与仓库两具分别显示，运输进度沿实际作者路径连续变化。 */
test('运尸车连续经过北门路点，到达前不增加仓库可见数量', () => {
  const { author, definition, state, game, renderer } = fixture();
  const before = structuredClone(state);

  renderer.sync(state, game);

  assert.deepEqual(
    author.queuedBodyModels.map(/** 逐具统计真实入库外观。 */ (node) => node.active),
    [true, true, false],
  );

  assert.equal(author.body.active, true);
  assert.equal(author.bodyDeliveryCart.active, true);
  assert.equal(author.bodyDeliveryCargo.active, true);
  assert.deepEqual(author.bodyDeliveryCart.position, [16, 0, -47]);
  assert.deepEqual(state, before);

  const total = 5 + Math.hypot(9, 3) + Math.hypot(27, 1);

  state.ritual.bodyDelivery.progress = 5 / total;
  renderer.sync(state, game);
  assert.deepEqual(author.bodyDeliveryCart.position, [16, 0, -42]);
  state.ritual.bodyDelivery.progress = 1;
  renderer.sync(state, game);
  assert.deepEqual(author.bodyDeliveryCart.position, [52, 1, -39]);
  assert.equal(author.queuedBodyModels[2].active, false);
  state.ritual.bodyDelivery.active = false;
  state.ritual.queuedBodies = 3;
  renderer.sync(state, game);
  assert.equal(author.bodyDeliveryCart.active, false);
  assert.equal(author.bodyDeliveryCargo.active, false);
  assert.equal(author.queuedBodyModels[2].active, true);

  definition.bodyDeliveryRoute[0].x = 18;
  state.ritual.bodyDelivery = { active: true, progress: 0, sequence: 2 };
  renderer.sync(state, game);
  assert.deepEqual(author.bodyDeliveryCart.position, [18, 0, -47]);
});

/** 预载消费后即便祭祀空闲也不能幻显台上尸体，读档按实际队列恢复模型。 */
test('空仓不幻显尸体，预载只用一次且恢复存档沿用运输进度', () => {
  const { author, state, game, renderer } = fixture();

  state.ritual.queuedBodies = 0;
  state.ritual.bodyPreloadedAvailable = false;
  state.ritual.bodyDelivery.active = false;
  renderer.sync(JSON.parse(JSON.stringify(state)), game);
  assert.equal(author.body.active, false);

  assert.equal(
    author.queuedBodyModels.some(/** 空仓三具都必须隐藏。 */ (node) => node.active),
    false,
  );

  state.ritual.queuedBodies = 1;
  state.ritual.bodyDelivery.active = true;
  state.ritual.bodyDelivery.progress = 0.6;
  renderer.sync(JSON.parse(JSON.stringify(state)), game);
  assert.equal(author.body.active, false);
  assert.equal(author.queuedBodyModels[0].active, true);
  assert(author.bodyDeliveryCart.position[0] > 25);
  delete game.levelDefinition.ritual.bodySupply;
  renderer.sync(state, game);
  assert.equal(author.body.active, true, '未启用真实尸体供给的旧关保持原祭台表现');
});
