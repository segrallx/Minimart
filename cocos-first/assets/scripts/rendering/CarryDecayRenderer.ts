import { Mat4, Node, Quat } from 'cc';
import { carriedPlacement, characterRootPosition } from '../CharacterPresentation';
import { transformPoint } from '../CheckoutPresentation';
import { restaurantMealPlacement } from '../RestaurantPresentation';
import { usesVideoPresentation, videoCarryPlacement } from '../VideoPresentation';
import { isCurrencyInventoryProduct } from '../simulation/InventoryRules';
import type { ActorRenderer } from './ActorRenderer';
import type { RenderAssets } from './RenderAssets';
import type { RenderableFactory } from './RenderableFactory';
import type { RenderSpace } from './RenderSpace';

/** 每个真实可见货槽对应一个同时下落的临时副本，不是可拾回地面库存。 */
interface CarryDropEffect {
  id: string;
  product: string;
  sourceIndex: number;
  node: Node;
  startedAt: number;
  lifetime: number;
  from: number[];
  to: number[];
  progress: number;
}

/** 整堆事件冻结扣除前的真实货槽，同时下落并消失，与正常投料或拾取飞行完全分开。 */
export class CarryDecayRenderer {
  readonly effects: CarryDropEffect[] = [];
  private seen = new Set<string>();
  private lastTime = 0;

  /** 复用现有角色与产品模型，只创建有限时长的视觉副本，不建立业务库存。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly factory: RenderableFactory,
    readonly actors: ActorRenderer,
  ) {}

  /** 单次批量事件同步创建所有可见货槽，逐件索引不复用业务交接已经移走的旧槽外观。 */
  feedback(event: any): void {
    if (event.type !== 'carry-decay-drop' || !event.dropId || !Array.isArray(event.items)) return;

    if (this.seen.has(event.dropId)) return;

    if (!event.groundPoint || !event.from) return;

    this.seen.add(event.dropId);
    const actor = this.actors.actors.get('player');
    const inventory: string[] = event.from.inventory || [];
    const children: Node[] = actor?.carry?.children || [];
    const video = usesVideoPresentation(this.assets.datasetRoot);

    const visibleInventory = video ? inventory.slice(0, 60) : inventory;

    const exactVisual =
      children.length === visibleInventory.length &&
      children.every(
        /** 同帧正常投料或取货后旧外观可能尚未同步，只有完整匹配时才引用原槽矩阵。 */
        (node, index) => node.name === visibleInventory[index],
      );

    const lifetime = Number.isFinite(event.lifetime) && event.lifetime > 0 ? event.lifetime : 1.2;
    const ground = event.groundPoint;

    for (const item of event.items as Array<{ product: string; sourceIndex: number }>) {
      if (isCurrencyInventoryProduct(item.product, {})) continue;

      if (!Number.isSafeInteger(item.sourceIndex) || item.sourceIndex < 0) continue;

      if (video && item.sourceIndex >= 60) continue;

      const source = exactVisual ? children[item.sourceIndex] : undefined;

      const mealIndex = inventory.slice(0, item.sourceIndex).filter(
        /** 餐盘使用与角色相同的独立堆叠槽，不套用原料背篓高度。 */
        (product) => product === 'meal',
      ).length;

      const local = video
        ? item.product === 'meal'
          ? restaurantMealPlacement(mealIndex)
          : videoCarryPlacement(item.sourceIndex)
        : carriedPlacement(this.assets.presentation, 'player', item.sourceIndex, false);

      const from = source
        ? [source.worldPosition.x, source.worldPosition.y, source.worldPosition.z]
        : actor
          ? this.actors.actorPoint(actor, local.position)
          : transformPoint(
              local.position,
              characterRootPosition({ ...event.from, role: 'player' }),
              180 - ((event.from.yaw || 0) * 180) / Math.PI,
            );

      const node = this.factory.product(item.product);
      const size = video && item.product === 'cotton' ? 0.72 : 1;
      const scale = source?.worldScale;

      node.name = `整堆掉落 ${event.dropId} · ${item.sourceIndex} · ${item.product}`;
      this.space.root.addChild(node);

      node.setRotation(
        source
          ? Mat4.getRotation(new Quat(), source.worldMatrix)
          : Quat.fromEuler(
              new Quat(),
              0,
              180 - (((actor?.yaw ?? event.from.yaw) || 0) * 180) / Math.PI + local.yaw,
              0,
            ),
      );

      node.setPosition(...(from as [number, number, number]));
      node.setScale(scale?.x ?? size, scale?.y ?? size, scale?.z ?? size);
      const spread = item.sourceIndex % 5;

      this.effects.push({
        id: event.dropId,
        product: item.product,
        sourceIndex: item.sourceIndex,
        node,
        startedAt: event.time ?? this.lastTime,
        lifetime,
        from,
        to: [ground.x + (spread - 2) * 0.2, (ground.y || 0) + 0.15, -ground.z],
        progress: 0,
      });
    }
  }

  /** 共享模拟时钟让整堆同时加速落地，抵地即消失；暂停冻结，读档回退清掉旧瞬时副本。 */
  sync(state: any): void {
    if (state.time < this.lastTime) this.clear();

    this.lastTime = state.time;

    for (let index = this.effects.length - 1; index >= 0; index--) {
      const effect = this.effects[index];
      const elapsed = Math.max(0, state.time - effect.startedAt);

      if (elapsed >= effect.lifetime) {
        effect.node.destroy();
        this.effects.splice(index, 1);
        continue;
      }

      const progress = Math.min(1, elapsed / effect.lifetime);

      effect.progress = progress;

      effect.node.setPosition(
        effect.from[0] + (effect.to[0] - effect.from[0]) * progress,
        effect.from[1] + (effect.to[1] - effect.from[1]) * progress * progress,
        effect.from[2] + (effect.to[2] - effect.from[2]) * progress,
      );
    }
  }

  /** 场景结束或时钟回退只清视觉与去重记录，不能返还已经损失的货物。 */
  private clear(): void {
    for (const effect of this.effects) effect.node.destroy();

    this.effects.length = 0;
    this.seen.clear();
  }

  /** 回收全部临时下落货物，保留SceneView统一生命周期入口。 */
  destroy(): void {
    this.clear();
  }
}
