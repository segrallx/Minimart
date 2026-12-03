import { _decorator, CCString, Component, Node, Vec3 } from 'cc';
import type { GroundSurface } from '../simulation/GroundSurfaceSystem';

const { ccclass, property, menu } = _decorator;

/** 石台和阶梯的可站立顶面保存为原生盒体引用，移动模型时同步实际角色高度。 */
@ccclass('WalkableSurfaceAuthoring')
@menu('MiniMart/高台与阶梯顶面')
export class WalkableSurfaceAuthoring extends Component {
  @property({ displayName: '台面唯一ID' })
  surfaceId = '';

  @property({ type: [CCString], displayName: '开放前置' })
  requires: string[] = [];

  @property({ type: Node, displayName: '顶面参考盒体（缺省使用当前节点）' })
  reference: Node | null = null;

  /** 持久单位盒的世界上表面决定高度，四个顶角决定可站立范围。 */
  compile(): GroundSurface {
    const node = this.reference || this.node;
    const points: Vec3[] = [];

    for (const x of [-0.5, 0.5])
      for (const z of [-0.5, 0.5])
        points.push(Vec3.transformMat4(new Vec3(), new Vec3(x, 0.5, z), node.worldMatrix));

    return {
      id: this.surfaceId || node.uuid,
      x1: Math.min(...points.map(/** 顶角使用世界X，随原生模型的旋转和缩放同步。 */ (p) => p.x)),
      x2: Math.max(...points.map(/** 取X的最大边缘，角色不在盒体外悬空站立。 */ (p) => p.x)),
      z1: Math.min(...points.map(/** 世界Z换成游戏逻辑Z，保留同一地编朝向。 */ (p) => -p.z)),
      z2: Math.max(...points.map(/** 逻辑Z的最大边缘限定同一阶的站立范围。 */ (p) => -p.z)),
      height:
        points.reduce(
          /** 水平台面的四角高度一致，取均值兼容小量浮点误差。 */ (sum, p) => sum + p.y,
          0,
        ) / points.length,
      requires: [...this.requires],
    };
  }
}
