import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import {
  decayBlinkVisible,
  dynamicActorHints,
} from '../cocos-first/assets/scripts/DynamicActorPresentation.ts';
import { VIDEO_DATASET_ROOT } from '../cocos-first/assets/scripts/VideoPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node } = require('./helpers/rendering-harness.cjs');
const { ActorRenderer } = loadModule('rendering/ActorRenderer.ts');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
const { CarryDecayRenderer } = loadModule('rendering/CarryDecayRenderer.ts');
const { PuffRenderer } = loadModule('rendering/PuffRenderer.ts');

/** 使用实际角色渲染器与节点父链，动画空拓扑只排除本测试无关的GPU采样。 */
function fixture({ nativeRole } = {}) {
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

  if (nativeRole) {
    const data = JSON.parse(
      readFileSync(
        new URL(
          `../cocos-first/assets/resources/mm/characters/${nativeRole}-play.json`,
          import.meta.url,
        ),
      ),
    );

    // 保留真实骨骼烘焙坐标；空渲染拓扑仅排除本测试无关的GPU上传。
    assets.characterData[nativeRole] = { ...data, topology: [], bounds: [] };
  }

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
      {
        id: 'worker-test',
        jobId: 'shelf',
        role: 'shelf',
        visualRole: nativeRole || 'worker1',
        x: 3,
        y: 0,
        z: 0,
        yaw: 0,
        inventory: [],
      },
    ],
    thieves: [],
  };

  actors.sync(state, 0);

  return { assets, factory, space, actors, state };
}

/** 预警只对已到年龄的货物槽生效，角色、新货与全部钱包金币保持可见。 */
test('过期预警只闪对应货物槽，角色、新货与金币均保持可见', () => {
  const { actors, state } = fixture();
  const warning = { cash: 0, products: { cotton: 1 }, itemIndices: [0] };

  state.time = 0.2;
  actors.sync(state, 0, warning);
  const player = actors.actors.get('player');

  assert.equal(decayBlinkVisible(state.time), false);
  assert.equal(player.node.active, true);
  assert.equal(player.carry.children[0].active, false);
  assert.equal(player.carry.children[1].active, true);
  assert.equal(player.carry.children[2].active, true);
  assert.equal(player.walletCoins.children[0].active, true);
  assert.equal(player.walletCoins.children[1].active, true);
  assert.equal(player.walletCoins.children[2].active, true);
  state.time = 0.4;
  actors.sync(state, 0, warning);
  assert.equal(player.carry.children[0].active, true);
  actors.sync(state, 0);
  assert(player.walletCoins.children.every(/** 无预警时恢复所有原背币。 */ (node) => node.active));
  state.workers[0].fatigue = { resting: true };
  state.workers[0].working = true;
  state.workers[0].mowing = { yaw: 1 };
  actors.sync(state, 0);
  assert.equal(actors.actors.get('worker-test').action, 'Sit_Caught');
  assert.equal(state.workers[0].working, true, '停工作画面不能改写模拟状态');
  assert.equal(state.workers[0].mowing.yaw, 1);
});

/** 四套员工真实原生坐姿降下躯干并前伸双腿，保持模型比例、导航根和共享片段不变。 */
test('四套员工均使用原生坐地骨骼片段，部分工资及飞币中保持，读档恢复后到账起身', () => {
  for (const nativeRole of ['worker1', 'worker2', 'worker3', 'worker4']) {
    const f = fixture({ nativeRole });
    const data = f.assets.characterData[nativeRole];
    const immutableClips = JSON.stringify(data.clips);

    const game = new Game({
      config: { maxCustomers: 0 },
      levelDefinition: { workerFatigue: {}, carryDecay: false, thief: false },
    });

    game.state.workers = [f.state.workers[0]];
    let worker = game.state.workers[0];

    /** 渲染直接读取实际工资系统员工快照，不把动画完成当作付清交易。 */
    const render = (simulation) => {
      worker = simulation.state.workers[0];

      f.actors.syncActor(
        { ...worker, role: 'worker', jobRole: worker.role },
        simulation.state.time,
        0.25,
      );

      return f.actors.actors.get(worker.id);
    };

    /** 仅推进正式工资模块；付薪、抵达和复工全部使用同一真实模拟时钟。 */
    const tick = (simulation) => {
      simulation.state.time += 0.05;
      simulation.workerFatigueSystem.update(0.05);
    };

    /** 身体与帽子都纳入高度，防止只换上半身或整体压缩冒充坐姿。 */
    const top = (positions) =>
      Math.max(
        ...positions.flatMap(
          /** 逐个原网格提取纵坐标，验证实际采样得到的骨骼形变。 */ (part) =>
            Array.from(part).filter(
              /** 每三分量中的第二项为高度。 */ (_, index) => index % 3 === 1,
            ),
        ),
      );

    const standing = top(render(game).pose.positions);

    for (let cycle = 0; cycle < 10; cycle++) game.workerFatigueSystem.recordCycle(worker);

    let actor = render(game);

    assert.equal(actor.action, 'Sit_Caught');
    assert(top(actor.pose.positions) < standing - 0.8, '真实坐姿必须明显降低头部和躯干');
    assert.deepEqual([actor.node.scale.x, actor.node.scale.y, actor.node.scale.z], [1, 1, 1]);

    assert.deepEqual(
      [actor.node.position.x, actor.node.position.y, actor.node.position.z],
      [3, 0, 0],
    );

    assert.equal(worker.moving, false);
    assert.equal(worker.working, false);
    Object.assign(game.state.player, { x: worker.x, y: worker.y, z: worker.z });
    game.state.money = 20;

    for (let frame = 0; frame < 100 && worker.fatigue.paid < 10; frame++) tick(game);

    assert.equal(worker.fatigue.paid, 10);
    assert.equal(render(game).action, 'Sit_Caught');

    const restored = new Game({
      config: { maxCustomers: 0 },
      levelDefinition: { workerFatigue: {}, carryDecay: false, thief: false },
    });

    assert(restored.load(game.serialize()));
    assert.equal(render(restored).action, 'Sit_Caught', '部分付款读档继续坐着，不先播站立');

    for (let frame = 0; frame < 100 && worker.fatigue.paid < 20; frame++) tick(restored);

    assert.equal(worker.fatigue.paid, 20);
    assert(worker.fatigue.arrived < 20);
    assert.equal(worker.fatigue.resting, true);
    assert.equal(render(restored).action, 'Sit_Caught', '二十枚已扣、末币在途时仍坐着');

    for (let frame = 0; frame < 20 && worker.fatigue.resting; frame++) tick(restored);

    actor = render(restored);
    assert.equal(worker.fatigue.arrived, 20);
    assert.equal(worker.fatigue.resting, false);
    assert.equal(actor.action, 'Idle_Happy');
    assert(top(actor.pose.positions) > standing - 0.2);
    assert.equal(restored.state.money, 0);
    assert.equal(restored.state.stats.workerWages, 20);

    assert.equal(
      JSON.stringify(data.clips),
      immutableClips,
      '所有员工共用的原生片段不得被渲染改写',
    );
  }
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
  assert.equal(hints[0].text, '17');
  assert.equal(hints[0].speech, '给我金币。。。');
  assert.equal(hints[0].icon, 'gold-icon');
  assert.equal(hints[1].text, '10');
  assert.equal(hints[2].text, '!');
  state.time = 12;
  state.workers[0].fatigue.arrived = 1;
  state.thieves[0].phase = 'flee';
  const laterHints = dynamicActorHints(state, 'gold-icon');

  assert.equal(laterHints[0].text, '19', '未到账金币不能提前从索要数量中扣除');
  assert.equal(laterHints[0].speech, '');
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

/** 过期货物直接从背负消失；兼容入口不得为新旧事件创建地面副本。 */
test('到期货物与旧现金事件均不生成掉落实体', () => {
  const f = fixture();
  const renderer = new CarryDecayRenderer(f.assets, f.space, f.factory, f.actors);
  const before = JSON.stringify(f.state);
  const childrenBefore = f.space.root.children.length;

  for (const product of ['cotton', 'cash']) {
    renderer.feedback({
      type: 'carry-decay-drop',
      dropId: 'drop-' + product,
      product,
      sourceIndex: 0,
      from: { ...f.state.player },
      groundPoint: { x: 1, y: 0, z: 1 },
      lifetime: 1.2,
    });
  }

  renderer.sync({ time: 0.5 });
  assert.equal(renderer.effects.length, 0);
  assert.equal(f.space.root.children.length, childrenBefore);
  renderer.sync({ time: 0 });
  renderer.destroy();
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
