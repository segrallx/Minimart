import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { Game, createDefaultLevelDefinition, resolveLevelDefinition } from './Game.ts';
import { transformLogicalPoint } from '../cocos-first/assets/scripts/level/LevelDefinition.ts';

const fixture = /** 读取已保存的 Editor 验证数据，确保测试使用实际编辑结果。 */ (name) =>
  JSON.parse(fs.readFileSync(new URL('../fidelity-audit/editor/' + name, import.meta.url), 'utf8'));

const close = /** 以浮点容差比较参数，避免坐标运算舍入造成误报。 */ (a, b) =>
  assert(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

const point = /** 逐轴验证逻辑平面坐标，检查编辑数据是否传入运行时。 */ (a, b) => {
  close(a.x, b.x);
  close(a.z, b.z);
};

test(
  'the actual saved Editor scene definition is consumed by the engine-independent Game',
  /** 验证真实保存的场景定义驱动无引擎模拟，并保留设施、岗位和镜头配置。 */ () => {
    const definition = fixture('final-authored-definition.json').data,
      g = new Game({ levelDefinition: definition });

    assert.equal(g.levelDefinition.stages.length, 34);
    assert.equal(g.state.stations.length, 31);
    assert.equal(g.levelDefinition.jobs.length, 6);
    point(g.state.player, definition.playerSpawn);
    assert.deepEqual(g.levelDefinition.camera, definition.camera);
    assert.equal(g.levelDefinition.transformsApplied, true);

    assert(
      !fs
        .readFileSync(new URL('../cocos-first/assets/scripts/Game.ts', import.meta.url), 'utf8')
        .includes("from 'cc'"),
    );
  },
);

test(
  [
    'real Editor pad dependency/cost and facility rotation alter actual ',
    'gameplay and slot coordinates',
  ].join(''),
  /** 验证 Editor 修改的价格、依赖和设施旋转会改变支付链及真实补货交互。 */ () => {
    const definition = fixture('editor-authoring-verification.json').edited,
      g = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } }),
      base = createDefaultLevelDefinition();

    point(g.state.player, definition.playerSpawn);

    const tomato = g.expansions.find(
      /** 定位被编辑的番茄地贴，以校验价格和前置依赖。 */ (p) => p.id === 'tomato1',
    );

    assert.equal(tomato.cost, 7);
    assert.deepEqual(tomato.requires, ['cashierA']);
    g.state.money = 11;
    assert(g.unlock('cashierA'));
    assert(g.unlock('tomato1'));
    assert.equal(g.state.money, 0);
    assert(!g.station('tomatoShelf').active, 'the Editor removed this prerequisite');

    const matrix = definition.facilityTransforms.tomatoShelf,
      original = base.stations.find(
        /** 定位默认货架，为设施变换后的交互点提供原始坐标。 */ (s) => s.id === 'tomatoShelf',
      ),
      station = g.station('tomatoShelf');

    assert(matrix);
    point(station, transformLogicalPoint(matrix, original));
    point(station.usePoint, transformLogicalPoint(matrix, original.usePoint));
    point(station.customerSlots[0], transformLogicalPoint(matrix, original.customerSlots[0]));
    station.active = true;
    g.state.player.x = station.usePoint.x;
    g.state.player.z = station.usePoint.z;
    g.state.player.inventory = ['tomato'];

    const action = g
      ._actions(g.state.player)
      .find(
        /** 寻找移动后货架的补货动作，验证交互使用编辑后的坐标。 */ (a) =>
          a.s.id === 'tomatoShelf' && a.kind === 'stock',
      );

    assert(action?.can);
    g._act(g.state.player, action);
    assert.equal(station.stock, 1, 'the moved pickup interaction actually operates');
  },
);

test(
  'real Editor customer spawns/exits, employee spawn and camera survive into runtime data',
  /** 验证顾客入口出口、员工出生点和镜头配置完整进入模拟数据。 */ () => {
    const definition = fixture('editor-spawns-camera-verification.json').edited,
      g = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

    g._random = /** 固定随机选择到首个入口，使出生点验证可重复。 */ () => 0;
    const c = g._spawnCustomer();

    point(c, definition.customerSpawns[0]);
    point(g._exitPoint({ ...c, ...definition.customerExits[0] }), definition.customerExits[0]);
    assert(g._applyHire('shelfA'));

    point(
      g.state.workers.at(-1),
      definition.jobs.find(/** 定位补货岗位，以核对员工实际出生点。 */ (j) => j.id === 'shelfA')
        .spawnPoint,
    );

    assert.deepEqual(g.levelDefinition.camera, definition.camera);
    g.state.unlockedStages = ['tomatoShelf'];
    g.station('tomatoShelf').active = true;
    g.state.customers = [];
    g.config.maxCustomers = null;
    g._updateCustomerPopulation();
    point(g.state.customers[0], definition.customerActivationSlots[0].initialPosition);
  },
);

test(
  [
    'a different facility count and pad membership load against current ',
    'authored layout while preserving stock and progress',
  ].join(''),
  /** 验证设施数量和地贴成员变化后，旧存档保留库存进度并采用新布局。 */ () => {
    const base = createDefaultLevelDefinition(),
      station = base.stations.find(
        /** 提取单设施关卡所需的番茄地定义，隔离成员映射行为。 */ (s) => s.id === 'tomato1',
      );

    const definition = {
      id: 'small-authored-level',
      playerSpawn: { x: 0, z: -55 },
      initialCash: [],
      stations: [station],
      jobs: [],
      stages: [
        {
          id: 'open-crop',
          name: 'Custom crop',
          cost: 1,
          x: 0,
          z: -50,
          stations: ['tomato1'],
          requires: [],
        },
      ],
      customerActivationSlots: [],
      completionStageId: 'open-crop',
    };

    const g = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

    assert.equal(g.state.stations.length, 1);
    point(g.state.player, definition.playerSpawn);
    g.state.money = 1;
    assert(g.unlock('open-crop'));
    g.station('tomato1').stock = 2;
    g.state.player.inventory = ['tomato'];
    const save = g.serialize();

    const moved = {
      ...definition,
      stations: [{ ...station, x: station.x + 10, z: station.z - 4 }],
      stages: [{ ...definition.stages[0], cost: 3, x: 8, z: -48 }],
    };

    const restored = new Game({ levelDefinition: moved, config: { maxCustomers: 0 } });

    assert(restored.load(save));

    assert.equal(
      restored.station('tomato1').active,
      true,
      'activation uses stage.stations membership, not matching ids',
    );

    assert.equal(restored.station('tomato1').stock, 2);
    assert.deepEqual(restored.state.player.inventory, ['tomato']);
    point(restored.station('tomato1'), { x: station.x + 10, z: station.z - 4 });

    point(restored.station('tomato1').usePoint, {
      x: station.usePoint.x + 10,
      z: station.usePoint.z - 4,
    });

    assert.equal(restored.expansions[0].cost, 3);
    assert(restored.state.completed);
  },
);

test(
  [
    'changed geometry rebinds worker deliveries and paths instead of ',
    'operating at old coordinates',
  ].join(''),
  /** 验证布局变化会重新绑定员工取货、送货目标与路径，避免沿用旧坐标。 */ () => {
    const base = createDefaultLevelDefinition();

    base.initialUnlockedStages = base.stages.map(
      /** 提取所有地贴标识以构造已完全解锁的布局基线。 */ (s) => s.id,
    );

    const g = new Game({ levelDefinition: base, config: { maxCustomers: 0 } });

    g._applyHire('shelfA');

    const w = g.state.workers[0],
      source = g.station('tomato1'),
      dest = g.station('tomatoShelf');

    w.inventory = ['tomato'];

    w.task = {
      phase: 'fetch',
      source: source.id,
      dest: dest.id,
      product: 'tomato',
      point: { ...source.usePoint },
      delivery: { ...dest.usePoint },
    };

    w.delivery = { id: dest.id, point: { ...dest.usePoint } };
    w.target = { ...source.usePoint };
    w.path = [{ ...source.usePoint }];
    const save = g.serialize();
    const changed = createDefaultLevelDefinition();

    changed.initialUnlockedStages = [...base.initialUnlockedStages];

    changed.stations.find(
      /** 定位取货设施并施加位移，检验存档任务目标是否重绑定。 */ (s) => s.id === 'tomato1',
    ).x += 10;

    changed.stations.find(
      /** 定位送货货架并施加不同位移，检验交付点是否独立重绑定。 */ (s) => s.id === 'tomatoShelf',
    ).x += 20;

    const resumed = new Game({ levelDefinition: changed, config: { maxCustomers: 0 } });

    assert(resumed.load(save));
    const worker = resumed.state.workers[0];

    assert.equal(worker.inventory.length, 1);
    point(worker.task.point, resumed.station('tomato1').usePoint);
    point(worker.delivery.point, resumed.station('tomatoShelf').usePoint);
    assert(worker.path.length);

    assert(
      Math.hypot(worker.target.x - source.usePoint.x, worker.target.z - source.usePoint.z) > 5,
    );
  },
);

test(
  'authored full transforms rotate cash pickup zones and the stack direction exactly once',
  /** 验证完整变换只应用一次，并同时旋转现金触发区与堆叠方向。 */ () => {
    const base = createDefaultLevelDefinition(),
      cashier = base.stations.find(
        /** 定位默认收银台，作为完整矩阵变换的原始设施。 */ (s) => s.id === 'cashierA',
      );

    const matrix = [2, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 20, 0, -10, 1];

    const g = new Game({
        levelDefinition: { facilityTransforms: { cashierA: matrix } },
        config: { maxCustomers: 0 },
      }),
      s = g.station('cashierA');

    const center = transformLogicalPoint(matrix, { x: 1.75, y: 0, z: -4 });

    assert(g._insideCashPickupTrigger(center, 'cashierA'));
    assert(!g._insideCashPickupTrigger({ x: center.x + 100, z: center.z }, 'cashierA'));
    close(s.cashStackStep.y, 0);
    close(s.cashStackStep.z, -0.18);
    g._spawnCash(11, s);

    const first = g.state.cashPickups[0],
      next = g.state.cashPickups[10];

    close(next.x - first.x, s.cashStackStep.x);
    close(next.y - first.y, s.cashStackStep.y);
    close(next.z - first.z, s.cashStackStep.z);

    const resolved = resolveLevelDefinition({ facilityTransforms: { cashierA: matrix } }),
      again = new Game({ levelDefinition: resolved });

    point(again.station('cashierA'), s);
  },
);

test(
  'paid progress survives a lower authored cost and opens without charging another coin',
  /** 验证编辑成本降低后已付款进度不丢失，且无需重复扣款即可解锁。 */ () => {
    const g = new Game({ config: { maxCustomers: 0 } });

    g.state.expansionPaid = { cashierA: 3 };

    const saved = g.serialize(),
      definition = createDefaultLevelDefinition();

    definition.stages[0].cost = 2;
    const resumed = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

    assert(resumed.load(saved));
    assert.equal(resumed.expansions[0].remaining, 0);
    resumed.teleport(definition.stages[0].x, definition.stages[0].z);

    for (let i = 0; i < 12; i++) resumed.update(0.05);

    assert(resumed.station('cashierA').active);
    assert.equal(resumed.state.money, 0);
  },
);

test(
  'an independently authored cashier spawn walks to its work point before serving',
  /** 验证独立编辑的收银员出生点生效，并在到达工作点之前禁止服务。 */ () => {
    const definition = createDefaultLevelDefinition();

    definition.initialUnlockedStages = ['cashierA'];

    definition.jobs.find(
      /** 定位收银岗位以单独修改出生点，避免工作点随之移动。 */ (j) => j.id === 'cashierA',
    ).spawnPoint = { x: 5, z: -20 };

    const g = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

    g._applyHire('cashierA');
    const w = g.state.workers[0];

    point(w, { x: 5, z: -20 });
    g._updateWorkers(0.1);
    close(Math.hypot(w.x - 5, w.z + 20), 0.9);
    assert.equal(w.working, false);
    assert(!('capacity' in w));
    assert(!('speed' in w));
  },
);

test(
  'unknown dependencies and cycles fail authoring validation with useful errors',
  /** 验证未知依赖与依赖环均阻止关卡加载，并返回可诊断的错误。 */ () => {
    const d = createDefaultLevelDefinition();

    d.stages[0].requires = ['missing-stage'];

    assert.throws(
      /** 尝试加载包含不存在前置地贴的定义，触发未知依赖错误。 */ () =>
        new Game({ levelDefinition: d }),
      /Unknown prerequisite/,
    );

    d.stages[0].requires = ['tomatoShelf'];

    assert.throws(
      /** 尝试加载含循环依赖的定义，触发环检测错误。 */ () => new Game({ levelDefinition: d }),
      /Cyclic/,
    );
  },
);
