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

/** 只有显式渲染position数组才是作者视觉槽；旧逻辑{x,y,z}和自动空数组继续读取原资产槽。 */
export function authoredVisualStockSlots(station: any): any[] | undefined {
  const slots = station.kind === 'shelf' ? station.inputSlots : station.outputSlots;

  return Array.isArray(slots) &&
    slots.length > 0 &&
    slots.every(
      /** 不把普通店模拟槽的平面点误当世界渲染姿态，避免覆盖原始模型货槽。 */
      (slot: any) => Array.isArray(slot?.position) && slot.position.length >= 3,
    )
    ? slots
    : undefined;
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

      const slots =
        authoredVisualStockSlots(station) ||
        (station.kind === 'shelf' ? entry.inputSlots : entry.outputSlots);

      this.syncSlots(
        station.id,
        station.product,
        station.active === false || station.autoFeedTargets || station.mowToInventory
          ? 0
          : station.stock || 0,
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
          station.restaurantInputSlots?.[product] || group?.slots || [],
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

      const authoredSlots = authoredVisualStockSlots(station);

      const authoredInput = Object.values(station.restaurantInputSlots || {}).includes(slots);

      (slots.length && slots !== authoredSlots && !authoredInput
        ? this.space.facilityRoot(station.id)
        : this.space.root
      ).addChild(node);

      items.push(node);
    }

    items.forEach(
      /** 按库存显隐；只写入改变的槽变换，动态货槽每帧仍逐值比较以保持跟随。 */
      (node, index) => {
        node.active = index < amount;

        if (!node.active) return;

        const slot = slots[index];
        const x = slot?.position?.[0] ?? station.outputPoint?.x ?? station.x;

        const y =
          slot?.position?.[1] ??
          (station.outputPoint?.y ?? station.y ?? 0) + 1.2 + Math.floor(index / 3) * 1.05;

        const z = slot?.position?.[2] ?? -(station.outputPoint?.z ?? station.z);
        const position = node.position;

        // Creator 的相同值赋值也会递归标脏，避免静态商品连同轮廓每帧重算世界矩阵和 UBO。
        if (position.x !== x || position.y !== y || position.z !== z) node.setPosition(x, y, z);

        if (slot?.rotation) {
          const rotation = node.rotation;
          const [x, y, z, w] = slot.rotation;

          if (rotation.x !== x || rotation.y !== y || rotation.z !== z || rotation.w !== w)
            node.setRotation(new Quat(x, y, z, w));
        }

        if (slot?.scale) {
          const scale = node.scale;
          const [x, y, z] = slot.scale;

          if (scale.x !== x || scale.y !== y || scale.z !== z) node.setScale(x, y, z);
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
