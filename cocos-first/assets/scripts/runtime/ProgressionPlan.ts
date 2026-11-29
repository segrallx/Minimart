import type { LevelDefinition } from '../level/LevelDefinition';
import type { UnlockCameraTarget } from './UnlockCameraDirector';
import { unlockCameraTargets, UNLOCK_CAMERA_TIMING } from './UnlockCameraDirector';
import { CLASSIC_TUTORIAL_TASKS } from './ClassicTutorialCamera';

export interface CameraCueTiming {
  delay: number;
  duration: number;
  blend: number;
  lensScale: number;
  ease: 'native-in' | 'smooth';
}

export interface CameraCue extends CameraCueTiming {
  targets: UnlockCameraTarget[];
}

export type AuthoredTutorialAction =
  'unlock' | 'hire' | 'pickup' | 'stock' | 'queue' | 'checkout' | 'input' | 'cash' | 'capacity';

export interface AuthoredTutorialTask {
  id: string;
  name: string;
  label: string;
  action: AuthoredTutorialAction;
  target: UnlockCameraTarget;
  product?: string;
  cashThreshold?: number;
  capacityLevel?: number;
  upgradeId?: string;
  activationDelay: number;
  auto: CameraCue | null;
  manual: CameraCue | null;
  reminder: { after: number; cue: CameraCue } | null;
}

export interface FirstShelfRule {
  eventKey: string;
  taskId: string;
  unlessCompletedKey: string;
  cue: CameraCue;
}

export interface AuthoredProgressionPlan {
  version: 1;
  id: string;
  name: string;
  tasks: AuthoredTutorialTask[];
  firstShelf: FirstShelfRule | null;
  cameraEvents: Record<string, CameraCue | null>;
  upgradeCue: CameraCueTiming | null;
}

export interface AuthoredTutorialCheckpoint {
  version: 1;
  completedTaskIds: string[];
  currentTaskId: string | null;
  firstShelfShown: boolean;
}

/** 克隆纯方案数据，保留原任务及镜头映射为不可被编辑器修改的唯一原版。 */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** 原版控制器保留已完成目标，复制模板时显式保留该语义而不修改原任务常量。 */
function originalCue(targets: UnlockCameraTarget[], delay: number): CameraCue {
  return {
    targets: copy(targets).map(
      /** 模板与原 Store 实际播放行为一致；后续自定义可以明确关闭。 */
      (target) => ({ ...target, includeCompleted: true }),
    ),
    delay,
    duration: UNLOCK_CAMERA_TIMING.focus,
    blend: UNLOCK_CAMERA_TIMING.blend,
    lensScale: UNLOCK_CAMERA_TIMING.lensScale,
    ease: 'native-in',
  };
}

/** 从原运行表复制可编辑模板，不改变省略方案时的原版教程、静默节点和升级规则。 */
export function createOriginalProgressionPlan(
  definition: LevelDefinition,
): AuthoredProgressionPlan {
  const cameraEvents: Record<string, CameraCue | null> = {};

  for (const stage of definition.stages) {
    const targets = unlockCameraTargets({ type: 'unlock', stageId: stage.id });

    cameraEvents[stage.id] = targets.length
      ? originalCue(targets, UNLOCK_CAMERA_TIMING.delay)
      : null;
  }

  for (const job of definition.jobs) {
    const targets = unlockCameraTargets({ type: 'hire', jobId: job.id });

    cameraEvents[`job:${job.id}`] = targets.length
      ? originalCue(targets, UNLOCK_CAMERA_TIMING.delay)
      : null;
  }

  return {
    version: 1,
    id: 'native-classic-v1',
    name: '原版小店模板',
    tasks: CLASSIC_TUTORIAL_TASKS.map(
      /** 原任务顺序和动作保持不变，自动及超时入口默认关闭，不能由目标推导自动镜头。 */
      (task) => ({
        id: task.id,
        name: task.name,
        label: task.label,
        action: task.action,
        target: copy(task.target),
        ...(task.product ? { product: task.product } : {}),
        ...(task.action === 'cash' ? { cashThreshold: 15 } : {}),
        ...(task.action === 'capacity' ? { capacityLevel: 1, upgradeId: 'capacity' } : {}),
        activationDelay: 1,
        auto: null,
        manual: originalCue([task.target], 0),
        reminder: null,
      }),
    ),
    firstShelf: {
      eventKey: 'tomatoShelf',
      taskId: 'waitForTomatoes',
      unlessCompletedKey: 'tomato1',
      cue: originalCue([{ kind: 'pad', id: 'tomato1', includeCompleted: true }], 1),
    },
    cameraEvents,
    upgradeCue: {
      delay: 0,
      duration: UNLOCK_CAMERA_TIMING.focus,
      blend: 0.5,
      lensScale: UNLOCK_CAMERA_TIMING.lensScale,
      ease: 'smooth',
    },
  };
}

/** 按字段名稳定序列化，数组顺序仍是任务和镜头播放顺序，内容变化生成独立进度身份。 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);

  if (!value || typeof value !== 'object') return value;

  const result: Record<string, unknown> = {};

  for (const key of Object.keys(value).sort()) result[key] = canonical(value[key]);

  return result;
}

/** 双路整数摘要与内容长度共同标识方案，进度使用稳定任务 ID，绝不复用数字序号。 */
export function progressionPlanSignature(plan: AuthoredProgressionPlan): string {
  const text = JSON.stringify(canonical(plan));
  let first = 2166136261;
  let second = 5381;

  for (let index = 0; index < text.length; index++) {
    first = Math.imul(first ^ text.charCodeAt(index), 16777619);
    second = Math.imul(second, 33) ^ text.charCodeAt(index);
  }

  return `v1-${(first >>> 0).toString(16)}-${(second >>> 0).toString(16)}-${text.length}`;
}

/** 校验 JSON 记录而不接受数组或空值，后续读取字段不会因畸形输入抛无关异常。 */
function record(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 在检查字段前拒绝非 JSON 值与循环，避免签名、复制或序列化隐式丢失配置。 */
function pureJson(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;

  if (typeof value === 'number') return Number.isFinite(value);

  if (!value || typeof value !== 'object' || ancestors.has(value)) return false;

  if (!Array.isArray(value) && Object.prototype.toString.call(value) !== '[object Object]')
    return false;

  ancestors.add(value);

  const valid = Object.values(value).every(
    /** 只沿当前祖先路径判断循环，共享但无环的普通 JSON 对象可以重复序列化。 */
    (child) => pureJson(child, ancestors),
  );

  ancestors.delete(value);

  return valid;
}

/** 检查编辑器方案的目标、商品、动作和时序，未配置方案明确沿用原版。 */
export function validateProgressionPlan(plan: unknown, definition: LevelDefinition): string[] {
  if (plan === undefined || plan === null) return [];

  const errors: string[] = [];

  if (!record(plan)) return ['教程镜头方案必须为 JSON 对象或空值。'];

  if (!pureJson(plan))
    return ['教程镜头方案必须为纯 JSON 数据，不能含无效数值、空缺值或循环引用。'];

  if (plan.version !== 1) errors.push('教程镜头方案版本必须为 1。');

  if (typeof plan.id !== 'string' || !plan.id.trim()) errors.push('方案 ID 不能为空。');

  if (typeof plan.name !== 'string' || !plan.name.trim()) errors.push('方案名称不能为空。');

  const stages = new Set(definition.stages.map(/** 建设事件使用阶段原 ID。 */ (stage) => stage.id));
  const jobs = new Set(definition.jobs.map(/** 岗位目标使用原招聘 ID。 */ (job) => job.id));

  const pads = new Set([
    ...Array.from(stages),
    ...Array.from(jobs, /** 招聘事件独立命名。 */ (id) => `job:${id}`),
  ]);

  const facilities = new Map(
    definition.stations.map(
      /** 验证目标必须存在于当前店铺设施表。 */ (station) => [station.id, station],
    ),
  );

  const products = new Set(Object.keys(definition.productCatalog || {}));

  for (const station of definition.stations) {
    if (station.product) products.add(station.product);

    for (const product of Object.keys(station.recipe || {})) products.add(product);
  }

  /** 目标类型和唯一 ID 必须相符，坐标与交互锚点只能使用有限的原生表示。 */
  function target(value: unknown, label: string): void {
    if (!record(value) || typeof value.id !== 'string' || !value.id) {
      errors.push(`${label}缺少有效目标。`);

      return;
    }

    const exists =
      value.kind === 'pad'
        ? pads.has(value.id)
        : value.kind === 'facility'
          ? facilities.has(value.id)
          : value.kind === 'worker'
            ? jobs.has(value.id)
            : value.kind === 'player'
              ? value.id === 'player'
              : value.kind === 'landmark'
                ? value.id === (definition.completionStageId || 'nextMart') ||
                  !!definition.cameraLandmarks?.[value.id]
                : false;

    if (!exists) errors.push(`${label}引用了不存在或类型不符的目标：${value.id}。`);

    if (
      value.anchor !== undefined &&
      !['usePoint', 'inputPoint', 'outputPoint'].includes(value.anchor)
    )
      errors.push(`${label}的交互锚点无效。`);

    if (value.includeCompleted !== undefined && typeof value.includeCompleted !== 'boolean')
      errors.push(`${label}的完成后聚焦开关必须为布尔值。`);

    if (
      value.sourcePoint !== undefined &&
      (!record(value.sourcePoint) ||
        !['x', 'y', 'z'].every(
          /** 原定位点必须完整包含三轴有限坐标。 */ (axis) =>
            Number.isFinite(value.sourcePoint[axis]),
        ))
    )
      errors.push(`${label}的原定位点必须包含有限的 x、y、z。`);
  }

  /** 时间和景别必须可执行；零延迟允许立即展示，混合与展示时长必须大于零。 */
  function timing(value: unknown, label: string): void {
    if (!record(value)) {
      errors.push(`${label}缺少展示参数。`);

      return;
    }

    for (const key of ['delay', 'duration', 'blend', 'lensScale']) {
      if (!Number.isFinite(value[key]) || (key === 'delay' ? value[key] < 0 : value[key] <= 0))
        errors.push(`${label}的 ${key} 必须为${key === 'delay' ? '非负' : '正'}有限数值。`);
    }

    if (!['native-in', 'smooth'].includes(value.ease)) errors.push(`${label}的缓动方式无效。`);
  }

  /** 展示对象必须显式给出目标，空值才表示禁用，空目标不能伪装成有效镜头。 */
  function cue(value: unknown, label: string, nullable = true): void {
    if (value === null && nullable) return;

    timing(value, label);

    if (!record(value) || !Array.isArray(value.targets) || !value.targets.length) {
      errors.push(`${label}至少需要一个镜头目标。`);

      return;
    }

    value.targets.forEach(
      /** 多目标按作者列表依次检查并保留播放顺序。 */ (item, index) =>
        target(item, `${label}目标 ${index + 1}`),
    );
  }

  const taskIds = new Set<string>();

  const actions = [
    'unlock',
    'hire',
    'pickup',
    'stock',
    'queue',
    'checkout',
    'input',
    'cash',
    'capacity',
  ];

  if (!Array.isArray(plan.tasks)) errors.push('教程任务必须为列表。');
  else
    plan.tasks.forEach(
      /** 每个任务使用稳定 ID；顺序、动作、三种镜头入口分别验证。 */
      (task, index) => {
        const label = `教程第 ${index + 1} 项`;

        if (!record(task)) {
          errors.push(`${label}必须为对象。`);

          return;
        }

        if (typeof task.id !== 'string' || !task.id.trim() || taskIds.has(task.id))
          errors.push(`${label}的任务 ID 为空或重复。`);

        taskIds.add(task.id);

        if (typeof task.name !== 'string' || !task.name.trim() || typeof task.label !== 'string')
          errors.push(`${label}的名称与显示文案无效。`);

        if (!actions.includes(task.action)) errors.push(`${label}的任务动作无效。`);

        target(task.target, `${label}行为`);

        if (!Number.isFinite(task.activationDelay) || task.activationDelay < 0)
          errors.push(`${label}的切步延迟必须为非负有限数值。`);

        if (['pickup', 'stock', 'input'].includes(task.action) && !products.has(task.product))
          errors.push(`${label}引用了不存在的商品。`);

        if (
          task.action === 'cash' &&
          (!Number.isFinite(task.cashThreshold) || task.cashThreshold < 0)
        )
          errors.push(`${label}的现金门槛必须为非负有限数值。`);

        if (
          task.action === 'capacity' &&
          (!Number.isInteger(task.capacityLevel) || task.capacityLevel < 1)
        )
          errors.push(`${label}的升级目标等级必须为正整数。`);

        if (
          task.action === 'capacity' &&
          task.upgradeId !== undefined &&
          (typeof task.upgradeId !== 'string' || !task.upgradeId)
        )
          errors.push(`${label}的升级项目 ID 无效。`);

        if (record(task.target) && typeof task.target.id === 'string') {
          if (
            task.action === 'unlock' &&
            (task.target.kind !== 'pad' || !stages.has(task.target.id))
          )
            errors.push(`${label}建造动作必须指向建设地贴。`);

          if (
            task.action === 'hire' &&
            !(
              (task.target.kind === 'pad' &&
                task.target.id.startsWith('job:') &&
                jobs.has(task.target.id.slice(4))) ||
              (task.target.kind === 'worker' && jobs.has(task.target.id))
            )
          )
            errors.push(`${label}招聘动作必须指向招聘地贴或员工。`);

          if (['pickup', 'stock', 'input'].includes(task.action) && task.target.kind !== 'facility')
            errors.push(`${label}劳动动作必须指向设施。`);

          if (
            ['queue', 'checkout'].includes(task.action) &&
            (task.target.kind !== 'facility' || facilities.get(task.target.id)?.kind !== 'cashier')
          )
            errors.push(`${label}排队或收银动作必须指向收银台。`);

          if (task.action === 'cash' && task.target.kind !== 'player')
            errors.push(`${label}现金动作必须指向玩家。`);

          if (
            task.action === 'capacity' &&
            !['player', 'worker', 'facility'].includes(task.target.kind)
          )
            errors.push(`${label}升级动作必须指向玩家、员工或设施拥有者。`);
        }

        cue(task.auto, `${label}自动展示`);
        cue(task.manual, `${label}手动聚焦`);

        if (task.reminder !== null) {
          if (
            !record(task.reminder) ||
            !Number.isFinite(task.reminder.after) ||
            task.reminder.after < 0
          )
            errors.push(`${label}的超时提醒等待时间无效。`);

          cue(task.reminder?.cue, `${label}超时提醒`, false);
        }
      },
    );

  if (plan.firstShelf !== null) {
    const rule = plan.firstShelf;

    if (
      !record(rule) ||
      !pads.has(rule.eventKey) ||
      !taskIds.has(rule.taskId) ||
      !pads.has(rule.unlessCompletedKey)
    )
      errors.push('首货架特例必须引用本关事件、有效任务 ID 和完成抑制地贴。');

    cue(rule?.cue, '首货架特例', false);
  }

  if (!record(plan.cameraEvents)) errors.push('建设与招聘镜头必须为事件映射。');
  else
    for (const key of Object.keys(plan.cameraEvents)) {
      if (!pads.has(key)) errors.push(`镜头事件不存在：${key}。`);

      cue(plan.cameraEvents[key], `事件 ${key} 展示`);
    }

  if (plan.upgradeCue !== null) timing(plan.upgradeCue, '升级展示');

  return errors;
}

/** 只为经典小店读取显式方案；大店即使收到同名字段也不会套用小店自定义规则。 */
export function resolveProgressionPlan(
  definition: LevelDefinition,
): AuthoredProgressionPlan | null {
  if (definition.datasetRoot && definition.datasetRoot !== 'mm') return null;

  const plan = (
    definition as LevelDefinition & { progressionPlan?: AuthoredProgressionPlan | null }
  ).progressionPlan;

  if (plan === undefined || plan === null) return null;

  const errors = validateProgressionPlan(plan, definition);

  if (errors.length) throw new Error(`教程镜头方案无效：\n${errors.join('\n')}`);

  return copy(plan);
}
