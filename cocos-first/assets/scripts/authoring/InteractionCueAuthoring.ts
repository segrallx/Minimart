import { _decorator, Component, Node, Vec3 } from 'cc';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';

const { ccclass, property, menu, executeInEditMode } = _decorator;

/** 操作框只显示真实触发顶点及工作点，拖动作者区域后同步更新，不改变任何交互范围。 */
@ccclass('InteractionCueAuthoring')
@menu('MiniMart/实际操作区域标识')
@executeInEditMode
export class InteractionCueAuthoring extends Component {
  @property({ displayName: '操作名称' })
  caption = '';
  @property({ type: InteractionAreaAuthoring, displayName: '实际触发区域' })
  sourceArea: InteractionAreaAuthoring | null = null;
  @property({ type: Node, displayName: '真实工作点' })
  standPoint: Node | null = null;
  @property({ type: [Node], displayName: '持久边框线段' })
  edges: Node[] = [];
  @property({ type: [Node], displayName: '持久方向箭头线段' })
  arrowParts: Node[] = [];
  @property({ displayName: '地面相对区域高度' })
  groundOffset = 0.14;
  @property({ displayName: '箭头局部朝向' })
  arrowDirection = new Vec3(0, 0, -1);
  @property({ min: 0, displayName: '箭头向来路后退距离' })
  arrowApproachDistance = 0;
  private signature = '';

  /** 场景载入后立即采用已保存区域，运行不会生成或重建任何模型。 */
  onLoad(): void {
    this.refresh();
  }

  /** 编辑器拖动和运行时父节点移动都只更新现有线段，静止帧不写入重复Transform。 */
  update(): void {
    this.refresh();
  }

  /** 用世界端点定位持久线段，区域旋转和非均匀缩放不会改变显示线宽。 */
  private line(node: Node, a: Vec3, b: Vec3): void {
    const dx = b.x - a.x;
    const dz = b.z - a.z;

    node.setWorldPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    node.setWorldRotationFromEuler(0, (Math.atan2(dx, dz) * 180) / Math.PI, 0);
    node.setWorldScale(1, 1, Math.max(0.001, Math.hypot(dx, dz)));
  }

  /** 边框严格连接原生触发顶点，箭头只在真实站位提示走近方向，不添加碰撞或假交互。 */
  refresh(): void {
    const area = this.sourceArea;

    if (!area?.isValid || area.vertices.length < 3 || !this.standPoint?.isValid) return;

    const height = area.node.worldPosition.y + this.groundOffset;

    const points = area.vertices.map(
      /** 只将可见框抬到当前地面，平面范围仍精确等于实际触发多边形。 */
      (node) => new Vec3(node.worldPosition.x, height, node.worldPosition.z),
    );

    const center = this.standPoint.worldPosition;
    const direction = Vec3.transformQuat(new Vec3(), this.arrowDirection, this.node.worldRotation);

    direction.y = 0;
    direction.normalize();

    const signature =
      points
        .map(
          /** 记录全部顶点，独立拖动任意角点也会更新对应两条边。 */
          (point) => `${point.x},${point.y},${point.z}`,
        )
        .join('|') +
      `:${center.x},${center.z}:${direction.x},${direction.z}:${this.arrowApproachDistance}`;

    if (signature === this.signature) return;

    this.signature = signature;

    for (let index = 0; index < this.edges.length; index++) {
      const edge = this.edges[index];

      edge.active = index < points.length;

      if (index < points.length)
        this.line(edge, points[index], points[(index + 1) % points.length]);
    }

    const point = new Vec3(
      center.x - direction.x * this.arrowApproachDistance,
      height + 0.03,
      center.z - direction.z * this.arrowApproachDistance,
    );

    const tip = Vec3.add(new Vec3(), point, Vec3.multiplyScalar(new Vec3(), direction, 0.8));
    const tail = Vec3.subtract(new Vec3(), point, Vec3.multiplyScalar(new Vec3(), direction, 0.75));

    const shoulder = Vec3.subtract(
      new Vec3(),
      tip,
      Vec3.multiplyScalar(new Vec3(), direction, 0.65),
    );

    const perpendicular = new Vec3(-direction.z * 0.5, 0, direction.x * 0.5);

    if (this.arrowParts[0]) this.line(this.arrowParts[0], tail, tip);

    if (this.arrowParts[1])
      this.line(this.arrowParts[1], Vec3.add(new Vec3(), shoulder, perpendicular), tip);

    if (this.arrowParts[2])
      this.line(this.arrowParts[2], Vec3.subtract(new Vec3(), shoulder, perpendicular), tip);
  }
}
