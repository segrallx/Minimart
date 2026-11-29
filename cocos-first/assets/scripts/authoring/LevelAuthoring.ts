import { _decorator, Camera, CCString, Component, Mat4, Node, Vec3 } from 'cc';
import { EDITOR } from 'cc/env';
import { createDefaultLevelDefinition } from '../level/LevelDefaults';
import type { LevelDefinition, WorkerJobDefinition } from '../level/LevelDefinition';
import { FacilityAuthoring } from './FacilityAuthoring';
import { StaticSourceAuthoring } from './StaticSourceAuthoring';
import { UnlockPadAuthoring, UnlockPadKind } from './UnlockPadAuthoring';
import { SpawnMarker, SpawnRole } from './SpawnMarker';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { buildDefaultLevel } from './LevelEditorBuilder';

const { ccclass, property, menu, executeInEditMode } = _decorator;

/** 已保存的 Creator 场景决定布局；编辑器 API 不进入纯模拟层。 */

@ccclass('LevelAuthoring')
@menu('MiniMart/关卡编辑入口')
@executeInEditMode
export class LevelAuthoring extends Component {
  @property({ displayName: '关卡 ID' })
  levelId = 'minimart-apk-1.89.5-level1';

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
    tooltip: '默认留空。用于自定义起始场景，可填写地贴 ID。',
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

    const byKey = new Map<string, UnlockPadAuthoring>();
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
        pad.kind === UnlockPadKind.Hire &&
        !['cashier', 'shelf', 'feed'].includes(pad.workerRole)
      ) {
        errors.push(`员工职责无效：${pad.key}（只允许 cashier / shelf / feed）`);
      }

      byKey.set(pad.key, pad);

      for (const id of pad.stationIds)
        if (!facilities.has(id)) errors.push(`${pad.key} 引用了不存在的设施 ${id}`);
    }

    const edges = new Map<string, string[]>();

    for (const pad of pads) {
      const keys: string[] = [];

      for (const ref of pad.prerequisites) {
        const target = ref?.getComponent(UnlockPadAuthoring);

        if (!target || !byKey.has(target.key)) errors.push(`${pad.key} 的前置地贴引用已丢失`);
        else keys.push(target.key);
      }

      edges.set(pad.key, keys);
    }

    const visiting = new Set<string>(),
      visited = new Set<string>();

    const visit =
      /** 用深度优先遍历记录当前依赖链，发现回边时报告具体循环路径。 */
      (key: string, chain: string[]) => {
        if (visiting.has(key)) {
          errors.push(`解锁链循环：${[...chain, key].join(' → ')}`);

          return;
        }

        if (visited.has(key)) return;

        visiting.add(key);

        for (const dep of edges.get(key) || []) visit(dep, [...chain, key]);

        visiting.delete(key);
        visited.add(key);
      };

    for (const key of edges.keys()) visit(key, []);

    return errors;
  }

  /** 把编辑器节点编译为纯关卡数据；恢复存档前调用以确保新布局优先生效。 */

  compile(): Partial<LevelDefinition> {
    const errors = this.validate();

    if (errors.length) throw new Error(`关卡配置错误：\n${errors.join('\n')}`);

    const defaults = createDefaultLevelDefinition();
    const pads = this.node.getComponentsInChildren(UnlockPadAuthoring);

    const markers = this.node.getComponentsInChildren(SpawnMarker).sort(
      /** 按 Inspector 中的顺序字段稳定排列出生标记。 */
      (a, b) => a.index - b.index,
    );

    const point =
      /** 将 Creator 世界平面坐标转换为模拟层逻辑坐标，反转 Z 轴。 */
      (m: SpawnMarker) => ({ x: m.node.worldPosition.x, z: -m.node.worldPosition.z });

    const padData =
      /** 提取地贴位置、费用和条件；设施解锁内容由调用处补齐。 */
      (pad: UnlockPadAuthoring) => ({
        id: pad.unlockId,
        name: pad.label,
        cost: pad.cost,
        x: pad.node.worldPosition.x,
        z: -pad.node.worldPosition.z,
        requires: pad.prerequisites.map(
          /** 把拖入的节点引用转换为模拟层使用的唯一前置键。 */
          (ref) => ref.getComponent(UnlockPadAuthoring)!.key,
        ),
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
      id: this.levelId,
      stages: pads
        .filter(
          /** 筛选建造地贴。 */
          (p) => p.kind === UnlockPadKind.Build,
        )
        .map(
          /** 把建造配置与解锁设施列表组合为关卡定义。 */
          (p) => ({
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
        }),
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
        offset: {
          x: position.x - (playerPosition?.x || 0),
          y: position.y - (playerPosition?.y || 0),
          z: position.z - (playerPosition?.z || 0),
        },
        orthoHeight: this.camera.orthoHeight,
      };
    }

    return result;
  }

  /** 仅在编辑器明确调用时重建默认关卡，游戏启动不会覆盖手工编辑。 */

  async buildDefaultLayout(meshMapJson: string) {
    if (!EDITOR) throw new Error('只允许在 Creator 编辑器构建关卡');

    return buildDefaultLevel(this, JSON.parse(meshMapJson));
  }
}
