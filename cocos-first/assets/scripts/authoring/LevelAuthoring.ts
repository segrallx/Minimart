import { _decorator, Camera, CCString, Component, JsonAsset, Mat4, Node, Vec3 } from 'cc';
import { EDITOR } from 'cc/env';
import { createDefaultLevelDefinition, PRODUCTS } from '../level/LevelDefaults';
import type { LevelDefinition, WorkerJobDefinition } from '../level/LevelDefinition';
import { WalkableSurfaceAuthoring } from './WalkableSurfaceAuthoring';
import { RitualAuthoring } from './RitualAuthoring';
import { GameplayHazardsAuthoring } from './GameplayHazardsAuthoring';
import { RestaurantAuthoring } from './RestaurantAuthoring';
import { ClinicAuthoring } from './ClinicAuthoring.ts';
import { VideoCourtyardAuthoring } from './VideoCourtyardAuthoring';
import { FacilityAuthoring } from './FacilityAuthoring';
import { StaticSourceAuthoring } from './StaticSourceAuthoring';
import { UnlockPadAuthoring, UnlockPadKind } from './UnlockPadAuthoring';
import { SpawnMarker, SpawnRole } from './SpawnMarker';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { DeliveryTaskAuthoring } from './DeliveryTaskAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';
import { BalanceAuthoring } from './BalanceAuthoring';
import { buildBalanceDefaults, validateBalanceDefinition } from '../BalanceRules';
import type { BalanceDefinition } from '../BalanceRules';
import { buildPadFocusDefaults } from '../runtime/PadFocusRules';
import { buildDefaultLevel, buildFacilityInteractions } from './LevelEditorBuilder';
import { buildUnlockEditorMetadata } from './UnlockEditorMetadata';
import { validateProgressionPlan } from '../runtime/ProgressionPlan';
import type { AuthoredProgressionPlan } from '../runtime/ProgressionPlan';

const { ccclass, property, menu, executeInEditMode } = _decorator;

/** 普通节点引用既可指向建设招聘，也可指向独立提交任务，统一转换成稳定前置键。 */
function dependencyKey(node: Node): string | undefined {
  return (
    node.getComponent(UnlockPadAuthoring)?.key || node.getComponent(DeliveryTaskAuthoring)?.key
  );
}

/** 已保存的 Creator 场景决定布局；编辑器 API 不进入纯模拟层。 */

@ccclass('LevelAuthoring')
@menu('MiniMart/关卡编辑入口')
@executeInEditMode
export class LevelAuthoring extends Component {
  @property({ displayName: '关卡 ID' })
  levelId = 'minimart-apk-1.89.5-level1';

  @property({
    type: JsonAsset,
    displayName: '原始关卡定义',
    tooltip: '新关卡引用各自的纯数据 JSON；旧普通第一店留空，继续使用原有默认配置。',
  })
  baseDefinition: JsonAsset | null = null;

  @property({
    displayName: '原资源数据根',
    tooltip: '普通第一店为 mm；Big 第一店为 mm/big-store1，各自模型、交互槽与进度相互独立。',
  })
  datasetRoot = 'mm';

  @property({ visible: false })
  progressionPlanJson = '';

  @property({ visible: false })
  editorLayoutJson = '';

  @property({
    type: Camera,
    displayName: '游玩镜头',
    tooltip:
      '直接编辑此相机的 Transform / Projection / Ortho Height，运行保留设置并跟随玩家。手机横屏自动拉近，可用双指运行时缩放。',
  })
  camera: Camera | null = null;

  @property({ type: [Node], visible: false })
  editorOnlyNodes: Node[] = [];

  @property({
    type: [CCString],
    displayName: '初始开放地贴',
    tooltip: '普通第一店默认留空；其他数据包由原始定义填入。可编辑地贴 ID 来自定义起点。',
  })
  initialUnlockedStages: string[] = [];

  @property({ displayName: '可行走范围 · 最小 X' })
  minX = -84;
  @property({ displayName: '可行走范围 · 最大 X' })
  maxX = 137;
  @property({
    displayName: '可行走范围 · 最小逻辑 Z',
    tooltip: '逻辑 Z 与 Creator 世界 Z 符号相反。',
  })
  minZ = -72;
  @property({ displayName: '可行走范围 · 最大逻辑 Z' })
  maxZ = 94;

  /** 进入实际游玩时隐藏编辑标记；在编辑器中保留可拖动的定位模型。 */

  onLoad() {
    if (!EDITOR) this.prepareForPlay();
  }

  /** 只关闭专属调试节点，保留设施父节点及其运行时绑定。 */

  prepareForPlay() {
    for (const node of this.editorOnlyNodes) if (node?.isValid) node.active = false;
  }

  /** 返回场景内配置的真实相机，让启动器保留作者的镜头设置。 */

  getCamera(): Camera | null {
    return this.camera;
  }

  /** 当前作者组件统一保存所有员工、背包掉落及小偷规则，旧关没有组件时沿用旧定义。 */
  getGameplayHazardsAuthoring(): GameplayHazardsAuthoring | null {
    return this.node.getComponentsInChildren(GameplayHazardsAuthoring)[0] || null;
  }

  /** 每次返回独立纯数据，编辑编译不能修改共享 JsonAsset 或另一个关卡的默认值。 */
  getDefaultDefinition(): LevelDefinition {
    return this.baseDefinition
      ? JSON.parse(JSON.stringify(this.baseDefinition.json))
      : createDefaultLevelDefinition();
  }

  /** 稀疏作者覆盖叠加在本关基础定义上，恢复继承时不会改写共享来源或其它店铺。 */
  private compileBalance(defaults: LevelDefinition): BalanceDefinition | undefined {
    const authored = this.node.getComponent(BalanceAuthoring)?.compile();
    const baseline = defaults.balance;

    if (!authored) return baseline;

    return {
      ...baseline,
      ...authored,
      ...(baseline?.simulation || authored.simulation
        ? { simulation: { ...baseline?.simulation, ...authored.simulation } }
        : {}),
      ...(baseline?.productPrices || authored.productPrices
        ? { productPrices: { ...baseline?.productPrices, ...authored.productPrices } }
        : {}),
      ...(baseline?.player || authored.player
        ? { player: { ...baseline?.player, ...authored.player } }
        : {}),
    };
  }

  /** 面板与 Inspector 读取同一份原生配置，基线和作者覆盖分开展示。 */
  getBalanceEditorData() {
    const defaults = this.getDefaultDefinition();
    const component = this.node.getComponent(BalanceAuthoring);

    return {
      balance: component?.compile() || null,
      balanceDefaults: buildBalanceDefaults(defaults),
      balanceAuthoring: component
        ? {
            nodeUuid: component.node.uuid,
            componentUuid: component.uuid,
            componentIndex: component.node.getComponents(Component).indexOf(component),
          }
        : null,
    };
  }

  /** 单节点镜头覆盖只保存在对应地贴组件，详情面板的两个勾选项使用同一数据。 */
  getPadFocusEditorData() {
    const overrides: NonNullable<LevelDefinition['padFocus']> = {};

    for (const pad of this.node.getComponentsInChildren(UnlockPadAuthoring))
      if (pad.focusOverride)
        overrides[pad.key] = { appear: pad.focusOnAppear, unlock: pad.focusOnUnlock };

    return {
      padFocus: Object.keys(overrides).length ? overrides : null,
      padFocusDefaults: buildPadFocusDefaults(this.getDefaultDefinition()),
    };
  }

  /** 显式准备原生数值组件，不改现有默认值、模型、进度、教程或镜头。 */
  prepareBalanceAuthoring() {
    if (!EDITOR) throw new Error('只允许在 Creator 中准备数值作者组件');

    if (!this.node.getComponent(BalanceAuthoring)) this.node.addComponent(BalanceAuthoring);

    return this.getBalanceEditorData();
  }

  /** 将保存点位和真实互动几何写回基准定义，后续统一设施变换恰好作用一次。 */
  private compileFacilityInteractions(defaults: LevelDefinition) {
    for (const facility of this.node.getComponentsInChildren(FacilityAuthoring)) {
      const station = defaults.stations.find(
        /** 只覆盖本场景设施，不改变共享资源或另一关卡的配置。 */
        (entry) => entry.id === facility.stationId,
      );

      if (!station) continue;

      const inverse = Mat4.invert(new Mat4(), facility.getDelta());
      const points = facility.node.getComponentsInChildren(InteractionPointAuthoring);
      const groups = new Map<string, InteractionPointAuthoring[]>();

      for (const point of points) {
        const entries = groups.get(point.kind) || [];

        entries.push(point);
        groups.set(point.kind, entries);
      }

      for (const [kind, entries] of groups) {
        entries.sort(
          /** 队列以明确顺序推进，不能由模型层级顺序改变队首或商品朝向对应关系。 */
          (a, b) => a.index - b.index,
        );

        station[kind] =
          Array.isArray(station[kind]) || kind.endsWith('Slots') || kind === 'lookAtPoints'
            ? entries.map(
                /** 每个站位保留原始 ID，仅更新作者保存的坐标。 */
                (point) => point.compilePoint(inverse),
              )
            : entries[0].compilePoint(inverse);
      }

      if (groups.has('customerSlots') && station.customerSlots?.length)
        station.customerPoint = { ...station.customerSlots[0] };

      if (groups.has('queueSlots') && station.queueSlots?.length) {
        station.customerPoint = { ...station.queueSlots[0] };
        station.capacity = station.queueSlots.length;
      }

      const areas = facility.node.getComponentsInChildren(InteractionAreaAuthoring);
      const interaction = defaults.interactionAreas?.[station.id];

      if (!interaction) continue;

      for (const side of ['input', 'output', 'service', 'cash'] as const) {
        const entries = areas
          .filter(
            /** 不同商品输入或输出仍保留独立判定区域。 */
            (area) => area.side === side,
          )
          .sort(
            /** 依照作者顺序保留原生接触对象对应关系。 */
            (a, b) => a.index - b.index,
          );

        if (entries.length)
          interaction[side] = entries.map(
            /** 互动实际使用顶点，彩色显示与运行几何来源一致。 */
            (area) => area.compile(inverse),
          );
      }
    }
  }

  /** 空字符串保留原版入口；无效 JSON 明确报错，避免悄悄回退后保存错误方案。 */
  getProgressionPlan(): AuthoredProgressionPlan | null {
    if (!this.progressionPlanJson.trim()) return null;

    return JSON.parse(this.progressionPlanJson);
  }

  /** 图上坐标仅用于编排面板，不参与设施、地贴或游戏相机的世界变换。 */
  getEditorLayout(): { positions: Record<string, { x: number; y: number }> } {
    return this.editorLayoutJson.trim() ? JSON.parse(this.editorLayoutJson) : { positions: {} };
  }

  /** 提供解锁面板所需的真实关联，读取未保存的顾客激活标记而不编译或修改场景。 */
  getUnlockEditorMetadata() {
    const defaults = this.getDefaultDefinition();

    const slots = this.node.getComponentsInChildren(SpawnMarker).filter(
      /** 只检查首次顾客的开锁条件，现金和普通补位入口不属于此关系图。 */
      (marker) => marker.role === SpawnRole.InitialCustomer,
    );

    return buildUnlockEditorMetadata(
      defaults,
      this.datasetRoot,
      slots.length
        ? slots.map(
            /** 采用当前 Inspector 值，避免在作者调整客流入口后仍提示旧关联。 */
            (marker) => ({
              id: marker.markerId,
              stage: marker.activationStage,
              nodeUuid: marker.node.uuid,
              label: marker.node.name,
              customerGroupId: marker.customerGroupId,
            }),
          )
        : undefined,
    );
  }

  /** 按唯一设施 ID 查找可编辑父节点，供渲染层复用。 */

  getFacilityNode(id: string): Node | null {
    return (
      this.node.getComponentsInChildren(FacilityAuthoring).find(
        /** 匹配调用方指定的设施 ID。 */
        (f) => f.stationId === id,
      )?.node || null
    );
  }

  /** 读取设施完整变换；缺少绑定时使用单位矩阵。 */

  getFacilityDelta(id: string): Mat4 {
    return (
      this.node
        .getComponentsInChildren(FacilityAuthoring)
        .find(
          /** 匹配需要读取变换的设施。 */
          (f) => f.stationId === id,
        )
        ?.getDelta() || new Mat4()
    );
  }

  /** 收集已保存的原模型绑定，避免运行时另建不可编辑的替代场景。 */

  getSourceBindings(): StaticSourceAuthoring[] {
    return this.node.getComponentsInChildren(StaticSourceAuthoring);
  }

  /** 取得独立视频关的原生院落，负责扩张分隔墙显隐。 */
  getVideoCourtyard(): VideoCourtyardAuthoring | null {
    return this.node.getComponentInChildren(VideoCourtyardAuthoring);
  }

  /** 取得当前关保存的祭台、身体和运输节点，旧关没有该组件时返回空。 */
  getRitualAuthoring(): RitualAuthoring | null {
    return this.node.getComponentInChildren(RitualAuthoring);
  }

  /** 返回第二章餐馆的真实作者组件，供渲染和运行读取同一份保存结果。 */
  getRestaurantAuthoring(): RestaurantAuthoring | null {
    return this.node.getComponentInChildren(RestaurantAuthoring);
  }

  /** 医馆运行和渲染读取同一份已保存的六房作者节点与近身服务点。 */
  getClinicAuthoring(): ClinicAuthoring | null {
    return this.node.getComponentInChildren(ClinicAuthoring);
  }

  /** 按 APK 资源路径定位原生模型节点。 */

  getSourceNode(path: string): Node | null {
    return (
      this.getSourceBindings().find(
        /** 精确匹配原始资源路径。 */
        (s) => s.sourcePath === path,
      )?.node || null
    );
  }

  /** 通过固定资源键取得原始多色地形。 */

  getOriginalGroundNode(): Node | null {
    return this.getSourceNode('__originalGround');
  }

  /** 区分建造与招聘同名地贴，返回正确的作者节点。 */

  getMarkerNode(id: string, kind?: 'build' | 'hire'): Node | null {
    const key = id.startsWith('job:') ? id : kind === 'hire' ? `job:${id}` : id;

    return (
      this.node.getComponentsInChildren(UnlockPadAuthoring).find(
        /** 按包含招聘前缀的唯一键匹配地贴。 */
        (p) => p.key === key,
      )?.node || null
    );
  }

  /** 计算地贴相对原位置的变换，保持其世界 UI 锚点同步。 */

  getUnlockPadDelta(key: string): Mat4 {
    const pad = this.node.getComponentsInChildren(UnlockPadAuthoring).find(
      /** 找到需要计算锚点变换的地贴。 */
      (p) => p.key === key,
    );

    if (!pad) return new Mat4();

    const baseline = Mat4.fromTranslation(new Mat4(), pad.baselinePosition);

    return Mat4.multiply(new Mat4(), pad.node.worldMatrix, Mat4.invert(new Mat4(), baseline));
  }

  /** 把原招聘提示锚点变换到作者调整后的地贴位置。 */

  getJobAnchor(id: string, originalAnchor: { x: number; y: number; z: number }) {
    const point = Vec3.transformMat4(
      new Vec3(),
      new Vec3(originalAnchor.x, originalAnchor.y, originalAnchor.z),
      this.getUnlockPadDelta(`job:${id}`),
    );

    return { x: point.x, y: point.y, z: point.z };
  }

  /** 检查重复 ID、缺失引用、价格、职责及循环依赖，避免生成不可完成的关卡。 */

  validate(): string[] {
    const errors: string[] = [],
      pads = this.node.getComponentsInChildren(UnlockPadAuthoring);

    if (!(this.minX < this.maxX && this.minZ < this.maxZ))
      errors.push('可行走范围的最小值必须小于最大值');

    const byKey = new Map<string, UnlockPadAuthoring | DeliveryTaskAuthoring>();
    const facilities = new Set<string>();

    for (const f of this.node.getComponentsInChildren(FacilityAuthoring)) {
      if (!f.stationId || facilities.has(f.stationId))
        errors.push(`设施 ID 为空或重复：${f.stationId}`);

      facilities.add(f.stationId);
    }

    for (const pad of pads) {
      if (!pad.unlockId || byKey.has(pad.key)) errors.push(`地贴 ID 为空或重复：${pad.key}`);

      if (!Number.isFinite(pad.cost) || pad.cost < 0) errors.push(`地贴价格无效：${pad.key}`);

      if (
        pad.hasSectionGate &&
        (!Number.isInteger(pad.sectionGateSectionId) ||
          !Number.isInteger(pad.sectionGateExpansionId))
      )
        errors.push(`区域前置必须为整数：${pad.key}`);

      if (
        pad.kind === UnlockPadKind.Hire &&
        ![
          'cashier',
          'shelf',
          'feed',
          ...(this.getDefaultDefinition().ritual ? ['mower'] : []),
          ...(this.getDefaultDefinition().restaurant ? ['chef', 'porter', 'waiter'] : []),
          ...(this.getDefaultDefinition().clinic
            ? ['clinic-receptionist', 'clinic-nurse', 'clinic-housekeeper']
            : []),
        ].includes(pad.workerRole)
      ) {
        errors.push(`员工职责无效：${pad.key}（须为本关支持的岗位）`);
      }

      byKey.set(pad.key, pad);

      for (const id of pad.stationIds)
        if (!facilities.has(id)) errors.push(`${pad.key} 引用了不存在的设施 ${id}`);
    }

    const tasks = this.node.getComponentsInChildren(DeliveryTaskAuthoring);
    const defaults = this.getDefaultDefinition();
    const balance = this.node.getComponent(BalanceAuthoring);

    if (balance) errors.push(...balance.validate());

    for (const task of tasks) {
      if (!task.taskId || byKey.has(task.key)) errors.push(`任务 ID 为空或重复：${task.key}`);

      if (
        !(defaults.productCatalog || PRODUCTS)[task.product] ||
        !Number.isInteger(task.amount) ||
        task.amount < 1 ||
        !Number.isFinite(task.radius) ||
        task.radius <= 0 ||
        !Number.isFinite(task.reward) ||
        task.reward < 0
      )
        errors.push(`提交任务商品、数量、半径或奖励无效：${task.key}`);

      byKey.set(task.key, task);
    }

    const edges = new Map<string, { all: string[]; any: string[] }>();

    for (const task of tasks) {
      edges.set(task.key, { all: [...task.requires], any: [] });

      for (const id of task.requires)
        if (!byKey.has(id)) errors.push(`${task.key} 引用了不存在的前置 ${id}`);

      for (const id of task.unlocks)
        if (!(byKey.get(id) instanceof UnlockPadAuthoring))
          errors.push(`${task.key} 引用了不存在的建设阶段 ${id}`);
    }

    const references =
      /** 保留 AND/OR 各自语义，检查跨关卡、失效与重复节点引用。 */
      (pad: UnlockPadAuthoring, nodes: Node[], label: string): string[] => {
        const keys: string[] = [];

        for (const ref of nodes || []) {
          const target =
            ref?.getComponent(UnlockPadAuthoring) || ref?.getComponent(DeliveryTaskAuthoring);

          if (!target || byKey.get(target.key) !== target)
            errors.push(`${pad.key} 的${label}引用已丢失或属于其他关卡`);
          else if (keys.includes(target.key))
            errors.push(`${pad.key} 的${label}重复：${target.key}`);
          else keys.push(target.key);
        }

        return keys;
      };

    for (const pad of pads) {
      edges.set(pad.key, {
        all: references(pad, pad.prerequisites, '全部前置'),
        any: references(pad, pad.prerequisitesAny, '任一前置'),
      });
    }

    const reachable = new Set(this.initialUnlockedStages);
    let changed = true;

    // OR 分支可能存在可绕开的回边；按真实 AND/OR 条件传播可达性，避免误判合法解锁链。
    while (changed) {
      changed = false;

      for (const [key, dependencies] of edges) {
        if (reachable.has(key)) continue;

        const all = dependencies.all.every(
          /** 额外检查条件必须全部完成。 */
          (id) => reachable.has(id),
        );

        const any =
          !dependencies.any.length ||
          dependencies.any.some(
            /** 来自多个解锁入口的地贴只要求其中一个完成。 */
            (id) => reachable.has(id),
          );

        if (all && any) {
          reachable.add(key);
          changed = true;
        }
      }
    }

    for (const key of edges.keys())
      if (!reachable.has(key)) errors.push(`解锁链循环或无法从开局到达：${key}`);

    const balanceDefinition = {
      ...defaults,
      initialUnlockedStages: [...this.initialUnlockedStages],
      stages: pads
        .filter(
          /** 数值门槛读取当前作者建设身份，而不是生成脚本中的历史节点。 */
          (pad) => pad.kind === UnlockPadKind.Build,
        )
        .map(
          /** 升级条件验证只需要真实身份及当前前置图，其余字段在正式编译时生成。 */
          (pad) => ({
            id: pad.unlockId,
            requires: edges.get(pad.key)?.all || [],
            requiresAny: edges.get(pad.key)?.any || [],
          }),
        ),
      jobs: pads
        .filter(
          /** 招聘条件保持独立的岗位命名空间。 */
          (pad) => pad.kind === UnlockPadKind.Hire,
        )
        .map(
          /** 直接读取当前招聘前置，防止旧基线把已重排条件误判为不可达。 */
          (pad) => ({
            id: pad.unlockId,
            requires: edges.get(pad.key)?.all || [],
            requiresAny: edges.get(pad.key)?.any || [],
          }),
        ),
      deliveryTasks: tasks.map(
        /** 原生任务增删改名后，升级条件立即使用当前保存身份。 */
        (task) => task.compile(),
      ),
    } as LevelDefinition;

    errors.push(...validateBalanceDefinition(this.compileBalance(defaults), balanceDefinition));

    const groups = this.getDefaultDefinition().customerGroups || [];

    if (groups.length) {
      const markers = this.node.getComponentsInChildren(SpawnMarker);

      for (const marker of markers) {
        if (
          ![
            SpawnRole.InitialCustomer,
            SpawnRole.CustomerReplacement,
            SpawnRole.CustomerExit,
          ].includes(marker.role)
        )
          continue;

        if (
          !groups.some(
            /** 每个分区顾客标记都应绑定本关有效客群，空值不能悄悄使用基础数据。 */
            (group) => group.id === marker.customerGroupId,
          )
        )
          errors.push(`顾客标记缺少有效分区：${marker.node.name}`);
      }

      for (const group of groups)
        for (const role of [SpawnRole.CustomerReplacement, SpawnRole.CustomerExit]) {
          const count = markers.filter(
            /** 同一分区每种入口都要有唯一作者节点，避免重复锚点读取顺序不确定。 */
            (marker) => marker.role === role && marker.customerGroupId === group.id,
          ).length;

          if (count !== 1) errors.push(`分区 ${group.id} 的顾客入口或出口必须恰好一个`);
        }
    }

    try {
      const plan = this.getProgressionPlan();

      if (plan && this.datasetRoot !== 'mm') errors.push('当前店铺不支持自定义教程镜头方案');

      errors.push(...validateProgressionPlan(plan, this.getDefaultDefinition()));
    } catch (error) {
      errors.push(`教程镜头方案读取失败：${String(error)}`);
    }

    return errors;
  }

  /** 把编辑器节点编译为纯关卡数据；恢复存档前调用以确保新布局优先生效。 */

  compile(): Partial<LevelDefinition> {
    const errors = this.validate();

    if (errors.length) throw new Error(`关卡配置错误：\n${errors.join('\n')}`);

    const defaults = this.getDefaultDefinition();
    const pads = this.node.getComponentsInChildren(UnlockPadAuthoring);

    this.compileFacilityInteractions(defaults);

    const markers = this.node.getComponentsInChildren(SpawnMarker).sort(
      /** 按 Inspector 中的顺序字段稳定排列出生标记。 */
      (a, b) => a.index - b.index,
    );

    const point =
      /** 将 Creator 世界平面坐标转换为模拟层逻辑坐标，反转 Z 轴。 */
      (m: SpawnMarker) => ({
        x: m.node.worldPosition.x,
        z: -m.node.worldPosition.z,
        ...(m.node.worldPosition.y ? { y: m.node.worldPosition.y } : {}),
      });

    const padData =
      /** 提取地贴位置、费用和条件；设施解锁内容由调用处补齐。 */
      (pad: UnlockPadAuthoring) => ({
        id: pad.unlockId,
        name: pad.label,
        cost: pad.cost,
        x: pad.node.worldPosition.x,
        y: Math.abs(pad.node.worldPosition.y - 0.08) > 1e-6 ? pad.node.worldPosition.y - 0.08 : 0,
        z: -pad.node.worldPosition.z,
        requires: pad.prerequisites.map(
          /** 把拖入的节点引用转换为模拟层使用的唯一前置键。 */
          (ref) => dependencyKey(ref)!,
        ),
        requiresAny: (pad.prerequisitesAny || []).map(
          /** 任一入边独立保存，不折叠成全部前置。 */
          (ref) => dependencyKey(ref)!,
        ),
        sectionGate: pad.hasSectionGate
          ? { sectionId: pad.sectionGateSectionId, expansionId: pad.sectionGateExpansionId }
          : undefined,
        nodeName: pad.originalNodeName,
      });

    const transforms: Record<string, number[]> = {};

    for (const f of this.node.getComponentsInChildren(FacilityAuthoring)) {
      const matrix = Array.from(Mat4.toArray([], f.getDelta()));
      const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

      if (
        matrix.some(
          /** 仅在矩阵确实偏离单位矩阵时输出设施覆盖，避免默认场景浮点漂移。 */
          (v, i) => Math.abs(v - identity[i]) > 1e-7,
        )
      )
        transforms[f.stationId] = matrix;
    }

    const result: Partial<LevelDefinition> = {
      ...(this.baseDefinition ? defaults : {}),
      stations: defaults.stations,
      ...(defaults.interactionAreas ? { interactionAreas: defaults.interactionAreas } : {}),
      id: this.levelId,
      datasetRoot: this.datasetRoot,
      ...(this.compileBalance(defaults) ? { balance: this.compileBalance(defaults) } : {}),
      ...(defaults.padFocus || this.getPadFocusEditorData().padFocus
        ? { padFocus: { ...defaults.padFocus, ...this.getPadFocusEditorData().padFocus } }
        : {}),
      ...(this.datasetRoot === 'mm' ? { progressionPlan: this.getProgressionPlan() } : {}),
      stages: pads
        .filter(
          /** 筛选建造地贴。 */
          (p) => p.kind === UnlockPadKind.Build,
        )
        .map(
          /** 把建造配置与解锁设施列表组合为关卡定义。 */
          (p) => ({
            ...defaults.stages.find(
              /** 保留新数据包独有的开锁业务字段，仅覆盖作者明确编辑的地贴属性。 */
              (stage) => stage.id === p.unlockId,
            ),
            ...padData(p),
            stations: [...p.stationIds],
          }),
        ),
      jobs: pads
        .filter(
          /** 筛选招聘地贴。 */
          (p) => p.kind === UnlockPadKind.Hire,
        )
        .map(
          /** 保留默认岗位分工和资源配置，并应用作者修改的费用、条件及出生点。 */
          (p) => ({
            ...defaults.jobs.find(
              /** 查找该岗位的 APK 默认配置。 */
              (j) => j.id === p.unlockId,
            ),
            ...padData(p),
            role: p.workerRole as WorkerJobDefinition['role'],
            ...(markers.find(
              /** 找到与招聘岗位对应的独立员工出生标记。 */
              (m) => m.role === SpawnRole.Worker && m.markerId === p.unlockId,
            )
              ? {
                  spawnPoint: point(
                    markers.find(
                      /** 读取已确认存在的岗位出生标记。 */
                      (m) => m.role === SpawnRole.Worker && m.markerId === p.unlockId,
                    )!,
                  ),
                }
              : {}),
          }),
        ),
      deliveryTasks: this.node.getComponentsInChildren(DeliveryTaskAuthoring).map(
        /** 空数组也覆盖基础 JSON，删除全部作者任务后不得恢复隐藏的提交点与通关门槛。 */
        (task) => task.compile(),
      ),
      facilityTransforms: transforms,
      initialUnlockedStages: [...this.initialUnlockedStages],
    };

    const player = markers.find(
      /** 定位玩家初始出生标记。 */
      (m) => m.role === SpawnRole.Player,
    );

    if (player) result.playerSpawn = point(player);

    for (const [role, key] of [
      [SpawnRole.CustomerReplacement, 'customerSpawns'],
      [SpawnRole.CustomerExit, 'customerExits'],
    ] as const) {
      const found = markers.filter(
        /** 筛选当前入口或出口用途的标记。 */
        (m) => m.role === role,
      );

      if (found.length) result[key] = found.map(point);
    }

    const first = markers.filter(
      /** 筛选首次顾客的解锁激活标记。 */
      (m) => m.role === SpawnRole.InitialCustomer,
    );

    if (first.length)
      result.customerActivationSlots = first.map(
        /** 保留原顾客槽身份，覆盖激活地贴和作者摆放的位置。 */
        (m) => ({
          ...defaults.customerActivationSlots.find(
            /** 按槽 ID 查找原顾客激活配置。 */
            (s) => s.id === m.markerId,
          ),
          id: m.markerId,
          stage: m.activationStage,
          initialPosition: point(m),
          ...(defaults.customerGroups?.length ? { customerGroupId: m.customerGroupId } : {}),
        }),
      );

    if (defaults.customerGroups?.length)
      result.customerGroups = defaults.customerGroups.map(
        /** 补员和离店入口分别读取同分区作者节点，拖动后不再沿用基础 JSON 坐标。 */
        (group) => {
          const spawn = markers.find(
            /** 每个分区使用自己保存的后续顾客入口。 */
            (marker) =>
              marker.role === SpawnRole.CustomerReplacement && marker.customerGroupId === group.id,
          );

          const exit = markers.find(
            /** 每个分区使用自己保存的离场入口。 */
            (marker) =>
              marker.role === SpawnRole.CustomerExit && marker.customerGroupId === group.id,
          );

          return {
            ...group,
            ...(spawn ? { spawnPoint: point(spawn) } : {}),
            ...(exit ? { exitPoint: point(exit) } : {}),
          };
        },
      );

    const cash = markers.filter(
      /** 筛选开局现金标记。 */
      (m) => m.role === SpawnRole.InitialCash,
    );

    if (cash.length)
      result.initialCash = cash.map(
        /** 保留每张开局现金的唯一身份、世界高度与面值。 */
        (m) => ({
          id: m.markerId,
          ...point(m),
          y: m.node.worldPosition.y,
          value: m.cashValue,
        }),
      );

    const obstacles = this.node.getComponentsInChildren(ObstacleAuthoring);

    result.navigation = {
      bounds: { minX: this.minX, maxX: this.maxX, minZ: this.minZ, maxZ: this.maxZ },
      obstacles: obstacles.length
        ? obstacles.map(
            /** 把作者编辑的障碍范围转换为导航包围框。 */
            (o) => o.compile(),
          )
        : defaults.navigation.obstacles,
    };

    if (this.camera) {
      const playerPosition = player?.node.worldPosition;
      const position = this.camera.node.worldPosition;

      result.camera = {
        ...defaults.camera,
        offset: {
          x: position.x - (playerPosition?.x || 0),
          y: position.y - (playerPosition?.y || 0),
          z: position.z - (playerPosition?.z || 0),
        },
        orthoHeight: this.camera.orthoHeight,
      };
    }

    if (defaults.ritual) {
      const ritual = this.getRitualAuthoring();

      if (!ritual) throw new Error('视频关缺少已保存的祭台作者节点');

      result.ritual = ritual.getDefinition(defaults.ritual);

      result.walkableSurfaces = this.node
        .getComponentsInChildren(WalkableSurfaceAuthoring)
        .map(
          /** 游戏只读取已保存的台面和阶梯，不能在运行时补造高台。 */ (surface) =>
            surface.compile(),
        );
    }

    const hazards = this.getGameplayHazardsAuthoring();

    if (hazards) Object.assign(result, hazards.getDefinitions(defaults));

    if (defaults.restaurant) {
      const restaurant = this.getRestaurantAuthoring();

      if (!restaurant) throw new Error('第二章缺少已保存的餐馆作者节点');

      result.restaurant = restaurant.getDefinition(defaults.restaurant);

      const kitchen = result.stations!.find(
        /** 厨房双输入按作者世界落点编译，不能与第一段织布机原料槽混用。 */
        (station) => station.id === defaults.restaurant!.kitchenStationId,
      );

      if (kitchen) restaurant.compileKitchen(kitchen);
    }

    if (defaults.clinic) {
      const clinic = this.getClinicAuthoring();

      if (!clinic) throw new Error('第三章缺少已保存的六房医馆作者节点');

      result.clinic = clinic.getDefinition(defaults.clinic);
    }

    return result;
  }

  /** 仅在编辑器明确调用时重建默认关卡，游戏启动不会覆盖手工编辑。 */

  async buildDefaultLayout(meshMapJson: string) {
    if (!EDITOR) throw new Error('只允许在 Creator 编辑器构建关卡');

    return buildDefaultLevel(this, JSON.parse(meshMapJson));
  }

  /** 仅通过编辑器显式补齐交互作者节点，重复执行保留所有已保存的点位与范围。 */
  async buildInteractionLayout(paletteJson = '{}') {
    if (!EDITOR) throw new Error('只允许在 Creator 编辑器补齐交互点位');

    return buildFacilityInteractions(this, JSON.parse(paletteJson));
  }

  /** 仅为第二章补齐交互节点及颜色，第一段已经保存的操作边线不会被全局重着色。 */
  async buildRestaurantInteractionLayout(paletteJson = '{}') {
    if (!EDITOR) throw new Error('只允许在 Creator 编辑器补齐餐馆交互点位');

    const defaults = this.getDefaultDefinition();

    const ids = defaults.stations
      .filter(
        /** 稳定章节设施前缀避免触及旧棉田、织布机及祭台作者节点。 */
        (station) => station.id.startsWith('video-'),
      )
      .map(
        /** 补建器只接收本章明确的设施身份，不按坐标范围猜测归属。 */
        (station) => station.id,
      );

    return buildFacilityInteractions(this, JSON.parse(paletteJson), ids);
  }

  /** 显式同步修正后的原版规则和标记，保留已保存的地形、设施变换及游玩镜头。 */
  async syncDefaultRules(meshMapJson: string) {
    if (!EDITOR) throw new Error('只允许在 Creator 编辑器同步关卡规则');

    const defaults = this.getDefaultDefinition();

    for (const station of defaults.stations)
      if (!this.getFacilityNode(station.id))
        throw new Error(`缺少设施作者节点，不能仅同步规则：${station.id}`);

    const temporary = new Node('原版规则同步 · 临时构建');

    this.node.parent!.addChild(temporary);
    const source = temporary.addComponent(LevelAuthoring);

    source.baseDefinition = this.baseDefinition;
    source.datasetRoot = this.datasetRoot;

    try {
      const result = await buildDefaultLevel(source, JSON.parse(meshMapJson));

      if (result.errors.length) throw new Error(`原版规则无效：${result.errors.join('\n')}`);

      const prefixes = ['03 ', '04 ', '05 ', '06 ', '08 '];

      const replaced = this.node.children.filter(
        /** 仅替换规则分组，作者编辑的模型和镜头不参与同步。 */
        (child) =>
          prefixes.some(
            /** 分组前缀与首次建场入口保持一致。 */ (prefix) => child.name.startsWith(prefix),
          ),
      );

      /** 检查标记是否属于待替换分组，避免留下已销毁节点的序列化引用。 */
      const isReplaced = (node: Node): boolean => {
        for (let ancestor: Node | null = node; ancestor; ancestor = ancestor.parent)
          if (replaced.includes(ancestor)) return true;

        return false;
      };

      this.editorOnlyNodes = this.editorOnlyNodes.filter(
        /** 保留模型层自有的调试节点；新规则的定位标记随后单独接入。 */
        (node) => node?.isValid && !isReplaced(node),
      );

      for (const group of replaced) {
        group.removeFromParent();
        group.destroy();
      }

      for (const group of [...temporary.children])
        if (
          prefixes.some(
            /** 仅转移原生规则节点；临时模型和相机随临时根销毁。 */
            (prefix) => group.name.startsWith(prefix),
          )
        )
          group.setParent(this.node, true);

      this.editorOnlyNodes.push(...source.editorOnlyNodes);
      this.levelId = source.levelId;
      this.initialUnlockedStages = [...source.initialUnlockedStages];
      this.minX = source.minX;
      this.maxX = source.maxX;
      this.minZ = source.minZ;
      this.maxZ = source.maxZ;

      return { ...result, camera: this.camera?.node.uuid, errors: this.validate() };
    } finally {
      temporary.removeFromParent();
      temporary.destroy();
    }
  }
}
