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
import type { Obstacle } from '../level/LevelDefinition';
import type { Point } from '../simulation/SimulationTypes';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { FacilityAuthoring } from './FacilityAuthoring';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';
import { InteractionCueAuthoring } from './InteractionCueAuthoring';

const { ccclass, property, menu } = _decorator;
const builtin = '1263d74c-8167-4928-91a6-4e2672411f47';

interface SourceBinding {
  sourcePath: string;
  meshUuid: string;
  materialUuids: string[];
}

interface CourtyardConfig {
  materials: Record<
    'sand' | 'stone' | 'blue' | 'gold' | 'green' | 'dark' | 'wood' | 'red' | 'white',
    string
  >;
  resources?: SourceBinding[] | { nodes: SourceBinding[] };
  primaryFieldX?: number;
  pyramidMeshUuid?: string;
}

/** 只读取 Creator 已导入资源的真实 UUID，模型保存后仍保持可编辑原生引用。 */
async function loadPersistent<T>(uuid: string): Promise<T> {
  return new Promise(
    /** 任何资源缺失都使本次初建失败，避免保存丢失材质或网格的布局。 */
    (resolve, reject) =>
      assetManager.loadAny(
        uuid,
        /** 引擎返回原生资产，失败则原样上报，不生成替代临时几何。 */
        (error, asset) => (error ? reject(error) : resolve(asset as T)),
      ),
  );
}

/** 原片广角院落的原生作者入口；基础经营设施由独立设施作者节点负责。 */
@ccclass('VideoCourtyardAuthoring')
@menu('MiniMart/木乃伊视频院落布局')
export class VideoCourtyardAuthoring extends Component {
  @property({ type: Node, displayName: '初始上院与首棉田附院' })
  initialRegion: Node | null = null;
  @property({ type: Node, displayName: '扩张后出现的完整新区域' })
  futureRegion: Node | null = null;
  @property({ type: Node, displayName: '初始西区隔断（扩张后隐藏）' })
  partition: Node | null = null;
  @property({ type: [Node], displayName: '主要标志建筑' })
  landmarks: Node[] = [];
  @property({ type: [Node], displayName: '南北墙及门洞' })
  walls: Node[] = [];
  @property({ type: [Node], displayName: '可编辑道路' })
  roads: Node[] = [];
  @property({ type: [Node], displayName: '左右待开发田块' })
  fieldPlots: Node[] = [];
  @property({ type: [Node], displayName: '院外树木与道具' })
  exteriorProps: Node[] = [];
  @property({ type: [Node], displayName: '四架竖直木框与白线' })
  loomFrames: Node[] = [];
  @property({ type: [Node], displayName: '实体导航碰撞' })
  blockerNodes: Node[] = [];
  @property({ type: [Node], displayName: '南北高门楼（真实门洞保持开放）' })
  gatehouses: Node[] = [];
  @property({ type: [Node], displayName: '真实操作区域标识' })
  interactionCues: Node[] = [];
  @property({ type: [Node], displayName: '主要方塔金顶球' })
  towers: Node[] = [];

  /** 玩家场景载入即隐藏未来区域，防止资源加载期间提前露出Editor保存的全图。 */
  onLoad(): void {
    if (!EDITOR) this.sync({ unlockedStages: [] });
  }

  /** 编辑器保留完整作者地图；运行按真实扩张状态显露新区域及切换初始临时边界。 */
  sync(state: { unlockedStages: string[] }): void {
    if (EDITOR) return;

    const expanded = state.unlockedStages.includes('video-expansion');

    if (this.initialRegion) this.initialRegion.active = true;

    if (this.futureRegion) this.futureRegion.active = expanded;

    if (this.partition) this.partition.active = !expanded;
  }

  /** 编译保存的实体范围，门洞与中央棉田保持真实可通行空间。 */
  getObstacles(): Obstacle[] {
    return this.blockerNodes.map(
      /** 组件的世界 Transform 与尺寸共同决定实际导航边界。 */
      (node) => node.getComponent(ObstacleAuthoring)!.compile(),
    );
  }

  /** 把已保存的完整院落迁移为真实分区；只归组、拆地面及补初始边界，不重建标志建筑。 */
  migrateRegionVisibility() {
    if (!EDITOR) throw new Error('只能在 Creator 中迁移视频关区域');

    if (this.initialRegion && this.futureRegion)
      return { migrated: false, reason: '区域作者引用已存在' };

    const renderers = this.node.getComponentsInChildren(MeshRenderer);

    const fullGround = renderers.find(
      /** 原完整内院只有一块持久盒体地面，迁移时必须拆除，不能在新区域下方残留。 */
      (renderer) => renderer.node.name.startsWith('完整内院 ·'),
    );

    const blueRenderer = renderers.find(
      /** 复用已修正的深度材质，避免再次引用编辑标记的无深度材质。 */
      (renderer) => renderer.node.name.startsWith('蓝色腰带 '),
    );

    if (!fullGround?.mesh || !fullGround.sharedMaterials[0] || !blueRenderer?.sharedMaterials[0])
      throw new Error('缺少完整内院或蓝色腰带的持久资源，不能安全迁移');

    const mesh = fullGround.mesh;
    const stone = fullGround.sharedMaterials[0];
    const blue = blueRenderer.sharedMaterials[0];

    /** 新分组保持世界坐标，避免重排时叠加旧父节点的变换。 */
    const region = (name: string) => {
      const node = new Node(name);

      this.node.addChild(node);

      return node;
    };

    this.initialRegion = region('09 初始区域 · 上院与首棉田附院');
    this.futureRegion = region('10 后续新区域 · 扩张后整体出现');
    const initial = this.initialRegion;
    const future = this.futureRegion;

    /** 只重新挂接保存节点，不复制建筑或重写其网格引用。 */
    const move = (node: Node, parent: Node) => node.setParent(parent, true);

    /** 判断碰撞是否已经随所属建筑进入新区域，保留模型与碰撞的作者层级。 */
    const within = (node: Node, parent: Node): boolean => {
      let current: Node | null = node;

      while (current) {
        if (current === parent) return true;

        current = current.parent;
      }

      return false;
    };

    /** 克隆持久盒体资源，仅改变保存节点的范围与材质。 */
    const solid = (
      name: string,
      parent: Node,
      material: Material,
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      depth: number,
    ) => {
      const node = new Node(name);

      parent.addChild(node);
      node.setWorldPosition(x, y, -z);
      node.setScale(width, height, depth);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = mesh;
      renderer.sharedMaterials = [material];

      return node;
    };

    solid('初始上院地面 · 85×52', initial, stone, 35.5, -0.12, 17, 85, 0.15, 52);
    solid('初始首棉田附院地面 · 28×34', initial, stone, 31, -0.12, -26, 28, 0.15, 34);
    solid('未来西区地面 · 71×86', future, stone, -42.5, -0.12, 0, 71, 0.15, 86);
    solid('未来西南田块地面 · 24×34', future, stone, 5, -0.12, -26, 24, 0.15, 34);
    solid('未来东南田块地面 · 33×34', future, stone, 61.5, -0.12, -26, 33, 0.15, 34);
    fullGround.node.destroy();

    /** 方位明确的大分组整体归属，避免只隐藏建筑却残留屋顶、桌椅或地贴。 */
    for (const child of [...this.node.children]) {
      if (child === initial || child === future) continue;

      if (
        child.name.startsWith('04 北西餐厅') ||
        child.name.startsWith('05 西南第二祭台') ||
        child.name.startsWith('06 南侧三田块') ||
        child.name.startsWith('08 院外树木')
      )
        move(child, future);
      else if (child.name.startsWith('05A 主织布区')) move(child, initial);
    }

    for (const landmark of this.landmarks) {
      if (within(landmark, initial) || within(landmark, future)) continue;

      move(landmark, landmark.worldPosition.x < -7 ? future : initial);
    }

    for (const wall of this.walls)
      move(
        wall,
        wall.name.startsWith('北墙东段') || wall.name.startsWith('东侧低墙北段') ? initial : future,
      );

    for (const tower of this.towers)
      move(tower, tower.worldPosition.x >= -7 && -tower.worldPosition.z >= -9 ? initial : future);

    const splitRoads: Node[] = [];

    for (const road of this.roads) {
      if (road.name.startsWith('主东西路 · 西入口至中央')) {
        const source = road.getComponent(MeshRenderer)!;
        const material = source.sharedMaterials[0];
        const a = solid('初始东西主路短段', initial, material, 4.5, 0.11, -0.25, 8, 0.08, 23.01);

        a.setWorldRotationFromEuler(0, 91.25, 0);
        const b = solid('未来西入口主路', future, material, -41.5, 0.11, -1.25, 8, 0.08, 69.02);

        b.setWorldRotationFromEuler(0, 91.25, 0);
        splitRoads.push(a, b);
        road.destroy();
        continue;
      }

      move(
        road,
        road.name.startsWith('南门主路') || road.name.startsWith('第二祭台通道') ? future : initial,
      );

      splitRoads.push(road);
    }

    this.roads = splitRoads;

    const oldPartition = this.partition;

    if (oldPartition) {
      this.blockerNodes = this.blockerNodes.filter(
        /** 移除旧直线隔断碰撞，随后用真正围合初始区域的临时边界替换。 */
        (node) => !within(node, oldPartition),
      );

      oldPartition.destroy();
    }

    this.partition = region('07 初始区域临时围墙 · 扩张后移除');

    /** 临时边界只在初始阶段保留；扩张后由新区域完整围墙接替。 */
    const temporaryWall = (
      name: string,
      x: number,
      z: number,
      width: number,
      depth: number,
      height: number,
    ) => {
      const root = new Node(name);

      this.partition!.addChild(root);
      root.setWorldPosition(x, 0, -z);
      solid('初始边界墙体', root, stone, x, height / 2, z, width, height, depth);
      solid('初始边界蓝色腰带', root, blue, x, height * 0.57, z, width + 0.08, 0.45, depth + 0.08);
      const obstacle = root.addComponent(ObstacleAuthoring);

      obstacle.obstacleId = 'video-initial-region-wall-' + this.blockerNodes.length;
      obstacle.size = new Vec3(width, 1, depth);
      obstacle.disabledAfterStage = 'video-expansion';
      this.blockerNodes.push(root);

      return root;
    };

    temporaryWall('初始西侧边界', -7, 17, 0.9, 52, 3.6);
    temporaryWall('初始北门西侧短墙', 1.5, 43, 17, 0.9, 6.5);
    temporaryWall('上院南侧西边界', 5, -9, 24, 0.9, 5.5);
    temporaryWall('上院南侧东边界', 61.5, -9, 33, 0.9, 5.5);
    temporaryWall('首棉田附院西边界', 17, -26, 0.9, 34, 3.6);
    temporaryWall('首棉田附院东边界', 45, -26, 0.9, 34, 3.6);
    temporaryWall('首棉田附院南边界', 31, -43, 28, 0.9, 5.5);
    temporaryWall('初始东侧短墙', 78, -1, 0.9, 16, 3.6);

    let futureObstacles = 0;

    for (const node of this.blockerNodes) {
      const obstacle = node.getComponent(ObstacleAuthoring)!;

      if (within(node, this.partition)) continue;

      const explicitlyInitial =
        node.name.includes('北墙东段') || node.name.includes('东侧低墙北段');

      const explicitlyFuture =
        node.name.includes('北墙西段') ||
        node.name.includes('南墙') ||
        node.name.includes('西侧低墙') ||
        node.name.includes('东侧低墙南段');

      const belongsFuture =
        within(node, future) ||
        (!within(node, initial) &&
          !explicitlyInitial &&
          (explicitlyFuture || node.worldPosition.x < -7 || -node.worldPosition.z < -9));

      if (belongsFuture) {
        if (!within(node, future)) move(node, future);

        obstacle.enabledAfterStage = 'video-expansion';
        obstacle.disabledAfterStage = '';
        futureObstacles++;
      } else {
        if (!within(node, initial)) move(node, initial);

        obstacle.enabledAfterStage = '';
      }
    }

    // Editor 必须完整可编辑；首次运行会由 sync 按存档立刻关闭未来区域。
    initial.active = true;
    future.active = true;
    this.partition.active = true;

    return {
      migrated: true,
      initialGrounds: 2,
      futureGrounds: 3,
      futureObstacles,
      temporaryWalls: 8,
    };
  }

  /** 在六处真实业务区域保存可见地面框与方向箭头，只显示原有范围而不扩大触发。 */
  async appendInteractionCues(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中建立操作区域标识');

    const config = JSON.parse(configJson) as CourtyardConfig;
    const box = await loadPersistent<Mesh>(`${builtin}@a804a`);
    const white = await loadPersistent<Material>(config.materials.white);
    const blue = await loadPersistent<Material>(config.materials.blue);
    const gold = await loadPersistent<Material>(config.materials.gold);
    const facilities = this.node.scene.getComponentsInChildren(FacilityAuthoring);

    const plans = [
      {
        station: 'u140',
        side: 'input',
        index: 0,
        point: 'inputPoint',
        caption: '投棉',
        ground: 0,
        direction: new Vec3(0, 0, -1),
      },
      {
        station: 'u140',
        side: 'output',
        index: 0,
        point: 'outputPoint',
        caption: '取布',
        ground: 0,
        direction: new Vec3(0, 0, -1),
      },
      {
        station: 'u11',
        side: 'input',
        index: 0,
        point: 'inputPoint',
        caption: '放布',
        ground: 2.5,
        direction: new Vec3(0, 0, -1),
      },
      {
        station: 'u145',
        side: 'service',
        index: 0,
        point: 'staffPoint',
        caption: '祭祀处理',
        ground: 2.5,
        direction: new Vec3(0, 0, -1),
      },
      {
        station: 'u145',
        side: 'cash',
        index: 0,
        point: 'cashPoint',
        caption: '领金币',
        ground: 2.5,
        direction: new Vec3(0, 0, -1),
      },
      {
        station: 'u145',
        side: 'cash',
        index: 1,
        point: 'cashApproachPoint',
        caption: '领金币',
        ground: 0,
        direction: new Vec3(0, 0, -1),
      },
    ];

    const report: Array<{
      caption: string;
      station: string;
      vertices: number;
      x: number;
      z: number;
    }> = [];

    /** 每条边使用蓝色底线加白色细线，全部资源都保存为原生网格与材质引用。 */
    const stroke = (name: string, parent: Node, material: Material, width: number) => {
      let root = parent.getChildByName(name);

      if (root) return root;

      root = new Node(name);
      parent.addChild(root);
      const background = new Node('蓝色底线');

      root.addChild(background);
      background.setScale(width + 0.12, 0.035, 1);
      const outer = background.addComponent(MeshRenderer);

      outer.mesh = box;
      outer.sharedMaterials = [blue];
      const line = new Node('操作标识细线');

      root.addChild(line);
      line.setPosition(0, 0.02, 0);
      line.setScale(width, 0.045, 1);
      const inner = line.addComponent(MeshRenderer);

      inner.mesh = box;
      inner.sharedMaterials = [material];

      return root;
    };

    this.interactionCues = [];

    for (const plan of plans) {
      const facility = facilities.find(
        /** 操作标识绑定稳定设施ID，不能附到无业务的四木框装饰上。 */
        (entry) => entry.stationId === plan.station,
      );

      const area = facility?.node.getComponentsInChildren(InteractionAreaAuthoring).find(
        /** 显示与当前操作同一实际触发区域，禁止另造大范围来掩盖提示问题。 */
        (entry) => entry.side === plan.side && entry.index === plan.index,
      );

      let point = facility?.node.getComponentsInChildren(InteractionPointAuthoring).find(
        /** 提示箭头落在真实站位，与库存堆叠位置分开。 */
        (entry) => entry.kind === plan.point && entry.index === 0,
      );

      if (
        !point &&
        area &&
        facility &&
        plan.side === 'cash' &&
        plan.index === 0 &&
        plan.point === 'cashPoint'
      ) {
        const owner = this.node.parent?.getComponent('LevelAuthoring') as Component & {
          getDefaultDefinition(): { stations: Array<{ id: string; cashPoint?: Point }> };
        };

        const source = owner?.getDefaultDefinition().stations.find(
          /** 补点读取当前关卡真正的现金工作点，不把钱堆中心或猜测坐标当成收取站位。 */
          (station) => station.id === facility.stationId,
        )?.cashPoint;

        if (!source) throw new Error('缺少祭台真实cashPoint基线，不能补建领币提示');

        const node = new Node('现金领取点 · 真实cashPoint作者引用');

        facility.node.addChild(node);

        const position = Vec3.transformMat4(
          new Vec3(),
          new Vec3(source.x, source.y || 0, -source.z),
          facility.getDelta(),
        );

        node.setWorldPosition(position);
        point = node.addComponent(InteractionPointAuthoring);
        point.kind = 'cashPoint';
        point.index = 0;
        point.sourceJson = JSON.stringify(source);
      }

      if (!area || !point) throw new Error('缺少实际交互作者区域或站位：' + plan.caption);

      const name = '操作标识 · ' + plan.caption;
      let node = area.node.getChildByName(name);

      if (!node) {
        node = new Node(name);
        area.node.addChild(node);
      }

      const cue =
        node.getComponent(InteractionCueAuthoring) || node.addComponent(InteractionCueAuthoring);

      cue.caption = plan.caption;
      cue.sourceArea = area;
      cue.standPoint = point.node;
      // 放布站位允许作者移到台阶下，地面标识必须跟随实际输入点高度。
      const ground = plan.station === 'u11' ? point.node.worldPosition.y : plan.ground;

      cue.groundOffset = ground + 0.14 - area.node.worldPosition.y;
      cue.arrowApproachDistance = plan.station === 'u140' && plan.side === 'output' ? 2 : 0;

      cue.arrowDirection = Vec3.transformQuat(
        new Vec3(),
        plan.direction,
        Quat.invert(new Quat(), node.worldRotation),
      );

      cue.edges = area.vertices.map(
        /** 每个真实顶点对应一条持久线段，运行仅更新Transform。 */
        (_, index) => stroke('真实区域边线 ' + (index + 1), node!, white, 0.16),
      );

      cue.arrowParts = [0, 1, 2].map(
        /** 三条金线构成方向箭头，和边框颜色明确区分。 */
        (index) => stroke('方向箭头 ' + (index + 1), node!, gold, 0.22),
      );

      cue.refresh();
      this.interactionCues.push(node);

      report.push({
        caption: plan.caption,
        station: plan.station,
        vertices: area.vertices.length,
        x: point.node.worldPosition.x,
        z: -point.node.worldPosition.z,
      });
    }

    return { cues: report };
  }

  /** 原位补齐四面尖塔、西祭祀大台和醒目的收棺门，保留原路径与整院作者调整。 */
  async upgradeLandmarkVolumes(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中补齐标志建筑体积');

    if (!this.futureRegion) throw new Error('请先建立区域作者分组');

    const config = JSON.parse(configJson) as CourtyardConfig;

    const pyramidMesh = await loadPersistent<Mesh>(
      config.pyramidMeshUuid || '2cb09abc-3758-4eed-b3fb-31448767ea54@14832',
    );

    const box = await loadPersistent<Mesh>(`${builtin}@a804a`);
    const sphere = await loadPersistent<Mesh>(`${builtin}@17020`);
    const capsule = await loadPersistent<Mesh>(`${builtin}@801ec`);
    const stone = await loadPersistent<Material>(config.materials.stone);
    const sand = await loadPersistent<Material>(config.materials.sand);
    const blue = await loadPersistent<Material>(config.materials.blue);
    const gold = await loadPersistent<Material>(config.materials.gold);
    const dark = await loadPersistent<Material>(config.materials.dark);

    /** 同名持久零件原位更新，重复调用不生成叠在一起的第二套标志建筑。 */
    const part = (
      name: string,
      parent: Node,
      mesh: Mesh,
      material: Material,
      position: number[],
      size: number[],
    ) => {
      let node = parent.getChildByName(name);

      if (!node) {
        node = new Node(name);
        parent.addChild(node);
      }

      node.setPosition(position[0], position[1], position[2]);
      node.setScale(size[0], size[1], size[2]);
      const renderer = node.getComponent(MeshRenderer) || node.addComponent(MeshRenderer);

      renderer.mesh = mesh;
      renderer.sharedMaterials = [material];

      return node;
    };

    let pyramids = 0;
    let portals = 0;
    let sphinxes = 0;

    for (const landmark of this.landmarks) {
      if (landmark.name.includes('大金字塔 · 高25基宽35')) {
        for (const child of landmark.children)
          if (child.name.startsWith('四棱阶梯 ')) child.active = false;

        part('完整四面尖塔 · 六三角持久网格', landmark, pyramidMesh, sand, [0, 0, 0], [1, 1, 1]);
        pyramids++;
      }

      if (landmark.name !== '靠内侧收棺入口') continue;

      for (const child of landmark.children)
        if (
          child.name === '深色入口洞' ||
          child.name === '入口金色门楣' ||
          child.name === '入口边柱'
        )
          child.active = false;

      const inward = landmark.worldPosition.x > 0 ? -1 : 1;

      part('收棺短隧道石基', landmark, box, stone, [inward * 3, 0.2, 0], [6.8, 0.4, 7]);
      part('收棺短隧道深色内底', landmark, box, dark, [inward * 3, 0.43, 0], [6.2, 0.08, 5.6]);
      part('收棺短隧道深色内洞', landmark, box, dark, [-inward * 0.1, 2.7, 0], [0.25, 4.8, 5.8]);

      for (const side of [-1, 1]) {
        part(
          `收棺门侧墙 ${side}`,
          landmark,
          box,
          stone,
          [inward * 3, 2.8, side * 3.1],
          [6.8, 4.8, 0.7],
        );

        part(
          `收棺门金柱 ${side}`,
          landmark,
          box,
          gold,
          [inward * 6.1, 2.7, side * 3.1],
          [1.1, 5.2, 1.05],
        );

        const name = `石狮人面像示意 ${side}`;
        let sphinx = landmark.getChildByName(name);

        if (!sphinx) {
          sphinx = new Node(name);
          landmark.addChild(sphinx);
        }

        sphinx.setPosition(inward * 7.5, 0, side * 6.2);
        part('石像基座', sphinx, box, stone, [0, 0.2, 0], [7.4, 0.4, 3.8]);
        const body = part('伏卧石狮躯干', sphinx, capsule, stone, [0, 1.7, 0], [1.7, 2.8, 2.2]);

        body.setRotationFromEuler(0, 0, 90);
        part('人面石像头部', sphinx, sphere, stone, [inward * 2.2, 3.4, 0], [2.4, 2.9, 2.3]);
        part('石像青蓝头巾', sphinx, box, blue, [inward * 1.6, 3.8, 0], [1.0, 2.2, 2.6]);
        part('石像金色额饰', sphinx, box, gold, [inward * 2.2, 4.7, 0], [1.5, 0.35, 2.1]);

        for (const paw of [-1, 1])
          part(
            `前伸石爪 ${paw}`,
            sphinx,
            box,
            stone,
            [inward * 2.2, 0.8, paw * 1.05],
            [2.8, 0.9, 0.8],
          );

        sphinxes++;
      }

      part('收棺大门石顶', landmark, box, stone, [inward * 3, 5.4, 0], [7.3, 1, 7.5]);
      part('收棺大门青蓝顶沿', landmark, box, blue, [inward * 3, 5.15, 0], [7.45, 0.35, 7.65]);
      part('收棺大门金色细檐', landmark, box, gold, [inward * 3, 5.98, 0], [7.6, 0.14, 7.8]);
      portals++;
    }

    const west = this.landmarks.find(
      /** 西祭祀台保留在未来区域，补体积不提前开放新经营链。 */
      (landmark) => landmark.name.startsWith('05 西南第二祭台'),
    );

    if (!west) throw new Error('西侧第二祭祀台作者节点缺失');

    const existed = !!west.getChildByName('西祭祀大平台 · 24×21高2.5');

    if (!existed)
      for (const child of west.children) {
        if (!child.name.startsWith('第二祭台原台面') && child.name !== '第二祭台蓝色台垫') continue;

        child.setPosition(child.position.x, child.position.y + 2.5, child.position.z);
      }

    part('西祭祀大平台 · 24×21高2.5', west, box, stone, [0, 1.25, 5], [24, 2.5, 21]);

    for (let step = 0; step < 4; step++) {
      const height = (step + 1) * 0.625;
      const z = 22.5 - step * 2;

      part(`西祭台南向阶梯 ${step + 1}`, west, box, stone, [0, height / 2, z], [9.5, height, 2]);

      part(
        `西祭台前阶青蓝沿 ${step + 1}`,
        west,
        box,
        blue,
        [0, height - 0.12, z + 0.97],
        [9.5, 0.17, 0.06],
      );
    }

    for (const side of [-1, 1]) {
      part(`西祭台左右青蓝台沿 ${side}`, west, box, blue, [side * 11.94, 2.2, 5], [0.15, 0.22, 21]);
      part(`西祭台前沿 ${side}`, west, box, blue, [side * 8.375, 2.2, 15.44], [7.25, 0.22, 0.15]);
    }

    part('西祭台北沿', west, box, blue, [0, 2.2, -5.44], [24, 0.22, 0.15]);

    const obstacle = this.blockerNodes.find(
      /** 原小台碰撞更新为可见大台占地，仍由扩张事件统一激活。 */
      (node) => node.name.includes('碰撞 · 西南第二祭台'),
    );

    if (!obstacle) throw new Error('西祭祀台原生碰撞缺失');

    obstacle.setWorldPosition(-53, 0, 23);
    obstacle.getComponent(ObstacleAuthoring)!.size = new Vec3(24, 1, 21);

    return {
      pyramids,
      portals,
      sphinxes,
      westPlatform: { x: -53, z: -23, width: 24, depth: 21, height: 2.5 },
    };
  }

  /** 在南北门洞上方补齐明显的高门楼，复用两侧方塔并保留地面通道，不增加门洞碰撞。 */
  async appendGatehouses(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中补建南北门楼');

    if (!this.initialRegion || !this.futureRegion)
      throw new Error('请先迁移初始与未来区域，再建立对应门楼');

    const config = JSON.parse(configJson) as CourtyardConfig;
    const box = await loadPersistent<Mesh>(`${builtin}@a804a`);
    const stone = await loadPersistent<Material>(config.materials.stone);
    const blue = await loadPersistent<Material>(config.materials.blue);
    const gold = await loadPersistent<Material>(config.materials.gold);

    const gates = [
      { name: '北门高门楼 · 初始区域', x: 16, z: 43, parent: this.initialRegion },
      { name: '南门高门楼 · 扩张后出现', x: -22, z: -43, parent: this.futureRegion },
    ];

    let created = 0;

    /** 门楼零件全部保存为独立原生盒体，三色材质继续使用调用方传入的持久资源。 */
    const part = (
      name: string,
      parent: Node,
      material: Material,
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      depth: number,
    ) => {
      const node = new Node(name);

      parent.addChild(node);
      node.setPosition(x, y, -z);
      node.setScale(width, height, depth);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = box;
      renderer.sharedMaterials = [material];

      return node;
    };

    this.gatehouses = [];

    for (const gate of gates) {
      const existing = gate.parent.getChildByName(gate.name);

      if (existing) {
        this.gatehouses.push(existing);
        continue;
      }

      const root = new Node(gate.name);

      gate.parent.addChild(root);
      root.setWorldPosition(gate.x, 0, -gate.z);

      for (const x of [-6, 6]) {
        part('门楼原生立柱', root, stone, x, 4.4, 0, 2, 8.8, 3.8);
        part('立柱青蓝腰带', root, blue, x, 6.9, 0, 2.3, 0.6, 4.05);
        part('立柱金色柱头', root, gold, x, 8.55, 0, 2.7, 0.35, 4.3);

        for (const face of [-1, 1])
          part('立柱正反金线', root, gold, x, 4.4, face * 1.96, 0.2, 5.7, 0.12);
      }

      part('厚实跨门上梁 · 下方真实通行', root, stone, 0, 9.4, 0, 16, 2, 6);
      part('青蓝檐带 · 完整前后侧面', root, blue, 0, 10.05, 0, 16.65, 0.48, 6.55);
      part('金色细檐', root, gold, 0, 10.35, 0, 16.85, 0.14, 6.75);
      part('门楼顶平台 · 顶高11', root, stone, 0, 10.7, 0, 17.1, 0.6, 6.9);

      for (const face of [-1, 1]) {
        part('门楼正反青蓝饰板', root, blue, 0, 9.3, face * 3.06, 4.6, 1.05, 0.16);
        part('门楼正反金色徽记', root, gold, 0, 9.3, face * 3.17, 1.65, 0.65, 0.12);

        for (const x of [-6.8, -3.4, 0, 3.4, 6.8])
          part('墙头雉堞占位', root, stone, x, 11.45, face * 2.8, 1.65, 0.9, 1.25);
      }

      this.gatehouses.push(root);
      this.landmarks.push(root);
      created++;
    }

    return {
      created,
      gatehouses: this.gatehouses.length,
      beam: { width: 16, depth: 6, height: 2 },
      roofTop: 11,
      newPillarClearWidth: 10,
      existingTowerClearWidth: 8.7,
      addedGroundObstacles: 0,
    };
  }

  /** 在新建或已保存院落中补齐四架木框白线，只补缺失整组，不重建既有环境。 */
  async appendWeavingFrames(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中建立木框织布区');

    if (this.loomFrames.length) return { frames: this.loomFrames.length, created: false };

    if (this.node.getChildByName('05A 主织布区 · 四架竖直木框与白线'))
      throw new Error('木框组已存在但引用缺失，请先恢复作者引用');

    const config = JSON.parse(configJson) as CourtyardConfig;
    const box = await loadPersistent<Mesh>(`${builtin}@a804a`);
    const wood = await loadPersistent<Material>(config.materials.wood);
    const white = await loadPersistent<Material>(config.materials.white);
    const root = new Node('05A 主织布区 · 四架竖直木框与白线');

    this.node.addChild(root);

    /** 全部木柱、横梁和垂线都保存为独立原生网格节点，便于后续调整细节。 */
    const bar = (
      name: string,
      parent: Node,
      material: Material,
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      depth: number,
    ) => {
      const node = new Node(name);

      parent.addChild(node);
      node.setPosition(x, y, -z);
      node.setScale(width, height, depth);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = box;
      renderer.sharedMaterials = [material];

      return node;
    };

    for (const [index, point] of [
      [13, 24],
      [21, 24],
      [13, 15],
      [21, 15],
    ].entries()) {
      const frame = new Node(`木框白线 ${index + 1} · 5×7×1.2`);

      root.addChild(frame);
      frame.setPosition(point[0], 0, -point[1]);

      for (const x of [-2.5, 2.5]) {
        bar('竖直木柱', frame, wood, x, 3.5, 0, 0.4, 7, 0.55);
        bar('木柱底座', frame, wood, x, 0.3, 0, 0.9, 0.6, 1.2);
      }

      bar('木框上横梁', frame, wood, 0, 6.8, 0, 5.6, 0.45, 0.65);
      bar('木框下横梁', frame, wood, 0, 0.9, 0, 5.6, 0.4, 0.65);

      for (let thread = 0; thread < 15; thread++)
        bar(
          `白色垂线 ${thread + 1}`,
          frame,
          white,
          -2.15 + (thread * 4.3) / 14,
          3.85,
          0,
          0.065,
          5.45,
          0.065,
        );

      for (let layer = 0; layer < 3; layer++)
        bar(`底部层布 ${layer + 1}`, frame, white, 0, 1.22 + layer * 0.14, 0.25, 4.6, 0.11, 0.7);

      const collider = frame.addComponent(ObstacleAuthoring);

      collider.obstacleId = 'video-weaving-frame-' + (index + 1);
      collider.size = new Vec3(5.6, 1, 1.2);
      this.blockerNodes.push(frame);
      this.loomFrames.push(frame);
    }

    return { frames: this.loomFrames.length, created: true };
  }

  /** 仅在 Editor 显式初建整院；拒绝覆盖已存在的作者节点，运行不会生成地图。 */
  async buildLayout(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中建立视频院落');

    if (this.node.children.length) throw new Error('视频院落已存在，请直接编辑保存的原生节点');

    const config = JSON.parse(configJson) as CourtyardConfig;

    const bindings = Array.isArray(config.resources)
      ? config.resources
      : config.resources?.nodes || [];

    const meshes = new Map<string, Mesh>();
    const materials = new Map<string, Material>();
    const sourceMaterials = new Map<string, Material>();
    const sourceMeshes = new Map<string, Mesh>();
    const reused: Record<string, number> = {};

    const occupied: Array<{ name: string; x: number; z: number; width: number; depth: number }> =
      [];

    for (const [name, suffix] of Object.entries({
      box: 'a804a',
      sphere: '17020',
      cylinder: '8abdc',
    }))
      meshes.set(name, await loadPersistent<Mesh>(`${builtin}@${suffix}`));

    for (const [name, uuid] of Object.entries(config.materials))
      materials.set(name, await loadPersistent<Material>(uuid));

    /** 保留具名节点层级，作者可逐个移动建筑、道路与占位道具。 */
    const group = (name: string, parent = this.node) => {
      const node = new Node(name);

      parent.addChild(node);

      return node;
    };

    /** 逻辑坐标只在初次定位时反转 Z，保存后的 Transform 为唯一布局来源。 */
    const position = (node: Node, x: number, y: number, z: number) => node.setPosition(x, y, -z);

    /** 基础示意使用持久内建网格与外部传入的不透明材质，不产生运行时网格。 */
    const shape = (
      name: string,
      parent: Node,
      color: string,
      size: number[],
      point: number[] = [0, 0, 0],
      primitive = 'box',
    ) => {
      const node = group(name, parent);

      position(node, point[0], point[1], point[2]);
      node.setScale(size[0], size[1], size[2]);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = meshes.get(primitive)!;
      renderer.sharedMaterials = [materials.get(color)!];

      return node;
    };

    /** 复用1201网格和原材质，用真实包围盒归一到占位尺寸，原枢轴偏移只补偿一次。 */
    const reusedShape = async (
      name: string,
      parent: Node,
      sourceName: string,
      size: number[],
      point: number[],
    ) => {
      const binding = bindings.find(
        /** 按实际源模型名称匹配，避免把相似业务名当成对应建筑模型。 */
        (entry) => entry.sourcePath.split('/').slice(-1)[0] === sourceName,
      );

      if (!binding) return shape(name + ' · 示意占位', parent, 'stone', size, point);

      if (!sourceMeshes.has(binding.meshUuid))
        sourceMeshes.set(binding.meshUuid, await loadPersistent<Mesh>(binding.meshUuid));

      const mesh = sourceMeshes.get(binding.meshUuid)!;
      const node = group(name + ' · 复用1201', parent);

      position(node, point[0], point[1], point[2]);
      const visual = group(sourceName, node);
      const min = mesh.struct.minPosition;
      const max = mesh.struct.maxPosition;

      const scale = new Vec3(
        size[0] / Math.max(0.001, max.x - min.x),
        size[1] / Math.max(0.001, max.y - min.y),
        size[2] / Math.max(0.001, max.z - min.z),
      );

      visual.setScale(scale);

      visual.setPosition(
        (-(max.x + min.x) * scale.x) / 2,
        (-(max.y + min.y) * scale.y) / 2,
        (-(max.z + min.z) * scale.z) / 2,
      );

      const renderer = visual.addComponent(MeshRenderer);
      const nativeMaterials: Material[] = [];

      for (const uuid of binding.materialUuids) {
        if (!sourceMaterials.has(uuid))
          sourceMaterials.set(uuid, await loadPersistent<Material>(uuid));

        nativeMaterials.push(sourceMaterials.get(uuid)!);
      }

      renderer.mesh = mesh;
      renderer.sharedMaterials = nativeMaterials;
      reused[sourceName] = (reused[sourceName] || 0) + 1;

      return node;
    };

    /** 障碍作为原生组件保存，移动或旋转节点后由现有关卡编译器统一更新导航。 */
    const blocker = (
      name: string,
      x: number,
      z: number,
      width: number,
      depth: number,
      parent = this.node,
    ) => {
      const node = group('碰撞 · ' + name, parent);

      position(node, x, 0, z);
      const component = node.addComponent(ObstacleAuthoring);

      component.obstacleId = 'video-courtyard-' + this.blockerNodes.length;
      component.size = new Vec3(width, 1, depth);
      this.blockerNodes.push(node);

      return node;
    };

    /** 连线道路按两个端点生成可编辑的单段，不把道路当成障碍。 */
    const road = (
      name: string,
      a: Point,
      b: Point,
      width: number,
      color = 'sand',
      parent = this.node,
    ) => {
      const node = shape(
        name,
        parent,
        color,
        [width, 0.08, Math.hypot(b.x - a.x, b.z - a.z)],
        [(a.x + b.x) / 2, 0.11, (a.z + b.z) / 2],
      );

      node.setRotationFromEuler(0, (Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI, 0);
      this.roads.push(node);

      return node;
    };

    const ground = group('01 沙漠、内院地面与主道路');

    shape('院外沙漠 · 广角边界', ground, 'sand', [800, 0.3, 800], [0, -0.35, 0]);
    shape('完整内院 · 156×86', ground, 'stone', [156, 0.15, 86], [0, -0.12, 0]);
    road('主东西路 · 西入口至中央', { x: -76, z: -2 }, { x: 16, z: 0 }, 8, 'sand', ground);
    road('主东西路 · 中央至东入口', { x: 16, z: 0 }, { x: 76, z: 14 }, 8, 'sand', ground);
    road('北门主路', { x: 16, z: 43 }, { x: 16, z: 0 }, 8, 'sand', ground);
    road('南门主路', { x: -22, z: -43 }, { x: -22, z: 0 }, 8, 'sand', ground);

    const wallRoot = group('02 南北矮墙、蓝色腰带与开放门洞');

    /** 把长墙拆成原墙宽度附近的多个原生单元，避免整条墙纹理被拉伸。 */
    const wallLine = async (name: string, start: Point, end: Point, height: number) => {
      const node = group(name, wallRoot);
      const length = Math.hypot(end.x - start.x, end.z - start.z);
      const count = Math.ceil(length / 8);
      const width = length / count;
      const yaw = (Math.atan2(end.x - start.x, end.z - start.z) * 180) / Math.PI - 90;

      for (let index = 0; index < count; index++) {
        const t = (index + 0.5) / count;
        const x = start.x + (end.x - start.x) * t;
        const z = start.z + (end.z - start.z) * t;

        const piece = await reusedShape(
          `墙段 ${index + 1}`,
          node,
          'building_mm_wall01_egyptPro',
          [width, height, 0.9],
          [x, height / 2, z],
        );

        piece.setRotationFromEuler(0, yaw, 0);

        const belt = shape(
          `蓝色腰带 ${index + 1}`,
          node,
          'blue',
          [width, 0.5, 1.04],
          [x, height * 0.57, z],
        );

        belt.setRotationFromEuler(0, yaw, 0);
      }

      blocker(
        name,
        (start.x + end.x) / 2,
        (start.z + end.z) / 2,
        Math.abs(end.x - start.x) || 0.9,
        Math.abs(end.z - start.z) || 0.9,
      );

      this.walls.push(node);
    };

    await wallLine('北墙西段 · 北门留空12', { x: -78, z: 43 }, { x: 10, z: 43 }, 6.5);
    await wallLine('北墙东段', { x: 22, z: 43 }, { x: 78, z: 43 }, 6.5);
    await wallLine('南墙西段 · 南门留空12', { x: -78, z: -43 }, { x: -28, z: -43 }, 5.5);
    await wallLine('南墙东段', { x: -16, z: -43 }, { x: 78, z: -43 }, 5.5);
    await wallLine('西侧低墙北段 · 金字塔通道留空', { x: -78, z: 43 }, { x: -78, z: 5 }, 3.6);
    await wallLine('西侧低墙南段', { x: -78, z: -9 }, { x: -78, z: -43 }, 3.6);
    await wallLine('东侧低墙北段 · 金字塔通道留空', { x: 78, z: 43 }, { x: 78, z: 21 }, 3.6);
    await wallLine('东侧低墙南段', { x: 78, z: 7 }, { x: 78, z: -43 }, 3.6);

    for (const [index, point] of [
      [-78, 43],
      [78, 43],
      [-78, -43],
      [78, -43],
      [10, 43],
      [22, 43],
      [-28, -43],
      [-16, -43],
    ].entries()) {
      const height = point[1] > 0 ? 9 : 8;
      const tower = group(`主要方塔 ${index + 1} · 金顶球`, wallRoot);

      position(tower, point[0], 0, point[1]);

      await reusedShape(
        '方塔柱身',
        tower,
        'building_mm_pillar01_egyptPro',
        [3.3, height, 3.3],
        [0, height / 2, 0],
      );

      shape('蓝色环带', tower, 'blue', [3.6, 0.7, 3.6], [0, height * 0.65, 0]);
      shape('金顶平台', tower, 'gold', [4.1, 0.4, 4.1], [0, height, 0]);
      shape('金色顶球', tower, 'gold', [2.6, 2.6, 2.6], [0, height + 1.45, 0], 'sphere');
      this.towers.push(tower);
      blocker(`主要方塔 ${index + 1}`, point[0], point[1], 3.3, 3.3);
    }

    const landmarkRoot = group('03 东西金字塔与收棺入口');

    /** 用多层持久方盒收束成四棱阶梯锥，保留大型标志建筑的轮廓与实体占地。 */
    const pyramid = (name: string, center: Point, entrance: Point) => {
      const node = group(name, landmarkRoot);

      position(node, center.x, 0, center.z);

      for (let index = 0; index < 14; index++) {
        const side = 35 * (1 - index / 14);

        shape(
          `四棱阶梯 ${index + 1}`,
          node,
          index === 13 ? 'gold' : 'sand',
          [side, 25 / 14 + 0.04, side],
          [0, ((index + 0.5) * 25) / 14, 0],
        );
      }

      const eastFace = entrance.x > center.x;
      const portal = group('靠内侧收棺入口', landmarkRoot);

      position(portal, entrance.x, 0, entrance.z);
      shape('深色入口洞', portal, 'dark', [0.45, 5.8, 5.6], [0, 2.9, 0]);
      shape('入口金色门楣', portal, 'gold', [0.65, 0.7, 6.6], [eastFace ? 0.15 : -0.15, 5.9, 0]);

      for (const offset of [-3, 3])
        shape('入口边柱', portal, 'stone', [0.75, 6, 0.65], [0, 3, offset]);

      blocker(name, center.x, center.z, 35, 35);
      this.landmarks.push(node, portal);
      occupied.push({ name, x: center.x, z: center.z, width: 35, depth: 35 });

      return node;
    };

    pyramid('西侧大金字塔 · 高25基宽35', { x: -94, z: 2 }, { x: -76, z: -2 });
    pyramid('东侧大金字塔 · 高25基宽35', { x: 94, z: 12 }, { x: 76, z: 14 });

    const dining = group('04 北西餐厅与四组餐桌');
    const restaurant = group('屋顶巨汉堡建筑 · 14×13占位', dining);

    position(restaurant, -48, 0, 28);
    shape('建筑台基', restaurant, 'stone', [14, 0.7, 13], [0, 0.35, 0]);

    await reusedShape(
      '餐厅北墙',
      restaurant,
      'building_mm_wall01_egyptPro',
      [14, 6.5, 0.7],
      [0, 3.6, 6.1],
    );

    for (const x of [-6.6, 6.6]) shape('餐厅侧墙', restaurant, 'sand', [0.7, 6.5, 12], [x, 3.6, 0]);

    for (const x of [-4.7, 4.7])
      shape('餐厅正面 · 中央门洞', restaurant, 'stone', [4.6, 6.5, 0.7], [x, 3.6, -6.1]);

    shape('蓝色屋檐腰带', restaurant, 'blue', [14.7, 0.6, 13.7], [0, 6.8, 0]);
    shape('平屋顶', restaurant, 'stone', [14.7, 0.6, 13.7], [0, 7.4, 0]);
    shape('汉堡下层面包', restaurant, 'gold', [9.1, 1.3, 8.3], [0, 8.6, 0], 'sphere');
    shape('汉堡菜叶层', restaurant, 'green', [9.5, 0.45, 8.7], [0, 9.1, 0], 'sphere');
    shape('汉堡肉饼', restaurant, 'wood', [8.8, 0.8, 8.1], [0, 9.6, 0], 'sphere');
    shape('汉堡番茄层', restaurant, 'red', [8.7, 0.35, 8.0], [0, 10.1, 0], 'sphere');
    shape('汉堡上层面包', restaurant, 'gold', [9.2, 2.5, 8.4], [0, 11.2, 0], 'sphere');

    for (const [x, z] of [
      [-2, -1],
      [0.3, 1.5],
      [2, -1.2],
      [-0.5, -2.5],
      [2.3, 1.5],
    ])
      shape('面包芝麻', restaurant, 'white', [0.25, 0.18, 0.55], [x, 12.4, z], 'sphere');

    blocker('巨汉堡餐厅', -48, 28, 14, 13);
    this.landmarks.push(restaurant);
    occupied.push({ name: '屋顶巨汉堡餐厅', x: -48, z: 28, width: 14, depth: 13 });

    for (const [index, point] of [
      [-29, 27],
      [-20, 27],
      [-29, 18],
      [-20, 18],
    ].entries()) {
      const table = group(`餐桌组 ${index + 1}`, dining);

      position(table, point[0], 0, point[1]);
      shape('桌面', table, 'wood', [4.5, 0.4, 3.8], [0, 2.9, 0]);
      shape('桌脚', table, 'gold', [0.6, 2.8, 0.6], [0, 1.4, 0]);

      for (const side of [-1, 1]) {
        shape('蓝色圆凳', table, 'blue', [1.8, 0.45, 1.8], [side * 3.2, 1.8, 0], 'cylinder');
        shape('凳脚', table, 'wood', [0.55, 1.6, 0.55], [side * 3.2, 0.8, 0]);
      }

      this.landmarks.push(table);
      blocker(`餐桌组 ${index + 1}`, point[0], point[1], 4.5, 3.8);
    }

    const southwest = group('05 西南第二祭台与弯曲运棺通道');

    position(southwest, -53, 0, -18);

    await reusedShape(
      '第二祭台原台面',
      southwest,
      'items_mm_altarTable_egyptPro',
      [6.8, 3.1, 5.6],
      [0, 1.55, 0],
    );

    shape('第二祭台蓝色台垫', southwest, 'blue', [6.3, 0.2, 5.0], [0, 3.2, 0]);
    this.landmarks.push(southwest);
    blocker('西南第二祭台', -53, -18, 6.8, 5.6);
    road('第二祭台通道 · 南段', { x: -53, z: -14 }, { x: -64, z: -10 }, 3.5, 'gold', ground);
    road('第二祭台通道 · 西弯', { x: -64, z: -10 }, { x: -76, z: -2 }, 3.5, 'gold', ground);

    const fields = group('06 南侧三田块 · 中央首棉田由设施作者负责');
    const primary = config.primaryFieldX ?? 31;

    for (const x of [0, 31, 62]) {
      if (x === primary) continue;

      const plot = group(`待开发田块 ${x < primary ? '西' : '东'} · 25×24`, fields);

      position(plot, x, 0, -25);

      await reusedShape(
        '原1201田垄地面',
        plot,
        'items_mm_cottonFieldGround_egyptPro',
        [25, 0.24, 24],
        [0, 0.12, 0],
      );

      for (let row = -4; row <= 4; row++)
        shape(`沙土田垄 ${row + 5}`, plot, 'wood', [22.5, 0.18, 0.35], [0, 0.29, row * 2.4]);

      this.fieldPlots.push(plot);
      occupied.push({ name: '待开发田块', x, z: -25, width: 25, depth: 24 });
    }

    this.partition = group('07 初始西区隔断 · 扩张后隐藏');
    position(this.partition, -7, 0, 0);

    for (let z = -42; z <= 42; z += 14)
      shape('隔断木桩', this.partition, 'wood', [0.55, 2.8, 0.55], [0, 1.4, z]);

    shape('低矮蓝色隔断绳', this.partition, 'blue', [0.23, 0.35, 84], [0, 1.8, 0]);
    const partitionBlocker = blocker('初始西区边界', 0, 0, 0.6, 84, this.partition);

    partitionBlocker.getComponent(ObstacleAuthoring)!.disabledAfterStage = 'video-expansion';

    const exterior = group('08 院外树木、运输车与营火占位');

    for (const [index, point] of [
      [-115, -29],
      [-108, 35],
      [-64, -58],
      [52, -59],
      [113, -18],
      [112, 40],
    ].entries()) {
      const tree = await reusedShape(
        `院外棕榈占位 ${index + 1}（复用原树）`,
        exterior,
        'items_mm_treeResin01_egyptPro',
        [6, 13, 6],
        [point[0], 6.5, point[1]],
      );

      this.exteriorProps.push(tree);
    }

    const cart = group('院外运输车 · 位置与体量占位', exterior);

    position(cart, -30, 0, -57);
    shape('木质车厢', cart, 'wood', [9, 2.5, 4.5], [0, 3.0, 0]);
    shape('蓝色运货箱', cart, 'blue', [6, 2.4, 3.8], [-0.7, 5.2, 0]);

    for (const x of [-3.2, 3.2])
      for (const z of [-2.5, 2.5]) {
        const wheel = shape('运输轮', cart, 'dark', [2.5, 0.55, 2.5], [x, 1.4, z], 'cylinder');

        wheel.setRotationFromEuler(90, 0, 0);
      }

    this.exteriorProps.push(cart);
    const fire = group('院外营火 · 简易占位', exterior);

    position(fire, -51, 0, -58);

    for (const angle of [0, 60, 120]) {
      const log = shape('营火木柴', fire, 'wood', [0.55, 4.5, 0.55], [0, 0.4, 0], 'cylinder');

      log.setRotationFromEuler(90, angle, 0);
    }

    shape('营火外焰', fire, 'red', [2.5, 3.2, 2.5], [0, 1.8, 0], 'sphere');
    shape('营火内焰', fire, 'gold', [1.6, 3.4, 1.6], [0, 2.3, 0], 'sphere');
    this.exteriorProps.push(fire);

    const weavingFrames = await this.appendWeavingFrames(configJson);
    const regionVisibility = this.migrateRegionVisibility();
    const gatehouses = await this.appendGatehouses(configJson);
    const volumes = await this.upgradeLandmarkVolumes(configJson);

    return {
      volumes,
      weavingFrames,
      regionVisibility,
      gatehouses,
      courtyard: { minX: -78, maxX: 78, minZ: -43, maxZ: 43 },
      gates: { north: { x: 16, z: 43, width: 12 }, south: { x: -22, z: -43, width: 12 } },
      primaryField: { x: primary, z: -25, width: 25, depth: 24, builtHere: false },
      occupied,
      reused,
      landmarkCount: this.landmarks.length,
      towers: this.towers.length,
      blockerCount: this.blockerNodes.length,
      partition: { x: -7, disabledAfterStage: 'video-expansion' },
    };
  }
}
