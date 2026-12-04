import type { GroundSurface } from '../simulation/GroundSurfaceSystem.ts';
import type { RestaurantDefinition } from '../simulation/RestaurantSystem.ts';
import type { ClinicDefinition } from '../simulation/ClinicSystem.ts';
import { validateRitualDefinition } from '../simulation/RitualSystem.ts';
import type { RitualDefinition } from '../simulation/RitualSystem.ts';
import {
  WORKER_FATIGUE_DEFAULTS,
  validateWorkerFatigueDefinition,
} from '../simulation/WorkerFatigueSystem.ts';
import type { WorkerFatigueDefinition } from '../simulation/WorkerFatigueSystem.ts';
import { validateCarryDecayDefinition } from '../simulation/CarryDecaySystem.ts';
import type { CarryDecayDefinition } from '../simulation/CarryDecaySystem.ts';
import { validateThiefDefinition } from '../simulation/ThiefSystem.ts';
import type { ThiefDefinition } from '../simulation/ThiefSystem.ts';
import { copy } from '../simulation/SimulationMath.ts';
import type { Point, ProductCatalog, Slot, Station } from '../simulation/SimulationTypes.ts';
import { createDefaultLevelDefinition, PRODUCTS } from './LevelDefaults.ts';
import type { AuthoredProgressionPlan } from '../runtime/ProgressionPlan.ts';
import type { NativeInteractionStation } from '../simulation/InteractionTriggerData.ts';
import { validateBalanceDefinition } from '../BalanceRules.ts';
import type { BalanceDefinition } from '../BalanceRules.ts';

/** 原版大店通过分区中已解锁地块的最大扩张序号控制地贴锁。 */
export interface SectionGate {
  sectionId: number;
  expansionId: number;
}

export interface SectionTile extends SectionGate {
  id: string;
  initiallyUnlocked: boolean;
  unlockedBy: string[];
}

export interface UnlockDefinition extends Point {
  id: string;
  name: string;
  cost: number;
  stations: string[];
  requires: string[];
  /** 激活事件来源为或关系；同时仍须满足 requires 中全部额外门槛。 */
  requiresAny?: string[];
  /** 原激活来源完成后等待的模拟秒数；缺省来源立即显露，多个来源仍保持或关系。 */
  requiresAnyDelays?: Record<string, number>;
  sectionGate?: SectionGate;
  nodeName?: string;
}

export interface WorkerJobDefinition extends Point {
  id: string;
  name: string;
  role:
    | 'cashier'
    | 'shelf'
    | 'feed'
    | 'mower'
    | 'chef'
    | 'porter'
    | 'waiter'
    | 'clinic-receptionist'
    | 'clinic-nurse'
    | 'clinic-housekeeper';
  /** 综合搬运岗位同时服务显式目标中的工厂输入；缺省时保持旧岗位职责。 */
  includeFactoryInputs?: boolean;
  cost: number;
  requires: string[];
  /** 任一来源完成即可显露岗位地贴，额外依赖仍由 requires 限制。 */
  requiresAny?: string[];
  /** 仅对明确配置的原激活来源延迟开放，不能把其他招聘统一延时。 */
  requiresAnyDelays?: Record<string, number>;
  sectionGate?: SectionGate;
  nodeName?: string;
  spawnPoint?: Point;
  products?: string[];
  stations?: string[];
  /** 原岗位显式货源；存在时优先于分区限制，允许原版的跨分区供料。 */
  sourceStations?: string[];
  /** 原岗位显式目标，优先于 stations 兼容字段及分区回退。 */
  targetStations?: string[];
  /** 使用原 Animator 资源决定员工外观，避免从厨师或饲养岗位名称猜模型。 */
  visualRole?: 'worker1' | 'worker2' | 'worker3' | 'worker4';
  /** 显式绑定收银台，省略时兼容旧关卡使用岗位标识查找柜台。 */
  cashierStationId?: string;
  /** 配置后仅处理本分区的货源和目标；省略时沿用旧关卡全店范围。 */
  sectionId?: string;
}

export interface PopulationSlot {
  id: string;
  stage: string;
  initialPosition: Point;
  /** 自定义分区客流继承同一人口槽的商品范围、出入口和收银台。 */
  customerGroupId?: string;
  originalName?: string;
  componentId?: number;
}

export interface CashNote extends Point {
  id: string;
  value: number;
}

export interface Obstacle {
  /** 未开放区域不参与寻路，解锁时与原生地面和建筑同时启用。 */
  enabledAfterStage?: string;
  /** 对应扩张完成后移除分隔墙碰撞，与原生作者墙的显隐一致。 */
  disabledAfterStage?: string;
  id: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export interface NavigationDefinition {
  bounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  };
  obstacles: Obstacle[];
}

export interface CameraDefinition {
  /** 全院取景包含可编辑标志建筑，不把可走范围当作画面边界。 */
  overviewBounds?: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    minY?: number;
    maxY?: number;
  };
  offset: {
    x: number;
    y: number;
    z: number;
  };
  orthoHeight: number;
  [cameraOption: string]: unknown;
}

export type StationDefinition = Station;

/** 按原需求组引用顺序保存的订单；types 使用 APK 商品枚举，不能按组件编号排序。 */
export interface AuthoredCustomerDemand {
  id: string | number;
  types: number[];
  required: number[];
}

/** 原版顾客管理器的订单池及索引边界，省略时完整沿用普通店的旧配置。 */
export interface CustomerDemandDefinition {
  /** 由实际原生分支决定是否跳过场景内的序列化需求表。 */
  mode?: 'scripted' | 'procedural';
  orders: AuthoredCustomerDemand[];
  /** 显式指定开局前几位顾客的订单，按实际分配次数消费；结束后恢复本关正常需求。 */
  openingOrders?: AuthoredCustomerDemand[];
  productTypes: Record<number, string>;
  basicDemandUpToIndex?: number;
  startProceduralFromIndex?: number;
  startCodeProceduralFromIndex?: number;
  maxUnachievablePressure?: number;
}

/** 自定义关卡的分区客群；跨区购物仍回到出生客群绑定的收银台整单付款。 */
export interface CustomerGroupDefinition {
  id: string;
  products: string[];
  cashierStationId: string;
  requires?: string[];
  mixedAfter?: string;
  mixedProducts?: string[];
  mixedChance?: number;
  spawnPoint?: Point;
  exitPoint?: Point;
}

/** 将原版同一套升级算法绑定到当前店铺的真实设施和激活地贴。 */
export interface UpgradeDefinition {
  factories: Array<{ stationId: string; stageId: string }>;
  workers: string[];
  playerPrices?: number[];
}

/** Cocos 列主序世界矩阵：将原版渲染坐标 (x,y,-logicalZ) 转为编辑后的渲染坐标。 */
export type FacilityTransform = number[];

/** 自定义关卡的实物交付点；坐标由 Creator 作者节点编译，任务完成可解锁建设阶段。 */
export interface DeliveryTaskDefinition extends Point {
  id: string;
  name: string;
  product: string;
  amount: number;
  radius?: number;
  requires: string[];
  unlocks?: string[];
  reward?: number;
  requiredForCompletion?: boolean;
}

export interface LevelDefinition {
  /** 广告经营循环在扩张后继续，不弹出普通超市通关面板。 */
  continuousOperation?: boolean;
  /** 原生石台和阶梯顶面，未声明的旧关不改变角色高度。 */
  walkableSurfaces?: GroundSurface[];
  /** 仅视频关启用祭祀加工与金棺运输，旧关继续使用顾客经营。 */
  ritual?: RitualDefinition;
  /** 员工统一按完整循环休息和收薪，视频派生章节默认继承，显式false关闭。 */
  workerFatigue?: WorkerFatigueDefinition | false;
  /** 玩家货物和金币使用各自获得时间，超时警告后真实掉落损失。 */
  carryDecay?: CarryDecayDefinition | false;
  /** 门口小偷的路线与行为配置，旧还原关未声明时不新增敌人。 */
  thief?: ThiefDefinition | false;
  /** 第二章独立启用双料备餐、堂食和清理，其他关卡保持原经营规则。 */
  restaurant?: RestaurantDefinition;
  /** 第三章六房医馆独立接诊，疗养由玩家床侧停留推进并共享本关存档。 */
  clinic?: ClinicDefinition;
  /** 单节点的出现和解锁镜头覆盖；缺省节点继续沿用该店原有规则。 */
  padFocus?: Record<string, { appear: boolean; unlock: boolean }>;
  /** Creator 数值作者组件的稀疏覆盖，与各关原始配置分开保存。 */
  balance?: BalanceDefinition;
  deliveryTasks?: DeliveryTaskDefinition[];
  customerGroups?: CustomerGroupDefinition[];
  /** 自定义关卡直接发到钱包的开局本金；省略时旧关仍从零开始收取场景纸钞。 */
  startingMoney?: number;
  id: string;
  /** 留空时完整沿用 APK 原版教程与镜头；自定义方案仅对当前小店生效。 */
  progressionPlan?: AuthoredProgressionPlan | null;
  /** 原始模型和交互资源的数据根；旧关省略时继续使用 mm。 */
  datasetRoot?: string;
  /** 新关卡按各自原 Mat 保存触发几何，同名设施不会跨店复用另一张场景的盒。 */
  interactionAreas?: Record<string, NativeInteractionStation>;
  /** 独立店铺的完整商品目录；省略时保留旧店七种商品与价格。 */
  productCatalog?: ProductCatalog;
  customerDemand?: CustomerDemandDefinition;
  upgradeRules?: UpgradeDefinition;
  sectionTiles?: SectionTile[];
  sectionNames?: Record<number, string>;
  cameraHighlights?: Record<
    string,
    Array<{
      kind: 'pad' | 'worker' | 'facility' | 'landmark';
      id: string;
    }>
  >;
  cameraLandmarks?: Record<string, Point>;
  playerSpawn: Point;
  initialCash: CashNote[];
  stages: UnlockDefinition[];
  jobs: WorkerJobDefinition[];
  stations: StationDefinition[];
  customerSpawns: Point[];
  customerExits: Point[];
  customerActivationSlots: PopulationSlot[];
  initialUnlockedStages: string[];
  /** 已合并或退役的旧阶段标识，仅用于兼容历史存档读档，不再作为场景地贴出现。 */
  retiredStageIds?: string[];
  /** 当前版本暂停使用的旧岗位，只兼容并迁出旧档员工，不创建招聘地贴或自动退款。 */
  retiredJobIds?: string[];
  facilityTransforms: Record<string, FacilityTransform>;
  navigation: NavigationDefinition;
  camera?: CameraDefinition;
  completionStageId?: string;
  /** 原进度分母包含全部建设和招聘地贴时，完成它们才达成百分之百。 */
  completionAllPads?: boolean;
  simulation?: Record<string, number | null>;
  /** 解析标记用于避免已解析数据再次传入时重复应用设施变换。 */
  transformsApplied?: boolean;
}

/** 传入数组整体替换对应默认数组；省略数组时使用原版 APK 数据。 */
export type LevelDefinitionInput = Omit<Partial<LevelDefinition>, 'stations' | 'navigation'> & {
  stations?: Array<
    Partial<StationDefinition> & {
      id: string;
    }
  >;
  navigation?: Omit<Partial<NavigationDefinition>, 'bounds'> & {
    bounds?: Partial<NavigationDefinition['bounds']>;
  };
};

export { createDefaultLevelDefinition };

/** 按 Cocos 列主序矩阵转换渲染坐标，并处理非仿射矩阵的齐次除法。 */
export function transformRenderPoint(matrix: FacilityTransform, point: number[]): number[] {
  const [x, y, z] = point;
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  const divisor = w || 1;

  return [
    (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / divisor,
    (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / divisor,
    (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) / divisor,
  ];
}

/** 转换逻辑坐标与渲染坐标的 Z 轴方向，保留点的其他字段并同步槽位渲染位置。 */
export function transformLogicalPoint<T extends Point>(matrix: FacilityTransform, point: T): T {
  const p = transformRenderPoint(matrix, [point.x, point.y || 0, -point.z]);

  const result: T = {
    ...point,
    x: p[0],
    y: p[1],
    z: -p[2],
  };

  const slot = result as T & Slot;

  if (slot.position) slot.position = transformRenderPoint(matrix, slot.position);

  return result;
}

/** 将逻辑坐标位移编码为渲染矩阵，逻辑 Z 轴在渲染空间反向。 */
function translationMatrix(x: number, y: number, logicalZ: number): FacilityTransform {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, -logicalZ, 1];
}

/** 将设施和继承槽位变换到编辑位置；显式覆盖的独立槽位保持其编辑结果。 */
function transformStation(
  base: StationDefinition | undefined,
  override: Partial<StationDefinition>,
  matrix?: FacilityTransform,
): StationDefinition {
  const result = { ...copy(base || {}), ...copy(override) } as StationDefinition;

  if (!matrix) {
    delete result.__explicitMatrix;

    return result;
  }

  const explicitMatrix = !!(override as any).__explicitMatrix;

  const source = explicitMatrix
    ? result
    : {
        ...result,
        x: base?.x || 0,
        y: base?.y || 0,
        z: base?.z || 0,
      };

  const center = transformLogicalPoint(matrix, source);

  result.x = center.x;
  result.y = center.y;
  result.z = center.z;

  for (const key of [
    'usePoint',
    'customerPoint',
    'inputPoint',
    'outputPoint',
    'queueEntryPoint',
    'staffPoint',
    'cashPoint',
    'cashApproachPoint',
  ]) {
    if (
      !result[key] ||
      (!explicitMatrix &&
        override[key] !== undefined &&
        JSON.stringify(override[key]) !== JSON.stringify(base?.[key]))
    )
      continue;

    result[key] = transformLogicalPoint(matrix, result[key]);
  }

  for (const key of [
    'customerSlots',
    'inputSlots',
    'outputSlots',
    'queueSlots',
    'cashOutputSlots',
    'lookAtPoints',
    'cashPickupArea',
    'shelfServiceEdge',
    'cropPatches',
    'navigationAccessPoints',
  ]) {
    if (
      !Array.isArray(result[key]) ||
      (!explicitMatrix &&
        override[key] !== undefined &&
        JSON.stringify(override[key]) !== JSON.stringify(base?.[key]))
    )
      continue;

    result[key] = result[key].map(
      /** 将设施附属槽位一并转换到编辑后的世界位置。 */ (point: Point) =>
        transformLogicalPoint(matrix, point),
    );
  }

  const corners = [-1, 1].flatMap(
    /** 展开包围盒横向两个边界以重算变换后占地。 */ (x) =>
      [-1, 1].map(
        /** 将横向边界与纵向边界组合成四个世界角点。 */ (z) =>
          transformLogicalPoint(matrix, {
            x: source.x + (x * result.width) / 2,
            y: source.y || 0,
            z: source.z + (z * result.depth) / 2,
          }),
      ),
  );

  result.width =
    Math.max(...corners.map(/** 提取横坐标计算变换后的右边界。 */ (p) => p.x)) -
    Math.min(...corners.map(/** 提取横坐标计算变换后的左边界。 */ (p) => p.x));

  result.depth =
    Math.max(...corners.map(/** 提取纵坐标计算变换后的远边界。 */ (p) => p.z)) -
    Math.min(...corners.map(/** 提取纵坐标计算变换后的近边界。 */ (p) => p.z));

  if (result.navigationObstacles) {
    result.navigationObstacles = result.navigationObstacles.map(
      /** 编辑器移动或旋转设施时，分别变换原导航盒，不能把偏移盒扩成设施中心大矩形。 */ (
        rectangle,
      ) => {
        const points = [
          { x: rectangle.x1, z: rectangle.z1 },
          { x: rectangle.x1, z: rectangle.z2 },
          { x: rectangle.x2, z: rectangle.z1 },
          { x: rectangle.x2, z: rectangle.z2 },
        ].map(
          /** 原盒四角在设施增量矩阵中与模型一起移动。 */ (point) =>
            transformLogicalPoint(matrix, point),
        );

        return {
          ...rectangle,
          x1: Math.min(...points.map(/** 取变换后横轴最小边界。 */ (point) => point.x)),
          z1: Math.min(...points.map(/** 取变换后纵轴最小边界。 */ (point) => point.z)),
          x2: Math.max(...points.map(/** 取变换后横轴最大边界。 */ (point) => point.x)),
          z2: Math.max(...points.map(/** 取变换后纵轴最大边界。 */ (point) => point.z)),
        };
      },
    );
  }

  const step = transformRenderPoint(matrix, [0, 0.18, 0]);
  const origin = transformRenderPoint(matrix, [0, 0, 0]);

  result.cashStackStep = {
    x: step[0] - origin[0],
    y: step[1] - origin[1],
    z: -(step[2] - origin[2]),
  };

  delete result.__explicitMatrix;

  return result;
}

/** 新视频派生章节自动继承共享工资循环；已解析作者数据也须经过此默认继承。 */
function inheritWorkerFatigue(level: LevelDefinition): void {
  if (
    level.workerFatigue === undefined &&
    (level.datasetRoot === 'mm/unity-egypt1201-video' ||
      !!level.datasetRoot?.startsWith('mm/unity-egypt1201-video-'))
  )
    level.workerFatigue = copy(WORKER_FATIGUE_DEFAULTS);
}

/** 合并关卡覆盖并只应用一次设施变换，最后校验可运行性；已解析数据仅复制。 */
export function resolveLevelDefinition(input: LevelDefinitionInput | null = null): LevelDefinition {
  if (input?.transformsApplied) {
    const resolved = copy(input) as LevelDefinition;

    inheritWorkerFatigue(resolved);
    validateLevelDefinition(resolved);

    return resolved;
  }

  const defaults = createDefaultLevelDefinition();
  const supplied = copy(input || {});
  const result = { ...defaults, ...supplied } as LevelDefinition;

  result.navigation = {
    ...defaults.navigation,
    ...supplied.navigation,
    bounds: { ...defaults.navigation.bounds, ...supplied.navigation?.bounds },
  };

  result.facilityTransforms = copy(supplied.facilityTransforms || {});
  const overrides = supplied.stations || defaults.stations;

  result.stations = overrides.map(
    /** 逐个合并设施默认参数和编辑覆盖，并应用一次世界变换。 */ (override) => {
      const base = defaults.stations.find(
        /** 查找同标识的原版设施，补齐未编辑的参数。 */ (station) => station.id === override.id,
      );

      let matrix = result.facilityTransforms[override.id];

      if (
        matrix &&
        (matrix.length !== 16 ||
          matrix.some(
            /** 拒绝矩阵中的非有限数，避免坐标传播为无效值。 */ (value) => !Number.isFinite(value),
          ))
      ) {
        throw new Error(`Facility ${override.id} requires a finite column-major 4x4 matrix`);
      }

      const moved =
        base &&
        ((override.x ?? base.x) !== base.x ||
          (override.z ?? base.z) !== base.z ||
          (override.y ?? base.y ?? 0) !== (base.y || 0));

      if (!matrix && moved) {
        matrix = translationMatrix(
          (override.x ?? base.x) - base.x,
          (override.y ?? base.y ?? 0) - (base.y || 0),
          (override.z ?? base.z) - base.z,
        );

        result.facilityTransforms[override.id] = matrix;
      }

      return transformStation(
        base,
        { ...override, __explicitMatrix: !!supplied.facilityTransforms?.[override.id] },
        matrix,
      );
    },
  );

  result.completionStageId = supplied.completionAllPads
    ? supplied.completionStageId
    : (supplied.completionStageId ?? defaults.completionStageId ?? 'nextMart');

  inheritWorkerFatigue(result);

  result.transformsApplied = true;
  validateLevelDefinition(result);

  return result;
}

/** 拒绝重复标识、无效边界与费用、缺失依赖及循环解锁链，保证编辑关卡可运行。 */
export function validateLevelDefinition(level: LevelDefinition): void {
  if (level.ritual) validateRitualDefinition(level.ritual);

  if (level.workerFatigue) validateWorkerFatigueDefinition(level.workerFatigue);

  if (level.carryDecay) validateCarryDecayDefinition(level.carryDecay);

  if (level.thief) validateThiefDefinition(level.thief);

  const balanceErrors = validateBalanceDefinition(level.balance, level);

  if (balanceErrors.length) throw new Error(`经营数值配置错误：\n${balanceErrors.join('\n')}`);

  if (level.padFocus !== undefined) {
    if (!level.padFocus || typeof level.padFocus !== 'object' || Array.isArray(level.padFocus))
      throw new Error('节点镜头配置必须是对象');

    const focusKeys = new Set([
      ...level.stages.map(/** 建设聚焦始终绑定当前场景的稳定节点。 */ (stage) => stage.id),
      ...level.jobs.map(/** 招聘聚焦和同名建设保持独立身份。 */ (job) => `job:${job.id}`),
    ]);

    for (const [key, rule] of Object.entries(level.padFocus))
      if (
        !focusKeys.has(key) ||
        !rule ||
        typeof rule.appear !== 'boolean' ||
        typeof rule.unlock !== 'boolean' ||
        Object.keys(rule).some(
          /** 只允许用户详情中明确配置的两个开关。 */ (field) =>
            !['appear', 'unlock'].includes(field),
        )
      )
        throw new Error(`节点镜头配置无效：${key}`);
  }

  if (!Number.isFinite(level.startingMoney ?? 0) || (level.startingMoney ?? 0) < 0)
    throw new Error('Invalid starting money');

  const spawnSpacing = level.simulation?.customerSpawnMinDistance;

  if (spawnSpacing !== undefined && (!Number.isFinite(spawnSpacing) || spawnSpacing < 0))
    throw new Error('Invalid customer spawn spacing');

  const customerSpacing = level.simulation?.customerMinDistance;

  if (customerSpacing !== undefined && (!Number.isFinite(customerSpacing) || customerSpacing < 0))
    throw new Error('Invalid customer movement spacing');

  const exitRadius = level.simulation?.customerExitRadius;

  if (exitRadius !== undefined && (!Number.isFinite(exitRadius) || exitRadius < 0))
    throw new Error('Invalid customer exit radius');

  const demand = level.customerDemand;

  if (demand) {
    if (!demand.orders.length) throw new Error('Customer demand fallback cannot be empty');

    if (demand.mode !== 'procedural') {
      const scriptedEnd = demand.startCodeProceduralFromIndex ?? 61;
      const tailStart = demand.startProceduralFromIndex ?? 45;
      const basicCount = demand.basicDemandUpToIndex ?? 34;

      if (
        !Number.isInteger(scriptedEnd) ||
        scriptedEnd < 1 ||
        scriptedEnd > demand.orders.length ||
        !Number.isInteger(tailStart) ||
        tailStart < 0 ||
        tailStart >= demand.orders.length ||
        !Number.isInteger(basicCount) ||
        basicCount < 1 ||
        basicCount > demand.orders.length
      )
        throw new Error('Invalid customer demand index bounds');
    }

    for (const order of [...demand.orders, ...(demand.openingOrders || [])]) {
      if (!order.types.length || order.types.length !== order.required.length)
        throw new Error(`Invalid customer demand ${order.id}`);

      for (const [index, type] of order.types.entries()) {
        const product = demand.productTypes[type];

        if (
          !product ||
          (level.productCatalog && !level.productCatalog[product]) ||
          !Number.isInteger(order.required[index]) ||
          order.required[index] < 1
        )
          throw new Error(`Invalid customer demand product ${type} on ${order.id}`);
      }
    }
  }

  if (level.productCatalog) {
    for (const [id, product] of Object.entries(level.productCatalog)) {
      if (!id || !product.name || !Number.isFinite(product.price) || product.price < 0)
        throw new Error(`Invalid product ${id}`);

      if (
        demand?.mode === 'procedural' &&
        (!Number.isInteger(product.objectType) ||
          !Number.isInteger(product.demandQuota) ||
          product.demandQuota < 0)
      )
        throw new Error(`Invalid procedural demand metadata on ${id}`);
    }

    for (const station of level.stations) {
      for (const id of [station.product, ...Object.keys(station.recipe || {})]) {
        if (id && !level.productCatalog[id])
          throw new Error(`Unknown product ${id} on ${station.id}`);
      }
    }
  }

  for (const station of level.stations) {
    if (
      station.regrowDuration !== undefined &&
      (!Number.isFinite(station.regrowDuration) || station.regrowDuration <= 0)
    )
      throw new Error(`Invalid regrow duration on ${station.id}`);
  }

  for (const job of level.jobs) {
    if (
      job.cashierStationId &&
      !level.stations.some(
        /** 显式收银岗位必须绑定真实柜台，避免支付招聘费后才发现目标缺失。 */ (station) =>
          station.id === job.cashierStationId && station.kind === 'cashier',
      )
    )
      throw new Error(`Unknown cashier ${job.cashierStationId} on ${job.id}`);
  }

  const unique = /** 验证同类对象标识唯一，并返回集合供后续引用检查复用。 */ (
    items: Array<{
      id: string;
    }>,
    name: string,
  ) => {
    const ids = items.map(/** 提取稳定标识以检查重复项。 */ (item) => item.id);

    if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${name} id`);

    return new Set(ids);
  };

  const stages = unique(level.stages, 'unlock'),
    jobs = unique(level.jobs, 'job'),
    stations = unique(level.stations, 'station'),
    tasks = unique(level.deliveryTasks || [], 'delivery task');

  const groups = unique(level.customerGroups || [], 'customer group');

  for (const group of level.customerGroups || []) {
    const catalog = level.productCatalog || PRODUCTS;

    if (
      !group.id ||
      !group.products.length ||
      new Set(group.products).size !== group.products.length ||
      [...group.products, ...(group.mixedProducts || [])].some(
        /** 分区订单只能引用当前关卡的有效商品，不允许静默换成其他货物。 */
        (product) => !catalog[product],
      ) ||
      !level.stations.some(
        /** 客群的收银绑定必须是当前场景真实存在的柜台。 */
        (station) => station.id === group.cashierStationId && station.kind === 'cashier',
      ) ||
      (group.mixedAfter && !stages.has(group.mixedAfter)) ||
      !Number.isFinite(group.mixedChance ?? 0.25) ||
      (group.mixedChance ?? 0.25) < 0 ||
      (group.mixedChance ?? 0.25) > 1
    )
      throw new Error(`Invalid customer group ${group.id}`);

    for (const point of [group.spawnPoint, group.exitPoint])
      if (point && ![point.x, point.z].every(Number.isFinite))
        throw new Error(`Invalid customer group point on ${group.id}`);

    for (const id of group.requires || []) {
      const exists = id.startsWith('task:')
        ? tasks.has(id.slice(5))
        : id.startsWith('job:')
          ? jobs.has(id.slice(4))
          : stages.has(id);

      if (!exists) throw new Error(`Unknown customer group prerequisite ${id} on ${group.id}`);
    }
  }

  if (groups.size)
    for (const slot of level.customerActivationSlots)
      if (!groups.has(slot.customerGroupId))
        throw new Error(`Unknown customer group ${slot.customerGroupId} on ${slot.id}`);

  const bounds = level.navigation.bounds;

  if (
    ![bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(Number.isFinite) ||
    bounds.minX >= bounds.maxX ||
    bounds.minZ >= bounds.maxZ
  )
    throw new Error('Invalid navigation bounds');

  for (const id of level.initialUnlockedStages)
    if (!stages.has(id)) throw new Error(`Unknown initial unlock ${id}`);

  for (const id of level.retiredStageIds || [])
    if (!id || stages.has(id)) throw new Error(`Invalid retired stage ${id}`);

  for (const id of level.retiredJobIds || [])
    if (!id || jobs.has(id)) throw new Error(`Invalid retired job ${id}`);

  for (const pad of [...level.stages, ...level.jobs]) {
    if (!Number.isFinite(pad.cost) || pad.cost < 0) throw new Error(`Invalid cost on ${pad.id}`);

    for (const required of [...pad.requires, ...(pad.requiresAny || [])]) {
      const exists = required.startsWith('task:')
        ? tasks.has(required.slice(5))
        : required.startsWith('job:')
          ? jobs.has(required.slice(4))
          : stages.has(required);

      if (!exists) throw new Error(`Unknown prerequisite ${required} on ${pad.id}`);
    }

    for (const [source, delay] of Object.entries(pad.requiresAnyDelays || {})) {
      if (!(pad.requiresAny || []).includes(source) || !Number.isFinite(delay) || delay < 0)
        throw new Error(`Invalid activation delay ${source} on ${pad.id}`);
    }
  }

  for (const stage of level.stages)
    for (const id of stage.stations)
      if (!stations.has(id)) throw new Error(`Unknown facility ${id} on ${stage.id}`);

  for (const task of level.deliveryTasks || []) {
    if (
      !task.id ||
      !task.name ||
      !(level.productCatalog || PRODUCTS)[task.product] ||
      !Number.isInteger(task.amount) ||
      task.amount < 1 ||
      ![task.x, task.z, task.radius ?? 4, task.reward ?? 0].every(Number.isFinite) ||
      (task.radius ?? 4) <= 0 ||
      (task.reward ?? 0) < 0
    )
      throw new Error(`Invalid delivery task ${task.id}`);

    for (const id of task.unlocks || [])
      if (!stages.has(id)) throw new Error(`Unknown delivery unlock ${id} on ${task.id}`);

    for (const id of task.requires) {
      const exists = id.startsWith('task:')
        ? tasks.has(id.slice(5))
        : id.startsWith('job:')
          ? jobs.has(id.slice(4))
          : stages.has(id);

      if (!exists) throw new Error(`Unknown delivery prerequisite ${id} on ${task.id}`);
    }
  }

  const pads = new Map<
    string,
    {
      requires: string[];
      requiresAny?: string[];
    }
  >([
    ...level.stages.map(/** 以阶段标识建立扩建前置依赖表。 */ (p) => [p.id, p] as const),
    ...(level.deliveryTasks || []).map(
      /** 任务节点参与依赖检查，防止提交与建设互相等待而无法开局。 */ (task) =>
        [`task:${task.id}`, task] as const,
    ),
    ...level.jobs.map(
      /** 给岗位添加命名空间，避免与同名扩建阶段冲突。 */ (p) => [`job:${p.id}`, p] as const,
    ),
  ]);

  for (const tile of level.sectionTiles || []) {
    if (!Number.isInteger(tile.sectionId) || !Number.isInteger(tile.expansionId))
      throw new Error(`Invalid section tile ${tile.id}`);

    for (const id of tile.unlockedBy)
      if (!pads.has(id)) throw new Error(`Unknown section activation ${id} on ${tile.id}`);
  }

  for (const pad of [...level.stages, ...level.jobs]) {
    if (
      pad.sectionGate &&
      (!Number.isInteger(pad.sectionGate.sectionId) ||
        !Number.isInteger(pad.sectionGate.expansionId))
    )
      throw new Error(`Invalid section gate on ${pad.id}`);
  }

  if (level.upgradeRules) {
    for (const owner of level.upgradeRules.factories) {
      const station = level.stations.find(
        /** 工厂升级必须绑定当前关卡中的真实生产设备。 */ (candidate) =>
          candidate.id === owner.stationId,
      );

      if (
        (!station?.recipe && station?.kind !== 'delivery') ||
        !Number.isFinite(station.duration) ||
        station.duration <= 0 ||
        !stages.has(owner.stageId)
      )
        throw new Error(`Invalid factory upgrade owner ${owner.stationId}`);
    }

    for (const id of level.upgradeRules.workers)
      if (!jobs.has(id)) throw new Error(`Unknown worker upgrade owner ${id}`);

    const prices = level.upgradeRules.playerPrices;

    if (
      prices &&
      (prices.length !== 4 ||
        prices.some(
          /** 玩家四档扩容费必须全部有明确的非负有限金额。 */ (price) =>
            !Number.isFinite(price) || price < 0,
        ))
    )
      throw new Error('Invalid player upgrade prices');
  }

  const done = new Set<string>(),
    visiting = new Set<string>();

  if (
    [...pads.values()].some(
      /** 显式配置或关系时使用可达性闭包，旧链保持原有循环检查。 */ (pad) =>
        pad.requiresAny?.length,
    )
  ) {
    for (const id of level.initialUnlockedStages) done.add(id);

    let advanced = true;

    while (advanced) {
      advanced = false;

      for (const [id, pad] of pads) {
        if (done.has(id)) continue;

        if (
          pad.requires.every(
            /** 全部附加门槛都必须有可达的完成来源。 */ (dependency) => done.has(dependency),
          ) &&
          (!pad.requiresAny?.length ||
            pad.requiresAny.some(
              /** 或关系只要求一个来源可达，允许其他分支形成旁路。 */ (dependency) =>
                done.has(dependency),
            ))
        ) {
          done.add(id);
          advanced = true;
        }
      }
    }

    if (done.size !== pads.size) throw new Error('Cyclic or unreachable unlock prerequisite');
  }

  const visit = /** 深度检查前置链是否成环，已完成分支只检查一次。 */ (id: string) => {
    if (visiting.has(id)) throw new Error(`Cyclic unlock prerequisite involving ${id}`);

    if (done.has(id)) return;

    visiting.add(id);

    for (const dependency of pads.get(id)?.requires || []) visit(dependency);

    visiting.delete(id);
    done.add(id);
  };

  pads.forEach(/** 从每个地贴入口遍历依赖，覆盖彼此不连通的解锁链。 */ (_, id) => visit(id));

  if (!level.customerSpawns.length || !level.customerExits.length)
    throw new Error('Customer spawn and exit lists cannot be empty');
}
