import type { ActorRenderer } from './ActorRenderer';
import type { RenderAssets } from './RenderAssets';
import type { RenderableFactory } from './RenderableFactory';
import type { RenderSpace } from './RenderSpace';

/** 兼容场景视图的既有生命周期；到期货物由背负同步直接移除，不再创建落地副本。 */
export class CarryDecayRenderer {
  readonly effects: never[] = [];

  /** 保留统一渲染器构造入口，避免旧场景初始化依赖变化；不使用资产创建临时实体。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly factory: RenderableFactory,
    readonly actors: ActorRenderer,
  ) {}

  /** 旧存档或事件队列中的掉落实体请求也不重放，金币和货物均不生成地面副本。 */
  feedback(_event: any): void {}

  /** 背负本体已按真实库存同步，时间推进及读档无需维护额外落地表现。 */
  sync(_state: any): void {}

  /** 没有临时节点需要销毁，保留SceneView统一释放时的调用约定。 */
  destroy(): void {}
}
