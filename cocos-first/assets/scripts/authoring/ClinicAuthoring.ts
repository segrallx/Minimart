import {
  _decorator,
  assetManager,
  Component,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Quat,
  Vec3,
} from 'cc';
import { EDITOR } from 'cc/env';
import type { ClinicDefinition } from '../simulation/ClinicSystem';
import type { Point } from '../simulation/SimulationTypes';
import { FacilityAuthoring } from './FacilityAuthoring';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';
import { InteractionCueAuthoring } from './InteractionCueAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';
import { LevelAuthoring } from './LevelAuthoring';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { RegionLabelAuthoring } from './RegionLabelAuthoring';
import { SpawnMarker, SpawnRole } from './SpawnMarker';
import { UnlockPadAuthoring, UnlockPadKind } from './UnlockPadAuthoring';
import { VideoCourtyardAuthoring } from './VideoCourtyardAuthoring';

const { ccclass, property, menu } = _decorator;
const builtinBox = '1263d74c-8167-4928-91a6-4e2672411f47@a804a';

/** 读取持久导入资源，保存后重开仍保留网格和材质身份。 */
async function persistent<T>(uuid: string): Promise<T> {
  return new Promise(
    /** 缺资源立即中止，不保存只有空节点的作者层级。 */ (resolve, reject) =>
      assetManager.loadAny(
        uuid,
        /** 只接收真实资源，不在运行时生成新网格。 */ (error, value) =>
          error ? reject(error) : resolve(value as T),
      ),
  );
}

/** 统一反转Creator世界Z轴，节点移动后的实际位置直接进入经营定义。 */
function point(node: Node): Point {
  const value = node.worldPosition;

  return { x: value.x, y: value.y, z: -value.z };
}

/** 原生医馆保存整片南区、六间房和两扇跨章门；运行仅同步状态，不临时拼地图。 */
@ccclass('ClinicAuthoring')
@menu('MiniMart/第三章疗愈房地编')
export class ClinicAuthoring extends Component {
  @property({ min: 0.1, displayName: '靠近疗养所需秒数' })
  treatmentSeconds = 4;
  @property({ type: Node, displayName: '一次解锁的完整第3章区域' })
  areaRoot: Node | null = null;
  @property({ type: Node, displayName: '第1、2章共同南墙与两扇门' })
  boundaryRoot: Node | null = null;
  @property({ type: [Node], displayName: '区域四角（按环绕顺序）' })
  boundsCorners: Node[] = [];
  @property({ type: [Node], displayName: '两扇门的封闭门叶（整区解锁后隐藏）' })
  gateClosures: Node[] = [];
  @property({ type: [Node], displayName: '两扇门中心点' })
  gatePoints: Node[] = [];
  @property({ type: [Node], displayName: '房间床体与营业道具' })
  roomNodes: Node[] = [];
  @property({ type: [Node], displayName: '床上人体中心' })
  bedPoints: Node[] = [];
  @property({ type: [Node], displayName: '玩家疗养站位' })
  servicePoints: Node[] = [];
  @property({ type: [Node], displayName: '清洁站位' })
  cleanPoints: Node[] = [];
  @property({ type: [Node], displayName: '房门中心' })
  doorPoints: Node[] = [];
  @property({ type: [Node], displayName: '疗养进度条父节点' })
  progressRoots: Node[] = [];
  @property({ type: [Node], displayName: '疗养进度条填充（中心枢轴）' })
  progressFills: Node[] = [];
  @property({ type: [Node], displayName: '清扫者头顶进度条父节点' })
  cleanProgressRoots: Node[] = [];
  @property({ type: [Node], displayName: '清扫进度条填充（中心枢轴）' })
  cleanProgressFills: Node[] = [];
  @property({ type: [Node], displayName: '房号编辑标记（游玩隐藏）' })
  roomLabelNodes: Node[] = [];
  @property({ type: [Node], displayName: '每房门口顾客放币点' })
  doorCashPoints: Node[] = [];
  @property({ type: [InteractionAreaAuthoring], displayName: '每房疗养真实范围' })
  roomServiceAreas: InteractionAreaAuthoring[] = [];
  @property({ type: [InteractionAreaAuthoring], displayName: '每房清扫真实范围' })
  roomCleanAreas: InteractionAreaAuthoring[] = [];
  @property({ type: [Node], displayName: '每房疗养操作框' })
  serviceCueRoots: Node[] = [];
  @property({ type: [Node], displayName: '每房清扫操作框' })
  cleanCueRoots: Node[] = [];
  @property({ type: [Node], displayName: '待清洁床单' })
  dirtyNodes: Node[] = [];
  @property({ type: [Node], displayName: '已整理的干净床单' })
  cleanLinenNodes: Node[] = [];
  @property({ type: [Node], visible: false })
  mealNodes: Node[] = [];
  @property({ visible: false })
  roomIds: string[] = [];
  @property({ type: Node, displayName: '医馆独立接诊台' })
  cashNode: Node | null = null;
  @property({ type: Node, displayName: '医馆顾客外部出生点' })
  spawnPoint: Node | null = null;
  @property({ type: Node, displayName: '医馆顾客独立离开点' })
  exitPoint: Node | null = null;
  @property({ type: [Node], displayName: '独立候诊队列' })
  waitingPoints: Node[] = [];
  @property({ type: Node, displayName: '接诊员与玩家接诊站位' })
  receptionPoint: Node | null = null;
  @property({ type: InteractionAreaAuthoring, displayName: '桌后接诊真实范围' })
  receptionArea: InteractionAreaAuthoring | null = null;
  @property({ type: Node, displayName: '玩家收费与领币站位' })
  paymentPoint: Node | null = null;
  @property({ type: Node, displayName: '旧档兼容领币点（新流程在每房门口领）' })
  cashPickupPoint: Node | null = null;
  @property({ type: Node, displayName: '顾客康复交费点' })
  depositPoint: Node | null = null;
  @property({ type: [Node], displayName: '康复付款队列（与候诊分开）' })
  paymentWaitingPoints: Node[] = [];
  @property({ type: Node, displayName: '清洁后勤站位' })
  laundryPoint: Node | null = null;
  @property({ type: Node, displayName: '净布草后勤站位' })
  linenPoint: Node | null = null;
  @property({ type: Node, displayName: '护理员独立待命点' })
  nurseIdlePoint: Node | null = null;
  @property({ type: Node, displayName: '保洁员独立待命点' })
  housekeeperIdlePoint: Node | null = null;

  /** 游戏加载即隐藏未开放区域，Editor始终保留完整可编辑作者层级。 */
  onLoad(): void {
    if (!EDITOR) this.updateVisibility({ unlockedStages: [], stations: [] });
  }

  /** 整区与双门读取同一阶段，未建房只隐藏床体，不隐藏上下排通路。 */
  updateVisibility(state: any): void {
    if (EDITOR) return;

    const expanded = state.unlockedStages.includes('clinic-expansion');

    if (this.areaRoot) this.areaRoot.active = expanded;

    if (this.boundaryRoot)
      this.boundaryRoot.active = state.unlockedStages.includes('video-expansion');

    for (const gate of this.gateClosures) gate.active = !expanded;

    for (const [index, root] of this.roomNodes.entries())
      root.active = expanded && state.unlockedStages.includes('build-' + this.roomIds[index]);

    for (const label of this.roomLabelNodes) label.active = false;

    for (const [index, id] of this.roomIds.entries()) {
      const room = state.clinic?.rooms?.find(
        /** 状态按稳定房号读取，不能用数组顺序替代房间身份。 */ (entry: any) => entry.id === id,
      );

      if (this.serviceCueRoots[index]) this.serviceCueRoots[index].active = room?.phase !== 'dirty';

      if (this.cleanCueRoots[index]) this.cleanCueRoots[index].active = room?.phase === 'dirty';
    }
  }

  /** 编译全部房间和公共点位，原生节点变换是预览与存档恢复时唯一布局来源。 */
  getDefinition(base: ClinicDefinition): ClinicDefinition {
    if (
      !this.spawnPoint ||
      !this.exitPoint ||
      !this.receptionPoint ||
      !this.paymentPoint ||
      !this.depositPoint ||
      !this.laundryPoint ||
      !this.linenPoint ||
      this.roomNodes.length !== base.rooms.length
    )
      throw new Error('第三章原生作者引用不完整，请在Creator补建并保存');

    const corners = this.boundsCorners.map(
      /** 保存顶点支持后续调整整区边界。 */ (node) => point(node),
    );

    return {
      ...base,
      treatmentSeconds: this.treatmentSeconds,
      bounds: {
        minX: Math.min(...corners.map(/** 求实际保存的西边界。 */ (value) => value.x)),
        maxX: Math.max(...corners.map(/** 求实际保存的东边界。 */ (value) => value.x)),
        minZ: Math.min(...corners.map(/** 求实际保存的南边界。 */ (value) => value.z)),
        maxZ: Math.max(...corners.map(/** 求实际保存的北边界。 */ (value) => value.z)),
      },
      spawnPoint: point(this.spawnPoint),
      exitPoint: point(this.exitPoint),
      waitingPoints: this.waitingPoints.map(/** 顺序对应独立候诊槽。 */ (node) => point(node)),
      receptionPoint: point(this.receptionPoint),
      receptionArea: this.receptionArea?.vertices.map(
        /** 接诊范围来自实际框顶点，玩家站在显示框内即可办理。 */ (node) => point(node),
      ),
      paymentPoint: point(this.paymentPoint),
      depositPoint: point(this.depositPoint),
      paymentWaitingPoints: this.paymentWaitingPoints.map(
        /** 康复客只排本区收银队列，不占入口候诊槽或其它章节现金台。 */ (node) => point(node),
      ),
      laundryPoint: point(this.laundryPoint),
      linenPoint: point(this.linenPoint),
      nurseIdlePoint: this.nurseIdlePoint ? point(this.nurseIdlePoint) : base.nurseIdlePoint,
      housekeeperIdlePoint: this.housekeeperIdlePoint
        ? point(this.housekeeperIdlePoint)
        : base.housekeeperIdlePoint,
      gates: base.gates?.map(
        /** 门中心同样取保存引用，日后挪门不会留下旧跨章锚点。 */ (gate, index) => ({
          ...gate,
          ...point(this.gatePoints[index]),
        }),
      ),
      rooms: base.rooms.map(
        /** 移动床父节点时，人体、服务、清洁和进度条一起移动。 */ (room, index) => ({
          ...room,
          bedPoint: point(this.bedPoints[index]),
          bedYaw:
            (-Quat.toEuler(new Vec3(), this.roomNodes[index].worldRotation).y * Math.PI) / 180,
          servicePoint: point(this.servicePoints[index]),
          cleanPoint: point(this.cleanPoints[index]),
          doorPoint: point(this.doorPoints[index]),
          doorCashPoint: this.doorCashPoints[index]
            ? point(this.doorCashPoints[index])
            : room.doorCashPoint,
          serviceArea: this.roomServiceAreas[index]?.vertices.map(
            /** 疗养和清扫分别保存自己的可编辑顶点。 */ (node) => point(node),
          ),
          cleanArea: this.roomCleanAreas[index]?.vertices.map(
            /** 清扫操作与疗养点分离，避免刚治好仍原地站着就清掉垃圾。 */ (node) => point(node),
          ),
        }),
      ),
    };
  }

  /** 初建前把旧南墙与旧门楼精确替换为双门，不保留会重新挡路的旧碰撞引用。 */
  private removeOldSouthBoundary(level: LevelAuthoring): number {
    const courtyard = level.node.getComponentsInChildren(VideoCourtyardAuthoring)[0];

    if (!courtyard) throw new Error('找不到视频院落原生作者，不能安全打开南门');

    const removed = new Set<Node>();

    /** 只替换南边界明确节点，第一章其它模型与手工作者位置保持不变。 */
    const south = (node: Node) =>
      node.name.startsWith('南墙') || node.name.startsWith('碰撞 · 南墙');

    for (const node of [...courtyard.walls, ...courtyard.blockerNodes])
      if (south(node)) removed.add(node);

    for (const node of courtyard.gatehouses)
      if (node.name.startsWith('南门高门楼')) removed.add(node);

    courtyard.walls = courtyard.walls.filter(
      /** 移除旧引用后才销毁节点。 */ (node) => !removed.has(node),
    );

    courtyard.blockerNodes = courtyard.blockerNodes.filter(
      /** 已销毁碰撞不得再被旧院落数组编译或显露。 */ (node) => !removed.has(node),
    );

    courtyard.gatehouses = courtyard.gatehouses.filter(
      /** 北门高门楼仍保留原状。 */ (node) => !removed.has(node),
    );

    courtyard.landmarks = courtyard.landmarks.filter(
      /** 南门替换后同步移除地标引用，避免保存重开留下失效空槽。 */
      (node) => !!node && !removed.has(node),
    );

    for (const node of removed) {
      node.removeFromParent();
      node.destroy();
    }

    for (const node of courtyard.exteriorProps) {
      const value = point(node);

      if (value.z < -43 && value.z > -117 && value.x > -78 && value.x < 78)
        node.setWorldPosition(-91, node.worldPosition.y, node.worldPosition.z);
    }

    return removed.size;
  }

  /** 已有六房可单独补付款队列，不重建床、房墙或玩家已经调整的作者点。 */
  ensurePaymentQueue() {
    if (!EDITOR) throw new Error('只能在Creator中补医馆付款队列');

    const clinic = this.node.parent?.getComponent(LevelAuthoring)?.getDefaultDefinition().clinic;

    if (!clinic || !this.cashNode) throw new Error('尚未建好独立医馆收银台');

    const locations = clinic.paymentWaitingPoints || [clinic.depositPoint!];

    if (this.paymentWaitingPoints.length >= locations.length)
      return { preserved: true, slots: this.paymentWaitingPoints.length };

    for (const [index, location] of locations.entries()) {
      if (this.paymentWaitingPoints[index]) continue;

      const node = new Node('康复付款队列槽 ' + (index + 1));

      this.cashNode.addChild(node);
      node.setWorldPosition(location.x, location.y || 0, -location.z);
      const author = node.addComponent(InteractionPointAuthoring);

      author.kind = 'customerSlots';
      author.index = index;
      author.sourceJson = JSON.stringify(location);
      this.paymentWaitingPoints.push(node);
    }

    return { preserved: false, slots: this.paymentWaitingPoints.length };
  }

  /** 将首单验证暴露的付款点移出柜台导航膨胀范围，其它房间和作者位置保持原样。 */
  refinePaymentAccess() {
    if (!EDITOR) throw new Error('只能在Creator中修正医馆付款通行点');

    const clinic = this.node.parent?.getComponent(LevelAuthoring)?.getDefaultDefinition().clinic;

    if (!clinic?.depositPoint || !this.depositPoint || !clinic.paymentWaitingPoints)
      throw new Error('请先刷新含六个付款队列点的第三章定义');

    this.ensurePaymentQueue();
    this.depositPoint.setWorldPosition(clinic.depositPoint.x, 0, -clinic.depositPoint.z);

    for (const [index, location] of clinic.paymentWaitingPoints.entries())
      this.paymentWaitingPoints[index].setWorldPosition(location.x, 0, -location.z);

    return {
      depositPoint: point(this.depositPoint),
      paymentWaitingPoints: this.paymentWaitingPoints.map(
        /** 输出保存坐标供完整导航复测，不通过放宽到达阈值掩盖碰撞。 */ (node) => point(node),
      ),
    };
  }

  /** 按用户反馈隐藏会与地贴争夺画面的白色铺路面，保留实体地坪和全部通行数据。 */
  hidePathFloors() {
    if (!EDITOR) throw new Error('只能在Creator中保存铺路面的隐藏状态');

    const hidden = [];

    for (const name of ['中央走廊', '首章南门接走廊', '餐厅南门接前厅']) {
      const node = this.areaRoot?.getChildByName(name);

      if (!node) continue;

      node.active = false;
      hidden.push(node.name);
    }

    return { hidden, navigationChanged: false };
  }

  /** 把六条进度条移到各自床的上方，远离床侧玩家头部与背负金币，不改变实际服务点。 */
  repositionProgressBars() {
    if (!EDITOR) throw new Error('只能在Creator中保存疗养进度条位置');

    const positions = [];

    for (const [index, root] of this.progressRoots.entries()) {
      const bed = this.bedPoints[index];

      if (!bed) throw new Error('进度条缺少对应床位：' + index);

      root.setWorldPosition(bed.worldPosition.x, 5, bed.worldPosition.z);
      positions.push({ roomId: this.roomIds[index], point: point(root) });
    }

    return { positions, servicePointsChanged: false };
  }

  /** 为每房补一条持久清扫进度条，运行只跟随实际清扫者并读取清扫进度，不改疗养条或工作点。 */
  ensureCleaningProgressBars() {
    if (!EDITOR) throw new Error('只能在Creator中保存清扫头顶进度条');

    const background = this.progressRoots[0]
      ?.getChildByName('进度条底框')
      ?.getComponent(MeshRenderer);

    const mesh = background?.mesh;
    const dark = background?.sharedMaterials[0];

    const amber = this.gateClosures[0]?.getChildByName('门叶金币横梁')?.getComponent(MeshRenderer)
      ?.sharedMaterials[0];

    if (!mesh || !dark || !amber || this.roomNodes.length !== 6 || this.cleanPoints.length !== 6)
      throw new Error('六房或持久进度条资源缺失，不能补建清扫进度条');

    let created = 0;

    for (const [index, parent] of this.roomNodes.entries()) {
      let root = this.cleanProgressRoots[index];

      if (!root?.isValid) root = parent.getChildByName('清扫者头顶进度条') || undefined;

      if (!root) {
        root = new Node('清扫者头顶进度条');
        parent.addChild(root);

        root.setWorldPosition(
          this.cleanPoints[index].worldPosition.x,
          6,
          this.cleanPoints[index].worldPosition.z,
        );

        const back = new Node('清扫进度条底框');

        root.addChild(back);
        back.setScale(5.4, 0.7, 0.35);
        const backRenderer = back.addComponent(MeshRenderer);

        backRenderer.mesh = mesh;
        backRenderer.sharedMaterials = [dark];
        created++;
      }

      let fill = this.cleanProgressFills[index];

      if (!fill?.isValid) fill = root.getChildByName('清扫进度条填充') || undefined;

      if (!fill) {
        fill = new Node('清扫进度条填充');
        root.addChild(fill);
        fill.setPosition(0, 0, 0.26);
        fill.setScale(5, 0.45, 0.08);
        const renderer = fill.addComponent(MeshRenderer);

        renderer.mesh = mesh;
        renderer.sharedMaterials = [amber];
      }

      this.cleanProgressRoots[index] = root;
      this.cleanProgressFills[index] = fill;
    }

    return {
      created,
      cleaningProgressBars: this.cleanProgressRoots.length,
      cleaningProgressFills: this.cleanProgressFills.length,
      existingTreatmentBarsChanged: false,
      servicePointsChanged: false,
    };
  }

  /** 静态房号只保留Editor作者语义；运行房名由建设地贴及已建房动态状态提供，避免遮住价格。 */
  hideStaticRoomLabels() {
    if (!EDITOR) throw new Error('只能在Creator中保存静态房号的游玩显隐');

    const labels = this.node.getComponentsInChildren(RegionLabelAuthoring).filter(
      /** 只处理本章六个房号，不碰其他章节或公共设施标牌。 */
      (author) => author.labelId.startsWith('clinic-room-') && author.labelId.endsWith('-label'),
    );

    this.roomLabelNodes = labels.map(
      /** 现有DOM标牌按阶段判定，设置同一显露与隐藏阶段可确保游戏中始终不显示。 */
      (author) => {
        author.requiresStage = 'clinic-expansion';
        author.hideAfterStage = 'clinic-expansion';

        return author.node;
      },
    );

    return { editorLabelsPreserved: this.roomLabelNodes.length, runtimeVisible: false };
  }

  /** 显式移动区域地贴到门前净空，避开闭合门叶的默认镜头遮挡，不自动覆盖日后手工摆位。 */
  repositionClinicEntryPad() {
    if (!EDITOR) throw new Error('只能在Creator中调整第3章区域地贴');

    const level = this.node.parent?.getComponent(LevelAuthoring);

    const source = level?.getDefaultDefinition().stages.find(
      /** 只移动本章唯一的区域地贴，不改变房间、岗位、价格或解锁关系。 */
      (stage) => stage.id === 'clinic-expansion',
    );

    const pad = level?.node
      .getComponentsInChildren(UnlockPadAuthoring)
      .find(/** 使用稳定身份定位真实作者节点。 */ (entry) => entry.unlockId === 'clinic-expansion');

    if (!source || !pad) throw new Error('第3章区域地贴作者或基础位置缺失');

    pad.node.setWorldPosition(source.x, pad.node.worldPosition.y, -source.z);
    pad.baselinePosition.set(pad.node.worldPosition);

    return {
      id: pad.unlockId,
      point: point(pad.node),
      cost: pad.cost,
      prerequisitesChanged: false,
    };
  }

  /** 幂等补建区域四原生地贴及直接前置，重复执行保留手工摆位，不创建额外场地或设施。 */
  ensureFinalAreaPad() {
    if (!EDITOR) throw new Error('只能在Creator中补建区域四终点地贴');

    const level = this.node.parent?.getComponent(LevelAuthoring);
    const definition = level?.getDefaultDefinition();

    const source = definition?.stages.find(
      /** 正式配置决定名称、费用和前置，不在作者辅助方法中另造一份经营数据。 */
      (stage) => stage.id === 'video-finale',
    );

    if (!level || definition?.datasetRoot !== 'mm/unity-egypt1201-video' || !source)
      throw new Error('当前视频工程缺少区域四正式定义');

    const pads = level.node.getComponentsInChildren(UnlockPadAuthoring);

    const existing = pads.filter(
      /** 全关唯一身份避免重跑方法后出现重叠收费地贴。 */ (pad) => pad.key === source.id,
    );

    if (existing.length > 1) throw new Error('区域四地贴重复，请先在Editor检查原生节点');

    const prerequisites = source.requires.map(
      /** 原生引用与正式直接前置相同，任一缺失立即停止而不保存悬空引用。 */ (id) => {
        const dependency = pads.find(
          /** 招聘前置通过带job前缀的统一key解析。 */ (pad) => pad.key === id,
        );

        if (!dependency) throw new Error(`区域四缺少原生前置：${id}`);

        return dependency.node;
      },
    );

    const created = existing.length === 0;
    let pad = existing[0];

    if (!pad) {
      const root = new Node('地贴 · 区域4');

      (this.node.getChildByName('第3章唯一区域地贴与逐房建设、三岗招聘') || this.node).addChild(
        root,
      );

      root.setWorldPosition(source.x, source.y ?? 0.28, -source.z);
      pad = root.addComponent(UnlockPadAuthoring);
      pad.baselinePosition.set(root.worldPosition);
    }

    pad.kind = UnlockPadKind.Build;
    pad.unlockId = source.id;
    pad.label = source.name;
    pad.cost = source.cost;
    pad.stationIds = [...source.stations];
    pad.prerequisites = prerequisites;
    pad.prerequisitesAny = [];
    pad.hasSectionGate = false;
    pad.focusOverride = true;
    pad.focusOnAppear = false;
    pad.focusOnUnlock = false;

    return {
      created,
      id: pad.key,
      cost: pad.cost,
      point: point(pad.node),
      requires: [...source.requires],
    };
  }

  /** 将可编辑业务顶点和持久操作边框关联，框内判定与可见区域始终使用同一数据。 */
  private ensureClinicWorkArea(
    parent: Node,
    caption: string,
    location: Point,
    side: string,
    index: number,
    width: number,
    color: Material,
    white: Material,
    mesh: Mesh,
  ) {
    let area = parent.getComponentsInChildren(InteractionAreaAuthoring).find(
      /** 稳定用途与索引允许复用原作者范围。 */
      (entry) => entry.side === side && entry.index === index,
    );

    if (!area) {
      const node = new Node('真实交互范围 · ' + caption);

      parent.addChild(node);
      area = node.addComponent(InteractionAreaAuthoring);
    }

    area.side = side;
    area.index = index;
    area.product = side === 'cash' ? 'cash' : '';
    area.node.setWorldPosition(location.x, 0, -location.z);

    area.sourceJson = JSON.stringify({
      contactId: 'clinic:' + parent.name + ':' + caption,
      product: area.product,
    });

    for (const [vertex, [x, z]] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].entries()) {
      let node = area.vertices[vertex];

      if (!node) {
        node = new Node('范围顶点 ' + vertex);
        area.node.addChild(node);
        area.vertices.push(node);
      }

      node.setWorldPosition(location.x + (x * width) / 2, 0, -location.z - (z * width) / 2);
    }

    let visual = area.node.getChildByName('操作框与方向箭头');

    if (!visual) {
      visual = new Node('操作框与方向箭头');
      area.node.addChild(visual);
    }

    const cue =
      visual.getComponent(InteractionCueAuthoring) || visual.addComponent(InteractionCueAuthoring);

    cue.caption = caption;
    cue.sourceArea = area;
    cue.standPoint = area.node;
    cue.groundOffset = 0.14;
    cue.arrowDirection.set(-1, 0, 0);

    /** 线段父节点供现有标识组件按端点缩放，白衬与色线错层保证在房间底色上仍清楚。 */
    const line = (name: string) => {
      const root = new Node(name);

      visual!.addChild(root);

      for (const [label, material, thickness, y] of [
        ['白色衬边', white, 0.3, 0],
        ['操作颜色', color, 0.18, 0.04],
      ] as const) {
        const node = new Node(label);

        root.addChild(node);
        node.setPosition(0, y, 0);
        node.setScale(thickness, 0.06, 1);
        const renderer = node.addComponent(MeshRenderer);

        renderer.mesh = mesh;
        renderer.sharedMaterials = [material];
      }

      return root;
    };

    if (!cue.edges.length)
      cue.edges = [0, 1, 2, 3].map(
        /** 四边严格连接实际业务顶点。 */ (value) => line('边框 ' + value),
      );

    if (!cue.arrowParts.length)
      cue.arrowParts = [0, 1, 2].map(
        /** 三段箭头均为保存的原生节点。 */ (value) => line('箭头 ' + value),
      );

    cue.refresh();

    return { area, visual };
  }

  /** 显式应用用户确认的长接诊台、逐房门口金币和独立清扫位，不重建六房或移动疗养点。 */
  async reconfigureReceptionLayout() {
    if (!EDITOR) throw new Error('只能在Creator中调整接诊台和每房操作点');

    const level = this.node.parent?.getComponent(LevelAuthoring);
    const definition = level?.getDefaultDefinition();
    const clinic = definition?.clinic;

    const cash = definition?.stations.find(
      /** 前厅设施保留稳定身份，旧档金额不因地编调整而清零。 */ (entry) =>
        entry.id === clinic?.cashStationId,
    );

    if (!level || !definition || !clinic || !cash || !this.cashNode || !this.areaRoot)
      throw new Error('缺少已保存的医馆和新接诊布局定义');

    const mesh = await persistent<Mesh>(builtinBox);
    const body = this.cashNode.getChildByName('接诊台底座')?.getComponent(MeshRenderer);
    const top = this.cashNode.getChildByName('接诊台白台面')?.getComponent(MeshRenderer);
    const green = this.cleanLinenNodes[0]?.getComponent(MeshRenderer)?.sharedMaterials[0];

    const amber = this.gateClosures[0]?.getChildByName('门叶金币横梁')?.getComponent(MeshRenderer)
      ?.sharedMaterials[0];

    const wood = body?.sharedMaterials[0];
    const white = top?.sharedMaterials[0];

    if (!body || !top || !green || !amber || !wood || !white)
      throw new Error('缺少持久模型材质引用，不生成临时材质');

    /** 全部站位和库存按世界坐标设置，父设施移动后不叠加第二次位移。 */
    const setPoint = (node: Node, value: Point) =>
      node.setWorldPosition(value.x, value.y || 0, -value.z);

    /** 原生点按用途复用，设施移动时仍带动自己的业务点。 */
    const nativePoint = (parent: Node, name: string, value: Point, kind: string, index = 0) => {
      let author = parent
        .getComponentsInChildren(InteractionPointAuthoring)
        .find(
          /** 只匹配同一业务槽，不动其它房间。 */ (entry) =>
            entry.kind === kind && entry.index === index,
        );

      if (!author) {
        const node = new Node(name);

        parent.addChild(node);
        author = node.addComponent(InteractionPointAuthoring);
      }

      author.kind = kind;
      author.index = index;
      author.sourceJson = JSON.stringify(value);
      setPoint(author.node, value);

      return author.node;
    };

    /** 可见纸团和污物使用持久原生网格，游玩只按脏房状态切换整组。 */
    const part = (
      parent: Node,
      name: string,
      material: Material,
      position: number[],
      scale: number[],
    ) => {
      const node = new Node(name);

      parent.addChild(node);
      node.setPosition(position[0], position[1], position[2]);
      node.setScale(scale[0], scale[1], scale[2]);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = mesh;
      renderer.sharedMaterials = [material];

      return node;
    };

    setPoint(this.cashNode, cash);
    this.cashNode.name = '医馆独立接诊台';

    this.cashNode
      .getComponent(FacilityAuthoring)!
      .baselinePosition.set(this.cashNode.worldPosition);

    body.node.setScale(cash.width, 1.7, cash.depth);
    setPoint(body.node, { x: cash.x, y: 0.85, z: cash.z });
    top.node.setScale(cash.width + 0.4, 0.25, cash.depth + 0.4);
    setPoint(top.node, { x: cash.x, y: 1.85, z: cash.z });

    for (const obstacle of this.cashNode.getComponentsInChildren(ObstacleAuthoring)) {
      if (obstacle.obstacleId !== 'clinic-reception-body') continue;

      setPoint(obstacle.node, cash);
      obstacle.size.set(cash.width, 1, cash.depth);
    }

    if (!this.receptionPoint) throw new Error('缺少接诊站位');

    this.receptionPoint.setParent(this.cashNode, true);
    setPoint(this.receptionPoint, clinic.receptionPoint);
    let receptionAnchor = this.receptionPoint.getComponent(InteractionPointAuthoring);

    if (!receptionAnchor)
      receptionAnchor = this.receptionPoint.addComponent(InteractionPointAuthoring);

    receptionAnchor.kind = 'usePoint';
    receptionAnchor.sourceJson = JSON.stringify(clinic.receptionPoint);

    if (this.paymentPoint) {
      setPoint(this.paymentPoint, clinic.paymentPoint);
      const legacy = this.paymentPoint.getComponent(InteractionPointAuthoring);

      if (legacy) legacy.kind = 'legacyClinicPaymentPoint';
    }

    this.cashPickupPoint = nativePoint(
      this.cashNode,
      '旧档兼容领币点',
      cash.cashApproachPoint!,
      'cashApproachPoint',
    );

    nativePoint(this.cashNode, '旧档现金输出点', cash.cashPoint!, 'cashPoint');

    for (const [index, slot] of (cash.cashOutputSlots || []).entries())
      nativePoint(this.cashNode, '旧档现金槽 ' + index, slot, 'cashOutputSlots', index);

    for (const [index, value] of clinic.waitingPoints.entries())
      setPoint(this.waitingPoints[index], value);

    for (const [index, value] of (clinic.paymentWaitingPoints || []).entries())
      if (this.paymentWaitingPoints[index]) setPoint(this.paymentWaitingPoints[index], value);

    this.receptionArea = this.ensureClinicWorkArea(
      this.cashNode,
      '接诊',
      clinic.receptionPoint,
      'service',
      0,
      4,
      green,
      white,
      mesh,
    ).area;

    for (const [index, room] of clinic.rooms.entries()) {
      const root = this.roomNodes[index];

      const station = definition.stations.find(
        /** 每房是独立现金来源，读档仍按本房身份保存。 */ (entry) => entry.id === room.stationId,
      )!;

      setPoint(this.cleanPoints[index], room.cleanPoint);

      this.doorCashPoints[index] = nativePoint(
        root,
        '顾客门口放币点',
        room.doorCashPoint!,
        'clinicDoorCashPoint',
      );

      nativePoint(root, '房门口现金点', station.cashPoint!, 'cashPoint');
      nativePoint(root, '门口领币站位', station.cashApproachPoint!, 'cashApproachPoint');

      for (const [slotIndex, slot] of (station.cashOutputSlots || []).entries())
        nativePoint(root, '房门口现金槽 ' + slotIndex, slot, 'cashOutputSlots', slotIndex);

      for (const child of root.children) if (child.name === '床侧真实站位框') child.active = false;

      const service = this.ensureClinicWorkArea(
        root,
        '疗养',
        room.servicePoint,
        'service',
        0,
        4,
        green,
        white,
        mesh,
      );

      const clean = this.ensureClinicWorkArea(
        root,
        '打扫',
        room.cleanPoint,
        'service',
        1,
        4,
        amber,
        white,
        mesh,
      );

      this.roomServiceAreas[index] = service.area;
      this.roomCleanAreas[index] = clean.area;
      this.serviceCueRoots[index] = service.visual;
      this.cleanCueRoots[index] = clean.visual;

      this.ensureClinicWorkArea(
        root,
        '门口领金币',
        station.cashApproachPoint!,
        'cash',
        0,
        3,
        amber,
        white,
        mesh,
      );

      let trash = root.getChildByName('房内地面垃圾');

      if (!trash) {
        trash = new Node('房内地面垃圾');
        root.addChild(trash);

        for (const [piece, [x, z]] of [
          [-0.7, -0.5],
          [0.4, -0.1],
          [-0.1, 0.8],
          [0.8, 0.7],
        ].entries()) {
          const paper = part(trash, '纸团 ' + (piece + 1), white, [x, 0.24, z], [0.8, 0.38, 0.7]);

          paper.setRotationFromEuler(12 + piece * 9, piece * 37, 15);
        }

        part(trash, '污物一', wood, [-0.5, 0.06, 0.4], [1.3, 0.12, 0.9]);
        part(trash, '污物二', wood, [0.5, 0.06, -0.6], [1.0, 0.12, 0.8]);
      }

      setPoint(trash, { x: room.cleanPoint.x - 1.7, y: 0, z: room.cleanPoint.z });
      const oldTrash = this.dirtyNodes[index];

      if (oldTrash && oldTrash !== trash) {
        oldTrash.removeFromParent();
        oldTrash.destroy();
      }

      this.dirtyNodes[index] = trash;
    }

    this.nurseIdlePoint = nativePoint(
      this.areaRoot,
      '护理员独立待命点',
      clinic.nurseIdlePoint!,
      'clinicNurseIdle',
    );

    this.housekeeperIdlePoint = nativePoint(
      this.areaRoot,
      '保洁员独立待命点',
      clinic.housekeeperIdlePoint!,
      'clinicHousekeeperIdle',
    );

    for (const spawn of level.node.getComponentsInChildren(SpawnMarker)) {
      if (spawn.role !== SpawnRole.Worker || !spawn.markerId.startsWith('clinic-')) continue;

      const job = definition.jobs.find(
        /** 三个岗位分别读取自己显式的工作或待命位置。 */ (entry) => entry.id === spawn.markerId,
      );

      if (job?.spawnPoint) setPoint(spawn.node, job.spawnPoint);
    }

    return {
      counter: { x: cash.x, z: cash.z, width: cash.width, depth: cash.depth },
      reception: point(this.receptionPoint),
      cleanPoints: this.cleanPoints.map(/** 审计疗养和清扫的分离位置。 */ (node) => point(node)),
      trashGroups: this.dirtyNodes.length,
      belts: this.refineWallBelts(),
    };
  }

  /** 饰条沿墙短轴向两侧外推，长轴端部略内收，消除共面闪烁而不修改碰撞。 */
  refineWallBelts() {
    if (!EDITOR) throw new Error('只能在Creator中保存墙饰条修正');

    let count = 0;

    for (const renderer of this.node.getComponentsInChildren(MeshRenderer)) {
      if (renderer.node.name !== '蓝色墙腰') continue;

      const body = renderer.node.parent?.getChildByName('墙体');

      if (!body) continue;

      const horizontal = body.scale.x >= body.scale.z;

      renderer.node.setScale(
        horizontal ? Math.max(0.01, body.scale.x - 0.04) : body.scale.x + 0.06,
        0.3,
        horizontal ? body.scale.z + 0.06 : Math.max(0.01, body.scale.z - 0.04),
      );

      count++;
    }

    return { adjustedBelts: count, normalOffsetPerSide: 0.03, navigationChanged: false };
  }

  /** 首次构建只追加本章与双门边界，重复调用完整保留用户已经调整的场景。 */
  async buildChapter(configJson: string) {
    if (!EDITOR) throw new Error('只能在Creator中创建第三章原生作者场景');

    if (this.areaRoot) {
      this.hidePathFloors();
      this.hideStaticRoomLabels();

      return { preserved: true, rooms: this.roomNodes.length };
    }

    const config = JSON.parse(configJson) as { materials: Record<string, string> };
    const level = this.node.parent?.getComponent(LevelAuthoring);
    const definition = level?.getDefaultDefinition();
    const clinic = definition?.clinic;

    if (!level || !definition || !clinic) throw new Error('缺少本工作区第三章基础定义');

    const mesh = await persistent<Mesh>(builtinBox);
    const materials = new Map<string, Material>();

    for (const [key, uuid] of Object.entries(config.materials))
      materials.set(key, await persistent<Material>(uuid));

    /** 全部对象用持久原生节点保存世界坐标，场景重开后继续可选可编辑。 */
    const group = (name: string, parent = this.node, location?: Point): Node => {
      const node = new Node(name);

      parent.addChild(node);

      if (location) node.setWorldPosition(location.x, location.y || 0, -location.z);

      return node;
    };

    /** 简洁床体占位使用真实持久网格，未宣称已得到鸟嘴原版美术。 */
    const shape = (name: string, parent: Node, color: string, location: Point, size: number[]) => {
      const node = group(name, parent, location);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = mesh;
      renderer.sharedMaterials = [materials.get(color)!];
      node.setScale(size[0], size[1], size[2]);

      return node;
    };

    /** 保存带阶段门槛的实际碰撞，视觉门叶与寻路门洞在同一次区域付款后切换。 */
    const obstacle = (
      id: string,
      parent: Node,
      location: Point,
      width: number,
      depth: number,
      enabled = 'clinic-expansion',
      disabled = '',
    ) => {
      const node = group('碰撞 · ' + id, parent, location);
      const author = node.addComponent(ObstacleAuthoring);

      author.obstacleId = id;
      author.size.set(width, 1, depth);
      author.enabledAfterStage = enabled;
      author.disabledAfterStage = disabled;

      return node;
    };

    /** 低墙留出真实床侧与房门间隙，模型和碰撞始终共用同一占地。 */
    const wall = (
      name: string,
      parent: Node,
      location: Point,
      width: number,
      depth: number,
      height = 2.3,
      enabled = 'clinic-expansion',
    ) => {
      const node = group(name, parent, location);

      shape('墙体', node, 'stone', { ...location, y: height / 2 }, [width, height, depth]);

      shape(
        '蓝色墙腰',
        node,
        'blue',
        { ...location, y: height * 0.65 },
        width >= depth
          ? [Math.max(0.01, width - 0.04), 0.3, depth + 0.06]
          : [width + 0.06, 0.3, Math.max(0.01, depth - 0.04)],
      );

      obstacle('clinic-' + name, node, location, width, depth, enabled);

      return node;
    };

    /** 点位以现有交互作者格式保存，移动设施会同步业务锚点与库存落点。 */
    const marker = (name: string, parent: Node, location: Point, kind = '') => {
      const node = group(name, parent, location);

      if (kind) {
        const author = node.addComponent(InteractionPointAuthoring);

        author.kind = kind;
        author.sourceJson = JSON.stringify(location);
      }

      return node;
    };

    /** 矩形实际触发范围保留四个原生顶点，日后可在Editor独立拖动。 */
    const serviceArea = (parent: Node, location: Point, id: string) => {
      const root = group('实际疗养接触区', parent, location);
      const author = root.addComponent(InteractionAreaAuthoring);

      author.side = 'service';
      author.sourceJson = JSON.stringify({ contactId: 'clinic:' + id + '-service', product: '' });

      author.vertices = [
        [-2, -2],
        [2, -2],
        [2, 2],
        [-2, 2],
      ].map(
        /** 四角与默认真实范围同源，保存后不重新扩张接触距离。 */ ([x, z], index) =>
          marker('范围顶点 ' + index, root, { x: location.x + x, y: 0, z: location.z + z }),
      );

      return author;
    };

    const removedSouthNodes = this.removeOldSouthBoundary(level);

    obstacle(
      'clinic-region-locked',
      this.node,
      { x: -0.5, z: -81.5 },
      170,
      77,
      '',
      'clinic-expansion',
    );

    this.boundaryRoot = group('第1、2章南墙 · 双门同时开通');

    for (const [index, [start, end]] of [
      [-78, -61],
      [-49, 59],
      [71, 78],
    ].entries())
      wall(
        '南墙分段-' + index,
        this.boundaryRoot,
        { x: (start + end) / 2, z: -43 },
        end - start,
        0.9,
        5.5,
        'video-expansion',
      );

    for (const gate of clinic.gates || []) {
      const root = group('跨章门 · ' + gate.id, this.boundaryRoot, gate);
      const closure = group('整区付清后移除的门叶', root, gate);

      shape('封门木叶', closure, 'wood', { ...gate, y: 2.4 }, [gate.width, 4.8, 0.6]);
      shape('门叶金币横梁', closure, 'gold', { ...gate, y: 2.5 }, [gate.width, 0.35, 0.7]);
      obstacle(gate.id, closure, gate, gate.width, 0.9, 'video-expansion', 'clinic-expansion');
      this.gateClosures.push(closure);
      this.gatePoints.push(marker('跨章门中心', root, gate));

      for (const direction of [-1, 1])
        shape(
          '门柱',
          root,
          'stone',
          { x: gate.x + direction * (gate.width / 2 + 0.65), y: 3, z: gate.z },
          [1.2, 6, 1.6],
        );
    }

    this.areaRoot = group('第3章整片南区 · 一次付费整体开放');
    const area = this.areaRoot;

    shape('完整疗养区地坪', area, 'sand', { x: 0, y: -0.08, z: -80 }, [156, 0.12, 74]);

    this.boundsCorners = [
      { x: -78, z: -117 },
      { x: 78, z: -117 },
      { x: 78, z: -43 },
      { x: -78, z: -43 },
    ].map(
      /** 原生四角便于后续调整本章轮廓。 */ (value, index) =>
        marker('区域角 ' + index, area, value),
    );

    wall('外墙南', area, { x: 0, z: -117 }, 156, 0.9, 3.8);
    wall('外墙东', area, { x: 78, z: -80 }, 0.9, 74, 3.8);
    wall('外墙西北', area, { x: -78, z: -58 }, 0.9, 30, 3.8);
    wall('外墙西南', area, { x: -78, z: -100 }, 0.9, 34, 3.8);
    shape('中央走廊', area, 'white', { x: 8, y: 0.015, z: -81 }, [131, 0.05, 10]);
    shape('首章南门接走廊', area, 'white', { x: 65, y: 0.02, z: -62 }, [10, 0.05, 38]);
    shape('餐厅南门接前厅', area, 'white', { x: -55, y: 0.02, z: -60 }, [9, 0.05, 34]);

    for (const [index, room] of clinic.rooms.entries()) {
      const center = { x: room.bedPoint.x, z: room.bedPoint.z };
      const shell = group('房位轮廓 · ' + room.id, area, center);
      const top = index < 3;

      shape('完整房位底板', shell, top ? 'green' : 'blue', { ...center, y: 0.025 }, [29, 0.06, 26]);
      wall(room.id + '-后墙', shell, { x: center.x, z: top ? -49 : -114 }, 29, 0.6);

      for (const direction of [-1, 1]) {
        wall(
          room.id + '-侧墙-' + direction,
          shell,
          { x: center.x + direction * 14.5, z: center.z },
          0.6,
          26,
        );

        wall(
          room.id + '-门旁墙-' + direction,
          shell,
          { x: center.x + direction * 9.75, z: room.doorPoint.z },
          9.5,
          0.6,
        );
      }

      const station = definition.stations.find(
        /** 每床有真实设施身份，建设费用不和区块费用混算。 */ (entry) =>
          entry.id === room.stationId,
      )!;

      const root = group('设施 · ' + room.id, area, center);
      const facility = root.addComponent(FacilityAuthoring);

      facility.stationId = room.stationId;
      facility.sourcePath = 'Clinic/' + room.id;
      facility.baselinePosition.set(root.worldPosition);
      this.roomNodes.push(root);
      this.roomIds.push(room.id);

      shape('原生床架占位', root, 'wood', { ...center, y: 0.75 }, [5.5, 1.5, 10]);
      shape('白色床垫', root, 'white', { ...center, y: 1.62 }, [5.1, 0.7, 9.6]);
      shape('床头板', root, 'wood', { x: center.x, y: 2, z: center.z + 5 }, [5.6, 3.1, 0.5]);
      shape('枕头', root, 'white', { x: center.x, y: 2.13, z: center.z + 3.4 }, [4, 0.4, 1.8]);

      this.cleanLinenNodes.push(
        shape(
          '干净床单',
          root,
          'green',
          { x: center.x, y: 2.05, z: center.z - 1.2 },
          [5, 0.15, 6.3],
        ),
      );

      this.dirtyNodes.push(
        shape(
          '待清洁褶皱床单',
          root,
          'wood',
          { x: center.x, y: 2.2, z: center.z - 1.8 },
          [4.5, 0.5, 4],
        ),
      );

      this.bedPoints.push(marker('床上人体中心', root, room.bedPoint));
      this.servicePoints.push(marker('靠近即可疗养', root, room.servicePoint, 'usePoint'));
      this.cleanPoints.push(marker('清洁整床站位', root, room.cleanPoint));
      this.doorPoints.push(marker('房门中心', shell, room.doorPoint));
      serviceArea(root, room.servicePoint, room.id);

      for (const [x, z, width, depth] of [
        [room.servicePoint.x, room.servicePoint.z - 2, 4.2, 0.15],
        [room.servicePoint.x, room.servicePoint.z + 2, 4.2, 0.15],
        [room.servicePoint.x - 2, room.servicePoint.z, 0.15, 4.2],
        [room.servicePoint.x + 2, room.servicePoint.z, 0.15, 4.2],
      ])
        shape('床侧真实站位框', root, 'white', { x, y: 0.11, z }, [width, 0.08, depth]);

      const barPoint = { ...room.bedPoint, y: 5.0 };
      const bar = group('靠近时疗养进度条', root, barPoint);

      const back = shape('进度条底框', bar, 'dark', barPoint, [5.4, 0.7, 0.35]);

      const fill = shape(
        '进度条填充',
        bar,
        'green',
        { ...barPoint, z: center.z - 0.26 },
        [5, 0.45, 0.08],
      );

      void back;
      this.progressRoots.push(bar);
      this.progressFills.push(fill);

      const labelNode = marker('房号标牌', shell, { ...room.doorPoint, y: 0.4 });
      const label = labelNode.addComponent(RegionLabelAuthoring);

      label.labelId = room.id + '-label';
      label.title = String(index + 1).padStart(2, '0') + '疗愈房';
      label.category = 'service';
      label.requiresStage = 'clinic-expansion';
      label.hideAfterStage = 'clinic-expansion';
      label.anchorHeight = 3;
      this.roomLabelNodes.push(labelNode);
      obstacle(room.id + '-bed', root, center, station.width, station.depth, room.stageId);
    }

    const cashDefinition = definition.stations.find(
      /** 独立现金台不会复用餐馆或祭台存币身份。 */ (entry) => entry.id === clinic.cashStationId,
    )!;

    this.cashNode = group('医馆独立接诊与康复收费台', area, cashDefinition);
    const cashFacility = this.cashNode.addComponent(FacilityAuthoring);

    cashFacility.stationId = clinic.cashStationId;
    cashFacility.sourcePath = 'Clinic/Reception';
    cashFacility.baselinePosition.set(this.cashNode.worldPosition);
    shape('接诊台底座', this.cashNode, 'wood', { ...cashDefinition, y: 0.85 }, [4, 1.7, 10]);

    shape(
      '接诊台白台面',
      this.cashNode,
      'white',
      { ...cashDefinition, y: 1.85 },
      [4.4, 0.25, 10.4],
    );

    this.receptionPoint = marker('玩家接诊站位', area, clinic.receptionPoint);

    this.paymentPoint = marker(
      '玩家收费与领币站位',
      this.cashNode,
      clinic.paymentPoint,
      'cashApproachPoint',
    );

    this.depositPoint = marker(
      '顾客到位才支付',
      this.cashNode,
      clinic.depositPoint,
      'customerPoint',
    );

    marker('现金输出点', this.cashNode, cashDefinition.cashPoint!, 'cashPoint');

    for (const [index, slot] of (cashDefinition.cashOutputSlots || []).entries()) {
      const node = marker('医馆金币槽 ' + index, this.cashNode, slot, 'cashOutputSlots');

      node.getComponent(InteractionPointAuthoring)!.index = index;
    }

    obstacle('clinic-reception-body', this.cashNode, cashDefinition, 4, 10);
    this.spawnPoint = marker('独立医馆顾客出生', area, clinic.spawnPoint);
    this.exitPoint = marker('独立医馆顾客离院', area, clinic.exitPoint);

    this.waitingPoints = clinic.waitingPoints.map(
      /** 医馆候诊不进入餐厅队列或超市人口槽。 */ (value, index) =>
        marker('独立候诊槽 ' + index, area, value),
    );

    this.laundryPoint = marker('清洁后勤点', area, clinic.laundryPoint);
    this.linenPoint = marker('净布草暂存点', area, clinic.linenPoint);
    shape('清洁后勤石台', area, 'stone', { ...clinic.laundryPoint, y: 1 }, [7, 2, 4]);
    shape('整洁布草架', area, 'white', { ...clinic.linenPoint, y: 1 }, [6, 2, 3]);
    const padsRoot = group('第3章唯一区域地贴与逐房建设、三岗招聘');
    const pads = new Map<string, UnlockPadAuthoring>();

    for (const entry of level.node.getComponentsInChildren(UnlockPadAuthoring))
      pads.set(entry.key, entry);

    for (const [kind, entries] of [
      [UnlockPadKind.Build, definition.stages],
      [UnlockPadKind.Hire, definition.jobs],
    ] as const) {
      for (const entry of entries) {
        if (!(
          entry.id === 'clinic-expansion' ||
          entry.id.startsWith('build-clinic-') ||
          entry.id.startsWith('clinic-')
        ))
          continue;

        const root = group('地贴 · ' + entry.name, padsRoot, { ...entry, y: 0.28 });
        const pad = root.addComponent(UnlockPadAuthoring);

        pad.kind = kind;
        pad.unlockId = entry.id;
        pad.label = entry.name;
        pad.cost = entry.cost;
        pad.stationIds = 'stations' in entry ? [...entry.stations!] : [];
        pad.workerRole = 'role' in entry ? entry.role : '';
        pad.baselinePosition.set(root.worldPosition);
        pads.set(pad.key, pad);

        const guide = shape(
          '仅Editor显示地贴定位',
          root,
          'blue',
          { ...entry, y: 0.12 },
          [4.8, 0.1, 4.8],
        );

        level.editorOnlyNodes.push(guide);

        if ('role' in entry) {
          const spawn = marker('员工出生 · ' + entry.name, root, entry.spawnPoint || entry);
          const author = spawn.addComponent(SpawnMarker);

          author.role = SpawnRole.Worker;
          author.markerId = entry.id;
        }
      }
    }

    for (const entry of [...definition.stages, ...definition.jobs]) {
      if (!(
        entry.id === 'clinic-expansion' ||
        entry.id.startsWith('build-clinic-') ||
        entry.id.startsWith('clinic-')
      ))
        continue;

      const key = 'role' in entry ? 'job:' + entry.id : entry.id;

      pads.get(key)!.prerequisites = entry.requires.map(
        /** 保存真实直接引用，解锁编辑器看到的图就是运行使用的条件。 */ (id) => {
          const source = pads.get(id);

          if (!source) throw new Error('第三章缺少前置作者节点：' + id);

          return source.node;
        },
      );
    }

    level.minZ = Math.min(level.minZ, -120);
    this.ensurePaymentQueue();
    this.hidePathFloors();
    this.hideStaticRoomLabels();
    await this.reconfigureReceptionLayout();
    this.ensureCleaningProgressBars();

    return {
      preserved: false,
      rooms: this.roomNodes.length,
      gates: this.gatePoints.length,
      removedSouthNodes,
    };
  }

  /** 审计真实引用和网格，保存前后均可调用核验原生地编没有空资产或失联点。 */
  getAuthoringAudit() {
    const references = [
      this.areaRoot,
      this.boundaryRoot,
      this.cashNode,
      this.spawnPoint,
      this.exitPoint,
      this.receptionPoint,
      this.receptionArea?.node || null,
      this.nurseIdlePoint,
      this.housekeeperIdlePoint,
      this.paymentPoint,
      this.depositPoint,
      this.laundryPoint,
      this.linenPoint,
      ...this.boundsCorners,
      ...this.gateClosures,
      ...this.gatePoints,
      ...this.roomNodes,
      ...this.bedPoints,
      ...this.servicePoints,
      ...this.cleanPoints,
      ...this.doorPoints,
      ...this.progressRoots,
      ...this.progressFills,
      ...this.cleanProgressRoots,
      ...this.cleanProgressFills,
      ...this.roomLabelNodes,
      ...this.doorCashPoints,
      ...this.roomServiceAreas.map(/** 每房服务范围必须实际保存。 */ (area) => area.node),
      ...this.roomCleanAreas.map(/** 每房打扫范围必须实际保存。 */ (area) => area.node),
      ...this.dirtyNodes,
      ...this.cleanLinenNodes,
      ...this.waitingPoints,
      ...this.paymentWaitingPoints,
    ];

    const renderers = this.node.getComponentsInChildren(MeshRenderer);

    return {
      rooms: this.roomNodes.length,
      gates: this.gatePoints.length,
      progressBars: this.progressFills.length,
      cleaningProgressBars: this.cleanProgressRoots.length,
      cleaningProgressFills: this.cleanProgressFills.length,
      paymentQueueSlots: this.paymentWaitingPoints.length,
      receptionPoint: this.receptionPoint && point(this.receptionPoint),
      receptionAreaVertices: this.receptionArea?.vertices.length || 0,
      doorCashPoints: this.doorCashPoints.map(/** 输出门口实际放币点。 */ (node) => point(node)),
      cleanPoints: this.cleanPoints.map(/** 输出独立清扫位。 */ (node) => point(node)),
      trashParts: this.dirtyNodes.map(
        /** 每房垃圾须有可见实体子模型。 */ (node) => node.children.length,
      ),
      depositPoint: this.depositPoint && point(this.depositPoint),
      references: references.length,
      validReferences: references.filter(
        /** 有效引用必须仍属于实际保存场景，已销毁空节点不计入。 */ (node) =>
          !!node?.isValid && !!node.parent,
      ).length,
      persistentRenderers: renderers.length,
      missingMeshes: renderers.filter(
        /** 每个可见部件均需真实持久网格。 */ (renderer) => !renderer.mesh,
      ).length,
      missingMaterials: renderers.filter(
        /** 保存后不能依赖运行临时材质。 */ (renderer) => !renderer.sharedMaterials[0],
      ).length,
      points: this.servicePoints.map(
        /** 保存服务点作为后续浏览器验收输入。 */ (node) => point(node),
      ),
    };
  }
}
