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
  @property({ type: Node, displayName: '玩家收费与领币站位' })
  paymentPoint: Node | null = null;
  @property({ type: Node, displayName: '顾客康复交费点' })
  depositPoint: Node | null = null;
  @property({ type: [Node], displayName: '康复付款队列（与候诊分开）' })
  paymentWaitingPoints: Node[] = [];
  @property({ type: Node, displayName: '清洁后勤站位' })
  laundryPoint: Node | null = null;
  @property({ type: Node, displayName: '净布草后勤站位' })
  linenPoint: Node | null = null;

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
      paymentPoint: point(this.paymentPoint),
      depositPoint: point(this.depositPoint),
      paymentWaitingPoints: this.paymentWaitingPoints.map(
        /** 康复客只排本区收银队列，不占入口候诊槽或其它章节现金台。 */ (node) => point(node),
      ),
      laundryPoint: point(this.laundryPoint),
      linenPoint: point(this.linenPoint),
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

  /** 首次构建只追加本章与双门边界，重复调用完整保留用户已经调整的场景。 */
  async buildChapter(configJson: string) {
    if (!EDITOR) throw new Error('只能在Creator中创建第三章原生作者场景');

    if (this.areaRoot) {
      this.hidePathFloors();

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

      shape('蓝色墙腰', node, 'blue', { ...location, y: height * 0.65 }, [
        width + 0.05,
        0.3,
        depth,
      ]);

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

      const bar = group('靠近时疗养进度条', root, { ...room.servicePoint, y: 5.0 });

      const back = shape(
        '进度条底框',
        bar,
        'dark',
        { ...room.servicePoint, y: 5.0 },
        [5.4, 0.7, 0.35],
      );

      const fill = shape(
        '进度条填充',
        bar,
        'green',
        { ...room.servicePoint, y: 5.0, z: center.z - 0.26 },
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
      label.hideAfterStage = room.stageId || 'build-' + room.id;
      label.anchorHeight = 3;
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
    shape('接诊台底座', this.cashNode, 'wood', { ...cashDefinition, y: 0.85 }, [5, 1.7, 4]);
    shape('接诊台白台面', this.cashNode, 'white', { ...cashDefinition, y: 1.85 }, [5.4, 0.25, 4.3]);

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

    obstacle('clinic-reception-body', this.cashNode, cashDefinition, 5, 4);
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
      paymentQueueSlots: this.paymentWaitingPoints.length,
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
