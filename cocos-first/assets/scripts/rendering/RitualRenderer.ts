import { Vec3 } from 'cc';
import type { Node } from 'cc';
import type { RitualAuthoring } from '../authoring/RitualAuthoring';
import type { Point } from '../simulation/SimulationTypes';

/** 仅同步已保存的祭台作者节点，装台、扣布、出棺与收益全部由模拟层控制。 */
export class RitualRenderer {
  /** 只持有本关作者引用；其他场景没有该组件便不改变任何模型。 */
  constructor(readonly authoring?: RitualAuthoring | null) {}

  /** 用逻辑坐标放置原生节点，不在运行时生成地图或替代作者资源。 */
  private place(node: Node | null, point: Point): void {
    if (node) node.setWorldPosition(point.x, point.y || 0, -point.z);
  }

  /** 按实际路段长度插值，让长短不同的作者路径保持均匀运棺速度。 */
  private routePose(route: Point[], progress: number): { point: Point; yaw: number } {
    const lengths = route.slice(1).map(
      /** 保留每段的三维长度，支持作者调整入口高度。 */
      (point, index) =>
        Math.hypot(
          point.x - route[index].x,
          (point.y || 0) - (route[index].y || 0),
          point.z - route[index].z,
        ),
    );

    const total = lengths.reduce(
      /** 累计真实路径长度，不按节点数量平均时间。 */
      (sum, length) => sum + length,
      0,
    );

    let remaining = Math.max(0, Math.min(1, progress)) * total;

    for (let index = 0; index < lengths.length; index++) {
      const length = lengths[index];

      if (remaining <= length || index === lengths.length - 1) {
        const a = route[index];
        const b = route[index + 1];
        const t = length ? Math.min(1, remaining / length) : 1;

        return {
          point: {
            x: a.x + (b.x - a.x) * t,
            y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
            z: a.z + (b.z - a.z) * t,
          },
          yaw: (Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI,
        };
      }

      remaining -= length;
    }

    return { point: route[0], yaw: 0 };
  }

  /** 同步裹布、实物金棺滑行、缺料和开田前后表现；每次读档从模拟阶段重建外观。 */
  sync(state: any, game: any): void {
    const author = this.authoring;
    const config = game.levelDefinition.ritual;

    if (!author || !config) return;

    author.syncRouteVisuals();

    const ritual = state.ritual;
    const phase = ritual?.phase || 'idle';
    const table = config.tablePoint;
    const supply = game.station(config.supplyStationId);
    const field = game.station('u142');

    for (const weed of author.uncultivatedWeeds) weed.active = !field?.active;

    if (author.shortageMarker)
      author.shortageMarker.active =
        (supply?.stock || 0) < (config.materialPerService ?? 1) && phase === 'idle';

    if (config.bodySupply) {
      const queued = Math.max(
        0,
        Math.min(author.queuedBodyModels.length, ritual?.queuedBodies || 0),
      );

      for (let index = 0; index < author.queuedBodyModels.length; index++)
        author.queuedBodyModels[index].active = index < queued;

      if (author.bodyDeliveryCart) {
        const delivery = ritual?.bodyDelivery;
        const route = config.bodyDeliveryRoute;

        author.bodyDeliveryCart.active = !!delivery?.active && route?.length >= 2;

        if (author.bodyDeliveryCart.active) {
          const pose = this.routePose(route, delivery.progress || 0);

          this.place(author.bodyDeliveryCart, pose.point);
          author.bodyDeliveryCart.setWorldRotationFromEuler(0, pose.yaw, 0);
        }
      }

      if (author.bodyDeliveryCargo)
        author.bodyDeliveryCargo.active = !!ritual?.bodyDelivery?.active;
    }

    if (author.body)
      author.body.active =
        phase === 'idle' && (!config.bodySupply || !!ritual?.bodyPreloadedAvailable);

    if (author.loadingBody) author.loadingBody.active = phase === 'load-body';

    if (author.wrappedBody) author.wrappedBody.active = phase === 'wrapping';

    if (author.coffin) author.coffin.active = phase === 'coffin-output' || phase === 'transport';

    if (phase === 'load-body' && author.loadingBody) {
      const t = Math.max(0, Math.min(1, ritual.timer / (config.loadSeconds || 0.65)));
      const a = config.inboundPoint;

      this.place(author.loadingBody, {
        x: a.x + (table.x - a.x) * t,
        y: (a.y || 0) + ((table.y || 0) - (a.y || 0)) * t + Math.sin(t * Math.PI) * 1.4,
        z: a.z + (table.z - a.z) * t,
      });
    }

    if (phase === 'wrapping' && author.wrappedBody) {
      const pulse = 1 + Math.sin(state.time * 18) * 0.05;

      author.wrappedBody.setScale(pulse, 1, pulse);
    }

    if (phase === 'coffin-output' && author.coffin) {
      this.place(author.coffin, table);
      author.coffin.setWorldRotationFromEuler(0, 90, 0);
      author.coffin.setScale(Vec3.ONE);
    }

    if (phase === 'transport' && author.coffin && config.route.length >= 2) {
      const pose = this.routePose(config.route, ritual.coffinProgress || 0);

      this.place(author.coffin, pose.point);
      author.coffin.setWorldRotationFromEuler(0, pose.yaw, 0);
      const scale = Math.min(1, Math.max(0.01, (1 - (ritual.coffinProgress || 0)) * 8));

      author.coffin.setScale(scale, scale, scale);
    }
  }
}
