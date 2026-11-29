import { copy } from '../simulation/SimulationMath.ts';
import type { Point, Slot, Station } from '../simulation/SimulationTypes.ts';
import { createDefaultLevelDefinition } from './LevelDefaults.ts';

export interface UnlockDefinition extends Point {
  id: string;
  name: string;
  cost: number;
  stations: string[];
  requires: string[];
  nodeName?: string;
}

export interface WorkerJobDefinition extends Point {
  id: string;
  name: string;
  role: 'cashier' | 'shelf' | 'feed';
  cost: number;
  requires: string[];
  nodeName?: string;
  spawnPoint?: Point;
  products?: string[];
  stations?: string[];
}

export interface PopulationSlot {
  id: string;
  stage: string;
  initialPosition: Point;
  originalName?: string;
  componentId?: number;
}

export interface CashNote extends Point {
  id: string;
  value: number;
}

export interface Obstacle {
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
  offset: {
    x: number;
    y: number;
    z: number;
  };
  orthoHeight: number;
  [cameraOption: string]: unknown;
}

export type StationDefinition = Station;
/** Cocos 列主序世界矩阵：将原版渲染坐标 (x,y,-logicalZ) 转为编辑后的渲染坐标。 */
export type FacilityTransform = number[];

export interface LevelDefinition {
  id: string;
  playerSpawn: Point;
  initialCash: CashNote[];
  stages: UnlockDefinition[];
  jobs: WorkerJobDefinition[];
  stations: StationDefinition[];
  customerSpawns: Point[];
  customerExits: Point[];
  customerActivationSlots: PopulationSlot[];
  initialUnlockedStages: string[];
  facilityTransforms: Record<string, FacilityTransform>;
  navigation: NavigationDefinition;
  camera?: CameraDefinition;
  completionStageId?: string;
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

  for (const key of ['usePoint', 'customerPoint', 'inputPoint', 'outputPoint']) {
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

/** 合并关卡覆盖并只应用一次设施变换，最后校验可运行性；已解析数据仅复制。 */
export function resolveLevelDefinition(input: LevelDefinitionInput | null = null): LevelDefinition {
  if (input?.transformsApplied) return copy(input) as LevelDefinition;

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

  result.completionStageId = supplied.completionStageId ?? defaults.completionStageId ?? 'nextMart';
  result.transformsApplied = true;
  validateLevelDefinition(result);

  return result;
}

/** 拒绝重复标识、无效边界与费用、缺失依赖及循环解锁链，保证编辑关卡可运行。 */
export function validateLevelDefinition(level: LevelDefinition): void {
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
    stations = unique(level.stations, 'station');

  const bounds = level.navigation.bounds;

  if (
    ![bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(Number.isFinite) ||
    bounds.minX >= bounds.maxX ||
    bounds.minZ >= bounds.maxZ
  )
    throw new Error('Invalid navigation bounds');

  for (const id of level.initialUnlockedStages)
    if (!stages.has(id)) throw new Error(`Unknown initial unlock ${id}`);

  for (const pad of [...level.stages, ...level.jobs]) {
    if (!Number.isFinite(pad.cost) || pad.cost < 0) throw new Error(`Invalid cost on ${pad.id}`);

    for (const required of pad.requires) {
      const exists = required.startsWith('job:')
        ? jobs.has(required.slice(4))
        : stages.has(required);

      if (!exists) throw new Error(`Unknown prerequisite ${required} on ${pad.id}`);
    }
  }

  for (const stage of level.stages)
    for (const id of stage.stations)
      if (!stations.has(id)) throw new Error(`Unknown facility ${id} on ${stage.id}`);

  const pads = new Map<
    string,
    {
      requires: string[];
    }
  >([
    ...level.stages.map(/** 以阶段标识建立扩建前置依赖表。 */ (p) => [p.id, p] as const),
    ...level.jobs.map(
      /** 给岗位添加命名空间，避免与同名扩建阶段冲突。 */ (p) => [`job:${p.id}`, p] as const,
    ),
  ]);

  const done = new Set<string>(),
    visiting = new Set<string>();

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
