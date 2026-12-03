import type { SimulationContext } from './SimulationTypes.ts';

/** 显式作物挥割共享命中规则，各关可选自动送料或真实入包后搬运投料。 */
export class MowingSystem {
  /** 与原经营状态共享库存及事件，动画不另行提交物品。 */
  readonly game: SimulationContext;

  /** 只连接当前关卡实例，未声明挥割模式的旧作物仍沿用原采集。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 按配置顺序筛选已建设且能接收该原料的织布机。 */
  targets(station: any): any[] {
    return (station.autoFeedTargets || [])
      .map(
        /** 稳定设施编号决定轮询顺序，距离不改变分配公平性。 */ (id: string) =>
          this.game.station(id),
      )
      .filter(
        /** 未建设、非对应配方和满入口都不接收飞料。 */ (target: any) =>
          target?.active &&
          target.recipe?.[station.product] &&
          (target.inputs[station.product] || 0) < target.inputCapacity,
      );
  }

  /** 默认每刀锁三片；餐馆搬运可按本趟剩余件数限额，不改变第一章挥割数量。 */
  patches(actor: any, station: any, limit = 3): any[] {
    return (station.cropPatches || [])
      .filter(
        /** 已割掉的片在独立截止时间前不能再次入选。 */
        (p: any) =>
          p.readyAt <= this.game.state.time &&
          Math.hypot(p.x - actor.x, p.z - actor.z) <= (station.mowReach || 6),
      )
      .sort(
        /** 距离优先让同一刀覆盖角色身边的小片，避免跳到田的另一端。 */
        (a: any, b: any) =>
          Math.hypot(a.x - actor.x, a.z - actor.z) - Math.hypot(b.x - actor.x, b.z - actor.z),
      )
      .slice(0, limit);
  }

  /** 交互可用性和面向仍取这一刀的最近一片。 */
  patch(actor: any, station: any): any {
    return this.patches(actor, station)[0] || null;
  }

  /** 开始完整挥割并固定本刀限额，库存等命中时才扣，普通调用仍为三片。 */
  start(actor: any, station: any, limit = 3): void {
    const room = station.mowToInventory
      ? this.game._hasCapacity(actor)
      : this.targets(station).length > 0;

    if (actor.mowing || !station.stock || !room) return;

    const patch = this.patch(actor, station);

    if (station.cropPatches && !patch) return;

    const now = this.game.state.time;

    actor.mowing = {
      stationId: station.id,
      startedAt: now,
      hitAt: now + 0.14,
      endAt: now + 0.325,
      hit: false,
      patchId: patch?.id,
      patchIds: this.patches(actor, station, limit).map(
        /** 开始挥刀时固定本趟允许的片数，不在命中时换割别处。 */ (p: any) => p.id,
      ),
      yaw: Math.atan2((patch?.x ?? station.x) - actor.x, (patch?.z ?? station.z) - actor.z),
    };
  }

  /** 离田取消未命中的挥割；命中按本关选择进入背包或均分机器，不重复记账。 */
  update(actor: any, contact: (station: any) => boolean): void {
    const swing = actor.mowing;

    if (!swing) return;

    const game = this.game,
      station = game.station(swing.stationId),
      now = game.state.time;

    if (!station?.active || !contact(station)) {
      actor.mowing = null;

      return;
    }

    if (!swing.hit && now + 1e-8 >= swing.hitAt) {
      const patches = station.cropPatches
        ? station.cropPatches.filter(
            /** 每一片独立校验，已消失或未在本刀锁定范围内都不重复扣除。 */
            (p: any) => (swing.patchIds || [swing.patchId]).includes(p.id) && p.readyAt <= now,
          )
        : [null];

      for (const patch of patches) {
        const targets = this.targets(station);

        if (
          station.stock <= 0 ||
          (station.mowToInventory ? !game._hasCapacity(actor) : !targets.length)
        )
          break;

        if (patch) patch.readyAt = now + (station.mowRegrowSeconds || 6);

        station.stock--;
        game.state.stats.harvested++;

        if (station.mowToInventory) {
          actor.inventory.push(station.product);

          game._emit('pickup', `挥割${game.product(station.product).name} · 背起原料`, {
            product: station.product,
            from: station,
            to: actor,
            patchId: patch?.id,
            cropPoint: patch ? { x: patch.x, z: patch.z } : null,
            mowing: true,
          });

          continue;
        }

        const cursor = station.autoFeedCursor || 0,
          target = targets[cursor % targets.length];

        station.autoFeedCursor = cursor + 1;
        target.inputs[station.product] = (target.inputs[station.product] || 0) + 1;

        game._emit('mow-transfer', '割下棉花 · 自动送料', {
          product: station.product,
          from: station,
          to: target,
          patchId: patch?.id,
          cropPoint: patch ? { x: patch.x, z: patch.z } : null,
        });
      }

      swing.hit = true;
    }

    if (now >= swing.endAt) actor.mowing = null;
  }
}
