import { Mat4, Node, Quat } from 'cc';
import { transformPoint } from '../CheckoutPresentation';
import { videoCarryPlacement, videoWalletPlacement } from '../VideoPresentation';
import type { ActorRenderer } from './ActorRenderer';
import type { RenderAssets } from './RenderAssets';
import type { RenderableFactory } from './RenderableFactory';
import type { RenderSpace } from './RenderSpace';

/** 每个副本只承载已扣除物品的短暂落地表现，不可拾取或反向写回模拟库存。 */
interface CarryDropEffect {
  id: string;
  node: Node;
  startedAt: number;
  lifetime: number;
  from: number[];
  to: number[];
  scale: number[];
  progress: number;
  phase: 'fall' | 'ground' | 'vanish';
}

/** 将真实过期事件的背包源位置冻结，落地稍停后缩小消失，复用已有货物和金币模型。 */
export class CarryDecayRenderer {
  readonly effects: CarryDropEffect[] = [];
  private seen = new Set<string>();
  private lastTime = 0;

  /** 与角色共用工厂和世界根节点，只创建短暂货物实例，不生成设施或地图。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly factory: RenderableFactory,
    readonly actors: ActorRenderer,
  ) {}

  /** 核心已扣除物品后才接收事件，保存删除前背负槽的世界姿态。 */
  feedback(event: any): void {
    if (event.type !== 'carry-decay-drop' || !event.dropId || this.seen.has(event.dropId)) return;

    this.seen.add(event.dropId);
    const actor = this.actors.actors.get('player');
    const cash = event.product === 'cash';
    const children = cash ? actor?.walletCoins?.children || [] : actor?.carry?.children || [];

    const source = cash
      ? children.find(
          /** 优先从正在闪烁的旧金币代表片落下，不从新拿到的币堆取视觉副本。 */
          (node: any) => node.decayWarning,
        ) || children[children.length - 1]
      : children[event.sourceIndex];

    const local = cash
      ? videoWalletPlacement(Math.max(0, children.length - 1), !!actor?.carry?.children?.length)
      : videoCarryPlacement(event.sourceIndex || 0);

    const from = source
      ? [source.worldPosition.x, source.worldPosition.y, source.worldPosition.z]
      : actor
        ? this.actors.actorPoint(actor, local.position)
        : transformPoint(
            local.position,
            [event.from.x, event.from.y || 0, -event.from.z],
            180 - ((event.from.yaw || 0) * 180) / Math.PI,
          );

    const node = cash ? this.factory.currencyCoin() : this.factory.product(event.product);

    node.name = `过期掉落 ${event.dropId} · ${event.product}`;
    this.space.root.addChild(node);

    if (source) node.setRotation(Mat4.getRotation(new Quat(), source.worldMatrix));

    const scale = source?.worldScale;
    const ground = event.groundPoint;

    if (this.effects.length >= 64) this.effects.shift()!.node.destroy();

    this.effects.push({
      id: event.dropId,
      node,
      startedAt: event.time ?? this.lastTime,
      lifetime: event.lifetime || 1.2,
      from,
      to: [ground.x, (ground.y || 0) + (cash ? 0.1 : 0.4), -ground.z],
      scale: [scale?.x ?? 1, scale?.y ?? 1, scale?.z ?? 1],
      progress: 0,
      phase: 'fall',
    });

    node.setPosition(...(from as [number, number, number]));
  }

  /** 模拟时间推进下落、落地停留和消失，重新读档回退时清空旧瞬时副本。 */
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

      const fallSeconds = Math.min(0.4, effect.lifetime * 0.4);
      const t = Math.min(1, elapsed / fallSeconds);
      const fadeAt = effect.lifetime * 0.7;
      const size = elapsed < fadeAt ? 1 : (effect.lifetime - elapsed) / (effect.lifetime - fadeAt);

      effect.progress = t;
      effect.phase = elapsed < fallSeconds ? 'fall' : elapsed < fadeAt ? 'ground' : 'vanish';

      effect.node.setPosition(
        effect.from[0] + (effect.to[0] - effect.from[0]) * t,
        effect.from[1] + (effect.to[1] - effect.from[1]) * t * t + Math.sin(t * Math.PI) * 0.5,
        effect.from[2] + (effect.to[2] - effect.from[2]) * t,
      );

      effect.node.setScale(effect.scale[0] * size, effect.scale[1] * size, effect.scale[2] * size);
    }
  }

  /** 结束一段模拟时回收全部短暂副本及事件去重索引，不改变真实掉落记录。 */
  private clear(): void {
    for (const effect of this.effects) effect.node.destroy();

    this.effects.length = 0;
    this.seen.clear();
  }

  /** 场景卸载时销毁所有瞬时货物节点，供SceneView统一释放入口调用。 */
  destroy(): void {
    this.clear();
  }
}
