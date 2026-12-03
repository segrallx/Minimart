import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import {
  decayBlinkVisible,
  dynamicActorHints,
  walletWarningIndices,
} from '../cocos-first/assets/scripts/DynamicActorPresentation.ts';
import { VIDEO_DATASET_ROOT } from '../cocos-first/assets/scripts/VideoPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node } = require('./helpers/rendering-harness.cjs');
const { ActorRenderer } = loadModule('rendering/ActorRenderer.ts');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
const { CarryDecayRenderer } = loadModule('rendering/CarryDecayRenderer.ts');
const { PuffRenderer } = loadModule('rendering/PuffRenderer.ts');

/** 使用实际角色渲染器与节点父链，动画空拓扑只排除本测试无关的GPU采样。 */
function fixture() {
  const root = new Node('临时视觉测试世界');

  const assets = {
    datasetRoot: VIDEO_DATASET_ROOT,
    sceneData: { characterScale: 1 },
    characterData: {
      player: { clips: { Idle_Happy: { frames: [[]], duration: 1 } }, topology: [], bounds: [] },
      worker1: { clips: { Idle_Happy: { frames: [[]], duration: 1 } }, topology: [], bounds: [] },
    },
    presentation: {},
    /** 材质由正式资源仓库拥有，测试只记录小偷是否请求独立深色材质。 */
    material(color) {
      return { color };
    },
  };

  const factory = {
    /** 创建原产品根节点，实际槽位计算仍由ActorRenderer负责。 */
    product(product) {
      return new Node(product);
    },
    /** 金币路径必须调用金币工厂，测试故意不提供美元附件入口。 */
    currencyCoin() {
      return new Node('真金币');
    },
  };

  const space = { root };
  const actors = new ActorRenderer(assets, space, factory, {});

  const state = {
    time: 0,
    money: 20,
    player: { x: 0, y: 0, z: 0, yaw: 0, inventory: ['cotton', 'cloth', 'cotton'] },
    customers: [],
    workers: [
      { id: 'worker-test', jobId: 'shelf', role: 'shelf', x: 3, y: 0, z: 0, yaw: 0, inventory: [] },
    ],
    thieves: [],
  };

  actors.sync(state, 0);

  return { assets, factory, space, actors, state };
}

/** 预警只对已到年龄的绝对库存槽和金额片段生效，新加入的物料和币片保持可见。 */
test('过期预警只闪对应背负槽和旧币，不闪角色或新货', () => {
  const { actors, state } = fixture();
  const warning = { cash: 2, products: { cotton: 1 }, itemIndices: [0] };

  state.time = 0.2;
  actors.sync(state, 0, warning);
  const player = actors.actors.get('player');

  assert.equal(decayBlinkVisible(state.time), false);
  assert.equal(player.node.active, true);
  assert.equal(player.carry.children[0].active, false);
  assert.equal(player.carry.children[1].active, true);
  assert.equal(player.carry.children[2].active, true);
  assert.equal(player.walletCoins.children[0].active, false);
  assert.equal(player.walletCoins.children[1].active, false);
  assert.equal(player.walletCoins.children[2].active, true);
  state.time = 0.4;
  actors.sync(state, 0, warning);
  assert.equal(player.carry.children[0].active, true);
  assert.deepEqual([...walletWarningIndices([3, 2, 2], 4)], [0, 1]);
  actors.sync(state, 0);
  assert(player.walletCoins.children.every(/** 无预警时恢复所有原背币。 */ (node) => node.active));
  state.workers[0].fatigue = { resting: true };
  state.workers[0].working = true;
  state.workers[0].mowing = { yaw: 1 };
  actors.sync(state, 0);
  assert.equal(actors.actors.get('worker-test').action, 'Idle_Happy');
  assert.equal(state.workers[0].working, true, '停工作画面不能改写模拟状态');
  assert.equal(state.workers[0].mowing.yaw, 1);
});

/** 正在休息的员工保留金币头标，精确台词遵循模拟截止时间；普通员工不加新标牌。 */
test('工资提示和小偷惊叹严格跟随真实角色状态', () => {
  const state = {
    time: 10,
    workers: [
      { id: 'a', x: 0, z: 1, fatigue: { resting: true, wage: 20, paid: 3, speechUntil: 11 } },
      { id: 'b', x: 2, z: 1, fatigue: { resting: true, wage: 20, paid: 10, speechUntil: 0 } },
      { id: 'c', x: 3, z: 1, fatigue: { resting: false } },
    ],
    thieves: [{ id: 'thief1', x: 6, z: 2, phase: 'surprised' }],
  };

  const hints = dynamicActorHints(state, 'gold-icon');

  assert.equal(hints.length, 3);
  assert.equal(hints[0].text, '给我金币。。。');
  assert.equal(hints[0].icon, 'gold-icon');
  assert.equal(hints[1].text, '10');
  assert.equal(hints[2].text, '!');
  state.time = 12;
  state.thieves[0].phase = 'flee';
  assert.equal(dynamicActorHints(state, 'gold-icon').length, 2);
  assert.equal(dynamicActorHints({ workers: [], thieves: [] }, 'gold-icon').length, 0);
});

/** 工资必须从真实后背币位到员工身体，存档重放不会重复创建同一枚飞币。 */
test('逐枚工资金币飞向员工身体，按到账时长及存档支付ID去重', () => {
  const f = fixture();

  const renderer = new InteractionTransferRenderer(f.assets, f.space, f.factory, f.actors, {
    stock: new Map(),
  });

  const player = f.actors.actors.get('player');
  const source = player.walletCoins.children[19].worldPosition;

  const payment = {
    type: 'worker-wage-payment',
    paymentId: 'wage-worker-test-1',
    sourceIndex: 19,
    startedAt: 0,
    arrivesAt: 0.35,
    arrivalSeconds: 0.35,
    from: { ...f.state.player, id: 'player', walletMoney: 20 },
    to: { id: 'worker-test', x: 3, y: 0, z: 0 },
  };

  renderer.feedback(payment);
  renderer.feedback(payment);
  assert.equal(renderer.transfers.length, 1);
  assert.deepEqual(Array.from(renderer.transfers[0].from.position), [source.x, source.y, source.z]);
  assert.equal(renderer.transfers[0].destination.kind, 'body');
  f.state.workers[0].fatigue = { payments: [payment] };
  f.state.time = 0.175;
  renderer.sync(f.state);
  assert.equal(renderer.transfers.length, 1);
  assert.equal(renderer.transfers[0].node.name, 'Original interaction flight cash');
  assert.equal(renderer.transfers[0].goldCurrency, true);
  assert(renderer.transfers[0].node.position.y < source.y);
  f.state.time = 0.35;
  renderer.sync(f.state);
  assert.equal(renderer.transfers.length, 0);

  const restored = new InteractionTransferRenderer(f.assets, f.space, f.factory, f.actors, {
    stock: new Map(),
  });

  f.state.time = 0.2;
  restored.sync(f.state);
  assert.equal(restored.transfers.length, 1);
  assert.equal(restored.transfers[0].duration, 0.35);
  renderer.destroy();
  restored.destroy();
});

/** 过期掉落从旧槽开始，落地短暂停留后移除副本，金额与库存保持模拟值。 */
test('过期货币与货物副本落地后消失且不会返还库存', () => {
  const f = fixture();
  const renderer = new CarryDecayRenderer(f.assets, f.space, f.factory, f.actors);

  const event = {
    type: 'carry-decay-drop',
    time: 0,
    dropId: 'drop1',
    product: 'cotton',
    sourceIndex: 0,
    from: { ...f.state.player, id: 'player' },
    groundPoint: { x: 1, y: 0, z: 1 },
    lifetime: 1.2,
  };

  const before = JSON.stringify(f.state);

  renderer.feedback(event);
  renderer.feedback(event);
  assert.equal(renderer.effects.length, 1);
  renderer.sync({ time: 0.5 });
  assert.equal(renderer.effects[0].phase, 'ground');
  assert(Math.abs(renderer.effects[0].node.position.y - 0.4) < 1e-9);
  renderer.sync({ time: 1 });
  assert.equal(renderer.effects[0].phase, 'vanish');
  renderer.sync({ time: 1.2 });
  assert.equal(renderer.effects.length, 0);
  renderer.feedback({ ...event, time: 1.2, dropId: 'drop2', product: 'cash', sourceIndex: 19 });
  assert.equal(renderer.effects[0].node.name, '过期掉落 drop2 · cash');
  renderer.destroy();
  assert.equal(renderer.effects.length, 0);
  assert.equal(JSON.stringify(f.state), before);
});

/** 小偷作为第三种角色复用原骨骼且背真实金币，烟雾只响应一次标准离场事件。 */
test('小偷深色面罩条纹和背币可辨，逃脱烟雾复用原池', () => {
  const f = fixture();

  f.state.thieves.push({
    id: 'thief1',
    role: 'thief',
    x: 1,
    y: 0,
    z: 2,
    yaw: 0,
    inventory: [],
    money: 7,
    phase: 'wander',
  });

  f.actors.sync(f.state, 0);
  const thief = f.actors.actors.get('thief1');

  assert.equal(thief.entityRole, 'thief');

  assert.equal(
    thief.walletCoinValues.reduce(/** 合计代表币核对真实金额。 */ (sum, value) => sum + value, 0),
    7,
  );

  assert(
    thief.node.children.some(
      /** 面罩作为明确的小偷身份线索。 */ (node) => node.name === '小偷面罩',
    ),
  );

  f.state.thieves.length = 0;
  f.actors.sync(f.state, 0);
  assert.equal(f.actors.actors.has('thief1'), false);
  const puffs = new PuffRenderer(f.assets, f.space);

  puffs.puffs = Array.from(
    { length: 32 },
    /** 保留固定池节点验证无额外地图构建。 */ () => ({ node: new Node('烟雾'), life: 0 }),
  );

  puffs.feedback({ type: 'thief-smoke', from: { x: 1, z: 2 } });
  assert.equal(puffs.puffCursor, 0);
  puffs.feedback({ type: 'thief-disappeared', smoke: false, from: { x: 1, z: 2 } });
  assert.equal(puffs.puffCursor, 0);
  puffs.feedback({ type: 'thief-disappeared', smoke: true, from: { x: 1, z: 2 } });
  assert.equal(puffs.puffCursor, 8);
  assert.equal(puffs.smokeBombs.length, 1);
  assert.equal(puffs.smokeBombs[0].node.name, '小偷抛下的灰色烟雾弹');
  puffs.update(0.12);
  assert.equal(puffs.smokeBombs.length, 1);
  puffs.update(0.12);
  assert.equal(puffs.smokeBombs.length, 0);
  assert.equal(puffs.puffCursor, 20, '弹体落地后再爆发十二团浓灰烟');

  assert(
    puffs.puffs.some(
      /** 专属浓烟比普通脚步及建造烟更大更持久。 */ (puff) =>
        puff.gray && puff.size > 2 && puff.life > 1,
    ),
  );

  puffs.destroy();
});
