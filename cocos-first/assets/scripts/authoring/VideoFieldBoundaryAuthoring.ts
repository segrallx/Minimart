import { _decorator, assetManager, Component, Material, Mesh, MeshRenderer, Node, Vec3 } from 'cc';
import { EDITOR } from 'cc/env';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { VideoCourtyardAuthoring } from './VideoCourtyardAuthoring';

const { ccclass, property, menu } = _decorator;
const boxUuid = '1263d74c-8167-4928-91a6-4e2672411f47@a804a';

interface FieldBoundaryConfig {
  materials?: { stone?: string; blue?: string; white?: string };
}

/** 只读取工程中已有的持久资产，保存的城墙节点不会依赖运行时临时网格。 */
async function loadPersistent<T>(uuid: string): Promise<T> {
  return new Promise(
    /** 导入或材质缺失时拒绝保存半套城墙，交由调用方保留错误证据。 */
    (resolve, reject) =>
      assetManager.loadAny(
        uuid,
        /** 返回 Creator 原生资产，保留后续场景保存所需的资源 UUID。 */
        (error, asset) => (error ? reject(error) : resolve(asset as T)),
      ),
  );
}

/** 首棉田附院的厚城墙与方塔只在 Editor 初建，扩张显隐复用已有临时围墙分组。 */
@ccclass('VideoFieldBoundaryAuthoring')
@menu('MiniMart/视频首棉田厚城墙')
export class VideoFieldBoundaryAuthoring extends Component {
  @property({ type: VideoCourtyardAuthoring, displayName: '所属视频院落' })
  courtyard: VideoCourtyardAuthoring | null = null;

  @property({ type: [Node], displayName: '增强后的原附院墙体' })
  walls: Node[] = [];

  @property({ type: [Node], displayName: '附院四角方塔与垛口' })
  towers: Node[] = [];

  /** 原位补齐首田两侧厚墙、蓝腰带与带垛口方塔；重复调用更新同名作者零件。 */
  async buildLayout(configJson = '{}') {
    if (!EDITOR) throw new Error('首棉田城墙只能在 Creator 中建立并保存');

    const config = JSON.parse(configJson) as FieldBoundaryConfig;

    const courtyard =
      this.courtyard || this.node.scene.getComponentInChildren(VideoCourtyardAuthoring);

    const partition = courtyard?.partition;

    if (!courtyard || !partition) throw new Error('请先建立视频院落与初始临时围墙分组');

    const west = partition.getChildByName('首棉田附院西边界');
    const east = partition.getChildByName('首棉田附院东边界');
    const south = partition.getChildByName('首棉田附院南边界');

    if (!west || !east || !south) throw new Error('首棉田原附院边界不完整，拒绝另造重叠围墙');

    const oldStone = west.getChildByName('初始边界墙体')?.getComponent(MeshRenderer);
    const oldBlue = west.getChildByName('初始边界蓝色腰带')?.getComponent(MeshRenderer);
    const box = await loadPersistent<Mesh>(boxUuid);

    const stone = config.materials?.stone
      ? await loadPersistent<Material>(config.materials.stone)
      : oldStone?.sharedMaterials[0];

    const blue = config.materials?.blue
      ? await loadPersistent<Material>(config.materials.blue)
      : oldBlue?.sharedMaterials[0];

    const coping = config.materials?.white
      ? await loadPersistent<Material>(config.materials.white)
      : stone;

    if (!stone || !blue || !coping) throw new Error('缺少现有石墙或蓝腰带的持久材质');

    this.courtyard = courtyard;

    /** 同名组原位保留，所有子节点继续挂在扩张时统一移除的 partition 下。 */
    const group = (name: string, parent: Node): Node => {
      let node = parent.getChildByName(name);

      if (!node) {
        node = new Node(name);
        parent.addChild(node);
      }

      return node;
    };

    /** 持久单位盒的尺寸和世界位置直接就是可编辑实体，不在预览时另行生成。 */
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
    ): Node => {
      const node = group(name, parent);

      node.setWorldPosition(x, y, -z);
      node.setWorldRotationFromEuler(0, 0, 0);
      node.setScale(width, height, depth);
      const renderer = node.getComponent(MeshRenderer) || node.addComponent(MeshRenderer);

      renderer.mesh = box;
      renderer.sharedMaterials = [material];
      renderer.enabled = true;

      return node;
    };

    /** 碰撞覆盖最外沿压顶，沿用阶段条件并登记到院落已有碰撞引用数组。 */
    const obstacle = (node: Node, id: string, width: number, height: number, depth: number) => {
      const author = node.getComponent(ObstacleAuthoring) || node.addComponent(ObstacleAuthoring);

      author.obstacleId ||= id;
      author.size = new Vec3(width, height, depth);
      author.disabledAfterStage = 'video-expansion';
      author.enabledAfterStage = '';

      if (!courtyard.blockerNodes.includes(node)) courtyard.blockerNodes.push(node);

      return author;
    };

    /** 关闭同一根下原来的薄盒，仅增强原边界，避免出现重叠的两层墙。 */
    const hideOldVisual = (root: Node): void => {
      for (const name of ['初始边界墙体', '初始边界蓝色腰带']) {
        const child = root.getChildByName(name);

        if (child) child.active = false;
      }
    };

    /** 墙高降低以让玩家看清田内作业，完整厚度、垛口间距与原碰撞占地保持一致。 */
    const wall = (root: Node, x: number, z: number, length: number, vertical: boolean): void => {
      hideOldVisual(root);
      root.setWorldPosition(x, 0, -z);
      root.setWorldRotationFromEuler(0, 0, 0);
      root.setScale(1, 1, 1);
      const visuals = group('厚城墙 · 持久作者零件', root);
      const width = vertical ? 2.4 : length;
      const depth = vertical ? length : 2.4;

      part('墙体厚石基', visuals, stone, x, 2.1, z, width, 4.2, depth);
      part('连续蓝色腰带', visuals, blue, x, 2.75, z, width + 0.2, 0.55, depth + 0.2);
      part('上沿石压顶', visuals, coping, x, 4.2, z, width + 0.4, 0.3, depth + 0.4);
      const count = Math.max(2, Math.ceil(length / 3));

      for (let index = 0; index < count; index++) {
        const along = ((index + 0.5) * length) / count - length / 2;

        part(
          '城墙垛口 ' + (index + 1),
          visuals,
          coping,
          x + (vertical ? 0 : along),
          4.67,
          z + (vertical ? along : 0),
          vertical ? 2.8 : 1.6,
          0.65,
          vertical ? 1.6 : 2.8,
        );
      }

      obstacle(
        root,
        'video-field-boundary-' + (vertical ? (x < 31 ? 'west' : 'east') : 'south'),
        width + 0.4,
        4.995,
        depth + 0.4,
      );
    };

    wall(west, 17, -26, 34, true);
    wall(east, 45, -26, 34, true);
    wall(south, 31, -43, 28, false);
    this.walls = [west, east, south];
    this.towers = [];

    // 方塔向田外偏置，最内沿压顶位于 X=18.4/43.6，不侵入棉花模型中心。
    for (const [side, x] of [
      ['西', 15.4],
      ['东', 46.6],
    ] as const) {
      for (const [end, z] of [
        ['北', -11.6],
        ['南', -40.4],
      ] as const) {
        const root = group('首棉田附院方塔 · ' + side + end, partition);

        root.setWorldPosition(x, 0, -z);
        root.setWorldRotationFromEuler(0, 0, 0);
        root.setScale(1, 1, 1);
        part('方塔厚石基', root, stone, x, 0.5, z, 5.6, 1, 5.6);
        part('方塔实心塔身', root, stone, x, 3, z, 5.2, 5, 5.2);
        part('方塔蓝色环带', root, blue, x, 3.8, z, 5.6, 0.55, 5.6);
        part('方塔上层石檐', root, coping, x, 5.6, z, 6, 0.35, 6);
        part('方塔顶部台面', root, stone, x, 5.9, z, 5.7, 0.3, 5.7);

        for (const dx of [-2.3, 0, 2.3]) {
          for (const dz of [-2.3, 0, 2.3]) {
            if (dx === 0 && dz === 0) continue;

            part('方塔垛口 ' + dx + '/' + dz, root, coping, x + dx, 6.3, z + dz, 1.4, 0.65, 1.4);
          }
        }

        obstacle(root, 'video-field-tower-' + side + end, 6, 6.625, 6);
        this.towers.push(root);
      }
    }

    return {
      walls: this.walls.length,
      towers: this.towers.length,
      visibleHeight: { wall: 4.995, tower: 6.625 },
      partition: partition.uuid,
      disabledAfterStage: 'video-expansion',
      northEntrance: { x1: 18.4, x2: 43.6, z: -9, clearWidth: 25.2 },
      fieldVisualBounds: { x1: 18.5, x2: 43.5, z1: -37, z2: -13 },
      obstacles: [...this.walls, ...this.towers].map(
        /** 返回真实作者编译结果，便于调用方核对碰撞和模型外沿一致。 */
        (node) => node.getComponent(ObstacleAuthoring)!.compile(),
      ),
    };
  }
}
