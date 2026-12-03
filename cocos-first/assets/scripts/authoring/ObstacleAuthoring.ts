import { _decorator, Component, Vec3 } from 'cc';

const { ccclass, property, menu } = _decorator;

@ccclass('ObstacleAuthoring')
@menu('MiniMart/场景碰撞范围')
export class ObstacleAuthoring extends Component {
  @property({ displayName: '碰撞 ID' })
  obstacleId = '';

  @property({ displayName: '此阶段开放后移除碰撞' })
  disabledAfterStage = '';

  @property({ displayName: '此阶段开放后启用碰撞' })
  enabledAfterStage = '';

  @property({
    displayName: '范围尺寸',
    tooltip: 'X/Z 是地面宽深；可移动或旋转节点。运行使用旋转后的包围框。',
  })
  size = new Vec3(1, 1, 1);

  /** 将编辑后的矩形四角转换为逻辑平面的轴对齐包围框，供导航系统避障。 */

  compile() {
    const corners = [-0.5, 0.5].flatMap(
      /** 枚举矩形左右两侧，并展开各自的前后角点。 */
      (x) =>
        [-0.5, 0.5].map(
          /** 把当前局部角点应用节点的平移、旋转和缩放。 */
          (z) =>
            Vec3.transformMat4(
              new Vec3(),
              new Vec3(x * this.size.x, 0, z * this.size.z),
              this.node.worldMatrix,
            ),
        ),
    );

    return {
      id: this.obstacleId,
      ...(this.disabledAfterStage ? { disabledAfterStage: this.disabledAfterStage } : {}),
      ...(this.enabledAfterStage ? { enabledAfterStage: this.enabledAfterStage } : {}),
      x1: Math.min(
        ...corners.map(
          /** 提取世界 X 坐标以求最小边界。 */
          (p) => p.x,
        ),
      ),
      x2: Math.max(
        ...corners.map(
          /** 提取世界 X 坐标以求最大边界。 */
          (p) => p.x,
        ),
      ),
      z1: Math.min(
        ...corners.map(
          /** 反转世界 Z 坐标以求逻辑最小边界。 */
          (p) => -p.z,
        ),
      ),
      z2: Math.max(
        ...corners.map(
          /** 反转世界 Z 坐标以求逻辑最大边界。 */
          (p) => -p.z,
        ),
      ),
    };
  }
}
