import { _decorator, CCString, Component } from 'cc';
import type { DeliveryTaskDefinition } from '../level/LevelDefinition';

const { ccclass, property, menu } = _decorator;

/** 场景内可拖动的实物提交点，商品、数量与前置条件通过 Inspector 保存。 */
@ccclass('DeliveryTaskAuthoring')
@menu('MiniMart/商品提交任务')
export class DeliveryTaskAuthoring extends Component {
  @property({ displayName: '任务 ID' })
  taskId = '';

  @property({ displayName: '任务名称' })
  label = '';

  @property({ displayName: '商品 ID' })
  product = 'tomato';

  @property({ min: 1, step: 1, displayName: '交付数量' })
  amount = 3;

  @property({ min: 0.1, displayName: '提交触发半径' })
  radius = 4;

  @property({ type: [CCString], displayName: '前置阶段或任务 ID' })
  requires: string[] = [];

  @property({ type: [CCString], displayName: '完成后开放阶段 ID' })
  unlocks: string[] = [];

  @property({ min: 0, displayName: '一次性金币奖励' })
  reward = 0;

  @property({ displayName: '纳入通关条件' })
  requiredForCompletion = false;

  /** 提交任务在前置图中使用独立命名空间，可被建设节点直接引用。 */
  get key(): string {
    return `task:${this.taskId}`;
  }

  /** 使用真实世界位置编译任务，拖动保存后提交触发点和显示位置同步移动。 */
  compile(): DeliveryTaskDefinition {
    const position = this.node.worldPosition;

    return {
      id: this.taskId,
      name: this.label,
      product: this.product,
      amount: this.amount,
      x: position.x,
      y: position.y,
      z: -position.z,
      radius: this.radius,
      requires: [...this.requires],
      unlocks: [...this.unlocks],
      reward: this.reward,
      requiredForCompletion: this.requiredForCompletion,
    };
  }
}
