import { _decorator, Component, Mat4, MeshRenderer, Node, Quat, Vec3 } from 'cc';
import { EDITOR } from 'cc/env';
import type { NativeInteractionMat } from '../simulation/InteractionTriggerData';

const { ccclass, property, menu, executeInEditMode } = _decorator;

/** 保存实际参与动作判定的多边形和可选胶囊，移动范围父节点或顶点即可调整触发几何。 */
@ccclass('InteractionAreaAuthoring')
@menu('MiniMart/设施互动区域')
@executeInEditMode
export class InteractionAreaAuthoring extends Component {
  @property({ displayName: '区域用途', readonly: true })
  side = 'input';

  @property({ displayName: '区域顺序', min: 0, step: 1 })
  index = 0;

  @property({ displayName: '接受商品', tooltip: '保留原商品 ID；只调整范围时无需修改。' })
  product = '';

  @property({ type: [Node], displayName: '边界顶点（按环绕顺序）' })
  vertices: Node[] = [];

  @property({ type: Node, visible: false })
  visual: Node | null = null;

  @property({ type: Node, displayName: '胶囊起点' })
  capsuleStart: Node | null = null;

  @property({ type: Node, displayName: '胶囊终点' })
  capsuleEnd: Node | null = null;

  @property({ displayName: '胶囊半径', min: 0.01 })
  capsuleRadius = 1;

  @property({
    displayName: '使用区域独立接触高度',
    tooltip: '仅视频祭台台前领币区与楼梯下放布区启用；高度取本区域根节点。',
  })
  useContactHeight = false;

  @property({ visible: false })
  sourceJson = '{}';

  /** 编辑时让边线随顶点即时更新；运行时只使用编译结果，不显示辅助模型。 */
  update() {
    if (EDITOR) this.refreshVisual();
  }

  /** 用已保存的原生线段显示真实多边形，顶点拖动不需要重建或覆盖作者节点。 */
  refreshVisual() {
    if (!this.visual) return;

    const inverse = Mat4.invert(new Mat4(), this.node.worldMatrix);

    for (let index = 0; index < this.vertices.length; index++) {
      const edge = this.visual.children[index];
      const first = this.vertices[index];
      const second = this.vertices[(index + 1) % this.vertices.length];

      if (!edge || !first || !second) continue;

      const a = Vec3.transformMat4(new Vec3(), first.worldPosition, inverse);
      const b = Vec3.transformMat4(new Vec3(), second.worldPosition, inverse);
      const direction = Vec3.subtract(new Vec3(), b, a);
      const length = direction.length();
      const bounds = edge.getComponent(MeshRenderer)?.mesh?.struct;
      const minY = bounds?.minPosition?.y ?? -0.5;
      const maxY = bounds?.maxPosition?.y ?? 0.5;
      const height = Math.max(0.001, maxY - minY);
      const scaleY = Math.max(0.001, length) / height;
      const midpoint = Vec3.multiplyScalar(new Vec3(), Vec3.add(new Vec3(), a, b), 0.5);

      edge.setScale(0.12, scaleY, 0.12);

      if (length > 0.001) {
        const unit = direction.normalize();

        Vec3.subtract(
          midpoint,
          midpoint,
          Vec3.multiplyScalar(new Vec3(), unit, (minY + maxY) * 0.5 * scaleY),
        );

        edge.setRotation(Quat.rotationTo(new Quat(), Vec3.UP, direction.normalize()));
      }

      edge.setPosition(midpoint);
    }
  }

  /** 编译真实顶点及胶囊，保留接触标识；设施增量仍由原交互系统统一应用一次。 */
  compile(inverseDelta: Mat4): NativeInteractionMat {
    const source = JSON.parse(this.sourceJson) as NativeInteractionMat;

    /** 将作者世界坐标换回原设施参考坐标，区域形状由节点变换直接决定。 */
    const point = (node: Node) => {
      const position = Vec3.transformMat4(new Vec3(), node.worldPosition, inverseDelta);

      return { x: position.x, y: position.y, z: -position.z };
    };

    const result = { ...source, product: this.product, corners: this.vertices.map(point) };

    if (this.useContactHeight || Number.isFinite(source.contactHeight))
      result.contactHeight = point(this.node).y;

    if (this.capsuleStart && this.capsuleEnd) {
      const local = Mat4.multiply(new Mat4(), inverseDelta, this.node.worldMatrix);

      const scale = Math.max(
        Math.hypot(local.m00, local.m01, local.m02),
        Math.hypot(local.m08, local.m09, local.m10),
      );

      result.capsule = {
        start: point(this.capsuleStart),
        end: point(this.capsuleEnd),
        radius: this.capsuleRadius * scale,
      };
    }

    return result;
  }
}
