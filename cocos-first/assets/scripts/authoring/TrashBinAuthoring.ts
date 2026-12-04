import { _decorator, Component, Node } from 'cc';
import type { TrashBinDefinition } from '../simulation/RestaurantSystem';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';

const { ccclass, property, menu } = _decorator;

/** 每只垃圾桶保存自己的触发与阶段引用，模型和碰撞由原生子节点共同随根移动。 */
@ccclass('TrashBinAuthoring')
@menu('MiniMart/逐件丢弃货物垃圾桶')
export class TrashBinAuthoring extends Component {
  @property({ displayName: '垃圾桶ID' })
  binId = '';
  @property({ displayName: '开放前置阶段（空为开局开放）' })
  requiresStage = '';
  @property({ type: Node, displayName: '丢弃站位' })
  interactionPoint: Node | null = null;
  @property({ type: Node, displayName: '桶内落点' })
  dropPoint: Node | null = null;
  @property({ type: InteractionAreaAuthoring, displayName: '真实丢弃范围' })
  area: InteractionAreaAuthoring | null = null;

  /** 运行只读取已保存世界坐标，拖动或旋转垃圾桶根时站位、桶口和区域一起生效。 */
  getDefinition(): TrashBinDefinition {
    if (!this.binId || !this.interactionPoint || !this.dropPoint || !this.area)
      throw new Error('垃圾桶作者缺少ID、站位、桶口或真实范围');

    /** Creator世界Z与经营逻辑Z相反，所有引用采用同一转换而不另造运行时位置。 */
    const point = (node: Node) => ({
      x: node.worldPosition.x,
      y: node.worldPosition.y,
      z: -node.worldPosition.z,
    });

    return {
      id: this.binId,
      ...(this.requiresStage ? { requiresStage: this.requiresStage } : {}),
      point: point(this.interactionPoint),
      dropPoint: point(this.dropPoint),
      area: this.area.vertices.map(point),
    };
  }

  /** 未来章节只按自己的阶段开放；第一章空前置开局显示，不被餐馆扩张统一隐藏。 */
  updateVisibility(unlockedStages: string[]): void {
    this.node.active = !this.requiresStage || unlockedStages.includes(this.requiresStage);
  }
}
