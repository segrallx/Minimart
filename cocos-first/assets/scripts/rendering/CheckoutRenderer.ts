// @ts-nocheck
import { Quat, Vec3 } from 'cc';
import { carriedPlacement } from '../CharacterPresentation';
import {
  checkoutCartScale,
  checkoutBoxScale,
  transformPoint,
  jumpPoint,
  pickupBoxPoint,
  cashDeparturePoint,
} from '../CheckoutPresentation';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';
import type { ActorRenderer } from './ActorRenderer';
import type { RenderableFactory } from './RenderableFactory';

/** 仅负责结账外观，阶段、货物交接与金钱事件均由 Game 管理。 */
export class CheckoutRenderer {
  readonly checkoutVisuals = new Map<string, any>();
  cashFlightNotes: any[] = [];

  /** 连接原结账素材、场景空间与角色工厂，使结账外观跟随模拟阶段更新。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly actorRenderer: ActorRenderer,
    readonly factory: RenderableFactory,
  ) {}

  /** 将原收银台箱子锚点转换到当前编排空间，缺少收银台数据时跳过渲染。 */
  private anchorPose(stationId: string): any {
    const original = this.assets.checkoutData.cashiers[stationId];

    if (!original) return null;

    const originalRotation = original.rotation
      ? new Quat(...original.rotation)
      : Quat.fromEuler(new Quat(), 0, original.yaw, 0);

    const rotation = this.space.rotation(stationId, originalRotation);

    return { position: this.space.point(stationId, original.position), rotation };
  }

  /** 把收银台输入槽偏移按设施旋转转换到世界位置，兼容编辑器调整的台面朝向。 */
  private inputPoint(anchor: any, slot: any): number[] {
    const offset = Vec3.transformQuat(new Vec3(), new Vec3(...slot.position), anchor.rotation);

    return [
      anchor.position[0] + offset.x,
      anchor.position[1] + offset.y,
      anchor.position[2] + offset.z,
    ];
  }

  /** 组合顾客朝向与原箱子槽位朝向，计算取箱路径结束时的世界旋转。 */
  private targetBoxRotation(actor: any): Quat {
    const slot = this.assets.presentation.anchors.customer.box;

    const yaw =
      180 -
      (actor.yaw * 180) / Math.PI +
      (Math.atan2(slot.matrix[2], slot.matrix[0]) * 180) / Math.PI;

    return Quat.fromEuler(new Quat(), 0, yaw, 0);
  }

  /** 按现金输出槽循环分配落点，并沿设施编排的堆叠步长增加后续层。 */
  private cashArrivalSlot(station: any, index: number): any {
    const slots = station.cashOutputSlots || [];

    if (!slots.length) return { x: station.x, y: 2.45, z: station.z };

    const slot = slots[index % slots.length],
      layer = Math.floor(index / slots.length);

    const step = station.cashStackStep || { x: 0, y: 0.18, z: 0 };

    return { x: slot.x + step.x * layer, y: slot.y + step.y * layer, z: slot.z + step.z * layer };
  }

  /** 根据 Game 的结账阶段同步购物车、装箱货物、取箱与付款外观，不推进模拟时序。 */
  sync(state: any): void {
    this.cashFlightNotes = [];
    const live = new Set<string>();

    for (const station of state.stations) {
      const checkout = station.checkout;

      if (!checkout) continue;

      const customer = state.customers.find(
        /** 找到当前收银流程对应的顾客，避免把其他排队顾客的姿态用于装箱。 */
        (entry: any) => entry.id === checkout.customerId,
      );

      const actor = this.actorRenderer.actors.get(String(checkout.customerId));
      const anchor = this.anchorPose(station.id);

      if (!customer || !actor || !anchor) continue;

      live.add(station.id);
      let visual = this.checkoutVisuals.get(station.id);

      if (visual && visual.customerId !== checkout.customerId) {
        this.clearVisual(visual);
        this.checkoutVisuals.delete(station.id);
        visual = null;
      }

      if (!visual) {
        const box = this.factory.package();

        this.space.root.addChild(box);
        visual = { customerId: checkout.customerId, box, items: new Map(), mounted: false };
        this.checkoutVisuals.set(station.id, visual);
      }

      const late = ['pickup', 'payment-wait', 'cash-flight'].includes(checkout.phase);
      const slot = this.assets.presentation.anchors.customer.box;
      const target = this.actorRenderer.actorPoint(actor, slot.position);

      this.factory.animatePackage?.(visual.box, checkout.phase, checkout.timer, state.time);
      this.factory.setPackageClosed(visual.box, late);
      visual.box.active = true;

      if (checkout.phase === 'pickup') {
        if (visual.box.parent !== this.space.root) this.space.root.addChild(visual.box);

        const progress = Math.min(1, checkout.timer / checkout.duration);

        visual.box.setPosition(...pickupBoxPoint(anchor.position, target, progress));

        visual.box.setRotation(
          Quat.slerp(new Quat(), anchor.rotation, this.targetBoxRotation(actor), progress),
        );

        visual.box.setScale(1, 1, 1);
      } else if (['payment-wait', 'cash-flight'].includes(checkout.phase)) {
        if (!visual.mounted) {
          if (actor.package && actor.package !== visual.box) actor.package.destroy();

          this.actorRenderer.mountCheckoutPackage(actor, visual.box);
          visual.mounted = true;
        }
      } else {
        visual.box.setPosition(...anchor.position);
        visual.box.setRotation(anchor.rotation);
        const scale = checkoutBoxScale(checkout.phase, checkout.timer, checkout.duration);

        // 原结账会显式解除箱子的父子关系并恢复世界单位缩放；
        // BoxSlot 的编排缩放不能再次乘入箱子自身几何。
        visual.box.setScale(scale, scale, scale);
      }

      if (actor.trolley) {
        const scale = checkoutCartScale(checkout.phase, checkout.timer);

        actor.trolley.setScale(scale, scale, scale);
        actor.trolley.active = scale > 0;
      }

      for (const [ordinal, transfer] of (checkout.transfers || []).entries()) {
        let item = visual.items.get(transfer.index);

        if (!item && !late) {
          const layout = carriedPlacement(
            this.assets.presentation,
            'customer',
            transfer.index,
            !!actor.trolley,
          );

          const input =
            this.assets.checkoutData.inputSlots[
              ordinal % this.assets.checkoutData.inputSlots.length
            ];

          const node = this.factory.product(transfer.product);

          this.space.root.addChild(node);

          item = {
            node,
            start: this.actorRenderer.actorPoint(actor, layout.position),
            end: this.inputPoint(anchor, input),
            fromRotation: Quat.fromEuler(
              new Quat(),
              0,
              180 - (actor.yaw * 180) / Math.PI + layout.yaw,
              0,
            ),
            toRotation: Quat.multiply(
              new Quat(),
              anchor.rotation,
              Quat.fromEuler(new Quat(), 0, input.yaw, 0),
            ),
          };

          visual.items.set(transfer.index, item);
        }

        if (!item) continue;

        item.node.active = !late;

        if (late) continue;

        const progress = Math.max(
          0,
          Math.min(1, (state.time - transfer.startedAt) / transfer.duration),
        );

        const base = jumpPoint(item.start, item.end, progress, 0);

        const hop = Vec3.transformQuat(
          new Vec3(),
          new Vec3(0, 16 * progress * (1 - progress), 0),
          anchor.rotation,
        );

        item.node.setPosition(base[0] + hop.x, base[1] + hop.y, base[2] + hop.z);
        item.node.setRotation(Quat.slerp(new Quat(), item.fromRotation, item.toRotation, progress));
      }

      if (checkout.phase === 'cash-flight' && !checkout.cashLanded) {
        const count = state.cashPickups.filter(
          /** 统计该收银台已落地纸币，使新付款视觉接续现有现金堆叠。 */
          (cash: any) => cash.cashierId === station.id,
        ).length;

        const snapshot = checkout.cashFrom || { x: customer.x, z: customer.z };

        const origin = cashDeparturePoint(
          snapshot,
          station,
          this.assets.checkoutData.cashSlot.position,
        );

        origin[1] += customer.y || 0;
        const progress = Math.min(1, checkout.timer / 0.3499999940395355);

        for (let index = 0; index < Math.floor(checkout.total); index++) {
          const end = this.cashArrivalSlot(station, count + index);

          this.cashFlightNotes.push({
            id: checkout.customerId + ':payment:' + index,
            cashierId: 'flight:' + station.id,
            x: origin[0] + (end.x - origin[0]) * progress,
            y: origin[1] + (end.y - origin[1]) * progress,
            z: -(origin[2] + (-end.z - origin[2]) * progress),
          });
        }
      }
    }

    for (const [id, visual] of this.checkoutVisuals) {
      if (!live.has(id)) {
        this.clearVisual(visual);
        this.checkoutVisuals.delete(id);
      }
    }
  }

  /** 释放临时交接货物；已挂到顾客身上的箱子由角色渲染器继续管理。 */
  clearVisual(visual: any): void {
    for (const item of visual.items.values()) item.node.destroy();

    if (!visual.mounted) visual.box.destroy();
  }

  /** 清理所有结账临时外观与付款纸币快照，结束场景中的结账渲染生命周期。 */
  destroy(): void {
    for (const visual of this.checkoutVisuals.values()) this.clearVisual(visual);

    this.checkoutVisuals.clear();
    this.cashFlightNotes = [];
  }
}
