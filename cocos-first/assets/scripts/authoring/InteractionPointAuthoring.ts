import { _decorator, Component, Mat4, Node, Vec3 } from 'cc';
import type { Slot } from '../simulation/SimulationTypes';

const { ccclass, property, menu } = _decorator;

/** 将设施业务站位保存为原生节点，编译时回到设施基准空间以避免重复应用父节点变换。 */
@ccclass('InteractionPointAuthoring')
@menu('MiniMart/设施交互点位')
export class InteractionPointAuthoring extends Component {
  @property({ displayName: '点位用途', readonly: true })
  kind = 'customerSlots';

  @property({ displayName: '顺序（从 0 开始）', min: 0, step: 1 })
  index = 0;

  @property({ visible: false })
  sourceJson = '{}';

  @property({ type: Node, visible: false })
  visual: Node | null = null;

  /** 保留原始槽身份和附加参数，仅用作者世界位置覆盖业务坐标及渲染位置。 */
  compilePoint(inverseDelta: Mat4): Slot {
    const source = JSON.parse(this.sourceJson) as Slot;
    const position = Vec3.transformMat4(new Vec3(), this.node.worldPosition, inverseDelta);
    const result = { ...source, x: position.x, y: position.y, z: -position.z };

    if (source.position) result.position = [position.x, position.y, position.z];

    return result;
  }
}
