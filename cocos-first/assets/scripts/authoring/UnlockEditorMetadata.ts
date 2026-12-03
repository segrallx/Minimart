import type { LevelDefinition } from '../level/LevelDefinition.ts';
import { CLASSIC_TUTORIAL_TASKS } from '../runtime/ClassicTutorialCamera.ts';
import { unlockCameraTargets } from '../runtime/UnlockCameraDirector.ts';
import { createOriginalProgressionPlan } from '../runtime/ProgressionPlan.ts';
import { PRODUCTS } from '../level/LevelDefaults.ts';

/** 从运行时唯一任务表与镜头解析器提取只读关联，编辑器不再复制原版目标映射。 */
export function buildUnlockEditorMetadata(
  definition: LevelDefinition,
  datasetRoot: string,
  customerSlots = definition.customerActivationSlots.map(
    /** 默认采用关卡客流槽；作者场景可用已编辑的激活标记覆盖。 */
    (slot) => ({ id: slot.id, stage: slot.stage }),
  ),
) {
  const classic = datasetRoot === 'mm';
  const highlights = classic ? undefined : definition.cameraHighlights || {};

  const cameraEvents = [
    ...definition.stages.map(
      /** 建造事件保持真实阶段身份，不能从可视排序推导镜头目标。 */
      (stage) => ({
        key: stage.id,
        targets: unlockCameraTargets({ type: 'unlock', stageId: stage.id }, highlights),
      }),
    ),
    ...definition.jobs.map(
      /** 招聘与同名建设使用不同命名空间，沿用本店实际员工展示规则。 */
      (job) => ({
        key: `job:${job.id}`,
        targets: unlockCameraTargets({ type: 'hire', jobId: job.id }, highlights),
      }),
    ),
  ];

  return {
    products: Object.entries(definition.productCatalog || PRODUCTS).map(
      /** 中文名称直接来自本关商品目录，不猜测策划资源替代名称。 */
      ([id, product]) => ({ id, name: product.name }),
    ),
    originalPlan: classic ? createOriginalProgressionPlan(definition) : null,
    landmarks: [...new Set(['nextMart', ...Object.keys(definition.cameraLandmarks || {})])],
    productIds: [
      ...new Set([
        ...Object.keys(definition.productCatalog || {}),
        ...definition.stations.flatMap(
          /** 从当前店铺产出及配方提取商品，不把小店固定目录复制给其它场景。 */
          (station) => [station.product, ...Object.keys(station.recipe || {})].filter(Boolean),
        ),
      ]),
    ],
    originalPads: [
      ...definition.stages.map(
        /** 原版模板仅包含前置条件，恢复顺序时不改作者的价格和场景布局。 */
        (stage) => ({
          key: stage.id,
          all: [...stage.requires],
          any: [...(stage.requiresAny || [])],
        }),
      ),
      ...definition.jobs.map(
        /** 招聘模板保留独立键，避免与同名建设节点合并。 */
        (job) => ({
          key: `job:${job.id}`,
          all: [...job.requires],
          any: [...(job.requiresAny || [])],
        }),
      ),
      ...(definition.deliveryTasks || []).map(
        /** 提交任务也是合法前置，恢复地贴关系时必须保留这些外部完成条件。 */
        (task) => ({ key: `task:${task.id}`, all: [...task.requires], any: [] }),
      ),
    ],
    tutorials: classic
      ? CLASSIC_TUTORIAL_TASKS.map(
          /** 返回独立任务数据，面板编辑与推演不能污染正在游玩的原任务常量。 */
          (task) => ({
            id: task.id,
            name: task.name,
            target: { ...task.target },
            action: task.action,
            ...(task.product ? { product: task.product } : {}),
          }),
        )
      : [],
    cameraEvents,
    customerSlots,
    completionStageId: definition.completionStageId || 'nextMart',
    completionAllPads: !!definition.completionAllPads,
    upgradeRules: definition.upgradeRules,
    facilities: definition.stations.map(
      /** 生产配方只作为关联复核依据，不把依赖可达误称为经济可通关。 */
      (station) => ({
        id: station.id,
        kind: station.kind,
        product: station.product,
        ...(station.recipe ? { recipe: { ...station.recipe } } : {}),
      }),
    ),
    notes: classic
      ? [
          '原版方案保留 APK 任务顺序；复制为自定义后可在教程与镜头页同步调整。',
          '首番茄货架的自动展示由教程专例控制；建设映射不包含全部教程镜头。',
        ]
      : datasetRoot === 'mm/wenxiong1' || datasetRoot === 'mm/yiquan1'
        ? ['本关可编辑建设与招聘关系；提交任务参与前置图，任务内容请在原生 Inspector 编辑。']
        : ['本版只读查看此店依赖，尚不支持编辑此店或检查其完整教程。'],
  };
}
