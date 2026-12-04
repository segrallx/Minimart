import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game } from './Game.ts';
import { effectivePlayerSpeed } from '../cocos-first/assets/scripts/BalanceRules.ts';
import {
  createDefaultLevelDefinition,
  PRODUCTS,
} from '../cocos-first/assets/scripts/level/LevelDefaults.ts';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const pureRules = require('./helpers/unlock-editor-metadata.cjs');
const { buildUnlockEditorMetadata } = pureRules;

/** 为无 Editor 环境提供组件身份，实际场景与 Inspector 保存另经 Creator 验证。 */
class ComponentStub {}

/** 用类型身份区分作者设施列表。 */
class FacilityStub {}

/** 用类型身份区分作者地贴列表。 */
class PadStub {}

/** 用类型身份区分出生标记列表。 */
class SpawnStub {}

/** 用类型身份区分障碍列表。 */
class ObstacleStub {}

/** 用类型身份区分新任务作者列表，未配置任务的夹具必须仍返回空集合。 */
class DeliveryTaskStub {}

/** 用类型身份区分新点位作者列表，旧数据包夹具没有独立点位。 */
class InteractionPointStub {}

/** 用类型身份区分新区域作者列表，旧数据包夹具继续读取原始交互范围。 */
class InteractionAreaStub {}

/** 旧关夹具没有高台组件，保留新增作者类型身份而不替代实际编译方法。 */
class WalkableSurfaceStub {}

/** 旧关夹具没有祭祀流程，此类型只用于作者入口依赖边界。 */
class RitualStub {}

/** 旧关夹具没有分区院落，此类型避免加载无关的Creator资源创建逻辑。 */
class VideoCourtyardStub {}

/** 旧数据包没有经营风险组件，保留类型身份以验证默认配置不受影响。 */
class GameplayHazardsStub {}

/** 旧店夹具不含餐馆组件，只保留新作者类型身份，继续执行真实关卡编译逻辑。 */
class RestaurantStub {}

/** 旧店夹具不含医馆组件，仅隔离新增作者依赖，继续验证生产关卡编译与场景数据隔离。 */
class ClinicStub {}

/** 兼容作者组件中读取的节点坐标。 */
class VecStub {
  /** 保存向量值，不模拟引擎矩阵计算。 */
  constructor(x = 0, y = 0, z = 0) {
    Object.assign(this, { x, y, z });
  }
}

/** 本测试只要求单位差量序列化，完整矩阵行为由现有布局回归覆盖。 */
class MatStub {
  /** 此夹具仅包含单位设施差量，求逆结果继续保持单位矩阵。 */
  static invert(out, matrix) {
    return matrix;
  }

  /** 返回设施夹具提供的列主序值，保留真实编译器的单位矩阵筛选逻辑。 */
  static toArray(out, matrix) {
    return matrix;
  }
}

const roles = {
  Player: 0,
  CustomerReplacement: 2,
  CustomerExit: 3,
  InitialCustomer: 1,
  InitialCash: 4,
  Worker: 5,
};

/** 加载真实作者组件，仅替换引擎和组件类型，不重写编译逻辑。 */
function loadAuthoring() {
  const modules = new Map();

  /** 转译真实作者组件，新依赖与入口共享同一套组件身份。 */
  function loadModule(filename) {
    if (modules.has(filename)) return modules.get(filename);

    const exports = {};

    modules.set(filename, exports);

    const compiled = ts.transpileModule(
      readFileSync(
        new URL('../cocos-first/assets/scripts/authoring/' + filename + '.ts', import.meta.url),
        'utf8',
      ),
      {
        compilerOptions: {
          target: ts.ScriptTarget.ES2020,
          module: ts.ModuleKind.CommonJS,
          experimentalDecorators: true,
        },
      },
    );

    vm.runInNewContext(compiled.outputText, { exports, require: dependency });

    return exports;
  }

  const decorator =
    /** 装饰器只保留类与方法身份，序列化属性由真实 Creator 联调检查。 */
    () => {};

  /** 为真实作者组件提供引擎边界，经营与镜头规则仍加载生产源码。 */
  function dependency(path) {
    if (path === 'cc/env') return { EDITOR: true };

    if (path === 'cc')
      return {
        Component: ComponentStub,
        Vec3: VecStub,
        Mat4: MatStub,
        Node: class {},
        Camera: class {},
        JsonAsset: class {},
        CCString: String,
        /** 保留作者组件的数字枚举，不替代配置值。 */
        Enum(value) {
          return value;
        },
        _decorator: {
          ccclass: decorator,
          menu: decorator,
          property: decorator,
          executeInEditMode: decorator,
        },
      };

    if (path.includes('LevelDefaults')) return { createDefaultLevelDefinition, PRODUCTS };

    if (path === './BalanceAuthoring') return loadModule('BalanceAuthoring');

    if (path === '../BalanceRules' || path === '../runtime/PadFocusRules') return pureRules;

    if (path === './FacilityAuthoring') return { FacilityAuthoring: FacilityStub };

    if (path === './UnlockPadAuthoring')
      return { UnlockPadAuthoring: PadStub, UnlockPadKind: { Build: 0, Hire: 1 } };

    if (path === './SpawnMarker') return { SpawnMarker: SpawnStub, SpawnRole: roles };

    if (path === './ObstacleAuthoring') return { ObstacleAuthoring: ObstacleStub };

    if (path === './WalkableSurfaceAuthoring')
      return { WalkableSurfaceAuthoring: WalkableSurfaceStub };

    if (path === './RitualAuthoring') return { RitualAuthoring: RitualStub };

    if (path === './GameplayHazardsAuthoring')
      return { GameplayHazardsAuthoring: GameplayHazardsStub };

    if (path === './VideoCourtyardAuthoring')
      return { VideoCourtyardAuthoring: VideoCourtyardStub };

    if (path === './RestaurantAuthoring') return { RestaurantAuthoring: RestaurantStub };

    if (path === './ClinicAuthoring' || path === './ClinicAuthoring.ts')
      return { ClinicAuthoring: ClinicStub };

    if (path === './DeliveryTaskAuthoring') return { DeliveryTaskAuthoring: DeliveryTaskStub };

    if (path === './InteractionPointAuthoring')
      return { InteractionPointAuthoring: InteractionPointStub };

    if (path === './InteractionAreaAuthoring')
      return { InteractionAreaAuthoring: InteractionAreaStub };

    if (path === './StaticSourceAuthoring') return { StaticSourceAuthoring: class {} };

    if (path === './LevelEditorBuilder') return {};

    if (path === './UnlockEditorMetadata') return { buildUnlockEditorMetadata };

    if (path === '../runtime/ProgressionPlan')
      return require('./helpers/unlock-editor-metadata.cjs');

    throw new Error(path);
  }

  return { ...loadModule('LevelAuthoring'), ...loadModule('BalanceAuthoring') };
}

/** 建立最小真实用途节点；组件查找仍由被测代码按类型执行。 */
function editorNode(position, components = new Map()) {
  return {
    worldPosition: position,
    /** 单组件查询复用同一类型集合，未安装的新数值组件按真实旧场景返回空值。 */
    getComponent(Type) {
      return (components.get(Type) || [])[0] || null;
    },
    /** 返回指定组件列表，调用者仍执行自身的筛选、排序和校验。 */
    getComponentsInChildren(Type) {
      return components.get(Type) || [];
    },
  };
}

test(
  '旧普通第一店留空数据包时保留默认定义，返回的克隆相互独立',
  /** 防止新 Big 场景的配置污染旧场景或共享静态默认数据。 */
  () => {
    const { LevelAuthoring: Authoring } = loadAuthoring();
    const author = new Authoring();
    const first = author.getDefaultDefinition();
    const second = author.getDefaultDefinition();

    assert.equal(author.datasetRoot, 'mm');
    assert.equal(author.baseDefinition, null);
    first.stations[0].x += 100;
    assert.notEqual(first.stations[0].x, second.stations[0].x);
    assert.equal(second.id, createDefaultLevelDefinition().id);
  },
);

test(
  '解锁面板读取未保存的客流标记，元数据检查不依赖关卡编译或改写默认表',
  /** 场景前置暂时不合法时仍可打开面板修复；只读关联使用作者当前激活目标。 */
  () => {
    const { LevelAuthoring: Authoring } = loadAuthoring();
    const author = new Authoring();

    const components = new Map([
      [
        SpawnStub,
        [
          {
            role: roles.InitialCustomer,
            markerId: 'edited-slot',
            activationStage: 'chicken1',
            customerGroupId: '',
            node: { uuid: 'edited-node', name: '已编辑出生点' },
          },
        ],
      ],
    ]);

    author.node = editorNode({ x: 0, y: 0, z: 0 }, components);

    author.compile = /** 本接口禁止通过编译有效性来阻挡修复失效前置。 */ () => {
      throw new Error('Metadata inspection must not compile the level');
    };

    const metadata = JSON.parse(JSON.stringify(author.getUnlockEditorMetadata()));

    assert.deepEqual(metadata.customerSlots, [
      {
        id: 'edited-slot',
        stage: 'chicken1',
        customerGroupId: '',
        nodeUuid: 'edited-node',
        label: '已编辑出生点',
      },
    ]);

    assert.equal(metadata.tutorials.length, 15);
    assert.equal(author.getDefaultDefinition().customerActivationSlots[0].stage, 'tomatoShelf');
  },
);

test(
  '作者入口编译自定义教程镜头且画布坐标独立，恢复空方案保留原版入口',
  /** 真正编译组件字段，确保方案不是仅保留在编辑面板内的假设置。 */
  () => {
    const { LevelAuthoring: Authoring } = loadAuthoring();
    const author = new Authoring();

    author.node = editorNode({ x: 0, y: 0, z: 0 });
    const plan = JSON.parse(JSON.stringify(author.getUnlockEditorMetadata().originalPlan));

    plan.tasks.reverse();
    plan.name = '重排后的方案';
    author.progressionPlanJson = JSON.stringify(plan);
    author.editorLayoutJson = JSON.stringify({ positions: { tomato1: { x: 800, y: 300 } } });
    const compiled = JSON.parse(JSON.stringify(author.compile()));

    assert.deepEqual(compiled.progressionPlan, plan);
    assert.equal(Object.hasOwn(compiled, 'layout'), false);
    assert.equal(Object.hasOwn(compiled, 'editorLayoutJson'), false);

    assert.deepEqual(JSON.parse(JSON.stringify(author.getEditorLayout())), {
      positions: { tomato1: { x: 800, y: 300 } },
    });

    author.progressionPlanJson = '';
    assert.equal(author.compile().progressionPlan, null);
    author.progressionPlanJson = '{bad';
    assert.match(author.validate().join('\n'), /方案读取失败/);
  },
);

test(
  '新场景编译保留独立基础资源和非零出生高度，再覆盖作者地贴与导航编辑',
  /** 用不同设施和岗位 ID 验证没有回退旧关默认值，并检查原 JsonAsset 不被改写。 */
  () => {
    const { LevelAuthoring: Authoring } = loadAuthoring();
    const author = new Authoring();
    const defaults = createDefaultLevelDefinition();

    const fixture = {
      ...defaults,
      id: 'big-fixture',
      datasetRoot: 'mm/big-store1',
      stations: [{ ...defaults.stations[0], id: 'big-cashier', x: -24.48 }],
      stages: [
        {
          id: 'big-open',
          name: '新地贴',
          cost: 4,
          x: -20,
          z: 10,
          requires: [],
          stations: ['big-cashier'],
          nativeExtra: '保留原包字段',
          sectionGate: { sectionId: 4, expansionId: 1 },
        },
      ],
      jobs: [
        {
          id: 'big-worker',
          name: '新收银员',
          role: 'cashier',
          cost: 30,
          requires: [],
          x: -24,
          z: -10,
          products: ['tomato'],
          stations: ['big-cashier'],
        },
      ],
    };

    const snapshot = JSON.stringify(fixture);

    const facility = {
      stationId: 'big-cashier',
      node: editorNode({ x: 0, y: 0, z: 0 }),
      /** 默认单位差量不应产生多余设施覆盖矩阵。 */
      getDelta() {
        return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      },
    };

    const pads = [
      {
        kind: 0,
        key: 'big-open',
        unlockId: 'big-open',
        label: '作者修改',
        cost: 9,
        hasSectionGate: true,
        sectionGateSectionId: 4,
        sectionGateExpansionId: 2,
        prerequisites: [],
        stationIds: ['big-cashier'],
        originalNodeName: '原地贴',
        node: editorNode({ x: -21, y: 0.096, z: 11 }),
      },
      {
        kind: 1,
        key: 'job:big-worker',
        unlockId: 'big-worker',
        label: '作者收银员',
        cost: 40,
        prerequisites: [],
        stationIds: [],
        workerRole: 'cashier',
        node: editorNode({ x: -24, y: 0.08, z: 10 }),
      },
    ];

    const markers = [
      { role: roles.Player, index: 0, node: editorNode({ x: -42.9, y: 0.224, z: 49.7 }) },
      {
        role: roles.Worker,
        index: 1,
        markerId: 'big-worker',
        node: editorNode({ x: -25, y: 0.5, z: 20 }),
      },
    ];

    const components = new Map([
      [FacilityStub, [facility]],
      [PadStub, pads],
      [SpawnStub, markers],
    ]);

    author.baseDefinition = { json: fixture };
    author.datasetRoot = 'mm/big-store1';
    author.levelId = fixture.id;
    author.node = editorNode({ x: 0, y: 0, z: 0 }, components);

    author.minX = -100;
    author.maxX = 250;
    author.minZ = -300;
    author.maxZ = 100;
    const result = author.compile();

    assert.equal(result.id, 'big-fixture');
    assert.equal(result.datasetRoot, 'mm/big-store1');
    assert.equal(result.stations[0].id, 'big-cashier');
    assert.equal(result.stages[0].cost, 9);
    assert(Math.abs(result.stages[0].y - 0.016) < 1e-6);
    assert.equal(result.stages[0].nativeExtra, '保留原包字段');
    assert.equal(result.stages[0].sectionGate.expansionId, 2);
    assert.equal(result.jobs[0].cost, 40);
    assert.deepEqual(Array.from(result.jobs[0].stations), ['big-cashier']);
    assert.equal(result.playerSpawn.y, 0.224);
    assert.equal(result.jobs[0].spawnPoint.y, 0.5);
    assert.equal(result.navigation.bounds.maxX, 250);
    assert.equal(JSON.stringify(fixture), snapshot);
    pads[0].hasSectionGate = false;
    assert.equal(author.compile().stages[0].sectionGate, undefined);
  },
);

test(
  'Editor 任一前置保留 OR 语义，接受可绕开回边并拒绝真正死锁与失效引用',
  /** 新图的多入口不能误合并为 AND，也不能因一条可绕开的回边拒绝整关。 */
  () => {
    const { LevelAuthoring: Authoring } = loadAuthoring();
    const author = new Authoring();

    const pads = ['A', 'B', 'C'].map(
      /** 建立没有设施副作用的纯解锁节点，专门验证条件图。 */
      (id) => ({
        key: id,
        unlockId: id,
        kind: 0,
        label: id,
        cost: 1,
        stationIds: [],
        prerequisites: [],
        prerequisitesAny: [],
        node: editorNode({ x: 0, y: 0.08, z: 0 }),
      }),
    );

    const reference =
      /** 通过同一组件身份模拟 Inspector 中保存的普通 Node 引用。 */
      (pad) => ({
        /** 返回引用的原组件，真实校验器应检查它属于当前关卡。 */
        getComponent() {
          return pad;
        },
      });

    pads[0].prerequisitesAny = [reference(pads[1]), reference(pads[2])];
    pads[1].prerequisites = [reference(pads[0])];
    author.node = editorNode({}, new Map([[PadStub, pads]]));
    assert.deepEqual(Array.from(author.validate()), []);
    const result = author.compile();

    assert.deepEqual(Array.from(result.stages[0].requiresAny), ['B', 'C']);
    assert.deepEqual(Array.from(result.stages[1].requires), ['A']);
    pads[2].prerequisites = [reference(pads[1])];

    assert(
      author.validate().some(
        /** 没有任何可达入口时必须明确报告循环。 */
        (error) => error.includes('循环'),
      ),
    );

    pads[2].prerequisites = [];
    pads[0].prerequisites = [reference(pads[1])];
    assert(author.validate().length > 0, '任一前置不能绕过仍未完成的全部前置');
    pads[0].prerequisites = [];
    pads[0].prerequisitesAny = [reference({ ...pads[2] })];

    assert(
      author.validate().some(
        /** 同名的其他关卡组件不能冒充当前节点引用。 */
        (error) => error.includes('其他关卡'),
      ),
    );
  },
);

test(
  '真实数值作者组件编译商品价格与节点前置并由经营层执行速度升级',
  /** 覆盖作者组件到纯配置再到购买效果的完整链路，避免测试加载器伪造新业务模块。 */ () => {
    const { LevelAuthoring, BalanceAuthoring, BalanceUpgradeStep, BalanceProductPrice } =
      loadAuthoring();

    const author = new LevelAuthoring();
    const balance = new BalanceAuthoring();
    const components = new Map();
    const root = editorNode({ x: 0, y: 0, z: 0 }, components);

    const padNode = {
      isValid: true,
      uuid: 'shelf-native-node',
      parent: root,
      worldPosition: { x: 2, y: 0.08, z: -4 },
      /** 前置引用通过当前场景的同一个组件类型解析。 */
      getComponent(Type) {
        return Type === PadStub ? pad : null;
      },
    };

    const pad = Object.assign(new PadStub(), {
      unlockId: 'tomatoShelf',
      key: 'tomatoShelf',
      label: '货架',
      cost: 3,
      kind: 0,
      prerequisites: [],
      prerequisitesAny: [],
      stationIds: [],
      hasSectionGate: false,
      originalNodeName: '',
      node: padNode,
      focusOverride: false,
    });

    const step = new BalanceUpgradeStep();

    Object.assign(step, { value: 27, cost: 15, prerequisites: [padNode] });
    components.set(PadStub, [pad]);
    components.set(BalanceAuthoring, [balance]);
    author.node = root;
    balance.node = root;
    balance.overridePlayerBaseSpeed = true;
    balance.playerBaseSpeed = 24;
    balance.speedTrackMode = 1;
    balance.speedLevels = [step];

    balance.productPrices = [
      Object.assign(new BalanceProductPrice(), { productId: 'tomato', price: 5 }),
    ];

    const compiled = JSON.parse(JSON.stringify(author.compile()));
    const game = new Game({ levelDefinition: compiled });

    assert.equal(game.product('tomato').price, 5);
    assert.equal(effectivePlayerSpeed(game), 24);

    const speed = game.upgrades.find(
      /** 当前未完成建设时必须锁住购买入口。 */ (option) => option.id === 'speed',
    );

    assert.equal(speed.available, false);
    assert.deepEqual(compiled.balance.player.speed.levels[0].requires, ['tomatoShelf']);
    game.state.unlockedStages.push('tomatoShelf');
    game.state.money = 15;
    assert.equal(game.upgrade('speed'), true);
    assert.equal(effectivePlayerSpeed(game), 27);
    assert.equal(game.state.money, 0);
  },
);
