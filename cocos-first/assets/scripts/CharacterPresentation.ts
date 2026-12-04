import { visibleCustomerItems, holdsCheckoutPackage } from './CheckoutPresentation.ts';

export { characterRootPosition } from './CharacterTransform.ts';

// 仅定义表现规则，依据 APK 网格、Transform 槽位与 Animator 调用还原。
/** 优先使用原 Animator 映射的外观，再按身份与显式岗位选模型，旧岗位标识保持兼容。 */
export function characterRole(e: any) {
  if (e.role === 'player') return 'player';

  if (e.role === 'customer') return 'customer';

  if (['worker1', 'worker2', 'worker3', 'worker4'].includes(e.visualRole)) return e.visualRole;

  const jobId = String(e.jobId || '').toLowerCase();

  return e.jobRole === 'cashier' || (!e.jobRole && jobId.includes('cashier'))
    ? 'worker2'
    : e.jobRole === 'shelf' || (!e.jobRole && jobId.includes('shelf'))
      ? 'worker1'
      : e.jobRole === 'chef' || e.jobId === 'chefA'
        ? 'worker3'
        : e.jobRole === 'waiter'
          ? 'worker1'
          : 'worker4';
}

/** 按稳定颜色序号选取顾客原始 UV 变体，缺失变体时保留网格原贴图坐标。 */
export function customerUVs(original: number[], variants: any[], color = 0) {
  const v =
    variants[(((Math.trunc(color) || 0) % variants.length) + variants.length) % variants.length];

  return v
    ? original.map(
        /** 重复所选颜色的 UV 坐标对，使每个顶点使用同一顾客配色。 */
        (_, i) => v.uv[i % 2],
      )
    : original;
}

/** 依据顾客购买量及既有推车决定携带方式，离店阶段不再使用购物车。 */
export function usesTrolley(e: any, hasTrolley = false) {
  return e.role === 'customer' && e.phase !== 'exit' && (hasTrolley || e.desired > 3);
}

/** 员工罢工统一坐地，部分工资和飞币途中仍保持；其余身份沿用原移动、持物和工作动作。 */
export function characterAction(e: any, moving: boolean, hasTrolley = false) {
  if (e.role === 'worker' && e.fatigue?.resting) return 'Sit_Caught';

  const carrying =
    (e.role === 'customer' ? visibleCustomerItems(e) : e.inventory || []).length > 0 ||
    usesTrolley(e, hasTrolley) ||
    holdsCheckoutPackage(e) ||
    e.checkoutCarryWhileFlying;

  const cashier =
    e.role === 'worker' &&
    (e.jobRole
      ? ['cashier', 'chef', 'waiter'].includes(e.jobRole)
      : String(e.jobId || e.id)
          .toLowerCase()
          .includes('cashier'));

  return cashier && e.working
    ? 'Work_Cashier'
    : moving
      ? carrying
        ? 'Run_Carry'
        : 'Run'
      : carrying
        ? 'Idle_Happy_Carry'
        : 'Idle_Happy';
}

/** 让跑步片段步频跟随模拟速度，站立与工作动作维持原始播放速率。 */
export function characterClipRate(e: any, action: string) {
  if (!action.startsWith('Run')) return 1;

  const speed = Number.isFinite(e.speed)
    ? e.speed
    : e.role === 'customer'
      ? 10
      : e.role === 'worker'
        ? 9
        : 23;

  return Math.max(0, speed) / 23;
}

/** 原动作保留固定过渡；罢工用短暂骨骼姿态混合坐下，到账起身仍回到原工作过渡。 */
export function characterTransitionDuration(action: string) {
  if (action === 'Sit_Caught') return 0.18;

  return action === 'Work_Cashier' ? 0.25 : 0.1;
}

/** 从原手部或购物车槽位计算货物位置与朝向，超出槽数后按角色堆叠高度叠层。 */
export function carriedPlacement(
  presentation: any,
  role: string,
  index: number,
  trolley = false,
  height?: number,
) {
  height =
    height ?? (role === 'customer' ? presentation.customerStackHeight : presentation.stackHeight);

  const anchors = presentation.anchors;

  const slots =
    role === 'customer'
      ? trolley
        ? anchors.customer.trolley
        : anchors.customer.hand
      : [anchors[role] || anchors.player];

  const slot = slots[index % slots.length],
    layer = Math.floor(index / slots.length),
    p = slot.position,
    m = slot.matrix;

  return {
    position: [p[0], p[1] + layer * height, p[2]],
    yaw: (Math.atan2(m[2], m[0]) * 180) / Math.PI,
  };
}

/** 使用存档帽子序号稳定选择普通顾客帽子，兼容缺少该序号的旧存档。 */
export function customerHat(e: any, presentation: any) {
  const pool = presentation.ordinaryCustomerHats;
  let index = e.hatVariant;

  // 旧存档没有显式帽子序号，使用稳定的 ID 哈希，避免渲染时随机导致外观变化。
  if (!Number.isInteger(index)) {
    index = 2166136261;

    for (const c of String(e.id)) index = Math.imul(index ^ c.charCodeAt(0), 16777619);

    index >>>= 0;
  }

  return pool[((index % pool.length) + pool.length) % pool.length].key;
}
