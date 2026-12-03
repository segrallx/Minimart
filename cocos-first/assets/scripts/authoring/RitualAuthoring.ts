import {
  _decorator,
  assetManager,
  Component,
  instantiate,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Vec3,
} from 'cc';
import { EDITOR } from 'cc/env';
import type { RitualDefinition } from '../simulation/RitualSystem';
import type { Point } from '../simulation/SimulationTypes';
import { WalkableSurfaceAuthoring } from './WalkableSurfaceAuthoring';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { FacilityAuthoring } from './FacilityAuthoring';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';
import { InteractionCueAuthoring } from './InteractionCueAuthoring';

const { ccclass, property, menu } = _decorator;
const builtin = '1263d74c-8167-4928-91a6-4e2672411f47';

const meshIds = {
  box: `${builtin}@a804a`,
  sphere: `${builtin}@17020`,
  capsule: `${builtin}@801ec`,
};

const materialIds = {
  stone: 'cad382d8-f556-47d1-b560-0b00b992a02a',
  gold: 'af2ef423-74e6-4ecf-9d43-fe9362cc870d',
  white: 'a24b6c6e-c8aa-4ae2-8e5e-abc4f8965048',
  blue: 'd259cbba-9073-481d-806e-99b609738f92',
  green: '9840b05e-89dc-40ce-8c6b-4bc9562b6dda',
  red: '072af759-887c-413b-a960-06b41cd8c9d0',
};

/** 通过 Creator 持久资源加载网格和材质，避免保存后丢失运行时临时几何。 */
async function persistentAsset<T>(uuid: string): Promise<T> {
  return new Promise(
    /** 资源缺失立即中止作者生成，保留原场景供排查。 */
    (resolve, reject) =>
      assetManager.loadAny(
        uuid,
        /** 保留原始导入错误，不保存缺失的模型引用。 */
        (error, asset) => (error ? reject(error) : resolve(asset as T)),
      ),
  );
}

/** 把编辑器保存的物料、身体与棺材去向节点编译成经营规则，并保留可编辑示意模型。 */
@ccclass('RitualAuthoring')
@menu('MiniMart/木乃伊祭台与运棺路径')
export class RitualAuthoring extends Component {
  @property({ type: Node, displayName: '完整可站立祭祀高台' })
  servicePlatform: Node | null = null;
  @property({ type: [Node], displayName: '祭祀平台及四阶可站表面' })
  platformSurfaces: Node[] = [];
  @property({ type: [Node], displayName: '祭祀平台侧边与楼梯侧边碰撞' })
  platformSideWalls: Node[] = [];
  @property({ type: Node, displayName: '待处理人形入口' })
  inboundPoint: Node | null = null;
  @property({ type: Node, displayName: '祭台加工台面' })
  tablePoint: Node | null = null;
  @property({ type: [Node], displayName: '棺材运送路径（按顺序）' })
  route: Node[] = [];
  @property({ type: [Node], displayName: '运棺可见轨道段' })
  routeSegments: Node[] = [];
  @property({ min: 0.2, displayName: '轨道宽度' })
  trackWidth = 3.4;
  @property({ min: 0.02, displayName: '轨道厚度' })
  trackThickness = 0.15;
  @property({ displayName: '轨道地面高度' })
  trackHeight = 0.18;
  @property({ visible: false })
  materialPaletteJson = '';
  private routeVisualSignature = '';

  @property({ type: Node, displayName: '台上待处理人形' })
  body: Node | null = null;
  @property({ type: Node, displayName: '装台移动人形' })
  loadingBody: Node | null = null;
  @property({ type: Node, displayName: '白色裹布加工结果' })
  wrappedBody: Node | null = null;
  @property({ type: Node, displayName: '金棺及装饰' })
  coffin: Node | null = null;
  @property({ type: [Node], displayName: '开田前杂草' })
  uncultivatedWeeds: Node[] = [];
  @property({ type: Node, displayName: '缺布红叉' })
  shortageMarker: Node | null = null;
  @property({ type: Node, displayName: '金字塔入口示意' })
  exitModel: Node | null = null;
  @property({ type: [Node], displayName: '仓库尸体（按入库数量显示）' })
  queuedBodyModels: Node[] = [];
  @property({ type: [Node], displayName: '北门单具运尸路线（末点引用仓库）' })
  bodyDeliveryRoute: Node[] = [];
  @property({ type: Node, displayName: '单具运尸小车（持久原生模型）' })
  bodyDeliveryCart: Node | null = null;
  @property({ type: Node, displayName: '小车上配送中的尸体' })
  bodyDeliveryCargo: Node | null = null;

  /** 显式补齐保存的运尸车与路径；再次调用仅补缺失引用，保留作者手动编辑的路线和模型。 */
  async ensureBodyDeliveryLayout(configJson = '{}') {
    if (!EDITOR) throw new Error('只能在 Creator 中保存运尸车与配送路线');

    if (!this.inboundPoint) throw new Error('缺少待处理仓库入口作者节点');

    const config = JSON.parse(configJson) as {
      bodyDeliveryRoute?: Point[];
      materials?: Partial<typeof materialIds>;
    };

    const queue = this.inboundPoint.getChildByName('待处理入口队列 · 持续接入三位');

    if (!this.queuedBodyModels.length && queue)
      this.queuedBodyModels = queue.children.filter(
        /** 只复用现有三具入库模型，不把装台动画中的尸体计入队列。 */
        (candidate) => candidate.name.startsWith('等待处理 '),
      );

    if (this.queuedBodyModels.length !== 3) throw new Error('仓库需保存三具可独立显隐的尸体模型');

    if (!this.bodyDeliveryRoute.length) {
      const defaults = [
        { x: 16, y: 0, z: 47 },
        { x: 16, y: 0, z: 42 },
        { x: 25, y: 0, z: 39 },
      ];

      const points = config.bodyDeliveryRoute?.length
        ? config.bodyDeliveryRoute.slice(0, -1)
        : defaults;

      this.bodyDeliveryRoute = points.map(
        /** 路点保存为原生空节点，路线调整不依赖生成器中的固定坐标。 */
        (point, index) => {
          const node = new Node(`07 北门运尸路点 ${String(index + 1).padStart(2, '0')}`);

          this.node.addChild(node);
          node.setWorldPosition(point.x, point.y || 0, -point.z);

          return node;
        },
      );

      this.bodyDeliveryRoute.push(this.inboundPoint);
    }

    let created = false;

    if (!this.bodyDeliveryCart) {
      const mesh = await persistentAsset<Mesh>(meshIds.box);
      const sphere = await persistentAsset<Mesh>(meshIds.sphere);

      const palette = {
        ...materialIds,
        ...(this.materialPaletteJson ? JSON.parse(this.materialPaletteJson) : {}),
        ...config.materials,
      };

      const materials = new Map<string, Material>();

      for (const color of ['stone', 'blue', 'gold', 'white'])
        materials.set(color, await persistentAsset<Material>(palette[color]));

      const cart = new Node('08 北门单具运尸小车 · 到仓库才入库');

      this.node.addChild(cart);
      this.bodyDeliveryCart = cart;
      cart.setWorldPosition(this.bodyDeliveryRoute[0].worldPosition);

      /** 车板、护栏和轮子只使用项目已持久化的几何及材质，Editor保存后可逐个调整。 */
      const shape = (
        name: string,
        color: string,
        size: number[],
        position: number[],
        round = false,
      ) => {
        const node = new Node(name);

        cart.addChild(node);
        node.setPosition(position[0], position[1], position[2]);
        node.setScale(size[0], size[1], size[2]);
        const renderer = node.addComponent(MeshRenderer);

        renderer.mesh = round ? sphere : mesh;
        renderer.sharedMaterials = [materials.get(color)!];

        return node;
      };

      shape('担架车板', 'stone', [2.8, 0.35, 5.8], [0, 1.0, 0]);
      shape('白色担架垫', 'white', [2.45, 0.12, 5.2], [0, 1.24, 0]);

      for (const side of [-1, 1]) {
        shape(`蓝金侧栏 ${side}`, 'blue', [0.16, 0.3, 6.8], [side * 1.45, 1.45, 0]);
        shape(`金色扶手 ${side}`, 'gold', [0.17, 0.17, 1.3], [side * 1.45, 1.45, 3.3]);

        for (const axle of [-1.9, 1.9])
          shape(
            `原生轮 ${side}/${axle}`,
            'blue',
            [0.38, 1.25, 1.25],
            [side * 1.6, 0.65, axle],
            true,
          );
      }

      this.bodyDeliveryCargo = instantiate(this.queuedBodyModels[0]);
      this.bodyDeliveryCargo.name = '配送中的单具尸体 · 到达后交给真实仓库';
      cart.addChild(this.bodyDeliveryCargo);
      this.bodyDeliveryCargo.setPosition(0, 1.7, 0);
      this.bodyDeliveryCargo.setRotationFromEuler(0, 0, 0);
      this.bodyDeliveryCargo.setScale(1, 1, 1);
      this.bodyDeliveryCargo.active = true;
      created = true;
    }

    return {
      created,
      queuedBodyModels: this.queuedBodyModels.length,
      route: this.bodyDeliveryRoute.map(
        /** 返回实际保存世界坐标供调用方复核，不用默认值冒充编辑结果。 */
        (node) => ({ x: node.worldPosition.x, y: node.worldPosition.y, z: -node.worldPosition.z }),
      ),
      arrivalIsWarehouse:
        this.bodyDeliveryRoute[this.bodyDeliveryRoute.length - 1] === this.inboundPoint,
      cart: this.bodyDeliveryCart.uuid,
      cargo: this.bodyDeliveryCargo?.uuid,
    };
  }

  /** 汇总分属设施作者节点的模型引用，材质与躺姿工具仍能覆盖完整祭祀表现。 */
  private getVisualRenderers(): MeshRenderer[] {
    const result = new Set<MeshRenderer>();

    const roots = [
      this.node,
      this.servicePlatform,
      this.tablePoint,
      this.inboundPoint,
      this.shortageMarker,
      ...this.uncultivatedWeeds,
    ];

    for (const root of roots) {
      if (!root?.isValid) continue;

      for (const renderer of root.getComponentsInChildren(MeshRenderer)) result.add(renderer);
    }

    return [...result];
  }

  /** 将祭祀、杂草和缺料标记挂到对应设施子组，保留世界布局并让设施移动真正带动整组作者内容。 */
  attachFacilityGroups() {
    if (!EDITOR) throw new Error('只能在 Creator 中整理祭台设施作者结构');

    const facilities = this.node.scene.getComponentsInChildren(FacilityAuthoring);

    /** 每个作者子组只接受本关实际设施，不额外挂载嵌套 FacilityAuthoring。 */
    const group = (stationId: string, name: string): Node => {
      const facility = facilities.find(
        /** 稳定设施ID保证祭祀模型不会挂到同名环境占位上。 */
        (candidate) => candidate.stationId === stationId,
      );

      if (!facility) throw new Error('缺少设施作者节点：' + stationId);

      let node = facility.node.getChildByName(name);

      if (!node) {
        node = new Node(name);
        facility.node.addChild(node);
      }

      if (node.getComponent(FacilityAuthoring)) throw new Error('祭祀子组不能嵌套设施作者组件');

      return node;
    };

    const altar = group('u145', '祭祀处理作者组 · 平台与装台锚点');
    const field = group('u142', '未开垦杂草作者组 · 随棉田移动');
    const supply = group('u11', '供布状态作者组 · 缺料标记');
    let reparented = 0;

    /** 重挂接保留完整世界 Transform，整理作者结构不会造成当前地图位置跳变。 */
    const attach = (node: Node | null, parent: Node) => {
      if (!node || node.parent === parent) return;

      node.setParent(parent, true);
      reparented++;
    };

    attach(this.servicePlatform, altar);
    attach(this.tablePoint, altar);
    attach(this.inboundPoint, altar);

    for (const weeds of this.uncultivatedWeeds) attach(weeds, field);

    attach(this.shortageMarker, supply);

    const previousStart = this.route[0];

    if (!this.tablePoint) throw new Error('祭台加工台面作者引用缺失');

    this.route[0] = this.tablePoint;

    if (
      previousStart &&
      previousStart !== this.tablePoint &&
      previousStart.name === '03 运棺路径 01' &&
      !previousStart.children.length &&
      !previousStart.getComponents(Component).length
    )
      previousStart.destroy();

    this.routeVisualSignature = '';
    this.syncRouteVisuals();

    return {
      reparented,
      routeStartIsTable: this.route[0] === this.tablePoint,
      nestedFacilities: altar.getComponentsInChildren(FacilityAuthoring).length,
    };
  }

  /** 把唯一供布输入迁到楼梯左侧地面；再次执行保留作者调整，台上模型和库存槽不参与迁移。 */
  ensureGroundSupplyArea(configJson = '{}') {
    if (!EDITOR) throw new Error('只能在 Creator 中保存台阶下供布区域');

    const facility = this.node.scene.getComponentsInChildren(FacilityAuthoring).find(
      /** 仅迁移本关布料供应台，不给祭祀处理或其它旧店增加地面交互。 */
      (candidate) => candidate.stationId === 'u11',
    );

    if (!facility) throw new Error('缺少布料供应设施作者节点：u11');

    const inputs = facility.node.getComponentsInChildren(InteractionAreaAuthoring).filter(
      /** 复用唯一index0输入框，禁止补出两个位置同时可以放布。 */
      (candidate) => candidate.side === 'input',
    );

    const point = facility.node.getComponentsInChildren(InteractionPointAuthoring).find(
      /** 员工与玩家都读取这个真实输入工作点，96个inputSlots库存槽保持原位。 */
      (candidate) => candidate.kind === 'inputPoint' && candidate.index === 0,
    );

    const usePoint = facility.node.getComponentsInChildren(InteractionPointAuthoring).find(
      /** 现有补货员工沿用usePoint派发目标，与玩家输入点保持同一地面位置。 */
      (candidate) => candidate.kind === 'usePoint' && candidate.index === 0,
    );

    if (inputs.length !== 1 || inputs[0].index !== 0 || !point || !usePoint)
      throw new Error(
        '供布迁移要求已有唯一input index0与inputPoint/usePoint，先补齐原生交互作者节点',
      );

    const area = inputs[0];
    const source = JSON.parse(area.sourceJson || '{}');
    const migrated = source.contactId !== 'video:altar-cloth-ground';

    if (migrated) {
      const config = JSON.parse(configJson) as {
        inputPoint?: Point;
        width?: number;
        depth?: number;
      };

      const target = config.inputPoint || { x: 39.094, y: 0, z: 11.977 };
      const halfWidth = (config.width || 4) / 2;
      const halfDepth = (config.depth || 4) / 2;

      if (area.vertices.length !== 4) throw new Error('供布输入区域应有四个已保存边界顶点');

      point.node.setWorldPosition(target.x, target.y || 0, -target.z);
      area.node.setWorldPosition(target.x, target.y || 0, -target.z);

      for (const [index, offset] of [
        [-halfWidth, -halfDepth],
        [halfWidth, -halfDepth],
        [halfWidth, halfDepth],
        [-halfWidth, halfDepth],
      ].entries())
        area.vertices[index].setWorldPosition(
          target.x + offset[0],
          target.y || 0,
          -(target.z + offset[1]),
        );

      area.capsuleStart?.destroy();
      area.capsuleEnd?.destroy();
      area.capsuleStart = null;
      area.capsuleEnd = null;
      delete source.capsule;
      source.contactId = 'video:altar-cloth-ground';
      source.contactHeight = target.y || 0;
      area.sourceJson = JSON.stringify(source);
      area.node.name = '楼梯左侧地面放布范围 · input 0';
      point.node.name = '楼梯左侧地面放布站位 · inputPoint';
    }

    const inputWorld = point.node.worldPosition.clone();

    usePoint.node.setWorldPosition(inputWorld.clone());

    if (this.shortageMarker)
      this.shortageMarker.setWorldPosition(inputWorld.x, inputWorld.y + 4, inputWorld.z);

    area.useContactHeight = true;
    area.refreshVisual();
    let refreshedCues = 0;

    for (const cue of this.node.scene.getComponentsInChildren(InteractionCueAuthoring)) {
      if (cue.sourceArea !== area) continue;

      cue.standPoint = point.node;
      cue.groundOffset = 0.14;
      cue.refresh();
      refreshedCues++;
    }

    return {
      migrated,
      stationId: facility.stationId,
      side: area.side,
      index: area.index,
      contactId: JSON.parse(area.sourceJson).contactId,
      contactHeight: area.node.worldPosition.y,
      inputPoint: {
        x: point.node.worldPosition.x,
        y: point.node.worldPosition.y,
        z: -point.node.worldPosition.z,
      },
      corners: area.vertices.map(
        /** 回报实际迁移结果供Editor调用方核验，保留重跑后的作者手动调整。 */
        (node) => ({ x: node.worldPosition.x, y: node.worldPosition.y, z: -node.worldPosition.z }),
      ),
      refreshedCues,
    };
  }

  /** 在祭台原生设施下幂等补齐台前地面领币区；再次执行保留用户随后编辑的位置与范围。 */
  async ensureGroundCashArea(configJson = '{}') {
    if (!EDITOR) throw new Error('只能在 Creator 中保存台前领币区域');

    const facility = this.node.scene.getComponentsInChildren(FacilityAuthoring).find(
      /** 只修改本关祭台，不扩大其它设施或其它店的收款范围。 */
      (candidate) => candidate.stationId === 'u145',
    );

    if (!facility) throw new Error('缺少祭台设施作者节点：u145');

    const config = JSON.parse(configJson) as { tablePoint?: Point };

    const tableZ =
      config.tablePoint?.z ?? (this.tablePoint ? -this.tablePoint.worldPosition.z : 22);

    const deltaZ = tableZ - 22;
    const areas = facility.node.getComponentsInChildren(InteractionAreaAuthoring);

    let area = areas.find(
      /** 稳定接触标识避免重复执行时额外叠加一个吸金币区域。 */
      (candidate) =>
        JSON.parse(candidate.sourceJson || '{}').contactId === 'video:altar-cash-ground',
    );

    const created = !area;

    if (!area) {
      const node = new Node('台前地面领金币范围 · cash 1');

      facility.node.addChild(node);
      node.setWorldPosition(60, 0, -(8 + deltaZ));
      area = node.addComponent(InteractionAreaAuthoring);
      area.side = 'cash';
      area.index = 1;
      area.product = '';

      area.vertices = [
        [55.5, 5.5],
        [65.5, 5.5],
        [65.5, 10.5],
        [55.5, 10.5],
      ].map(
        /** 每个可编辑顶点都以世界坐标保存，原生父链继续负责后续设施移动。 */
        ([x, z], index) => {
          const vertex = new Node(`台前领币边界 ${index + 1}`);

          node.addChild(vertex);
          vertex.setWorldPosition(x, 0, -(z + deltaZ));

          return vertex;
        },
      );

      area.sourceJson = JSON.stringify({
        contactId: 'video:altar-cash-ground',
        product: '',
        contactHeight: 0,
      });
    }

    area.useContactHeight = true;

    if (!area.visual) {
      const mesh = await persistentAsset<Mesh>(meshIds.box);
      const material = await persistentAsset<Material>(materialIds.gold);
      const visual = new Node('台前领币范围 · 原生可编辑金色边线');

      area.node.addChild(visual);
      area.visual = visual;

      for (let index = 0; index < 4; index++) {
        const edge = new Node(`台前领币边线 ${index + 1}`);

        visual.addChild(edge);
        const renderer = edge.addComponent(MeshRenderer);

        renderer.mesh = mesh;
        renderer.setMaterial(material, 0);
      }
    }

    area.refreshVisual();

    let point = facility.node.getComponentsInChildren(InteractionPointAuthoring).find(
      /** 主领币提示独立引用地面入口，台上原cashPoint与cash index0保持不变。 */
      (candidate) => candidate.kind === 'cashApproachPoint' && candidate.index === 0,
    );

    if (!point) {
      const node = new Node('台前地面领金币点 · cashApproachPoint');

      facility.node.addChild(node);
      node.setWorldPosition(60, 0, -(8 + deltaZ));
      point = node.addComponent(InteractionPointAuthoring);
      point.kind = 'cashApproachPoint';
      point.index = 0;
      point.sourceJson = JSON.stringify({ x: 60, y: 0, z: 8 + deltaZ });
    }

    return {
      created,
      deltaZ,
      stationId: facility.stationId,
      side: area.side,
      index: area.index,
      contactId: JSON.parse(area.sourceJson).contactId,
      contactHeight: area.node.worldPosition.y,
      pointKind: point.kind,
      corners: area.vertices.map(
        /** 返回实际作者世界坐标供Editor保存前复核，不回报预设常量冒充当前布局。 */
        (node) => ({ x: node.worldPosition.x, y: node.worldPosition.y, z: -node.worldPosition.z }),
      ),
    };
  }

  /** 读取保存后的世界 Transform，编辑节点便会同时改变加工位置和运棺去向。 */
  getDefinition(base: RitualDefinition): RitualDefinition {
    this.syncRouteVisuals();

    /** 统一反转 Creator 的 Z 轴，避免路径与逻辑层镜像。 */
    const point = (node: Node): Point => ({
      x: node.worldPosition.x,
      y: node.worldPosition.y,
      z: -node.worldPosition.z,
    });

    return {
      ...base,
      inboundPoint: this.inboundPoint ? point(this.inboundPoint) : base.inboundPoint,
      tablePoint: this.tablePoint ? point(this.tablePoint) : base.tablePoint,
      route:
        this.route.length >= 2
          ? this.route.map(
              /** 作者数组顺序决定棺材实际经过的转折点。 */
              (node) => point(node),
            )
          : base.route,
      bodyDeliveryRoute:
        this.bodyDeliveryRoute.length >= 2
          ? this.bodyDeliveryRoute.map(
              /** 单车配送和可见小车共用同一组已保存路点，末点直接随仓库移动。 */
              (node) => point(node),
            )
          : base.bodyDeliveryRoute,
    };
  }

  /** 用已保存轨道引用跟随路径锚点，保证可见通道与实际运棺路线一致。 */
  syncRouteVisuals(): void {
    const signature =
      this.route
        .map(
          /** 世界坐标变动时才更新轨道，避免每帧反复写入相同 Transform。 */
          (point) => `${point.worldPosition.x},${point.worldPosition.y},${point.worldPosition.z}`,
        )
        .join('|') + `:${this.trackWidth}:${this.trackThickness}:${this.trackHeight}`;

    if (signature === this.routeVisualSignature) return;

    this.routeVisualSignature = signature;

    for (let index = 0; index < this.routeSegments.length; index++) {
      const segment = this.routeSegments[index];
      const previous = this.route[index]?.worldPosition;
      const current = this.route[index + 1]?.worldPosition;

      segment.active = !!previous && !!current;

      if (!previous || !current) continue;

      segment.setWorldPosition(
        (current.x + previous.x) / 2,
        this.trackHeight,
        (current.z + previous.z) / 2,
      );

      segment.setWorldRotationFromEuler(
        0,
        (Math.atan2(current.x - previous.x, current.z - previous.z) * 180) / Math.PI,
        0,
      );

      segment.setWorldScale(
        this.trackWidth,
        this.trackThickness,
        Math.hypot(current.x - previous.x, current.z - previous.z),
      );
    }

    const destination = this.route[this.route.length - 1];

    if (this.exitModel && destination) this.exitModel.setWorldPosition(destination.worldPosition);
  }

  /** 仅通过 Creator 修复已保存人形躺姿与轨道引用，不删除或重建原生节点。 */
  repairVisualLayout() {
    if (!EDITOR) throw new Error('只能在 Creator 中修复祭台作者模型');

    this.routeSegments = this.node.children
      .filter(
        /** 老场景已有轨道按创建顺序补回持久引用，不生成第二套通道。 */
        (child) => child.name.startsWith('送往金字塔的金色通道 '),
      )
      .sort(
        /** 轨道编号与作者路径数组一一对应。 */
        (a, b) => Number(a.name.split(' ').slice(-1)[0]) - Number(b.name.split(' ').slice(-1)[0]),
      );

    const bounds: Array<{ minimum: Vec3; maximum: Vec3; axis: string }> = [];
    let torsos = 0;

    for (const renderer of this.getVisualRenderers()) {
      if (renderer.node.name !== '躯干' || !renderer.mesh) continue;

      const geometry = renderer.mesh.struct;

      const minimum = new Vec3(
        geometry.minPosition.x,
        geometry.minPosition.y,
        geometry.minPosition.z,
      );

      const maximum = new Vec3(
        geometry.maxPosition.x,
        geometry.maxPosition.y,
        geometry.maxPosition.z,
      );

      const sizes = [maximum.x - minimum.x, maximum.y - minimum.y, maximum.z - minimum.z];
      const axis = sizes.indexOf(Math.max(...sizes));

      if (axis === 1) {
        renderer.node.setRotationFromEuler(90, 0, 0);
        renderer.node.setScale(1.25, 2.6, 1.05);
      } else if (axis === 2) {
        renderer.node.setRotationFromEuler(0, 0, 0);
        renderer.node.setScale(1.25, 1.05, 2.6);
      } else {
        renderer.node.setRotationFromEuler(0, 90, 0);
        renderer.node.setScale(2.6, 1.05, 1.25);
      }

      if (!bounds.length) bounds.push({ minimum, maximum, axis: ['X', 'Y', 'Z'][axis] });

      torsos++;
    }

    this.routeVisualSignature = '';
    this.syncRouteVisuals();

    return { torsos, capsuleBounds: bounds, routeSegments: this.routeSegments.length };
  }

  /** 在 Creator 将指定不透明材质应用到已保存示意模型，避免顶点色或禁用深度导致遮挡。 */
  async applyMaterials(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中替换祭台作者材质');

    const palette = JSON.parse(configJson) as Record<keyof typeof materialIds, string>;
    const previous = this.materialPaletteJson ? JSON.parse(this.materialPaletteJson) : {};
    const materials = new Map<string, Material>();
    const colorByUuid = new Map<string, string>();

    for (const [color, uuid] of Object.entries(materialIds)) colorByUuid.set(uuid, color);

    for (const [color, uuid] of Object.entries(previous)) colorByUuid.set(String(uuid), color);

    for (const [color, uuid] of Object.entries(palette)) {
      materials.set(color, await persistentAsset<Material>(uuid));
      colorByUuid.set(uuid, color);
    }

    let updated = 0;
    const counts: Record<string, number> = {};

    for (const renderer of this.getVisualRenderers()) {
      const old = renderer.sharedMaterials[0];
      const color = old ? colorByUuid.get(old.uuid) : undefined;

      if (!color || !materials.has(color)) continue;

      renderer.sharedMaterials = [materials.get(color)!];
      counts[color] = (counts[color] || 0) + 1;
      updated++;
    }

    this.materialPaletteJson = JSON.stringify(palette);
    const layout = this.repairVisualLayout();

    return { updated, counts, ...layout };
  }

  /** 在 Creator 把薄台改为顶高2.5的完整实体高台，并保存四阶表面与只能走楼梯的侧边碰撞。 */
  async raiseServicePlatform(configJson = '{}') {
    if (!EDITOR) throw new Error('只能在 Creator 中建立祭祀高台');

    const config = JSON.parse(configJson) as {
      materials?: Partial<typeof materialIds>;
      tablePoint?: Point;
    };

    // 以当前台面相对最初22的北退量生成，父设施已移动时不会被永久重建拉回旧位置。
    const tableZ =
      config.tablePoint?.z ?? (this.tablePoint ? -this.tablePoint.worldPosition.z : 22);

    const deltaZ = tableZ - 22;
    const previous = this.materialPaletteJson ? JSON.parse(this.materialPaletteJson) : {};
    const palette = { ...materialIds, ...previous, ...config.materials };
    const box = await persistentAsset<Mesh>(meshIds.box);
    const stone = await persistentAsset<Material>(palette.stone);
    const blue = await persistentAsset<Material>(palette.blue);
    const gold = await persistentAsset<Material>(palette.gold);
    let platform = this.servicePlatform || this.node.getChildByName('祭台完整石台与前方台阶');

    if (!platform) {
      platform = new Node('祭台完整石台与前方台阶');
      this.node.addChild(platform);
    }

    platform.setWorldPosition(51, 0, -(21 + deltaZ));
    platform.setWorldRotationFromEuler(0, 0, 0);
    platform.setWorldScale(1, 1, 1);
    this.servicePlatform = platform;
    this.platformSurfaces = [];
    this.platformSideWalls = [];

    /** 更新或新增同名持久盒体，现有薄台节点可原位升高，不重建祭祀和物料模型。 */
    const solid = (
      name: string,
      material: Material,
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      depth: number,
      legacyName?: string,
    ) => {
      let node =
        platform!.getChildByName(name) ||
        (legacyName ? platform!.getChildByName(legacyName) : null);

      if (!node) {
        node = new Node(name);
        platform!.addChild(node);
      }

      node.name = name;
      node.setWorldPosition(x, y, -(z + deltaZ));
      node.setWorldRotationFromEuler(0, 0, 0);
      node.setWorldScale(width, height, depth);
      const renderer = node.getComponent(MeshRenderer) || node.addComponent(MeshRenderer);

      renderer.mesh = box;
      renderer.sharedMaterials = [material];

      return node;
    };

    /** 可站表面直接附在实际实体盒上，作者改变盒体尺寸后顶面与占位同步编译。 */
    const surface = (node: Node, id: string) => {
      const component =
        node.getComponent(WalkableSurfaceAuthoring) || node.addComponent(WalkableSurfaceAuthoring);

      component.surfaceId = id;
      component.requires = [];
      this.platformSurfaces.push(node);
    };

    const deck = solid(
      '完整可站立石台 · 顶高2.5',
      stone,
      51,
      1.25,
      21,
      30,
      2.5,
      20,
      '左右工作平台',
    );

    surface(deck, 'video-ritual-platform');

    for (let step = 0; step < 4; step++) {
      const height = (step + 1) * 0.625;
      const centerZ = 4 + step * 2;
      const node = solid(`祭台前阶 ${step + 1}`, stone, 47, height / 2, centerZ, 9.5, height, 2);

      surface(node, 'video-ritual-stair-' + (step + 1));
      solid(`前阶蓝色立面 ${step + 1}`, blue, 47, height - 0.12, centerZ - 0.98, 9.5, 0.16, 0.04);
      solid(`前阶金色台沿 ${step + 1}`, gold, 47, height + 0.015, centerZ - 0.92, 9.5, 0.035, 0.13);
    }

    /** 实体台侧的细色边突出高度，前沿在楼梯入口处断开，角色可从四阶真正上台。 */
    const rim = (name: string, x: number, z: number, width: number, depth: number) => {
      solid(name + ' · 蓝色侧沿', blue, x, 2.17, z, width, 0.22, depth);
      solid(name + ' · 金色顶沿', gold, x, 2.49, z, width, 0.065, depth);
    };

    rim('平台西侧', 36.03, 21, 0.14, 20);
    rim('平台东侧', 65.97, 21, 0.14, 20);
    rim('平台后侧', 51, 30.97, 30, 0.14);
    rim('平台前沿西段', 39.125, 11.03, 6.25, 0.14);
    rim('平台前沿东段', 58.875, 11.03, 14.25, 0.14);

    /** 薄碰撞围合平台及楼梯侧面，保留前方宽9.5的入口，禁止从侧边直接跳上高台。 */
    const side = (id: string, x: number, z: number, width: number, depth: number) => {
      const name = '高台侧边碰撞 · ' + id;
      let node = platform!.getChildByName(name);

      if (!node) {
        node = new Node(name);
        platform!.addChild(node);
      }

      node.setWorldPosition(x, 0, -(z + deltaZ));
      node.setWorldRotationFromEuler(0, 0, 0);
      node.setWorldScale(1, 1, 1);
      const obstacle = node.getComponent(ObstacleAuthoring) || node.addComponent(ObstacleAuthoring);

      obstacle.obstacleId = 'video-ritual-platform-' + id;
      obstacle.size = new Vec3(width, 1, depth);
      this.platformSideWalls.push(node);
    };

    side('west', 36, 21, 0.45, 20);
    side('east', 66, 21, 0.45, 20);
    side('back', 51, 31, 30, 0.45);
    side('front-west', 39.125, 11, 6.25, 0.45);
    side('front-east', 58.875, 11, 14.25, 0.45);
    side('stair-west', 42.25, 7, 0.45, 8);
    side('stair-east', 51.75, 7, 0.45, 8);

    return {
      deltaZ,
      platform: { minX: 36, maxX: 66, minZ: 11 + deltaZ, maxZ: 31 + deltaZ, height: 2.5 },
      stairs: {
        minX: 42.25,
        maxX: 51.75,
        minZ: 3 + deltaZ,
        maxZ: 11 + deltaZ,
        tops: [0.625, 1.25, 1.875, 2.5],
      },
      surfaces: this.platformSurfaces.length,
      sideObstacles: this.platformSideWalls.length,
    };
  }

  /** 仅在 Creator 显式执行时初建原生模型；再次执行拒绝覆盖作者手工调整。 */
  async buildLayout(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中建立祭台作者模型');

    if (this.tablePoint || this.node.children.length)
      throw new Error('祭台作者模型已存在，不覆盖已保存布局');

    const config = JSON.parse(configJson) as RitualDefinition & {
      materials?: Partial<typeof materialIds>;
      fieldPoint?: Point;
      supplyPoint?: Point;
    };

    const meshes = new Map<string, Mesh>();
    const materials = new Map<string, Material>();

    for (const [name, uuid] of Object.entries(meshIds))
      meshes.set(name, await persistentAsset<Mesh>(uuid));

    // 红叉与金棺使用既有持久材质，可由调用方覆写成关卡专用颜色。
    const palette = { ...materialIds, ...config.materials };

    for (const [name, uuid] of Object.entries(palette))
      materials.set(name, await persistentAsset<Material>(uuid));

    /** 创建原生节点并保持完整可读层级，模型与业务锚点分别保存。 */
    const node = (name: string, parent = this.node) => {
      const result = new Node(name);

      parent.addChild(result);

      return result;
    };

    /** 持久网格只通过尺寸和材质复用，不新增外部模型包。 */
    const shape = (
      name: string,
      parent: Node,
      mesh: string,
      color: string,
      size: number[],
      position = [0, 0, 0],
    ) => {
      const result = node(name, parent);

      result.setPosition(position[0], position[1], position[2]);
      result.setScale(size[0], size[1], size[2]);
      const renderer = result.addComponent(MeshRenderer);

      renderer.mesh = meshes.get(mesh)!;
      renderer.sharedMaterials = [materials.get(color)!];

      return result;
    };

    /** 初始定位使用逻辑坐标，保存后完全由 Creator Transform 决定。 */
    const anchor = (name: string, point: Point) => {
      const result = node(name);

      result.setWorldPosition(new Vec3(point.x, point.y || 0, -point.z));

      return result;
    };

    /** 用头部、躯干与交叠双臂构成人形，躺姿与生产流程一致。 */
    const human = (name: string, parent: Node, wrapped = false) => {
      const result = node(name, parent);
      const color = wrapped ? 'white' : 'blue';
      const torso = shape('躯干', result, 'capsule', color, [1.25, 2.6, 1.05]);

      torso.setRotationFromEuler(90, 0, 0);
      shape('头部', result, 'sphere', wrapped ? 'white' : 'gold', [1.25, 1.25, 1.25], [0, 0, -1.9]);

      shape(
        '交叠双臂',
        result,
        'box',
        wrapped ? 'gold' : 'white',
        [1.5, 0.32, 0.45],
        [0, 0.62, -0.6],
      );

      if (wrapped)
        for (let index = 0; index < 7; index++)
          shape(
            `裹布环带 ${index + 1}`,
            result,
            'box',
            'white',
            [1.5, 1.0, 0.16],
            [0, 0, -1.35 + index * 0.48],
          );

      return result;
    };

    this.inboundPoint = anchor('01 待处理人形入口（拖动改变装台起点）', config.inboundPoint);
    this.tablePoint = anchor('02 祭台台面（拖动改变加工位置）', config.tablePoint);

    await this.raiseServicePlatform(configJson);

    const queue = node('待处理入口队列 · 持续接入三位', this.inboundPoint);

    for (let index = 0; index < 3; index++) {
      const waiting = human(`等待处理 ${index + 1}`, queue);

      waiting.setPosition(-index * 1.6, index * 0.55, index * 1.15);
      waiting.setRotationFromEuler(0, 12 * index, 0);
    }

    shape(
      '示意祭台面 · 与原祭台共用位置',
      this.tablePoint,
      'box',
      'gold',
      [5.8, 0.28, 3.2],
      [0, -0.65, 0],
    );

    shape('蓝色祭台垫', this.tablePoint, 'box', 'blue', [5.4, 0.12, 2.8], [0, -0.45, 0]);
    this.body = human('台上人形 · 等待布料', this.tablePoint);
    this.body.setRotationFromEuler(0, 90, 0);
    this.loadingBody = human('装台中的人形', this.inboundPoint);
    this.loadingBody.setRotationFromEuler(0, 90, 0);
    this.loadingBody.active = false;
    this.wrappedBody = human('白色裹布 · 加工表现', this.tablePoint, true);
    this.wrappedBody.setRotationFromEuler(0, 90, 0);
    this.wrappedBody.active = false;
    this.coffin = node('金棺 · 实际沿路径送走', this.tablePoint);
    this.coffin.setRotationFromEuler(0, 90, 0);
    shape('金棺底', this.coffin, 'box', 'gold', [2.7, 0.8, 5.6]);
    shape('金棺上盖', this.coffin, 'box', 'gold', [2.45, 0.5, 5.4], [0, 0.6, 0]);
    shape('金棺面部', this.coffin, 'sphere', 'gold', [1.25, 0.5, 1.25], [0, 1.0, -1.65]);

    for (let index = 0; index < 5; index++)
      shape(
        `金蓝纹饰 ${index + 1}`,
        this.coffin,
        'box',
        'blue',
        [2.5, 0.08, 0.2],
        [0, 0.9, -0.75 + index * 0.7],
      );

    this.coffin.active = false;

    this.route = config.route.map(
      /** 每个运棺转折点都作为独立原生作者节点保存。 */
      (point, index) => anchor(`03 运棺路径 ${String(index + 1).padStart(2, '0')}`, point),
    );

    for (let index = 1; index < this.route.length; index++) {
      const previous = this.route[index - 1].worldPosition;
      const current = this.route[index].worldPosition;
      const length = Math.hypot(current.x - previous.x, current.z - previous.z);

      const segment = shape(`送往金字塔的金色通道 ${index}`, this.node, 'box', 'gold', [
        3.4,
        0.15,
        length,
      ]);

      this.routeSegments.push(segment);
      segment.setWorldPosition((current.x + previous.x) / 2, 0.18, (current.z + previous.z) / 2);

      segment.setRotationFromEuler(
        0,
        (Math.atan2(current.x - previous.x, current.z - previous.z) * 180) / Math.PI,
        0,
      );
    }

    const last = config.route[config.route.length - 1];

    this.exitModel = anchor('04 金字塔收棺入口 · 送达后离场', last);

    for (let index = 0; index < 4; index++)
      shape(
        `金字塔台阶 ${index + 1}`,
        this.exitModel,
        'box',
        'gold',
        [9 - index * 1.8, 1.8, 8 - index * 1.6],
        [0, index * 1.6, -2.4],
      );

    shape('深蓝入口', this.exitModel, 'box', 'blue', [3.2, 3.8, 0.3], [0, 1.0, 1.8]);
    const field = config.fieldPoint || { x: -55.8, y: 0, z: -35.4 };
    const weeds = anchor('05 未开垦杂草地 · 开田后显露原田垄', field);

    weeds.setScale(1.8, 1, 1.8);
    this.uncultivatedWeeds = [weeds];

    for (let row = -2; row <= 2; row++)
      for (let column = -2; column <= 2; column++) {
        const tuft = shape(
          `杂草 ${row + 3}-${column + 3}`,
          weeds,
          'box',
          'green',
          [0.25, 1.7, 1.1],
          [row * 2.5, 0.8, column * 2.5],
        );

        tuft.setRotationFromEuler(0, (row + column) * 21, 18);
      }

    const shortagePoint = config.supplyPoint || {
      x: config.tablePoint.x + 4,
      y: 5.5,
      z: config.tablePoint.z - 2,
    };

    this.shortageMarker = anchor('06 缺布红叉 · 补料后隐藏', shortagePoint);

    for (const angle of [-45, 45]) {
      const bar = shape(`缺料斜线 ${angle}`, this.shortageMarker, 'box', 'red', [0.32, 2.4, 0.32]);

      bar.setRotationFromEuler(0, 0, angle);
    }

    const attachments = this.attachFacilityGroups();
    const bodyDelivery = await this.ensureBodyDeliveryLayout(configJson);

    return {
      attachments,
      bodyDelivery,
      routePoints: this.route.length,
      bodyQueue: 3,
      persistentMeshes: [...meshes.keys()],
      persistentMaterials: palette,
    };
  }
}
