// @ts-nocheck
import { Node, Quat } from 'cc';
import type { RenderAssets } from './RenderAssets';
import type { RenderableFactory } from './RenderableFactory';
import type { RenderSpace } from './RenderSpace';
import type { PropRenderer } from './PropRenderer';

/** 按原输入组的商品绑定选槽，旧店缺少绑定元数据时沿用烤箱历史组名。 */
export function productInputGroup(
  entry: any,
  station: any,
  product: string,
  objectType?: number,
): any {
  const groups = entry.inputGroups || [];

  const explicit = groups.find(
    /** 对齐导出的实际商品或原枚举，双输入机器不会把两种原料叠在同一位置。 */
    (group: any) =>
      group.productId === product || (objectType != null && group.objectType === objectType),
  );

  if (explicit) return explicit;

  if (station.id === 'oven') {
    const name = product === 'flour' ? 'Mat_Input_2' : 'Mat_Input_1';

    return groups.find(
      /** 兼容普通首店未导出商品标签的烤箱输入槽组。 */
      (group: any) => group.name === name,
    );
  }

  return groups[0];
}

/** 商品使用 APK 原始槽位，通过编辑后的设施父节点统一转换。 */
export class StockRenderer {
  readonly stock = new Map<string, Node[]>();

  /** 连接原版商品槽位、编辑变换和商品工厂，库存数仍由模拟层维护。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly factory: RenderableFactory,
    readonly props?: PropRenderer,
  ) {}

  /** 将设施库存与加工输入同步到各自原版槽位，区分烤箱的面粉和鸡蛋输入组。 */
  sync(state: any): void {
    for (const station of state.stations) {
      const entry = this.assets.slots[station.id] || {};
      const slots = station.kind === 'shelf' ? entry.inputSlots : entry.outputSlots;

      this.syncSlots(
        station.id,
        station.product,
        station.active === false ? 0 : station.stock || 0,
        slots || [],
        station,
      );

      if (station.kind === 'delivery') {
        const visible = station.active !== false && station.deliveryPhase !== 'producing';
        const truckSlots = this.props?.deliverySlots.get(station.id) || entry.truckSlots || [];

        this.syncSlots(
          station.id + ':truck',
          station.product,
          visible ? station.deliveryLoad || 0 : 0,
          truckSlots,
          station,
          true,
        );
      }

      for (const [product, amount] of Object.entries<any>(station.inputs || {})) {
        const group = productInputGroup(
          entry,
          station,
          product,
          this.assets.productData[product]?.objectType,
        );

        this.syncSlots(
          station.id + ':input:' + product,
          product,
          station.active === false ? 0 : amount,
          group?.slots || [],
          station,
          true,
        );
      }
    }
  }

  /** 复用槽位商品节点并按库存显隐；无槽位的自定义关卡使用已解析世界坐标。 */
  syncSlots(
    key: string,
    product: string,
    stock: number,
    slots: any[],
    station: any,
    onlyRealSlots = false,
  ): void {
    const amount = slots.length
      ? Math.min(stock, slots.length)
      : onlyRealSlots
        ? 0
        : Math.min(stock, 6);

    let items = this.stock.get(key);

    if (!items) this.stock.set(key, (items = []));

    while (items.length < amount) {
      const node = this.factory.product(product);

      (slots.length ? this.space.facilityRoot(station.id) : this.space.root).addChild(node);
      items.push(node);
    }

    items.forEach(
      /** 复用已有商品实例，按库存显隐并写入对应槽位的原始变换。 */
      (node, index) => {
        node.active = index < amount;

        if (!node.active) return;

        const slot = slots[index];

        if (slot) {
          node.setPosition(...slot.position);

          if (slot.rotation) node.setRotation(new Quat(...slot.rotation));

          if (slot.scale) node.setScale(...slot.scale);
        } else {
          // 未配置原始库存槽位的自定义关卡使用 Game 已解析的坐标，不能再套设施差量。
          node.setPosition(
            station.outputPoint?.x ?? station.x,
            (station.outputPoint?.y ?? station.y ?? 0) + 1.2 + Math.floor(index / 3) * 1.05,
            -(station.outputPoint?.z ?? station.z),
          );
        }
      },
    );
  }

  /** 销毁库存实例并清空索引，共享商品资源继续由资源仓库管理。 */
  destroy(): void {
    for (const items of this.stock.values()) for (const node of items) node.destroy();

    this.stock.clear();
  }
}
