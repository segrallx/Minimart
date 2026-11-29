// APK 第一关客流槽：普通顾客在结账或折返时补位，不使用全局六秒生成计时器。
// 证据见 full-run/customer-spawn-evidence.json。
export const CUSTOMER_ACTIVATION_SLOTS = Object.freeze([
  {
    id: 'customer-slot-1',
    stage: 'tomatoShelf',
    originalName: '_CustomerAgent_1',
    componentId: 27034,
    initialPosition: { x: -37.900001525878906, z: 10.400001525878906 },
  },
  {
    id: 'customer-slot-2',
    stage: 'tomato1',
    originalName: '_CustomerAgent_2',
    componentId: 24569,
    initialPosition: { x: -15.400001525878906, z: 57.80000305175781 },
  },
  {
    id: 'customer-slot-3',
    stage: 'tomato2',
    originalName: '_CustomerAgent_3',
    componentId: 24564,
    initialPosition: { x: -52.30000305175781, z: -8.599998474121094 },
  },
  {
    id: 'customer-slot-4',
    stage: 'chicken1',
    originalName: '_CustomerAgent_4',
    componentId: 24563,
    initialPosition: { x: 23.099998474121094, z: 71 },
  },
  {
    id: 'customer-slot-5',
    stage: 'wheat1',
    originalName: '_CustomerAgent_5',
    componentId: 24565,
    initialPosition: { x: -80.39999389648438, z: -2.5999984741210938 },
  },
  {
    id: 'customer-slot-6',
    stage: 'tile2',
    originalName: '_CustomerAgent_6',
    componentId: 24568,
    initialPosition: { x: -15.900001525878906, z: 76.83000183105469 },
  },
  {
    id: 'customer-slot-7',
    stage: 'cashierB',
    originalName: '_CustomerAgent_7',
    componentId: 24566,
    initialPosition: { x: 54.600006103515625, z: 70.4000015258789 },
  },
]);

/** 按已解锁阶段返回客流槽；兼容旧存档中已启用的设施。 */
export function activeCustomerSlotIds(state: any) {
  const opened = new Set(state.unlockedStages || []);

  // 兼容旧存档中仍有效的已启用设施，保留它们对应的客流槽。
  for (const station of state.stations || []) if (station.active) opened.add(station.id);

  return CUSTOMER_ACTIVATION_SLOTS.filter(
    /** 仅保留所属解锁阶段已开启的客流槽。 */ (slot) => opened.has(slot.stage),
  ).map(/** 提取启用槽的稳定标识供客流补位使用。 */ (slot) => slot.id);
}

export const customerTargetCount = /** 按已启用槽计算自然客流目标人数。 */ (state: any) =>
  activeCustomerSlotIds(state).length;

export const isCustomerExiting = /** 将离店和待移除顾客排除在营业客流之外。 */ (customer: any) =>
  customer.phase === 'exit' || !!customer.remove;

export const activeCustomerCount = /** 统计仍在购物或排队的顾客，不将离店者计入占用。 */ (
  state: any,
) =>
  (state.customers || []).filter(
    /** 只保留仍占用营业名额的顾客。 */ (c: any) => !isCustomerExiting(c),
  ).length;

/** 计算自然营业客流缺口；可选上限只能压低目标，超额旧客流会自然消退。 */
export function customerReplacementCount(state: any, maxOverride: number | null = null) {
  const target = customerTargetCount(state),
    limit =
      Number.isFinite(maxOverride) && Number(maxOverride) >= 0
        ? Math.min(target, Math.floor(Number(maxOverride)))
        : target;

  // 旧存档中超过目标人数的顾客仍保留商品、服务进度与收入。
  // 只暂停新顾客补位，等待营业客流自然回落。
  return Math.max(0, limit - activeCustomerCount(state));
}
