import { _decorator, Component, Mat4, Vec3, Quat } from 'cc';

const { ccclass, property, menu } = _decorator;

/** 移动设施父节点时，同步调整模型、交互槽位和设施碰撞。 */

@ccclass('FacilityAuthoring')
@menu('MiniMart/设施布局')
export class FacilityAuthoring extends Component {
  @property({
    displayName: '设施 ID',
    tooltip: '对应模拟层的唯一设施 ID。移动此父节点会同时调整交互点、货物槽与碰撞。',
  })
  stationId = '';

  @property({ displayName: '原始资源路径' })
  sourcePath = '';

  @property({ visible: false })
  baselinePosition = new Vec3();

  @property({ visible: false })
  baselineRotation = new Quat();

  @property({ visible: false })
  baselineScale = new Vec3(1, 1, 1);

  /** 计算原设施世界坐标到编辑后坐标的完整变换，供模型、交互点和碰撞共用。 */

  getDelta(): Mat4 {
    const baseline = Mat4.fromRTS(
      new Mat4(),
      this.baselineRotation,
      this.baselinePosition,
      this.baselineScale,
    );

    return Mat4.multiply(new Mat4(), this.node.worldMatrix, Mat4.invert(new Mat4(), baseline));
  }
}
