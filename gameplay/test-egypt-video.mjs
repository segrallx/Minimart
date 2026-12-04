import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from './Game.ts';
import {
  RitualSystem,
  validateRitualDefinition,
} from '../cocos-first/assets/scripts/simulation/RitualSystem.ts';
import { Unity1201FlowDriver } from './unity1201-flow-driver.ts';

const source = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 旧1201兼容夹具刻意省略每单用布字段，保留缺省一卷规则；正式视频双卷另有独立专项。 */
function fixture({ stock = 0, reward = 20 } = {}) {
  const definition = structuredClone(source);

  definition.id = 'egypt-video-ritual-unit-fixture';
  definition.initialCash = [];
  definition.initialUnlockedStages = ['build-145', 'build-11', 'build-140', 'build-142'];
  definition.customerActivationSlots = [];
  definition.simulation = { ...definition.simulation, maxCustomers: 0 };

  definition.ritual = {
    altarStationId: 'u145',
    supplyStationId: 'u11',
    product: 'cloth',
    reward,
    firstBodyLoaded: false,
    loadSeconds: 0.65,
    wrapSeconds: 1.5,
    outputSeconds: 0.45,
    transportSeconds: 1.6,
    inboundPoint: { x: -55, z: 8 },
    tablePoint: { x: -53.82, z: -1.58, y: 5 },
    route: [
      { x: -49, z: 1 },
      { x: -42, z: 10 },
      { x: -39, z: 18 },
    ],
  };

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 保留真实系统发出的经营事件，区分加工完成与实际离场。 */
    onEvent: (event) => events.push(event),
  });

  game.station('u11').stock = stock;
  const ritual = game.ritualSystem || new RitualSystem(game);

  return { game, ritual, events };
}

/** 单独推进祭台状态机，避免重复调用已由门面集成的更新。 */
function tick(ritual, seconds) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    ritual.game.state.time += 0.05;
    ritual.update(0.05);
  }
}

/** 使用真实服务Mat内可步行点，不靠远程激活祭台。 */
function standAtAltar(game) {
  const altar = game.station('u145');
  const driver = new Unity1201FlowDriver();
  const point = driver.contactPoint(game, altar, 'service');

  game.teleport(point.x, point.z);
}

test(
  'video ritual consumes supplied cloth, dispatches a coffin and leaves collectible cash',
  /** 启动物料从原机器库存经真实补货动作到服务台，祭台不能无料出钱。 */ () => {
    const { game, ritual, events } = fixture();

    assert.equal(
      game.levelDefinition.ritual.materialPerService,
      undefined,
      '旧夹具必须实际覆盖缺省一卷',
    );

    const driver = new Unity1201FlowDriver();
    const machine = game.station('u140');
    const supply = game.station('u11');
    const startStock = machine.stock;
    const take = driver.contactPoint(game, machine, 'output');

    game.teleport(take.x, take.z);

    for (let index = 0; index < 30; index++) game.update(0.05);

    assert(game.state.player.inventory.includes('cloth'));
    assert(machine.stock < startStock);
    const drop = driver.contactPoint(game, supply, 'input');

    game.teleport(drop.x, drop.z);

    for (let index = 0; index < 30; index++) game.update(0.05);

    assert(supply.stock > 0);
    const supplied = supply.stock;

    standAtAltar(game);
    ritual.update(0.05);
    assert.equal(supply.stock, supplied - 1);
    assert.equal(ritual.state.phase, 'load-body');
    tick(ritual, 2.6);
    assert.equal(ritual.state.completed, 1);
    assert.equal(ritual.state.dispatched, 0);
    assert.equal(ritual.state.phase, 'transport');
    assert.equal(game.state.cashPickups.length, 20);
    assert.equal(game.state.money, 0);
    tick(ritual, 1.6);
    assert.equal(ritual.state.dispatched, 1);
    assert.equal(ritual.state.phase, 'idle');
    assert(events.some(/** 出棺和实际离场应有独立事件。 */ (e) => e.type === 'ritual-coffin'));

    assert(
      events.some(/** 末端事件证实该单棺材已离开通道。 */ (e) => e.type === 'ritual-dispatched'),
    );
  },
);

test(
  'video ritual waits for material and a nearby operator and repeats only after dispatch',
  /** 缺布、无操作员和锁控都不能创建收益，运走后能继续消耗下一份真实布料。 */ () => {
    const { game, ritual } = fixture();

    standAtAltar(game);
    tick(ritual, 10);
    assert.equal(ritual.state.phase, 'idle');
    assert.equal(game.state.cashPickups.length, 0);
    game.station('u11').stock = 2;
    game.teleport(0, -15);
    tick(ritual, 2);
    assert.equal(ritual.state.phase, 'idle');
    standAtAltar(game);
    ritual.update(0.05, true);
    assert.equal(ritual.state.phase, 'idle');
    tick(ritual, 8.55);
    assert.equal(ritual.state.completed, 2);
    assert.equal(ritual.state.dispatched, 2);
    assert.equal(game.station('u11').stock, 0);
    assert.equal(game.state.cashPickups.length, 40);
    tick(ritual, 10);
    assert.equal(ritual.state.completed, 2);
  },
);

test(
  'a hired altar worker starts services only after actually arriving at the staff point',
  /** 岗位雇佣状态不能替代员工就位，工作后玩家可以离开继续供货和收钱。 */ () => {
    const { game, ritual } = fixture({ stock: 2 });
    const altar = game.station('u145');

    const worker = {
      id: 'ritual-worker',
      role: 'cashier',
      cashierStationId: altar.id,
      jobId: 'worker-4',
      x: 0,
      z: -15,
      yaw: 0,
      inventory: [],
    };

    game.state.workers.push(worker);
    game.teleport(0, -15);
    tick(ritual, 1);
    assert.equal(ritual.state.phase, 'idle');
    Object.assign(worker, altar.staffPoint || altar.usePoint);
    tick(ritual, 8.55);
    assert.equal(ritual.state.dispatched, 2);
    assert.equal(game.state.cashPickups.length, 40);
    assert.equal(game.state.player.inventory.length, 0);
  },
);

test(
  'saving during wrapping or transport cannot consume material or award the same service twice',
  /** 使用真实序列化与读档入口验证每个中间阶段，而不是只复制一个计数器。 */ () => {
    for (const checkpoint of [0.7, 2.7]) {
      const { game, ritual } = fixture({ stock: 1 });

      standAtAltar(game);
      tick(ritual, checkpoint);
      const serialized = game.serialize();
      const loaded = fixture({ stock: 1 });

      assert.equal(loaded.game.load(serialized), true);
      tick(loaded.ritual, 8);
      assert.equal(loaded.ritual.state.completed, 1);
      assert.equal(loaded.ritual.state.dispatched, 1);
      assert.equal(loaded.game.station('u11').stock, 0);
      assert.equal(loaded.game.state.cashPickups.length, 20);
      assert.equal(loaded.game.state.money, 0);
    }
  },
);

test(
  'mowing worker reaches real cotton and feeds the existing loom without carrying cotton',
  /** 员工从田外自然寻路，挥割命中直接送机；不能用远程补库存代替割棉。 */ () => {
    const { game, ritual } = fixture();
    const field = game.station('u142');
    const machine = game.station('u140');

    const worker = {
      id: 'cotton-worker',
      jobId: 'video-cotton-worker',
      role: 'mower',
      sourceStations: [field.id],
      targetStations: [machine.id],
      x: -30,
      z: -15,
      yaw: 0,
      inventory: [],
      speed: 16,
      task: null,
      path: [],
    };

    const start = { x: worker.x, z: worker.z };

    for (let index = 0; index < 600; index++) {
      game.state.time += 0.05;
      game._updateProduction(0.05);
      ritual.updateMower(worker, 0.05);
    }

    assert.notDeepEqual({ x: worker.x, z: worker.z }, start);
    assert(game.state.stats.harvested > 0);
    assert.equal(worker.inventory.length, 0);
    assert(machine.inputs.cotton > 0 || machine.stock > 4);

    assert(
      field.cropPatches.some(
        /** 真正命中后该片进入独立再生期。 */ (patch) => patch.readyAt > game.state.time,
      ),
    );
  },
);

test(
  'ordinary Egypt1201 has no ritual state or altered service without an explicit video definition',
  /** 只声明新模块不能改变旧关库存和现金，验证新增服务的场景边界。 */ () => {
    const game = new Game({ levelDefinition: source });
    const ritual = new RitualSystem(game);
    const before = game.serialize();

    ritual.update(10);
    assert.equal(ritual.state, undefined);
    assert.equal(game.state.ritual, undefined);
    assert.equal(game.serialize(), before);
  },
);

test(
  'the opening body already on the table starts wrapping without another load step',
  /** 原片首单对象已装台，只有第二单才需要从后方待处理堆搬入。 */ () => {
    const { game, ritual } = fixture({ stock: 2 });

    game.levelDefinition.ritual.firstBodyLoaded = true;
    standAtAltar(game);
    ritual.update(0.05);
    assert.equal(ritual.state.phase, 'wrapping');
    assert.equal(ritual.state.queuedBodies, 3);
    tick(ritual, 3.55);
    assert.equal(ritual.state.dispatched, 1);
    ritual.update(0.05);
    assert.equal(ritual.state.phase, 'load-body');
    assert.equal(ritual.state.queuedBodies, 2);
  },
);

test(
  'first wrapping duration is independent and invalid duration values are rejected',
  /** 首单较长只影响该单，第二单恢复常规速率；错误配置必须显式报错。 */ () => {
    const { game, ritual } = fixture({ stock: 2 });

    game.levelDefinition.ritual.firstBodyLoaded = true;
    game.levelDefinition.ritual.firstWrapSeconds = 4;
    standAtAltar(game);
    ritual.update(0.05);
    tick(ritual, 2);
    assert.equal(ritual.state.phase, 'wrapping');
    tick(ritual, 2.45);
    assert.equal(ritual.state.phase, 'transport');
    tick(ritual, 1.6);
    assert.equal(ritual.state.dispatched, 1);
    ritual.update(0.05);
    assert.equal(ritual.state.phase, 'load-body');
    tick(ritual, 2.6);
    assert.equal(ritual.state.phase, 'transport');
    assert.equal(ritual.state.completed, 2);

    for (const firstWrapSeconds of [0, -1, NaN, Infinity])
      assert.throws(
        /** 保留其他有效字段，只变更待测时长以定位拒绝原因。 */ () =>
          validateRitualDefinition({ ...game.levelDefinition.ritual, firstWrapSeconds }),
        /firstWrapSeconds.*有限正数/,
      );
  },
);

/** 新视频背棉诊断使用正式配置与普通寻路，开田夹具仅隔离容量和交付，不代表自然解锁速度。 */
function carryFixture() {
  const definition = JSON.parse(
    fs.readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  definition.initialUnlockedStages.push('build-142');
  // 本夹具只验容量与原生投料边界，计时损失与员工、小偷另有正式开启的联合回归。
  definition.workerFatigue = false;
  definition.carryDecay = false;
  definition.thief = false;
  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 保存实际交接当时的角色位置，不能让后续行走改写先前事件证据。 */
    onEvent: (event) => events.push(structuredClone(event)),
  });

  return { game, events };
}

test(
  'video cotton fills a sixty-item backpack and is delivered only at the actual loom input',
  /** 真实挥割满60棉花时机器输入保持零，再普通走到入口逐件投出，旧自动飞料不能混入。 */ () => {
    const { game, events } = carryFixture();
    const field = game.station('u142');
    const loom = game.station('u140');

    assert.equal(field.mowToInventory, true);
    assert.equal(field.autoFeedTargets, undefined);
    assert.equal(game.state.player.capacity, 60);
    assert(game.moveTo(field.usePoint.x, field.usePoint.z));

    for (let index = 0; index < 1800 && game.state.player.inventory.length < 60; index++)
      game.update(0.05);

    assert.equal(game.state.player.inventory.length, 60);

    assert(
      game.state.player.inventory.every(
        /** 棉花真实占背包，不能用计数器或隐藏货币堆替代。 */
        (product) => product === 'cotton',
      ),
    );

    assert.equal(loom.inputs.cotton, 0);
    assert.equal(game.state.stats.produced, 0);

    assert.equal(
      events.filter(
        /** 背棉关不能留下旧的田间直飞机器事件。 */
        (event) => event.type === 'mow-transfer',
      ).length,
      0,
    );

    assert(game.moveTo(loom.inputPoint.x, loom.inputPoint.z));

    for (let index = 0; index < 1800 && game.state.player.inventory.includes('cotton'); index++)
      game.update(0.05);

    assert.equal(
      game.state.player.inventory.filter(
        /** 所有原料必须真实从背包移走，不因换任务而丢弃余货。 */
        (product) => product === 'cotton',
      ).length,
      0,
    );

    const inputs = events.filter(
      /** 只计算真实输入事件，生产完成和库存快照不替代交付件数。 */
      (event) => event.type === 'input' && event.product === 'cotton',
    );

    assert.equal(inputs.length, 60);

    assert(
      inputs.every(
        /** 每件棉花投出时角色都在该机器原生输入区，不能在田里远程送出。 */
        (event) => game.playerInteractions.nativeContact(event.from, loom, 'input') === true,
      ),
    );

    assert(loom.inputs.cotton > 0);
  },
);

test(
  'video cotton worker carries the harvest across the map before feeding the loom',
  /** 员工从本人背包搬到真实输入口，完成交付后继续返回割棉，不把工作动画当完成。 */ () => {
    const { game, events } = carryFixture();

    const definition = game.levelDefinition.jobs.find(
      /** 读取正式岗位的货源与目标约束，不手写另一个远程送货岗位。 */
      (job) => job.id === 'cotton-mower',
    );

    const worker = {
      ...definition,
      ...definition.spawnPoint,
      id: 'worker-cotton-mower',
      jobId: definition.id,
      inventory: [],
      speed: 9,
      capacity: 3,
      yaw: 0,
      task: null,
      path: [],
    };

    game.state.workers.push(worker);
    let carried = 0;
    let inputsBeforeArrival = null;

    for (let index = 0; index < 1400; index++) {
      game.update(0.05);
      carried = Math.max(carried, worker.inventory.length);

      if (worker.inventory.length && inputsBeforeArrival === null)
        inputsBeforeArrival = game.station('u140').inputs.cotton;
    }

    assert(carried >= 12, '员工必须可见背起批量棉花后再出发');
    assert.equal(worker.capacity, 30);
    assert.equal(inputsBeforeArrival, 0);

    const deliveries = events.filter(
      /** 独立送达事件只在本人到机器后真实扣背包、加原料时产生。 */
      (event) => event.type === 'worker-cotton-delivered',
    );

    assert(deliveries.length >= 12, '至少完成一批12件背棉交付');

    assert(
      deliveries.every(
        /** 逐件保留入口触发证据，不允许靠站在棉田遥加机器库存。 */
        (event) =>
          game.playerInteractions.nativeContact(event.from, game.station('u140'), 'input') === true,
      ),
    );

    assert(game.state.stats.harvested > 12, '送达之后必须继续回田收割');
  },
);
